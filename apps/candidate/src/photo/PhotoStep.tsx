// Step 5, the start photo (specs/d1-demo-slice.md §4.5, §4.7; rule 8). This file is the lazy entry of the photo
// chunk and the only importer of camera.ts, blur.ts and jpeg.ts. The camera turns on only when the candidate asks (after the
// consent step succeeded). Frames go from an offscreen video element (never on screen, no blob: URL) through
// `blurOutsideOval` onto the visible canvas, which is also the canvas the JPEG is exported from, so no sharp pixel
// outside the oval is in any uploaded buffer. Every track stops as soon as the shot is taken, on Retake-exit, on skip
// and on unmount. Only the processed JPEG leaves the device. No face, gaze or emotion model runs here (rule 7).
import type {
  CandidateSchedule,
  LobbyContext,
  PhotoSkippedReason,
} from '@trace/shared/contracts/candidate';
import { useEffect, useRef, useState } from 'react';
import type { ApiFailure, CandidateApi } from '../api';
import type { PhotoChoice } from '../flow';
import { commonCopy } from '../i18n/common';
import { useCopy, useLanguage, useProblemText } from '../i18n/language';
import { lobbyCopy } from '../lobby/copy';
import { ExtraTimeNote } from '../lobby/ExtraTimeNote';
import type { ConsentProof } from '../media/consent';
import type { Problem } from '../refusal';
import { startWindowText } from '../schedule/time';
import { useBusy } from '../steps/busy';
import { ErrorSummary, Status, StepHeading, ui } from '../ui';
import { blurOutsideOval, ovalOf } from './blur';
import { openCamera, stopStream } from './camera';
import { sha256Hex } from './hash';
import { stripJpegMetadata } from './jpeg';
import styles from './PhotoStep.module.css';

interface Props {
  api: CandidateApi;
  lobbyToken: string;
  /** The camera opens with this only (M3b B-22). */
  consent: ConsentProof;
  /** For what came of a request for extra time, told before the start. */
  lobby: LobbyContext | null;
  /** M2: a drive invitation's start time (absent for D1 rows). */
  schedule?: CandidateSchedule | undefined;
  /** "Start test", the last button of the lobby. Null when the app moved on, else what to show here. */
  onStart(photo: PhotoChoice): Promise<Problem | null>;
  /** The start waits for code that the test needs. */
  waits?: boolean | undefined;
  refuse(failure: ApiFailure): Problem | null;
}

/** What went wrong with a photo; the words are in the area file. */
type PhotoProblem = 'failed' | 'unusable' | 'limit';
type Phase = 'intro' | 'starting' | 'live' | 'shot' | 'uploading' | 'denied' | 'none';

/** The frame size: the camera's, scaled to fit 640x480, never under the edge's 160 px minimum. */
export const frameSize = (videoWidth: number, videoHeight: number) => {
  if (!(videoWidth > 0 && videoHeight > 0)) return { width: 640, height: 480 };
  const scale = Math.min(1, 640 / videoWidth, 480 / videoHeight);
  return {
    width: Math.max(160, Math.round(videoWidth * scale)),
    height: Math.max(160, Math.round(videoHeight * scale)),
  };
};

const JPEG_QUALITY = 0.85;
const PREVIEW_EVERY_MS = 100;

const toJpeg = (canvas: HTMLCanvasElement): Promise<Blob | null> =>
  new Promise((resolve) => {
    try {
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY);
    } catch {
      resolve(null);
    }
  });

export function PhotoStep(props: Props) {
  const { api, lobbyToken, consent, lobby, schedule, onStart, waits, refuse } = props;
  const t = useCopy(lobbyCopy);
  const common = useCopy(commonCopy);
  /** The photo is saved, or the candidate goes on without one: "Start test" is next, and the camera is off for good. */
  const [choice, setChoice] = useState<PhotoChoice | null>(null);
  const [phase, setPhase] = useState<Phase>('intro');
  const [problem, setProblem] = useState<PhotoProblem | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rawRef = useRef<HTMLCanvasElement | null>(null);
  const jpegRef = useRef<Uint8Array | null>(null);
  const aliveRef = useRef(true);
  const generationRef = useRef(0);
  const [jpegState, setJpeg] = useState<'none' | 'pending' | 'ready' | 'failed'>('none');

  /** Stops the camera; any camera request still in flight is now stale and is stopped when it arrives (SEC-1). */
  const stopCamera = () => {
    generationRef.current += 1;
    stopStream(streamRef.current);
    streamRef.current = null;
    const video = videoRef.current;
    if (video !== null) {
      video.pause();
      video.srcObject = null;
    }
    videoRef.current = null;
  };

  /** Draws the current camera frame, blurred outside the oval, onto the visible canvas. */
  const renderFrame = (): boolean => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (video === null || canvas === null) return false;
    const { width, height } = frameSize(video.videoWidth, video.videoHeight);
    const raw = rawRef.current ?? document.createElement('canvas');
    rawRef.current = raw;
    if (raw.width !== width || raw.height !== height) {
      raw.width = width;
      raw.height = height;
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const rawCtx = raw.getContext('2d', { willReadFrequently: true });
    const ctx = canvas.getContext('2d');
    if (rawCtx === null || ctx === null) return false;
    rawCtx.drawImage(video, 0, 0, width, height);
    const frame = rawCtx.getImageData(0, 0, width, height);
    const out = blurOutsideOval({ data: frame.data, width, height }, ovalOf(width, height));
    const target = ctx.createImageData(width, height);
    target.data.set(out.data);
    ctx.putImageData(target, 0, 0);
    // The sharp frame never stays in a buffer: the offscreen canvas is cleared after each frame.
    rawCtx.clearRect(0, 0, width, height);
    return true;
  };

  // Unmount (or leaving the step) stops the camera.
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      stopStream(streamRef.current);
      streamRef.current = null;
      videoRef.current = null;
    };
  }, []);

  // The live preview, about ten frames a second, only while the camera is on.
  useEffect(() => {
    if (phase !== 'live') return;
    let frame = 0;
    let last = -Infinity;
    const loop = (now: number) => {
      if (now - last >= PREVIEW_EVERY_MS) {
        last = now;
        renderFrame();
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [phase]);

  // Each button takes the place of the one that was pressed. The focus goes on with them, unless the candidate has put it
  // elsewhere, and never by itself to the last one, which goes on without a photo.
  const buttons = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    const all = [...(buttons.current?.querySelectorAll('button') ?? [])];
    all
      .slice(0, -1)
      .find((button) => !button.disabled)
      ?.focus();
  }, [phase, jpegState]);

  const startCamera = async () => {
    // SEC-1: one camera at a time. A held stream stops first, and a request that a newer one (or leaving the camera)
    // overtook is stopped when it arrives, never stored.
    stopCamera();
    const generation = generationRef.current;
    jpegRef.current = null;
    setJpeg('none');
    setProblem(null);
    setPhase('starting');
    const res = await openCamera(consent);
    if (!aliveRef.current || generation !== generationRef.current) {
      if (res.ok) stopStream(res.stream);
      return;
    }
    if (!res.ok) {
      setPhase(res.reason === 'camera_denied' ? 'denied' : 'none');
      return;
    }
    streamRef.current = res.stream;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    videoRef.current = video;
    try {
      video.srcObject = res.stream;
    } catch {
      // The stream cannot be shown: the camera goes off at once.
      stopCamera();
      setProblem('unusable');
      setPhase('intro');
      return;
    }
    try {
      await video.play();
    } catch {
      // a muted inline video may still start on its own; the frame size falls back to 640x480
    }
    if (!aliveRef.current || generation !== generationRef.current) {
      if (streamRef.current === res.stream) stopCamera();
      else stopStream(res.stream);
      return;
    }
    setPhase('live');
  };

  /** The shot could not become a clean JPEG: say so and offer Retake. */
  const shotFailed = () => {
    jpegRef.current = null;
    setJpeg('failed');
    setProblem('unusable');
  };

  const take = async () => {
    const drawn = renderFrame();
    // The shot is taken: the camera goes off at once.
    stopCamera();
    const generation = generationRef.current;
    const canvas = canvasRef.current;
    jpegRef.current = null;
    setPhase('shot');
    if (!drawn || canvas === null) return shotFailed();
    // "Use this photo" and "Retake" stay disabled until the stripped JPEG is ready.
    setJpeg('pending');
    const blob = await toJpeg(canvas);
    if (!aliveRef.current || generation !== generationRef.current) return;
    if (blob === null) return shotFailed();
    let encoded: Uint8Array;
    try {
      encoded = new Uint8Array(await blob.arrayBuffer());
    } catch {
      return shotFailed();
    }
    if (!aliveRef.current || generation !== generationRef.current) return;
    try {
      // APP0-only (rev 4i): the browser's ICC profile, Exif or comment segments never leave the device.
      jpegRef.current = stripJpegMetadata(encoded);
      const early = jpegRef.current;
      void sha256Hex(early).then((sha256) => api.photo(lobbyToken, early, sha256));
      setJpeg('ready');
    } catch {
      shotFailed();
    }
  };

  const use = async () => {
    const jpeg = jpegRef.current;
    if (jpeg === null || jpegState !== 'ready') return;
    setProblem(null);
    setPhase('uploading');
    const sha256 = await sha256Hex(jpeg);
    const res = await api.photo(lobbyToken, jpeg, sha256);
    if (!aliveRef.current) return;
    if (res.ok) {
      jpegRef.current = null;
      return setChoice({ sha256: res.value.sha256 });
    }
    setPhase('shot');
    if (res.code === 'bad_media' || res.code === 'too_large' || res.code === 'bad_request')
      return setProblem('unusable');
    if (res.status === 429) return setProblem('limit');
    if (refuse(res) !== null) setProblem('failed');
  };

  const retake = () => {
    jpegRef.current = null;
    void startCamera();
  };

  const skip = (reason: PhotoSkippedReason) => {
    stopCamera();
    jpegRef.current = null;
    setProblem(null);
    setChoice({ skippedReason: reason });
  };

  const skipReason: PhotoSkippedReason =
    phase === 'denied' ? 'camera_denied' : phase === 'none' ? 'no_camera' : 'declined';
  const showCanvas = phase === 'live' || phase === 'shot' || phase === 'uploading';
  const preparing = phase === 'shot' && jpegState === 'pending';
  const status =
    phase === 'starting'
      ? t('photo.starting')
      : phase === 'uploading'
        ? t('photo.uploading')
        : preparing
          ? t('photo.preparing')
          : phase === 'shot' && jpegState === 'ready'
            ? t('photo.shotTaken')
            : '';

  const title =
    phase === 'denied' ? 'photo.deniedTitle' : phase === 'none' ? 'photo.noneTitle' : 'photo.title';
  if (choice !== null) return <StartTest photo={choice} {...{ lobby, schedule, onStart, waits }} />;
  return (
    <section>
      <StepHeading key={title}>{t(title)}</StepHeading>
      <ErrorSummary message={problem === null ? null : t(`photo.problem.${problem}`)} />
      {phase === 'denied' || phase === 'none' ? (
        <p className={ui.text}>{phase === 'denied' ? t('photo.denied') : t('photo.none')}</p>
      ) : (
        <>
          <p className={ui.text}>{t('photo.intro')}</p>
          <p className={ui.text}>{t('photo.guide')}</p>
        </>
      )}
      <Status message={status} />
      {showCanvas ? (
        <div className={styles.frame}>
          <canvas
            ref={canvasRef}
            className={styles.canvas}
            role="img"
            aria-label={phase === 'live' ? t('photo.live') : t('photo.preview')}
          />
          <svg
            className={styles.oval}
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            focusable="false"
          >
            <ellipse cx="50" cy="50" rx="30" ry="42" />
          </svg>
        </div>
      ) : null}
      <div ref={buttons} className={ui.actions}>
        {phase === 'intro' || phase === 'starting' ? (
          <button
            type="button"
            className={ui.button}
            onClick={() => void startCamera()}
            disabled={phase === 'starting'}
          >
            {t('photo.start')}
          </button>
        ) : null}
        {phase === 'denied' || phase === 'none' ? (
          <button type="button" className={ui.button} onClick={() => void startCamera()}>
            {common('common.retry')}
          </button>
        ) : null}
        {phase === 'live' ? (
          <button type="button" className={ui.button} onClick={() => void take()}>
            {t('photo.take')}
          </button>
        ) : null}
        {phase === 'shot' || phase === 'uploading' ? (
          <>
            <button
              type="button"
              className={ui.button}
              onClick={() => void use()}
              disabled={phase === 'uploading' || jpegState !== 'ready'}
            >
              {t('photo.use')}
            </button>
            <button
              type="button"
              className={ui.secondary}
              onClick={retake}
              disabled={phase === 'uploading' || preparing}
            >
              {t('photo.retake')}
            </button>
          </>
        ) : null}
        <button
          type="button"
          className={ui.secondary}
          onClick={() => skip(skipReason)}
          disabled={phase === 'uploading'}
        >
          {t('photo.skip')}
        </button>
      </div>
    </section>
  );
}

/** The end of the step: the timer starts with this button, not with the photo. */
function StartTest({
  photo,
  lobby,
  schedule,
  onStart,
  waits,
}: { photo: PhotoChoice } & Pick<Props, 'lobby' | 'schedule' | 'onStart' | 'waits'>) {
  const t = useCopy(lobbyCopy);
  const common = useCopy(commonCopy);
  const problemText = useProblemText();
  const { language } = useLanguage();
  const [busy, run] = useBusy();
  const [problem, setProblem] = useState<Problem | null>(null);
  const startWindow = schedule === undefined ? null : startWindowText(schedule, language);
  const start = () =>
    run(async () => {
      setProblem(null);
      setProblem(await onStart(photo));
    });
  return (
    <section>
      <StepHeading>{t('start.title')}</StepHeading>
      <ErrorSummary message={problem === null ? null : problemText(problem)} />
      <p className={ui.text}>{t('sha256' in photo ? 'start.photoSaved' : 'start.noPhoto')}</p>
      {startWindow === null ? null : <p className={ui.text}>{startWindow}</p>}
      <ExtraTimeNote lobby={lobby} />
      <p className={ui.text}>{t('start.timer')}</p>
      <Status message={waits === true ? common('common.startWaits') : ''} />
      <div className={ui.actions}>
        <button type="button" className={ui.button} onClick={() => void start()} disabled={busy}>
          {t('start.button')}
        </button>
      </div>
    </section>
  );
}

export default PhotoStep;

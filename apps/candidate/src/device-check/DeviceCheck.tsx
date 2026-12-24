// The device check (specs/m3b-candidate-experience.md B-6, B-36, §3.2): browser, camera, microphone, connection, speed and typing.
// It never blocks: "Continue" is there from the first moment, and what was not looked at is `unknown`. Pictures and sound
// stay on this device (rule 8): the preview is shown and measured here, a recording lives in memory to be played back, and
// only the DeviceCheckSummary is handed on. Every track is off before that. It names no api, store or uploader (SEC-13).
import type { DeviceCheckSummary } from '@trace/shared/contracts/candidate';
import { DEVICE_TIER_POLICY_V1, type DeviceTier } from '@trace/shared/device-policy';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { commonCopy } from '../i18n/common';
import { useCopy } from '../i18n/language';
import type { DeviceUses } from '../media/accommodations';
import type { ConsentProof } from '../media/consent';
import { openCamera, stopStream } from '../media/permissions';
import { pageNow } from '../page-clock';
import { StepHeading, ui } from '../ui';
import { createMemorySink } from '../voice/memory-sink';
import { playSound, type Playback } from '../voice/playback';
import {
  startRecording,
  type Recording,
  type RecordingOptions,
  type RefusedWhy,
} from '../voice/recorder';
import { VoiceItem, type Withdrawal } from '../voice/VoiceItem';
import { deviceCheckCopy } from './copy';
import styles from './DeviceCheck.module.css';
import {
  browserFit,
  browserOf,
  inputMethodOf,
  isDark,
  isTouchDevice,
  probeNetwork,
  probeSpeed,
  type InputMethod,
  type NetworkSpeed,
} from './probes';

export interface DeviceCheckProps {
  /** Only what this test uses and this candidate did not switch off is looked at. */
  uses: DeviceUses;
  consent: ConsentProof;
  /** One round trip of 64 KiB each way, in ms; null when there was no result. It can take 30 s: the probe has its own limit. */
  netcheck(): Promise<number | null>;
  onDone(summary: DeviceCheckSummary): void;
  /** No practice answer is recorded behind the withdrawal dialog (M3B-REV-3). */
  withdrawal?: Withdrawal;
  onGoOn?: (() => void) | undefined;
}

type Camera = 'waiting' | 'checking' | 'on' | 'off' | 'denied' | 'missing';
type Microphone = 'waiting' | 'opening' | 'recording' | 'heard' | 'quiet' | RefusedWhy;

type StartRecording = (
  options: Pick<RecordingOptions, 'sink' | 'limit' | 'onPhase'>,
) => Recording | null;

const MICROPHONE_MS = 5_000;
const PRACTICE = { prepSeconds: 10, maxAnswerSeconds: 30 } as const;
const LOOK_EVERY_MS = 1_000;

/** Whether a camera or a microphone could be used here: null until somebody tried. */
const available = (state: Camera | Microphone): boolean | null => {
  if (state === 'on' || state === 'off' || state === 'heard' || state === 'quiet') return true;
  if (state === 'recording') return true;
  return state === 'waiting' || state === 'checking' || state === 'opening' ? null : false;
};

export default function DeviceCheck({
  uses,
  consent,
  netcheck,
  onDone,
  withdrawal = 'none',
  onGoOn,
}: DeviceCheckProps) {
  const t = useCopy(deviceCheckCopy);
  const common = useCopy(commonCopy);
  const [browser] = useState(() => browserOf(navigator.userAgent));
  const [started, setStarted] = useState(false);
  const [camera, setCamera] = useState<Camera>('waiting');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [microphone, setMicrophone] = useState<Microphone>('waiting');
  const [sound, setSound] = useState<Blob | null>(null);
  const [network, setNetwork] = useState<NetworkSpeed | 'waiting' | 'checking'>('waiting');
  const [tier, setTier] = useState<DeviceTier | null>(null);
  const [inputMethod, setInputMethod] = useState<InputMethod>('unknown');
  const [practising, setPractising] = useState(false);
  /** From "Start" until the sound check begins: the camera's prompt may be open meanwhile. */
  const [soundCheckDue, setSoundCheckDue] = useState(false);

  const withdrawalNow = useRef(withdrawal);
  useEffect(() => {
    withdrawalNow.current = withdrawal;
  }, [withdrawal]);
  const alive = useRef(true);
  const results = useRef<HTMLDivElement>(null);
  // The pressed button leaves with the start: whoever used a key goes on from the results.
  useEffect(() => {
    if (started && document.activeElement === document.body) results.current?.focus();
  }, [started]);
  const cameraStream = useRef<MediaStream | null>(null);
  /** Every recording that runs or waits for the browser's prompt, of the sound check and of the practice answer. */
  const recordings = useRef(new Set<Recording>());

  const cameraOff = () => {
    stopStream(cameraStream.current);
    cameraStream.current = null;
  };
  /** The page is left, or handed on: nothing stays open, and a prompt that is answered later opens nothing. */
  const allOff = useCallback(() => {
    alive.current = false;
    stopStream(cameraStream.current);
    cameraStream.current = null;
    for (const recording of recordings.current) recording.drop();
    recordings.current.clear();
  }, []);
  useEffect(() => {
    alive.current = true;
    return allOff;
  }, [allOff]);

  useEffect(() => probeSpeed(setTier), []);

  /** The only way to a recording here. Null once the page is left or handed on. */
  const record: StartRecording = (options) => {
    if (!alive.current) return null;
    const recording: Recording = startRecording({
      ...{ consent, take: { item: 1, attempt: 1 }, prepUsedMs: () => 0, ...options },
      onPhase(phase) {
        if (phase.kind === 'ended' || phase.kind === 'refused' || phase.kind === 'dropped')
          recordings.current.delete(recording);
        options.onPhase(phase);
      },
    });
    recordings.current.add(recording);
    return recording;
  };

  const checkCamera = async (): Promise<void> => {
    if (!uses.camera) return;
    cameraOff();
    setStream(null);
    setCamera('checking');
    const res = await openCamera(consent);
    if (!alive.current || cameraStream.current !== null) {
      if (res.ok) stopStream(res.stream);
      return;
    }
    if (!res.ok) return setCamera(res.reason);
    cameraStream.current = res.stream;
    setStream(res.stream);
    setCamera('on');
  };
  /** Five seconds, into the memory of this page. */
  const checkMicrophone = (): void => {
    if (!uses.microphone) return;
    setSound(null);
    setMicrophone('opening');
    const sink = createMemorySink();
    let heard = false;
    record({
      sink: {
        ...sink,
        finish: async ({ ttfsMs }) => {
          heard = ttfsMs !== null;
        },
      },
      limit: () => ({ ms: MICROPHONE_MS, by: 'max' }),
      onPhase(phase) {
        if (!alive.current) return;
        if (phase.kind === 'recording') setMicrophone('recording');
        else if (phase.kind === 'refused') setMicrophone(phase.why);
        else if (phase.kind === 'ended') {
          setSound(sink.sound());
          setMicrophone(heard ? 'heard' : 'quiet');
        }
      },
    });
  };
  const checkNetwork = async (): Promise<void> => {
    setNetwork('checking');
    const speed = await probeNetwork(netcheck);
    if (alive.current) setNetwork(speed);
  };
  /**
   * One press for everything. The camera's prompt comes before the microphone's; the connection is measured meanwhile. A
   * practice answer keeps the microphone: it can be checked afterwards.
   */
  const start = async () => {
    const checksSound = !practising;
    setStarted(true);
    setSoundCheckDue(checksSound);
    void checkNetwork();
    await checkCamera();
    if (!alive.current || !checksSound) return;
    setSoundCheckDue(false);
    // The dialog opened while the camera's prompt was there: no microphone by itself behind it. "Check again" is there afterwards.
    if (withdrawalNow.current === 'none') checkMicrophone();
  };

  const done = () => {
    allOff();
    onDone({
      policyId: DEVICE_TIER_POLICY_V1.id,
      tier: tier ?? 'unknown',
      inputMethod,
      browser,
      cameraAvailable: available(camera),
      micAvailable: available(microphone),
      network: network === 'waiting' || network === 'checking' ? 'unknown' : network,
    });
  };

  const soundCheckRuns = soundCheckDue || microphone === 'opening' || microphone === 'recording';

  return (
    <section>
      <StepHeading>{t('device.title')}</StepHeading>
      <p className={ui.text}>{t('device.intro')}</p>
      <p className={ui.text}>{t('device.about')}</p>
      {started ? null : (
        <button type="button" className={ui.secondary} onClick={() => void start()}>
          {t('device.start')}
        </button>
      )}

      <div ref={results} role="group" aria-label={t('device.results')} tabIndex={-1}>
        <Probe title={t('device.browser')} result={t(`device.browser.${browserFit(browser)}`)} />

        {uses.camera ? (
          <Probe
            title={t('device.camera')}
            result={t(
              camera === 'waiting' || camera === 'checking'
                ? `device.${camera}`
                : `device.camera.${camera}`,
            )}
          >
            {stream === null ? null : <Preview stream={stream} />}
            <div className={ui.actions}>
              {camera === 'on' ? (
                <button
                  type="button"
                  className={ui.secondary}
                  onClick={() => {
                    cameraOff();
                    setStream(null);
                    setCamera('off');
                  }}
                >
                  {t('device.camera.turnOff')}
                </button>
              ) : started && camera !== 'checking' ? (
                <Again onClick={() => void checkCamera()} />
              ) : null}
            </div>
          </Probe>
        ) : null}

        {uses.microphone ? (
          <Probe
            title={t('device.microphone')}
            result={t(
              microphone === 'waiting' ? 'device.waiting' : `device.microphone.${microphone}`,
            )}
          >
            {sound === null ? null : <Play sound={sound} />}
            {started && !soundCheckRuns && !practising ? (
              <div className={ui.actions}>
                <Again onClick={checkMicrophone} />
              </div>
            ) : null}
            {uses.voice ? (
              <PracticeAnswer
                record={record}
                open={practising}
                disabled={soundCheckRuns}
                withdrawal={withdrawal}
                onGoOn={onGoOn}
                onOpen={setPractising}
              />
            ) : null}
          </Probe>
        ) : null}

        <Probe
          title={t('device.network')}
          result={t(
            network === 'waiting' || network === 'checking'
              ? `device.${network}`
              : `device.network.${network}`,
          )}
        >
          {started && network !== 'checking' ? (
            <div className={ui.actions}>
              <Again onClick={() => void checkNetwork()} />
            </div>
          ) : null}
        </Probe>

        <Probe
          title={t('device.speed')}
          result={tier === null ? t('device.checking') : t(`device.speed.${tier}`)}
        />

        <Probe
          title={t('device.typing')}
          result={inputMethod === 'unknown' ? '' : t('device.typing.works')}
        >
          <Typing onMethod={setInputMethod} />
        </Probe>
      </div>

      <p className={ui.text}>{t('device.summary')}</p>
      <div className={ui.actions}>
        <button type="button" className={ui.button} onClick={done}>
          {common('common.continue')}
        </button>
      </div>
    </section>
  );
}

function Again({ onClick }: { onClick(): void }) {
  const t = useCopy(deviceCheckCopy);
  return (
    <button type="button" className={ui.secondary} onClick={onClick}>
      {t('device.again')}
    </button>
  );
}

/** One thing that was looked at, with its result in words. */
function Probe({
  title,
  result,
  children,
}: {
  title: string;
  result: string;
  children?: ReactNode;
}) {
  return (
    <div className={styles.probe}>
      <h2 className={styles.title}>{title}</h2>
      <p role="status" className={ui.text}>
        {result}
      </p>
      {children}
    </div>
  );
}

/** The picture on this screen, and whether it is dark. No frame is kept. */
function Preview({ stream }: { stream: MediaStream }) {
  const t = useCopy(deviceCheckCopy);
  const video = useRef<HTMLVideoElement>(null);
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const el = video.current;
    if (el === null) return;
    el.srcObject = stream;
    void el.play().catch(() => undefined);
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 24;
    const look = setInterval(() => {
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (context === null || el.videoWidth === 0) return;
      context.drawImage(el, 0, 0, canvas.width, canvas.height);
      setDark(isDark(context.getImageData(0, 0, canvas.width, canvas.height).data));
      context.clearRect(0, 0, canvas.width, canvas.height);
    }, LOOK_EVERY_MS);
    return () => {
      clearInterval(look);
      el.srcObject = null;
    };
  }, [stream]);
  return (
    <>
      <video
        ref={video}
        className={styles.preview}
        muted
        playsInline
        aria-label={t('device.preview')}
      />
      <p role="status" className={ui.muted}>
        {dark ? t('device.camera.dark') : ''}
      </p>
    </>
  );
}

function Play({ sound }: { sound: Blob }) {
  const t = useCopy(deviceCheckCopy);
  const [state, setState] = useState<'still' | 'playing' | 'none'>('still');
  const playback = useRef<Playback | null>(null);
  useEffect(() => () => playback.current?.stop(), []);
  if (state === 'none') return <p className={ui.muted}>{t('device.play.none')}</p>;
  return (
    <div className={ui.actions}>
      <button
        type="button"
        className={ui.secondary}
        onClick={() => {
          if (state === 'playing') {
            playback.current?.stop();
            return setState('still');
          }
          setState('playing');
          playback.current = playSound(sound, (played) => setState(played ? 'still' : 'none'));
        }}
      >
        {t(state === 'playing' ? 'device.play.stop' : 'device.play')}
      </button>
    </div>
  );
}

/** A spoken answer as in the test, recorded and played back on this device only (B-2, Q36). */
function PracticeAnswer({
  record,
  open,
  disabled,
  withdrawal,
  onGoOn,
  onOpen,
}: {
  record: StartRecording;
  open: boolean;
  disabled: boolean;
  withdrawal: Withdrawal;
  onGoOn: (() => void) | undefined;
  onOpen(open: boolean): void;
}) {
  const t = useCopy(deviceCheckCopy);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** The question had the keyboard focus when it closed. */
  const hadFocus = useRef(false);
  useEffect(() => {
    if (!open && hadFocus.current) button.current?.focus();
    hadFocus.current = false;
  }, [open]);
  const [sound, setSound] = useState<Blob | null>(null);
  const [servedAtMs, setServedAtMs] = useState(0);
  return (
    <>
      <p className={ui.text}>{t('device.voice.about')}</p>
      {open ? (
        <div ref={box}>
          <p className={ui.label}>{t('device.voice.question')}</p>
          <VoiceItem
            {...PRACTICE}
            servedAtMs={servedAtMs}
            offsetMs={0}
            record={(onPhase) => {
              const sink = createMemorySink();
              return record({
                sink,
                limit: () => ({ ms: PRACTICE.maxAnswerSeconds * 1_000, by: 'max' }),
                onPhase(phase) {
                  onPhase(phase);
                  if (phase.kind !== 'ended') return;
                  hadFocus.current = box.current?.contains(document.activeElement) === true;
                  setSound(sink.sound());
                  onOpen(false);
                },
              });
            }}
            status={{ kind: 'fresh' }}
            onSkip={null}
            disabled={false}
            withdrawal={withdrawal}
            onGoOn={onGoOn}
          />
        </div>
      ) : (
        <>
          {sound === null ? null : (
            <>
              <p role="status" className={ui.text}>
                {t('device.voice.done')}
              </p>
              <Play sound={sound} />
            </>
          )}
          <button
            ref={button}
            type="button"
            className={ui.secondary}
            disabled={disabled}
            onClick={() => {
              setSound(null);
              setServedAtMs(pageNow());
              onOpen(true);
            }}
          >
            {t('device.voice.try')}
          </button>
        </>
      )}
    </>
  );
}

/** Only the way of typing is told. What is typed stays in the field and is read by nothing. */
function Typing({ onMethod }: { onMethod(method: InputMethod): void }) {
  const t = useCopy(deviceCheckCopy);
  return (
    <div className={ui.field}>
      <label htmlFor="device-typing" className={ui.label}>
        {t('device.typing.label')}
      </label>
      <input
        id="device-typing"
        type="text"
        className={ui.input}
        autoComplete="off"
        spellCheck={false}
        maxLength={40}
        aria-describedby="device-typing-about"
        onKeyDown={(e) => {
          if (e.key !== 'Tab' && !e.nativeEvent.isComposing)
            onMethod(inputMethodOf('key', isTouchDevice()));
        }}
        onCompositionStart={() => onMethod(inputMethodOf('composition', isTouchDevice()))}
      />
      <span id="device-typing-about" className={ui.muted}>
        {t('device.typing.about')}
      </span>
    </div>
  );
}

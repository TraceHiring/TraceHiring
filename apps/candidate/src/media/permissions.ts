// The one gate to the camera and the microphone (specs/m3b-candidate-experience.md B-22; rule 8, Q36): the only module that may
// name `navigator.mediaDevices` or `navigator.permissions`, pinned by candidate-guards.test.ts. Every function takes a
// ConsentProof (media/consent.ts). After a withdrawal or the end of the test every track stops, and a prompt that was still
// open ends in nothing. A camera that an accommodation switched off opens for nobody (E12).
import {
  isCameraOff,
  isProof,
  onCameraSwitchedOff,
  onConsentDropped,
  type ConsentProof,
} from './consent';

/** Every stream that is on. A withdrawal turns them all off. */
const open = new Set<MediaStream>();

export type MediaFailure = 'denied' | 'missing';
export type MediaResult = { ok: true; stream: MediaStream } | { ok: false; reason: MediaFailure };

/** Stops every track of a stream (idempotent). */
export const stopStream = (stream: MediaStream | null): void => {
  if (stream === null) return;
  open.delete(stream);
  if (over) return;
  for (const track of stream.getTracks()) track.stop();
};

let over = false;
onConsentDropped(() => {
  over = true;
});
onCameraSwitchedOff(() => {
  for (const stream of open) if (stream.getVideoTracks().length > 0) stopStream(stream);
});

const request = async (
  proof: ConsentProof,
  constraints:
    { video: MediaTrackConstraints; audio: false } | { audio: MediaTrackConstraints; video: false },
): Promise<MediaResult> => {
  const allowed = () => isProof(proof) && !(constraints.audio === false && isCameraOff());
  if (!allowed()) return { ok: false, reason: 'denied' };
  const devices = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  if (devices === undefined || typeof devices.getUserMedia !== 'function') {
    return { ok: false, reason: 'missing' };
  }
  let stream: MediaStream;
  try {
    stream = await devices.getUserMedia(constraints);
  } catch (err) {
    const name = typeof err === 'object' && err !== null && 'name' in err ? String(err.name) : '';
    const denied = name === 'NotAllowedError' || name === 'SecurityError';
    return { ok: false, reason: denied ? 'denied' : 'missing' };
  }
  // The candidate withdrew, the test ended or the camera was switched off while the browser's prompt was open.
  if (!allowed()) {
    stopStream(stream);
    return { ok: false, reason: 'denied' };
  }
  // Only the kind that was asked for, whatever the browser gave.
  for (const track of constraints.audio === false
    ? stream.getAudioTracks()
    : stream.getVideoTracks()) {
    track.stop();
    stream.removeTrack(track);
  }
  open.add(stream);
  return { ok: true, stream };
};

/** The front camera at about 640x480, without sound. */
export const openCamera = (proof: ConsentProof): Promise<MediaResult> =>
  request(proof, {
    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false,
  });

/** One channel of the microphone, without a picture. Open only while an answer or a sound check is being recorded. */
export const openMicrophone = (proof: ConsentProof): Promise<MediaResult> =>
  request(proof, { audio: { channelCount: 1 }, video: false });

/** Whether the browser would ask. Never prompts; `unknown` where the browser cannot say. */
export const permissionState = async (
  proof: ConsentProof,
  device: 'camera' | 'microphone',
): Promise<PermissionState | 'unknown'> => {
  if (!isProof(proof) || typeof navigator === 'undefined') return 'unknown';
  try {
    return (await navigator.permissions.query({ name: device })).state;
  } catch {
    return 'unknown';
  }
};

/** Whether a camera and a microphone exist: two booleans, never an id or a label (B-36). Null: the browser cannot say. */
export const devicesPresent = async (
  proof: ConsentProof,
): Promise<{ camera: boolean; microphone: boolean } | null> => {
  if (!isProof(proof) || typeof navigator === 'undefined') return null;
  try {
    const kinds = (await navigator.mediaDevices.enumerateDevices()).map((d) => d.kind);
    return { camera: kinds.includes('videoinput'), microphone: kinds.includes('audioinput') };
  } catch {
    return null;
  }
};

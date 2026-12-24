// The photo step's camera (specs/d1-demo-slice.md §4.5, §4.7; rule 8). The device itself is behind media/permissions.ts, which
// asks for a proof of the recorded consent (M3b B-22). Video only: the microphone is never asked for here. Every track is
// stopped as soon as the shot is taken, when the step is left and when it unmounts (stopStream).
import type { ConsentProof } from '../media/consent';
import { openCamera as open } from '../media/permissions';

export { stopStream } from '../media/permissions';

export type CameraFailure = 'camera_denied' | 'no_camera';

export type CameraResult = { ok: true; stream: MediaStream } | { ok: false; reason: CameraFailure };

export const openCamera = async (consent: ConsentProof): Promise<CameraResult> => {
  const res = await open(consent);
  if (res.ok) return res;
  return { ok: false, reason: res.reason === 'denied' ? 'camera_denied' : 'no_camera' };
};

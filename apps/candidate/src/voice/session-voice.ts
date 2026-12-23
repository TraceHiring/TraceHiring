// The recordings of one session on this device. Built by stream D7 (voice/types.ts); until then no test has a voice question
// that this app can answer, so nothing waits here.
import type { OpenVoice } from './types';

export const openVoice: OpenVoice = async ({ sessionId }) => ({
  sessionId,
  upload: () => ({ kind: 'none' }),
  onUpload: () => () => undefined,
  wipe: async () => undefined,
  close: () => undefined,
});

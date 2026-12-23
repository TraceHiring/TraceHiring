// Deletes recordings this device has no more use for (specs/m3b-candidate-experience.md B-14, B-21, §3.6). It is loaded on every
// visit, so it stays small and pulls in no recorder and no uploader.
import { AHEAD_MS, STALE_AFTER_MS } from '../buffer/stale';
import { createVoiceStore } from './store';

/** What was never delivered goes after 6 h: no token and no window can take it any more. */
export const deleteStaleVoice = async (): Promise<void> => {
  const store = createVoiceStore();
  await store.sweep(STALE_AFTER_MS, AHEAD_MS);
  store.close();
};

/** The recordings of one session, whether or not they are open here: its candidate withdrew (§3.6). */
export const deleteVoiceOf = async (sessionId: string): Promise<void> => {
  const store = createVoiceStore();
  await store.wipe(sessionId);
  store.close();
};

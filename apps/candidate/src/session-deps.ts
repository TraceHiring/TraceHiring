// The one place where the screens get the encrypted buffer, recovery (specs/m3a-session-authority.md A-12, A-13, §7) and,
// lazily, the recordings (specs/m3b-candidate-experience.md B-21):
// the app runs with SESSION_DEPS, the tests may pass fakes.
import { recover } from './buffer/recover';
import { deleteStaleStores, openBuffer } from './buffer/session-buffer';
import type { DeleteStaleStores, OpenBuffer, Recover } from './buffer/types';
import type { OpenVoice } from './voice/types';

export interface SessionDeps {
  openBuffer: OpenBuffer;
  deleteStaleStores: DeleteStaleStores;
  recover: Recover;
  openVoice: OpenVoice;
  /** Deletes a session's recordings without opening them. */
  deleteVoice(sessionId: string): Promise<void>;
}

const openVoice: OpenVoice = async (deps) =>
  (await import('./voice/session-voice')).openVoice(deps);

/** What was never delivered goes after 6 h (buffer/stale.ts): the events, and the recordings (B-14). */
const deleteAllStale: DeleteStaleStores = async () => {
  await deleteStaleStores();
  try {
    await (await import('./voice/purge')).deleteStaleVoice();
  } catch {
    // The code could not be loaded: the next visit does it.
  }
};

export const SESSION_DEPS: SessionDeps = {
  openBuffer,
  deleteStaleStores: deleteAllStale,
  recover,
  openVoice,
  deleteVoice: async (sessionId) => (await import('./voice/purge')).deleteVoiceOf(sessionId),
};

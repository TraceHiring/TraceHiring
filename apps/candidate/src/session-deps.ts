// The one place where the screens get the encrypted buffer, recovery (specs/m3a-session-authority.md A-12, A-13, §7) and,
// lazily, the recordings (specs/m3b-candidate-experience.md B-21):
// the app runs with SESSION_DEPS, the tests may pass fakes.
import { recover } from './buffer/recover';
import { deleteStaleStores, openBuffer } from './buffer/session-buffer';
import type { DeleteStaleStores, OpenBuffer, Recover } from './buffer/types';
import { createParts, type Parts } from './parts';
import type { OpenVoice } from './voice/types';

export interface SessionDeps {
  /** The code that comes on its own. */
  parts: Parts;
  openBuffer: OpenBuffer;
  deleteStaleStores: DeleteStaleStores;
  recover: Recover;
  openVoice: OpenVoice;
  /** Deletes a session's recordings without opening them. */
  deleteVoice(sessionId: string): Promise<void>;
}

const depsWith = (parts: Parts): SessionDeps => ({
  parts,
  openBuffer,
  /** What was never delivered goes after 6 h (buffer/stale.ts): the events, and the recordings (B-14). */
  async deleteStaleStores(own) {
    await deleteStaleStores(own);
    try {
      await (await parts.purge.load()).deleteStaleVoice(own);
    } catch {
      // The code could not be loaded: the next visit does it.
    }
  },
  recover,
  openVoice: async (deps) => (await parts['session-voice'].load()).openVoice(deps),
  deleteVoice: async (sessionId) => (await parts.purge.load()).deleteVoiceOf(sessionId),
});

export const SESSION_DEPS: SessionDeps = depsWith(createParts());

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
}

const openVoice: OpenVoice = async (deps) =>
  (await import('./voice/session-voice')).openVoice(deps);

export const SESSION_DEPS: SessionDeps = { openBuffer, deleteStaleStores, recover, openVoice };

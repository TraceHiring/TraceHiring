// The one place where the screens get the encrypted buffer and recovery (specs/m3a-session-authority.md A-12, A-13, §7):
// the app runs with SESSION_DEPS, the tests may pass fakes.
import { recover } from './buffer/recover';
import { deleteStaleStores, openBuffer } from './buffer/session-buffer';
import type { DeleteStaleStores, OpenBuffer, Recover, Recovered } from './buffer/types';

export interface SessionDeps {
  openBuffer: OpenBuffer;
  deleteStaleStores: DeleteStaleStores;
  recover: Recover;
}

export const SESSION_DEPS: SessionDeps = { openBuffer, deleteStaleStores, recover };

/** How many answer edits of this device recovery could not deliver (W2-16). */
export const refusedOf = (out: Recovered): number => (out.kind === 'end' ? 0 : out.refused);

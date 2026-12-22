// The one place where the screens get the encrypted buffer and recovery (specs/m3a-session-authority.md A-12, A-13, §7):
// the app runs with SESSION_DEPS, the tests pass fakes.
//
// PLACEHOLDER (M3a C4b): until `m3a/c4-buffer` is merged, the defaults below store nothing (the screen says "Keep this
// page open") and recovery only attaches. Replace both with `buffer/session-buffer.ts` and `buffer/recover.ts`.
import { isSuspendedView } from './api';
import { attachTimed, attachWaitMs } from './attach';
import type { DeleteStaleStores, OpenBuffer, Recover, Recovered } from './buffer/types';

/**
 * How many answer edits of this device recovery could not deliver (W2-16). `Recovered` says it for `suspended` and
 * `receipt` too from m3a/c4-buffer on; until that is merged, nothing said counts as none.
 */
export const refusedOf = (out: Recovered): number => (out as { refused?: number }).refused ?? 0;

export interface SessionDeps {
  openBuffer: OpenBuffer;
  deleteStaleStores: DeleteStaleStores;
  recover: Recover;
}

const storesNothing: OpenBuffer = ({ sessionId }) => ({
  sessionId,
  status: () => 'off',
  onStatus: () => () => undefined,
  useKey: () => undefined,
  sync: () => Promise.resolve(),
  stored: () => Promise.resolve([]),
  dropStream: () => Promise.resolve(),
  wipe: () => Promise.resolve(),
  close: () => undefined,
});

const onlyAttaches: Recover = async ({ api, sessionToken, attached, mayRun }) => {
  const gone: Recovered = { kind: 'end', why: 'network' };
  let got = attached;
  for (let failures = 0; got === null; failures += 1) {
    if (!mayRun()) return gone;
    const res = await attachTimed(api, sessionToken);
    if (res.ok) got = res.value;
    else if (res.code === 'superseded') return { kind: 'end', why: 'superseded' };
    else if (res.code === 'network' || res.status === 503 || res.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, attachWaitMs(res, failures)));
    } else return { kind: 'end', why: res.code === 'unexpected' ? 'network' : 'invalid' };
  }
  const { answer, offsetMs, sentAtMono } = got;
  const { view } = answer;
  if (isSuspendedView(view)) return { kind: 'suspended', view, refused: 0 };
  if (view.receipt !== undefined) return { kind: 'receipt', receipt: view.receipt, refused: 0 };
  return { kind: 'live', view, offsetMs, sentAtMono, refused: 0 };
};

export const SESSION_DEPS: SessionDeps = {
  openBuffer: storesNothing,
  deleteStaleStores: () => Promise.resolve(),
  recover: onlyAttaches,
};

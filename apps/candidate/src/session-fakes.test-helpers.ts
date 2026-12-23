// Fakes for the seam of buffer/types.ts, for the screen tests: a device that keeps the events in memory (no
// encryption) and a small recovery in the order of W2-8 (attach, carry every older stream, attach again). The real
// modules have their own tests; the integration test runs the screens with them. Synthetic data only.
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { isSuspendedView, sessionOver, type ApiFailure, type SessionOver } from './api';
import { attachTimed, attachWaitMs } from './attach';
import type { BufferStatus, OpenBuffer, Recover, Recovered, StreamTail } from './buffer/types';
import { isEdit } from './buffer/seal';
import type { SessionDeps } from './session-deps';
import type { VoiceUpload } from './voice/types';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** One browser's storage: it outlives a page. `log` lists what the buffers did, in order. */
export const fakeDevice = () => {
  const stores = new Map<string, Map<string, readonly ClientEventV3[]>>();
  const log: string[] = [];
  const listeners = new Set<(status: BufferStatus) => void>();
  let status: BufferStatus = 'saving';
  const storeOf = (sessionId: string) => {
    const store = stores.get(sessionId) ?? new Map<string, readonly ClientEventV3[]>();
    stores.set(sessionId, store);
    return store;
  };
  const openBuffer: OpenBuffer = ({ sessionId }) => {
    let open = true;
    let hasKey = false;
    log.push('open');
    return {
      sessionId,
      status: () => status,
      onStatus(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      useKey(key) {
        hasKey = true;
        log.push(key === undefined ? 'key:own' : 'key:given');
      },
      async sync({ streamId, events }) {
        if (!open || status !== 'saving') return;
        if (events.length === 0) stores.get(sessionId)?.delete(streamId);
        else storeOf(sessionId).set(streamId, events);
      },
      async stored() {
        return [...(stores.get(sessionId) ?? new Map<string, readonly ClientEventV3[]>())].map(
          ([streamId, events]): StreamTail => ({ streamId, events }),
        );
      },
      async lockedEdits() {
        const events = [...(stores.get(sessionId)?.values() ?? [])].flat();
        return hasKey ? 0 : events.filter(isEdit).length;
      },
      async dropStream(streamId) {
        log.push(`drop:${streamId}`);
        stores.get(sessionId)?.delete(streamId);
      },
      async wipe() {
        open = false;
        log.push('wipe');
        stores.delete(sessionId);
      },
      close() {
        open = false;
        log.push('close');
      },
    };
  };
  /** What the recordings of this device say (M3b). */
  const upload = {
    now: { kind: 'none' } as VoiceUpload,
    listeners: new Set<(upload: VoiceUpload) => void>(),
    set(next: VoiceUpload) {
      upload.now = next;
      for (const listener of [...upload.listeners]) listener(next);
    },
  };
  return {
    stores,
    log,
    upload,
    openBuffer,
    setStatus(next: BufferStatus) {
      status = next;
      for (const listener of [...listeners]) listener(next);
    },
    /** Every stored event of a session, oldest stream first. */
    events: (sessionId: string) => [...(stores.get(sessionId)?.values() ?? [])].flat(),
  };
};
export type FakeDevice = ReturnType<typeof fakeDevice>;

const retried = (f: ApiFailure) => f.code === 'network' || f.status === 503 || f.status === 429;

/**
 * W2-8 against the seam: enough of it for the screens. As the real one it takes the page's own events once, after the
 * first attach is answered: what is raised later is not in them.
 */
export const fakeRecover: Recover = async (deps) => {
  const { api, sessionToken, mayRun } = deps;
  const end = (why: SessionOver | 'network'): Recovered => ({
    kind: 'end',
    why,
    refused: 0,
  });
  const endOf = (f: ApiFailure) => end(f.code === 'unexpected' ? 'network' : sessionOver(f.code));
  let memory: Map<string, readonly ClientEventV3[]> | undefined;
  const over = new Set<string>();
  let attached = deps.attached;
  let announced = false;
  let refused = 0;
  for (;;) {
    for (let failures = 0; attached === null; failures += 1) {
      if (!mayRun()) return end('network');
      const res = await attachTimed(api, sessionToken);
      if (res.ok) attached = res.value;
      else if (retried(res)) await sleep(attachWaitMs(res, failures));
      else return endOf(res);
    }
    const { answer, offsetMs, sentAtMono } = attached;
    const { view } = answer;
    if (!mayRun()) return end('network');
    const buffer = deps.buffer(view.sessionId);
    const suspended = isSuspendedView(view);
    if (!suspended && view.receipt !== undefined)
      return { kind: 'receipt', receipt: view.receipt, refused };
    buffer.useKey(answer.bufferKey);
    const tails = new Map(
      ((await buffer.stored()) ?? []).map((tail) => [tail.streamId, tail.events]),
    );
    const mine = (memory ??= new Map(deps.memory.map((tail) => [tail.streamId, tail.events])));
    for (const [streamId, events] of mine) tails.set(streamId, events);
    const active = suspended ? null : view.streamId;
    const todo = [...tails].filter(
      ([id, events]) => id !== active && !over.has(id) && events.length,
    );
    if (todo.length === 0) {
      return suspended
        ? { kind: 'suspended', view, refused }
        : { kind: 'live', view, offsetMs, sentAtMono, refused };
    }
    if (!announced) deps.onCarrying?.();
    announced = true;
    attached = null; // whatever happens below, the next round starts with a fresh view
    carrying: for (const [streamId, all] of todo) {
      let events = all;
      const keep = (next: readonly ClientEventV3[]) => {
        events = next;
        mine.set(streamId, next);
        return buffer.sync({ streamId, events: next });
      };
      for (let failures = 0; events.length > 0;) {
        if (!mayRun()) return end('network');
        const res = await api.events(sessionToken, {
          streamId: active ?? streamId,
          origin: { streamId },
          events: events.slice(0, 100),
        });
        if (res.ok) {
          failures = 0;
          const lost = res.value.refusedSeqs?.length ?? 0;
          refused += lost;
          deps.onLost?.(lost);
          await keep(events.filter((e) => e.seq > res.value.ackSeq));
        } else if (res.code === 'out_of_order') {
          const rest = events.filter((e) => e.seq > (res.ackSeq ?? 0));
          await keep(rest[0]?.seq === (res.ackSeq ?? 0) + 1 ? rest : []);
        } else if (res.code === 'suspended' && !suspended) break carrying;
        else if (res.code === 'stream_closed' && res.streamId !== streamId) break carrying;
        else if (retried(res)) await sleep(attachWaitMs(res, failures++));
        else if (['suspended', 'stream_closed', 'bad_request', 'too_large'].includes(res.code)) {
          await keep([]);
        } else if (res.code === 'closed') break carrying;
        else return endOf(res);
      }
      over.add(streamId);
      await buffer.dropStream(streamId);
    }
  }
};

export const fakeDeps = (device: FakeDevice = fakeDevice()): SessionDeps => ({
  openBuffer: device.openBuffer,
  deleteStaleStores: async () => {
    device.log.push('stale');
  },
  recover: fakeRecover,
  deleteVoice: async (sessionId) => {
    device.log.push(`voice:delete:${sessionId}`);
  },
  openVoice: async ({ sessionId, sessionToken }) => {
    device.log.push(`voice:open:${sessionToken}`);
    return {
      sessionId,
      upload: () => device.upload.now,
      onUpload(listener) {
        device.upload.listeners.add(listener);
        return () => device.upload.listeners.delete(listener);
      },
      async wipe() {
        device.log.push('voice:wipe');
      },
      close() {
        device.log.push('voice:close');
      },
    };
  },
});

/** The props of the test screen that a test of something else does not look at (M3b). */
export const testDefaults = () => ({
  consent: null,
  helpOpen: false,
  voices: {
    open: async () => null,
    upload: () => ({ kind: 'none' }) as const,
    subscribe: () => () => undefined,
    wipe: async () => undefined,
    close: () => undefined,
  },
});

// @vitest-environment happy-dom
// A section transition that recovery overtakes (specs/m3a-session-authority.md W2-8, W2-11): from `cancel` on it hands
// over nothing (recovery carries those events itself, so they would arrive twice), attaches nothing, and leaves the
// next stream alone; a new transition may start at once.
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred, mount, settle, type Mounted } from '../dom.test-helpers';
import { SESSION_TOKEN, STREAM_ID, viewAt } from '../fixtures.test-helpers';
import type { Held, Outbox } from './outbox';
import { useSectionTransition } from './useSectionTransition';

let app: Mounted | undefined;
afterEach(async () => {
  await app?.unmount();
  app = undefined;
});

const HELD: Held[] = [{ kind: 'section.finish', sectionId: STREAM_ID, raisedAt: 1 }];

/** The hook in a component, with its functions handed out after each render. */
const setup = async () => {
  const handOver = deferred<Held[]>();
  const outbox = {
    streamId: STREAM_ID,
    flush: async () => true,
    pending: () => 0,
    handOver: () => handOver.promise,
  } as unknown as Outbox;
  const attach = vi.fn(async () => ({ ok: true, value: { view: viewAt(Date.now()) } }) as const);
  const calls = { attached: vi.fn(), hold: vi.fn(), lost: vi.fn(), end: vi.fn() };
  const out: { hook?: ReturnType<typeof useSectionTransition> } = {};
  const report = (hook: ReturnType<typeof useSectionTransition>) => {
    out.hook = hook;
  };
  function Probe() {
    const outboxRef = useRef<Outbox | null>(outbox);
    const hook = useSectionTransition({
      api: { attach },
      sessionToken: SESSION_TOKEN,
      outboxRef,
      mayRun: () => true,
      ...calls,
    });
    report(hook);
    return <p>{hook.moving ? 'moving' : 'still'}</p>;
  }
  app = await mount(<Probe />);
  const hook = () => {
    if (out.hook === undefined) throw new Error('not rendered');
    return out.hook;
  };
  return { handOver, attach, calls, hook, text: () => app?.container.textContent };
};

describe('useSectionTransition', () => {
  it('hands over, attaches and gives the answer', async () => {
    const t = await setup();
    void t.hook().transition();
    await settle();
    expect(t.text()).toBe('moving');
    t.handOver.resolve(HELD);
    await settle();
    expect(t.calls.hold).toHaveBeenCalledWith(HELD, STREAM_ID);
    expect(t.calls.attached).toHaveBeenCalledTimes(1);
    expect(t.text()).toBe('still');
  });

  it('cancelled during the hand-over it holds nothing and attaches nothing', async () => {
    const t = await setup();
    void t.hook().transition();
    await settle();
    t.hook().cancel();
    await settle();
    expect(t.text()).toBe('still');
    t.handOver.resolve(HELD);
    await settle();
    expect(t.calls.hold).not.toHaveBeenCalled();
    expect(t.attach).not.toHaveBeenCalled();
    // The next one is not blocked by the cancelled one.
    void t.hook().transition();
    await settle();
    expect(t.attach).toHaveBeenCalledTimes(1);
  });
});

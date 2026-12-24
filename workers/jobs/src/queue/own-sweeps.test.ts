// What a result side sweeps by itself, into its own queue (specs/m4-capture-integrity.md §12.2; `SweepSource` with replay 'own'), and
// the consumers of the two side queues. No side has such a sweep before its milestone builds one.
import type { SideRegistration } from '@trace/shared/stage-registry';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BINDING_UNAVAILABLE, createQueueHandlers } from './handlers.js';
import { notImplementedStages } from './consumer.js';
import { DEFAULT_SWEEP_LIMIT } from './sweep.js';
import { ORG_ID, RULESET_ID, SESSION_ID, fakeBatch, fakeMessage } from './test-fixtures.js';

const more = vi.hoisted(() => ({ quality: [] as unknown[], integrity: [] as unknown[] }));
vi.mock('./registry.js', async (original) => {
  const real = await original<typeof import('./registry.js')>();
  const withMore = <M>(side: { registration: SideRegistration<M> }, extra: unknown[]) => ({
    ...side,
    registration: {
      ...side.registration,
      sweep: [...side.registration.sweep, ...(extra as SideRegistration<M>['sweep'])],
    },
  });
  return {
    ...real,
    registryFor: (...args: Parameters<typeof real.registryFor>) => {
      const { quality, integrity } = real.registryFor(...args);
      return {
        quality: withMore(quality, more.quality),
        integrity: withMore(integrity, more.integrity),
      };
    },
  };
});
const { ownSweepsFor, sideConsumerFor } = await import('./wiring.js');

const env = { VERSION: 'dev', TRACE_ENV: 'dev' } as unknown as Env;
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const own = (run: (limit: number) => Promise<void>) => ({ replay: 'own', run });
beforeEach(() => {
  more.quality.length = more.integrity.length = 0;
});

describe('ownSweepsFor', () => {
  it('does nothing while no side has one: the lists that are replayed are not read here', async () => {
    const open = () => Promise.reject(new Error('no database is opened'));
    await expect(ownSweepsFor(env, open)).resolves.toBeUndefined();
  });

  it('runs every one with the limit of a sweep, also after one failed, then throws the first failure', async () => {
    const ran: unknown[] = [];
    more.quality.push(
      own((limit) => {
        ran.push(['quality', limit]);
        return Promise.reject(new Error('quality_sweep_down'));
      }),
    );
    more.integrity.push(own((limit) => Promise.resolve(void ran.push(['integrity', limit]))));
    await expect(ownSweepsFor(env)).rejects.toThrow('quality_sweep_down');
    expect(ran).toEqual([
      ['quality', DEFAULT_SWEEP_LIMIT],
      ['integrity', DEFAULT_SWEEP_LIMIT],
    ]);
  });

  it('the cron runs it beside its other tasks, and one that fails does not stop them', async () => {
    const ran: string[] = [];
    const { scheduled } = createQueueHandlers({
      reporter: { capture() {} },
      stages: notImplementedStages,
      pendingStages: () => Promise.resolve([]),
      markSwept: () => Promise.resolve(),
      draftSweep: () => Promise.resolve(void ran.push('drafts')),
      ownSweeps: () => {
        ran.push('own');
        return Promise.reject(new Error('own_sweep_down'));
      },
    });
    const bound = { ...env, MIRROR_QUEUE: {}, EVIDENCE: {} } as unknown as Env;
    const tick = { cron: '* * * * *', scheduledTime: 0, noRetry() {} } as ScheduledController;
    await expect(scheduled(tick, bound, ctx)).rejects.toThrow('own_sweep_down');
    expect(ran.sort()).toEqual(['drafts', 'own']);
  });
});

describe('sideConsumerFor', () => {
  const ids = { v: 1, orgId: ORG_ID, sessionId: SESSION_ID, rulesetVersionId: RULESET_ID };
  const deliver = async (side: 'quality' | 'integrity', body: unknown) => {
    const names: string[] = [];
    const quiet = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const m = fakeMessage(body);
    const consume = sideConsumerFor(side, { capture: (e) => names.push(e.name) });
    await consume(fakeBatch([m]), env, ctx);
    const lines = quiet.mock.calls.flat().join();
    quiet.mockRestore();
    return { acked: m.acked(), retried: m.retried(), names, lines };
  };

  it('each queue has the messages of its own side: one of the other is retried, never taken', async () => {
    const score = { ...ids, jobKind: 'scoring_fast' };
    const band = { ...ids, jobKind: 'integrity_band', cause: 'quality' };
    expect((await deliver('quality', band)).names).toEqual(['SideMessageInvalidError']);
    expect((await deliver('integrity', score)).names).toEqual(['SideMessageInvalidError']);
    const mine = await deliver('quality', score);
    expect([mine.acked, mine.retried]).toEqual([0, 1]);
    expect(mine.lines).toContain('quality_queue_not_built');
  });

  it('without the evidence binding a band is retried', async () => {
    const band = await deliver('integrity', { ...ids, jobKind: 'integrity_band', cause: 'sweep' });
    expect([band.acked, band.retried]).toEqual([0, 1]);
    expect(band.lines).toContain(BINDING_UNAVAILABLE);
  });
});

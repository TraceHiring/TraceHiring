// What a result side sweeps by itself, into its own queue (specs/m4-capture-integrity.md §12.2; `SweepSource` with replay 'own'), and
// the consumers of the two side queues. No side has such a sweep before its milestone builds one.
import type { SideRegistration } from '@trace/shared/stage-registry';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BINDING_UNAVAILABLE, createQueueHandlers } from './handlers.js';
import { notImplementedStages } from './consumer.js';
import { DEFAULT_SWEEP_LIMIT } from './sweep.js';
import type { SqlTx } from '@trace/shared/jobs';
import { inTx, mirrorHandlers } from '../mirror/fake-db.test-helpers.js';
import {
  PHOTO_KEY_V3,
  photoV3,
  progressV3,
  sessionWorldV3,
} from '../mirror/world-v3.test-helpers.js';
import type { OpenStage } from './stage-db.js';
import {
  ORG_ID,
  RULESET_ID,
  SESSION_ID,
  fakeBatch,
  fakeMessage,
  validMessage,
  validProgress,
} from './test-fixtures.js';

const INTEGRITY_BAND = { jobKind: 'integrity_band', cause: 'quality' };
const throwing = vi.hoisted(() => ({ side: null as string | null }));
vi.mock('../quality/register.js', async (original) => {
  const real = await original<typeof import('../quality/register.js')>();
  const registerQuality: typeof real.registerQuality = (...args) => {
    if (throwing.side === 'quality') throw new Error('a synthetic mistake');
    return real.registerQuality(...args);
  };
  return { ...real, registerQuality };
});
vi.mock('../integrity/register.js', async (original) => {
  const real = await original<typeof import('../integrity/register.js')>();
  const registerIntegrity: typeof real.registerIntegrity = (...args) => {
    if (throwing.side === 'integrity') throw new Error('a synthetic mistake');
    return real.registerIntegrity(...args);
  };
  return { ...real, registerIntegrity };
});
const more = vi.hoisted(() => ({ quality: [] as unknown[], integrity: [] as unknown[] }));
// The progress hook of the integrity side for one test: 'real' leaves the registration as it is, null takes the hook away.
type Hook = NonNullable<SideRegistration<unknown>['afterProgress']>;
const progress = vi.hoisted(() => ({ hook: 'real' as 'real' | null | Hook }));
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
      const sides = {
        quality: withMore(quality, more.quality),
        integrity: withMore(integrity, more.integrity),
      };
      if (progress.hook !== 'real') {
        delete sides.integrity.registration.afterProgress;
        if (progress.hook !== null) sides.integrity.registration.afterProgress = progress.hook;
      }
      return sides;
    },
  };
});
const { ownSweepsFor, pendingStagesFor, sideConsumerFor, stagesFor } = await import('./wiring.js');

const env = { VERSION: 'dev', TRACE_ENV: 'dev' } as unknown as Env;
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const own = (run: (limit: number) => Promise<void>) => ({ replay: 'own', run });
beforeEach(() => {
  more.quality.length = more.integrity.length = 0;
  progress.hook = 'real';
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

describe('stagesFor, after a progress message', () => {
  const looks = async (hook: null | Hook) => {
    progress.hook = hook;
    const world = await sessionWorldV3();
    const message = progressV3(world, 'suspend', { mirrorSeq: 2, photo: photoV3() });
    const asked: string[] = [];
    const open: OpenStage = (_env, _stage, orgId, fn) =>
      inTx(world.db, orgId, mirrorHandlers, (tx) => {
        const query: SqlTx['query'] = (text, params) => {
          asked.push(text);
          return tx.query(text, params);
        };
        return fn({ query });
      });
    await stagesFor(env, open).progress(message);
    return asked.filter((text) => text.startsWith('select r2_key from public.media_objects'));
  };

  it('nobody listens: the stage does not ask which pictures are stored', async () => {
    expect(await looks(null)).toEqual([]);
  });

  it('a side listens: the stage asks once and the side hears it', async () => {
    const heard: unknown[] = [];
    const listen: Hook = (_ids, stored) => Promise.resolve(void heard.push(stored));
    expect(await looks(listen)).toHaveLength(1);
    expect(heard).toEqual([{ outcome: 'inserted', pictures: [PHOTO_KEY_V3] }]);
  });
});

// BR-SPEC-5: a register is a milestone's own code. What it throws while it is plugged in stays with its side.
describe('a register that throws', () => {
  const names: string[] = [];
  const reporter = { capture: (e: { name: string }) => void names.push(e.name) };
  const broken = (side: 'quality' | 'integrity') => {
    names.length = 0;
    throwing.side = side;
  };
  const quietly = async <T>(run: () => Promise<T>): Promise<T> => {
    const quiet = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      return await run();
    } finally {
      quiet.mockRestore();
      throwing.side = null;
    }
  };

  it.each(['quality', 'integrity'] as const)(
    '%s: its stage and its messages fail and are retried, the other side goes on, one report',
    async (side) => {
      const other = side === 'quality' ? 'integrity' : 'quality';
      broken(side);
      await quietly(async () => {
        const opened: string[] = [];
        const stages = stagesFor(
          env,
          (_env, stage) => {
            opened.push(stage);
            return Promise.reject(new TypeError('stop_before_sql'));
          },
          reporter,
        );
        await expect(stages.mirror(validMessage())).rejects.toThrow('stop_before_sql');
        await expect(stages[side](validMessage())).rejects.toThrow(`${side}_register_failed`);
        await expect(stages[other](validMessage())).rejects.toThrow('stop_before_sql');
        expect(opened).toEqual(['mirror', other]);
        // Only the integrity side has work after a progress message: a suspended session's pictures. It must not get lost.
        if (side === 'integrity') {
          const message = validProgress();
          const fine: OpenStage = () => Promise.resolve({ outcome: 'noop', pictures: [] } as never);
          names.length = 0;
          await expect(stagesFor(env, fine, reporter).progress(message)).rejects.toThrow(
            'integrity_register_failed',
          );
        }
        expect(names).toEqual(['SideRegisterError']);

        const ids = { v: 1, orgId: ORG_ID, sessionId: SESSION_ID, rulesetVersionId: RULESET_ID };
        const body = { quality: { jobKind: 'scoring_fast' }, integrity: INTEGRITY_BAND }[side];
        const m = fakeMessage({ ...ids, ...body });
        await sideConsumerFor(side, reporter)(fakeBatch([m]), env, ctx);
        expect([m.acked(), m.retried()]).toEqual([0, 1]);
      });
    },
  );

  it('the sweep lists the sessions of the mirror and of the other side', async () => {
    broken('quality');
    const row = { org_id: ORG_ID, session_id: SESSION_ID, ruleset_version_id: RULESET_ID };
    const open: OpenStage = (_env, stage, _org, fn) =>
      fn({ query: (() => Promise.resolve([{ ...row, stage }])) as SqlTx['query'] });
    const rows = await quietly(() => pendingStagesFor(9, env, open, reporter));
    expect(rows.map((r) => r.stage)).toEqual(['integrity_sweep', 'sweep']);
    expect(names).toEqual(['SideRegisterError', 'SweepListError']);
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

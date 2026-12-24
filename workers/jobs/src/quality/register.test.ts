// What the quality side plugs into the jobs Worker (specs/m4-capture-integrity.md §12.2; bridge.md §9). The three grader tests stood in
// queue/wiring.test.ts until the M4 bridge and are the same word for word. Rule 1: nothing here knows the other side.
import { SCORING_JOBS, ScoringQueueMessage } from '@trace/shared/contracts/m5';
import type { SqlTx } from '@trace/shared/jobs';
import { createLogger } from '@trace/shared/log';
import type { QualityContext } from '@trace/shared/stage-registry';
import { MockLlmGrader } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { inTx, qualityHandlers, table } from './fake-db.test-helpers.js';
import {
  GRADER_UNAVAILABLE,
  SCORING_NOT_BUILT,
  SWEEP_SQL,
  graderFor,
  registerQuality,
} from './register.js';
import { qualityWorldV2 } from './world-v2.test-helpers.js';

const env = (extra: Record<string, unknown> = {}): Env =>
  ({ VERSION: 'dev', SENTRY_DSN_WORKERS: '', TRACE_ENV: 'dev', ...extra }) as unknown as Env;

describe('the grader fails closed', () => {
  it('the mock grader is refused when TRACE_ENV is production (as the mock Messaging, L-11)', async () => {
    const grader = graderFor(env({ TRACE_ENV: 'production' }));
    await expect(
      grader.grade({
        rubric: { rubricVersionId: 'r', criteria: [] },
        item: { id: 'i', promptText: 'p' },
        answer: 'a',
      }),
    ).rejects.toThrow(GRADER_UNAVAILABLE);
  });

  // Security review INF-2: an allow-list, as the mock Messaging: an unset, empty or unknown TRACE_ENV refuses too.
  it.each([undefined, '', 'prod', 'Production', 'test', 'staging ', 'DEV'])(
    'refuses the mock grader when TRACE_ENV is %j (only dev and staging may use it)',
    async (name) => {
      const grader = graderFor(env({ TRACE_ENV: name }));
      expect(grader.constructor.name).not.toBe('MockLlmGrader');
      await expect(
        grader.grade({
          rubric: { rubricVersionId: 'r', criteria: [] },
          item: { id: 'i', promptText: 'p' },
          answer: 'a',
        }),
      ).rejects.toThrow(GRADER_UNAVAILABLE);
    },
  );

  it('dev and staging use the deterministic mock grader', () => {
    for (const name of ['dev', 'staging']) {
      expect(graderFor(env({ TRACE_ENV: name })).constructor.name).toBe('MockLlmGrader');
    }
  });
});

const context = (
  run: QualityContext<ScoringQueueMessage>['db']['run'],
): { ctx: QualityContext<ScoringQueueMessage>; sent: unknown[] } => {
  const sent: unknown[] = [];
  const never = () => Promise.reject(new Error('not here'));
  return {
    sent,
    ctx: {
      db: { run },
      evidence: { get: never, head: never },
      transcripts: { put: never, get: never },
      log: createLogger({ service: 'jobs', version: 'dev', sink: () => undefined }),
      now: () => 0,
      report: () => undefined,
      send: (message) => Promise.resolve(void sent.push(message)),
      notifyIntegrity: (ids, cause) => Promise.resolve(void sent.push({ ids, cause })),
    },
  };
};

describe('registerQuality', () => {
  it('afterMirror is today’s stage: one transaction of the quality login, a card, and nothing sent', async () => {
    const w = qualityWorldV2({ written: true });
    const opened: unknown[] = [];
    const { ctx, sent } = context((stage, orgId, fn) => {
      opened.push([stage, orgId]);
      return inTx(w.db, w.message.orgId, qualityHandlers, fn);
    });
    const side = registerQuality(env(), ctx, new MockLlmGrader());
    expect(await side.afterMirror(w.message)).toBe('scored');
    expect(opened).toEqual([['quality', w.message.orgId]]);
    expect(table(w.db, 'quality_cards')).toHaveLength(1);
    expect(sent).toEqual([]);
    expect([side.side, side.afterProgress, side.concurrency]).toEqual(['quality', undefined, 1]);
  });

  it('a scoring message is refused until M5', async () => {
    const { ctx } = context(() => Promise.reject(new Error('no database')));
    const side = registerQuality(env(), ctx);
    const id = '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b001';
    for (const jobKind of SCORING_JOBS) {
      const ids = { orgId: id, sessionId: id, rulesetVersionId: id };
      const message = { v: 1, jobKind, ...ids } as ScoringQueueMessage;
      await expect(side.handle(message), jobKind).rejects.toThrow(SCORING_NOT_BUILT);
    }
    expect(side.message).toBe(ScoringQueueMessage);
  });

  it('its sweep reads private.sweep_pending_scoring across orgs and is replayed through the mirror', async () => {
    const seen: unknown[] = [];
    const row = { org_id: 'o', session_id: 's', ruleset_version_id: 'r', stage: 'quality_score' };
    const { ctx } = context((stage, orgId, fn) => {
      const query = (sql: string, params: unknown) => {
        seen.push([stage, orgId, sql, params]);
        return Promise.resolve([row]);
      };
      return fn({ query: query as SqlTx['query'] });
    });
    const [source, ...more] = registerQuality(env(), ctx).sweep;
    expect(more).toEqual([]);
    if (source?.replay !== 'mirror') throw new Error('a mirror source');
    expect(await source.list(9)).toEqual([
      { orgId: 'o', sessionId: 's', rulesetVersionId: 'r', stage: 'quality_score' },
    ]);
    expect(seen).toEqual([['scoring_sweep', null, SWEEP_SQL, [9]]]);
    expect(SWEEP_SQL).toContain('private.sweep_pending_scoring($1::int)');
  });
});

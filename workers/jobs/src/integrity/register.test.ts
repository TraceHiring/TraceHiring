// What the integrity side plugs into the jobs Worker (specs/m4-capture-integrity.md §12.2; bridge.md B-2, §9). The queue's
// `integrity_band` runs today's stage on the session's stored last message, so M5 can finish a waiting card before M4's own jobs
// exist. Two connections at once: db-test/stages.db.test.ts. Synthetic data only.
import { IntegrityQueueMessage } from '@trace/shared/contracts/m4';
import type { SqlTx } from '@trace/shared/jobs';
import { createLogger } from '@trace/shared/log';
import type { IntegrityContext } from '@trace/shared/stage-registry';
import { describe, expect, it } from 'vitest';
import { inTx, integrityHandlers, table } from './fake-db.test-helpers.js';
import { INTEGRITY_NOT_BUILT, MIRROR_MISSING, SWEEP_SQL, registerIntegrity } from './register.js';
import { IDS, addQualityCard, integrityWorld, type IntegrityWorld } from './world.test-helpers.js';

const message = (patch: Partial<IntegrityQueueMessage> = {}): IntegrityQueueMessage => ({
  ...{ v: 1, jobKind: 'integrity_band', cause: 'quality' },
  ...{ orgId: IDS.org, sessionId: IDS.session, rulesetVersionId: IDS.ruleset },
  ...patch,
});
const side = (w: IntegrityWorld, patch: Partial<IntegrityContext<IntegrityQueueMessage>> = {}) => {
  const opened: unknown[] = [];
  const registration = registerIntegrity({
    db: {
      run: (stage, orgId, fn) => {
        opened.push([stage, orgId]);
        return inTx(w.db, w.message.orgId, integrityHandlers, fn);
      },
    },
    evidence: w.evidence,
    log: createLogger({ service: 'jobs', version: 'dev', sink: () => undefined }),
    now: () => 0,
    report: () => undefined,
    send: () => Promise.reject(new Error('nothing is sent before M4')),
    pictures: { delete: () => Promise.reject(new Error('nothing is deleted before M4')) },
    fingerprintKey: null,
    storedMirror: () => Promise.resolve(w.message),
    ...patch,
  });
  return { registration, opened };
};
/** The state of every card, and how many results there are. */
const cards = (w: IntegrityWorld) => [
  table(w.db, 'integrity_cards').map((c) => c['review_state']),
  table(w.db, 'results').length,
];

/** A world whose band is there and waits for the quality card. */
const awaiting = async (): Promise<IntegrityWorld> => {
  const w = await integrityWorld();
  table(w.db, 'quality_cards').length = 0;
  await side(w).registration.afterMirror(w.message);
  expect(cards(w)).toEqual([['awaiting_quality'], 1]);
  return w;
};

describe('registerIntegrity', () => {
  it('afterMirror is today’s stage, in one transaction of the integrity login', async () => {
    const w = await integrityWorld();
    const { registration, opened } = side(w);
    await registration.afterMirror(w.message);
    expect(opened).toEqual([['integrity', IDS.org]]);
    expect(cards(w)).toEqual([['reviewed'], 1]);
    expect([registration.side, registration.afterProgress]).toEqual(['integrity', undefined]);
    expect(registration.message).toBe(IntegrityQueueMessage);
    // The stage holds a whole events file in memory.
    expect(registration.concurrency).toBe(1);
  });

  it('integrity_band finishes an awaiting card from mirror.json', async () => {
    const w = await awaiting();
    addQualityCard(w.db, true);
    expect(await side(w).registration.handle(message())).toEqual({ done: true });
    expect(cards(w)).toEqual([['reviewed'], 1]);
  });

  it('twice is once, whatever the cause says', async () => {
    const w = await awaiting();
    addQualityCard(w.db, false);
    const { registration } = side(w);
    for (const cause of ['quality', 'fact', 'sweep'] as const) {
      expect(await registration.handle(message({ cause }))).toEqual({ done: true });
    }
    expect(cards(w)).toEqual([['not_reviewed_below_cutoff'], 1]);
  });

  it('without a quality card yet it changes nothing', async () => {
    const w = await awaiting();
    await side(w).registration.handle(message());
    expect(cards(w)).toEqual([['awaiting_quality'], 1]);
  });

  it('a missing or foreign mirror.json is retried', async () => {
    const w = await awaiting();
    const { registration, opened } = side(w, { storedMirror: () => Promise.resolve(null) });
    await expect(registration.handle(message())).rejects.toThrow(MIRROR_MISSING);
    expect(opened).toEqual([]);
  });

  it('a session its candidate withdrew from is done, and nothing is written', async () => {
    const w = await integrityWorld();
    table(w.db, 'quality_cards').length = 0;
    table(w.db, 'sessions')[0]!['invitation_id'] = IDS.invitation;
    table(w.db, 'withdrawal_requests').push({ org_id: IDS.org, invitation_id: IDS.invitation });
    expect(await side(w).registration.handle(message())).toEqual({ done: true });
    expect(cards(w)).toEqual([[], 0]);
    expect(table(w.db, 'idempotency_keys')).toEqual([]);
  });

  it('the jobs of M4 are refused until built', async () => {
    const w = await integrityWorld();
    for (const jobKind of ['media_check', 'match_keys', 'match_compare'] as const) {
      await expect(side(w).registration.handle(message({ jobKind })), jobKind).rejects.toThrow(
        INTEGRITY_NOT_BUILT,
      );
    }
  });

  it('its sweep reads private.sweep_pending_integrity across orgs and is replayed through the mirror', async () => {
    const seen: unknown[] = [];
    const row = { org_id: 'o', session_id: 's', ruleset_version_id: 'r', stage: 'integrity_band' };
    const db: IntegrityContext<IntegrityQueueMessage>['db'] = {
      run: (stage, orgId, fn) => {
        const query = (sql: string, params: unknown) => {
          seen.push([stage, orgId, sql, params]);
          return Promise.resolve([row]);
        };
        return fn({ query: query as SqlTx['query'] });
      },
    };
    const [source, ...more] = side(await integrityWorld(), { db }).registration.sweep;
    expect(more).toEqual([]);
    if (source?.replay !== 'mirror') throw new Error('a mirror source');
    expect(await source.list(9)).toEqual([
      { orgId: 'o', sessionId: 's', rulesetVersionId: 'r', stage: 'integrity_band' },
    ]);
    expect(seen).toEqual([['integrity_sweep', null, SWEEP_SQL, [9]]]);
    expect(SWEEP_SQL).toContain('private.sweep_pending_integrity($1::int)');
  });
});

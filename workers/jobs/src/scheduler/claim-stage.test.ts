// The messaging claim stage of the every-minute cron (spec m2 §6.3, R2-16, R4-7, R5-6, R5-9, R5-45, R5-51, R5-58 a;
// AT-M2-35 and the claim half of AT-M2-05; Wave 2 lead decision c): one claim of at most 500 due rows on the
// messaging_claim stage with no org, ids only to the queue in batches of at most 50, the drive close and the
// unmatched-event purge on every tick, counts-only logs, and fail-closed behaviour on a missing binding.
import { MessagesQueueMessage } from '@trace/shared/contracts/m2';
import type { SqlTx } from '@trace/shared/jobs';
import { describe, expect, it } from 'vitest';
import { BINDING_UNAVAILABLE } from '../queue/handlers.js';
import type { StageDbName } from '../queue/stage-db.js';
import {
  CLAIM_LIMIT,
  CLAIM_SQL,
  CLOSE_DRIVES_SQL,
  ENQUEUE_BATCH,
  MESSAGES_CLAIM_BAD_RESULT,
  PURGE_SQL,
  REPLAN_BATCH,
  REPLAN_MAX_BATCHES,
  REPLAN_SQL,
  messagesClaimFor,
  runMessagesClaim,
  type OpenStage,
} from './claim-stage.js';
import { capturedLog } from '../messaging/fakes.test-helpers.js';

const ORG_A = '6e1d7b63-52a4-4c9f-8d38-2f7a1b4c8e01';
const ORG_B = '6e1d7b63-52a4-4c9f-8d38-2f7a1b4c8e02';
const uuid = (n: number): string => `6e1d7b63-52a4-4c9f-8d38-${n.toString(16).padStart(12, '0')}`;

type Row = Record<string, unknown>;
interface Call {
  stage: StageDbName;
  orgId: string | null;
  sql: string;
  params: readonly unknown[] | undefined;
}

/**
 * A fake database: the claim returns `claimRows`; close and purge return their counts (or throw). The re-plan returns
 * the `replanned` values in turn, then 0 (an Error among them is thrown).
 */
const fakeDb = (
  opts: {
    claimRows?: Row[];
    closed?: unknown;
    purged?: unknown;
    claimError?: Error;
    closeError?: Error;
    replanned?: unknown[];
  } = {},
) => {
  const calls: Call[] = [];
  const replanned = [...(opts.replanned ?? [])];
  const open: OpenStage = async (_env, stage, orgId, fn) => {
    const tx: SqlTx = {
      query: async (sql: string, params?: readonly (string | number | boolean | null)[]) => {
        calls.push({ stage, orgId, sql, params });
        if (sql === REPLAN_SQL) {
          const n = replanned.length > 0 ? replanned.shift() : 0;
          if (n instanceof Error) throw n;
          return [{ replanned: n }];
        }
        if (sql === CLAIM_SQL) {
          if (opts.claimError) throw opts.claimError;
          return opts.claimRows ?? [];
        }
        if (sql === CLOSE_DRIVES_SQL) {
          if (opts.closeError) throw opts.closeError;
          return [{ closed: 'closed' in opts ? opts.closed : 0 }];
        }
        if (sql === PURGE_SQL) return [{ purged: opts.purged ?? 0 }];
        throw new Error('unexpected sql');
      },
    } as unknown as SqlTx;
    return fn(tx);
  };
  return { calls, open };
};

const claimRows = (n: number, reclaimedEvery = 0): Row[] =>
  Array.from({ length: n }, (_, i) => ({
    org_id: i % 2 === 0 ? ORG_A : ORG_B,
    id: uuid(1000 + i),
    claim_id: uuid(5000 + i),
    reclaimed: reclaimedEvery > 0 && i % reclaimedEvery === 0,
  }));

const fakeQueue = (failOn: number[] = []) => {
  const sent: { body: unknown }[][] = [];
  let n = 0;
  const queue = {
    sendBatch: async (msgs: Iterable<{ body: unknown }>) => {
      n += 1;
      if (failOn.includes(n)) throw new Error('queue_send_failed');
      sent.push([...msgs]);
    },
    send: async () => {
      throw new Error('send is not used: batches only');
    },
  } as unknown as Queue;
  return { sent, queue };
};

const envOf = (queue: Queue | undefined): Env =>
  ({ VERSION: 'dev', TRACE_ENV: 'dev', MESSAGES_QUEUE: queue }) as unknown as Env;

const parsedLines = (lines: string[]): Row[] => lines.map((l) => JSON.parse(l) as Row);

describe('messagesClaimFor (decision c)', () => {
  it('claims 500 at most on the messaging_claim stage with no org and p_now null', async () => {
    const db = fakeDb();
    const { queue } = fakeQueue();
    await messagesClaimFor(envOf(queue), db.open, { sink: () => {} });
    const claim = db.calls.find((c) => c.sql === CLAIM_SQL);
    expect(claim).toEqual({ stage: 'messaging_claim', orgId: null, sql: CLAIM_SQL, params: [500] });
    expect(CLAIM_LIMIT).toBe(500);
    expect(CLAIM_SQL).toContain('private.claim_due_messages(null::timestamptz, $1::int)');
    // Every call of the tick runs on the cross-org stage (R5-45), never bound to an org.
    expect(db.calls.every((c) => c.stage === 'messaging_claim' && c.orgId === null)).toBe(true);
  });

  it('enqueues ids only, in batches of at most 50 (120 rows → 50, 50, 20)', async () => {
    const rows = claimRows(120);
    const db = fakeDb({ claimRows: rows });
    const { sent, queue } = fakeQueue();
    const result = await messagesClaimFor(envOf(queue), db.open, { sink: () => {} });
    expect(ENQUEUE_BATCH).toBe(50);
    expect(sent.map((b) => b.length)).toEqual([50, 50, 20]);
    const bodies = sent.flat().map((m) => m.body);
    expect(bodies).toHaveLength(120);
    for (const [i, body] of bodies.entries()) {
      expect(Object.keys(body as object).sort()).toEqual(['claimId', 'id', 'orgId']);
      expect(MessagesQueueMessage.parse(body)).toEqual({
        orgId: rows[i]?.org_id,
        id: rows[i]?.id,
        claimId: rows[i]?.claim_id,
      });
    }
    expect(result).toMatchObject({ claimed: 120, enqueued: 120, batches: 3 });
  });

  it('sends nothing when nothing is due, and still closes drives and purges', async () => {
    const db = fakeDb({ closed: 2, purged: 3 });
    const { sent, queue } = fakeQueue();
    const result = await messagesClaimFor(envOf(queue), db.open, { sink: () => {} });
    expect(sent).toEqual([]);
    expect(result).toEqual({
      replanned: 0,
      claimed: 0,
      reclaimed: 0,
      enqueued: 0,
      batches: 0,
      closedDrives: 2,
      purged: 3,
    });
  });

  it('fails closed without the queue binding: nothing is claimed, the close and purge still run', async () => {
    const db = fakeDb({ claimRows: claimRows(3) });
    await expect(messagesClaimFor(envOf(undefined), db.open, { sink: () => {} })).rejects.toThrow(
      BINDING_UNAVAILABLE,
    );
    expect(db.calls.some((c) => c.sql === CLAIM_SQL)).toBe(false);
    expect(db.calls.map((c) => c.sql).sort()).toEqual(
      [REPLAN_SQL, CLOSE_DRIVES_SQL, PURGE_SQL].sort(),
    );
  });
});

describe('runMessagesClaim', () => {
  const depsOf = (
    db: ReturnType<typeof fakeDb>,
    send: (b: readonly unknown[]) => Promise<void> = () => Promise.resolve(),
  ) => {
    const { log, lines } = capturedLog();
    return {
      lines,
      deps: {
        run: <T>(fn: (tx: SqlTx) => Promise<T>) =>
          db.open(envOf(undefined), 'messaging_claim', null, fn),
        send,
        log,
      },
    };
  };

  it('AT-M2-35: every tick calls close_due_drives and purge_unmatched_events', async () => {
    const db = fakeDb({ claimRows: claimRows(1), closed: 1, purged: 4 });
    const { deps, lines } = depsOf(db);
    const result = await runMessagesClaim(deps);
    expect(db.calls.map((c) => c.sql).sort()).toEqual(
      [REPLAN_SQL, CLAIM_SQL, CLOSE_DRIVES_SQL, PURGE_SQL].sort(),
    );
    expect(CLOSE_DRIVES_SQL).toContain('private.close_due_drives(null::timestamptz)');
    expect(PURGE_SQL).toContain('private.purge_unmatched_events()');
    expect(result.closedDrives).toBe(1);
    expect(result.purged).toBe(4);
    const events = parsedLines(lines).map((l) => l.event);
    expect(events).toEqual(
      expect.arrayContaining([
        'messaging.claimed',
        'messaging.drives_closed',
        'messaging.unmatched_purged',
      ]),
    );
  });

  it('R4-7: logs the reclaimed counter with counts only (no id, no org)', async () => {
    const rows = claimRows(10, 3); // rows 0, 3, 6, 9 were reclaimed
    const db = fakeDb({ claimRows: rows });
    const { deps, lines } = depsOf(db);
    const result = await runMessagesClaim(deps);
    expect(result.reclaimed).toBe(4);
    const claimed = parsedLines(lines).find((l) => l.event === 'messaging.claimed');
    expect(claimed).toMatchObject({
      data: { claimed: 10, reclaimed: 4, enqueued: 10, batches: 1 },
    });
    const all = lines.join('\n');
    for (const r of rows) {
      expect(all).not.toContain(r.id as string);
      expect(all).not.toContain(r.claim_id as string);
    }
    expect(all).not.toContain(ORG_A);
    expect(all).not.toContain(ORG_B);
  });

  it('a failed batch leaves its rows queued (reclaimed later); the other batches still go and the tick fails', async () => {
    const db = fakeDb({ claimRows: claimRows(120) });
    const sent: number[] = [];
    let n = 0;
    const { deps, lines } = depsOf(db, async (b) => {
      n += 1;
      if (n === 2) throw new Error('queue_send_failed');
      sent.push(b.length);
    });
    await expect(runMessagesClaim(deps)).rejects.toThrow('queue_send_failed');
    expect(sent).toEqual([50, 20]);
    const failed = parsedLines(lines).find((l) => l.event === 'messaging.enqueue_failed');
    expect(failed).toMatchObject({ data: { unsent: 50 } });
  });

  it('a failed close still enqueues the claim, then fails the tick', async () => {
    const db = fakeDb({ claimRows: claimRows(2), closeError: new Error('close_failed') });
    const sent: number[] = [];
    const { deps } = depsOf(db, async (b) => void sent.push(b.length));
    await expect(runMessagesClaim(deps)).rejects.toThrow('close_failed');
    expect(sent).toEqual([2]);
  });

  it('a failed claim still closes and purges, then fails the tick', async () => {
    const db = fakeDb({ claimError: new Error('claim_failed') });
    const { deps } = depsOf(db);
    await expect(runMessagesClaim(deps)).rejects.toThrow('claim_failed');
    expect(db.calls.map((c) => c.sql)).toEqual(
      expect.arrayContaining([CLOSE_DRIVES_SQL, PURGE_SQL]),
    );
  });

  it.each([
    [{ org_id: ORG_A, id: 'not-a-uuid', claim_id: uuid(1), reclaimed: false }],
    [{ org_id: ORG_A, id: uuid(2), claim_id: uuid(3), reclaimed: 'no' }],
    [{ org_id: null, id: uuid(2), claim_id: uuid(3), reclaimed: false }],
  ])(
    'DB-B3-7: a claim row of an unexpected shape is skipped and counted; the valid rows are still enqueued, then the tick fails with a constant code (%#)',
    async (row) => {
      const valid = claimRows(3);
      const db = fakeDb({ claimRows: [valid[0]!, row, valid[1]!, valid[2]!] });
      const sent: MessagesQueueMessage[][] = [];
      const { deps, lines } = depsOf(
        db,
        async (b) => void sent.push([...(b as readonly MessagesQueueMessage[])]),
      );
      await expect(runMessagesClaim(deps)).rejects.toThrow(MESSAGES_CLAIM_BAD_RESULT);
      expect(sent.flat().map((m) => m.id)).toEqual(valid.map((r) => r.id));
      const out = parsedLines(lines);
      expect(out.find((l) => l.event === 'messaging.claim_bad_rows')?.data).toEqual({ count: 1 });
      // Counts only: the bad row's values never reach a log line.
      expect(lines.join('\n')).not.toContain('not-a-uuid');
    },
  );

  it('DB-B3-7: only bad rows: nothing is sent and the tick fails with the constant code', async () => {
    const db = fakeDb({ claimRows: [{ org_id: ORG_A, id: 'x', claim_id: 'y', reclaimed: false }] });
    const sent: number[] = [];
    const { deps } = depsOf(db, async (b) => void sent.push(b.length));
    await expect(runMessagesClaim(deps)).rejects.toThrow(MESSAGES_CLAIM_BAD_RESULT);
    expect(sent).toEqual([]);
  });

  it.each([[-1], [1.5], ['2'], [null]])(
    'a close count of %s fails with a constant code',
    async (closed) => {
      const db = fakeDb({ closed });
      const { deps } = depsOf(db);
      await expect(runMessagesClaim(deps)).rejects.toThrow(MESSAGES_CLAIM_BAD_RESULT);
    },
  );

  // M2-REV-20: the re-plan of the reminders of invitations whose open-window drive was extended.
  const order = (db: ReturnType<typeof fakeDb>) =>
    db.calls.map((c) => c.sql).filter((s) => s === REPLAN_SQL || s === CLAIM_SQL);

  it('M2-REV-20: re-plans stale reminders before the claim, in batches of 500, until one is not full', async () => {
    const db = fakeDb({ replanned: [500, 500, 120], claimRows: claimRows(1) });
    const { deps, lines } = depsOf(db);
    const result = await runMessagesClaim(deps);
    expect(REPLAN_SQL).toContain('private.replan_stale_reminders($1::int)');
    expect(order(db)).toEqual([REPLAN_SQL, REPLAN_SQL, REPLAN_SQL, CLAIM_SQL]);
    expect(
      db.calls.filter((c) => c.sql === REPLAN_SQL).every((c) => c.params?.[0] === REPLAN_BATCH),
    ).toBe(true);
    expect(REPLAN_BATCH).toBe(500);
    expect(result).toMatchObject({ replanned: 1120, claimed: 1 });
    const log = parsedLines(lines).find((l) => l.event === 'messaging.reminders_replanned');
    expect(log?.data).toEqual({ replanned: 1120, capped: false });
  });

  it('M2-REV-20: at most 10 batches a tick; the rest waits for the next tick and the claim still runs', async () => {
    const db = fakeDb({ replanned: Array.from({ length: 30 }, () => 500) });
    const { deps, lines } = depsOf(db);
    const result = await runMessagesClaim(deps);
    expect(REPLAN_MAX_BATCHES).toBe(10);
    expect(order(db)).toEqual([...Array.from({ length: 10 }, () => REPLAN_SQL), CLAIM_SQL]);
    expect(result.replanned).toBe(5000);
    const log = parsedLines(lines).find((l) => l.event === 'messaging.reminders_replanned');
    expect(log?.data).toEqual({ replanned: 5000, capped: true });
  });

  it('M2-REV-20: nothing stale: one call, no log line', async () => {
    const db = fakeDb();
    const { deps, lines } = depsOf(db);
    await runMessagesClaim(deps);
    expect(order(db)).toEqual([REPLAN_SQL, CLAIM_SQL]);
    expect(lines.join('\n')).not.toContain('messaging.reminders_replanned');
  });

  it.each([
    ['throws', new Error('replan_failed'), 'replan_failed'],
    ['returns a bad count', 'many', MESSAGES_CLAIM_BAD_RESULT],
  ])(
    'M2-REV-20: a re-plan that %s still lets the claim, the close and the purge run, then fails the tick',
    async (_what, value, error) => {
      const db = fakeDb({ replanned: [500, value], claimRows: claimRows(2) });
      const sent: number[] = [];
      const { deps } = depsOf(db, async (b) => void sent.push(b.length));
      await expect(runMessagesClaim(deps)).rejects.toThrow(error);
      expect(order(db)).toEqual([REPLAN_SQL, REPLAN_SQL, CLAIM_SQL]);
      expect(sent).toEqual([2]);
      expect(db.calls.map((c) => c.sql)).toEqual(
        expect.arrayContaining([CLOSE_DRIVES_SQL, PURGE_SQL]),
      );
    },
  );

  it('M2-REV-20: each batch is its own transaction (a failed batch keeps the earlier ones)', async () => {
    const db = fakeDb({ replanned: [500, 500, 3] });
    const { deps } = depsOf(db);
    const txs: string[][] = [];
    const run = <T>(fn: (tx: SqlTx) => Promise<T>) => {
      const mine: string[] = [];
      txs.push(mine);
      return deps.run((tx) =>
        fn({
          query: (sql: string, params?: readonly (string | number | boolean | null)[]) => {
            mine.push(sql);
            return tx.query(sql, params);
          },
        } as unknown as SqlTx),
      );
    };
    await runMessagesClaim({ ...deps, run });
    expect(txs.filter((t) => t.includes(REPLAN_SQL))).toEqual([
      [REPLAN_SQL],
      [REPLAN_SQL],
      [REPLAN_SQL],
    ]);
  });
});

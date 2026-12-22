// M2-REV-4 (docs/reviews/M2.md; spec m2 §6.3, R2-15, R3-6, E17; migration M2-c lead decision g): the 15-minute reclaim is
// bounded. A fake clock drives the real every-minute claim stage (messagesClaimFor) and the real consumer over the fake
// world, whose claimDue mirrors private.claim_due_messages: a stale claim whose provider call may have been accepted
// (the send_claim_id mark of rotate_link_for_send / mark_send_started, not cleared by record_send_failure) ends failed
// `timeout` with no second link or email; any other stale claim is reclaimed at most seven times and the eighth stale
// find ends it failed `reclaim_exhausted` (never sent). The harness drops Queue retries on purpose: every delivery that is not settled for good
// leaves the row to the reclaim, the path the finding is about. Synthetic data only.
import type { SqlTx } from '@trace/shared/jobs';
import { MessagingSendError } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import {
  CLAIM_SQL,
  CLOSE_DRIVES_SQL,
  PURGE_SQL,
  REPLAN_SQL,
  messagesClaimFor,
  type OpenStage,
} from '../scheduler/claim-stage.js';
import { createMessagesConsumer } from './consumer.js';
import {
  CTX,
  ENV,
  INVITATION,
  batchOf,
  claimDue,
  depsOf,
  fakeDb,
  fakeMessage,
  plan,
  scriptedSender,
  world,
  type FakeWorld,
} from './fakes.test-helpers.js';
import { sha256Hex } from './link-token.js';
import type { MessagingDb, MessagingStore } from './store.js';

const MIN = 60_000;

/** A db whose store method `name` throws `err` on every call (the call is still logged in w.calls). */
const alwaysFailing = (
  w: FakeWorld,
  name: keyof MessagingStore,
  call: string,
  err: Error,
): MessagingDb => {
  const db = fakeDb(w);
  return {
    run: (orgId, fn) =>
      db.run(orgId, (s) =>
        fn({
          ...s,
          [name]: async () => {
            w.calls.push(call);
            throw err;
          },
        }),
      ),
  };
};

const sqlError = (code: string): Error => Object.assign(new Error('detail'), { code });

/** One cron tick at `at`, then one consumer invocation over what it enqueued (Queue retries are dropped). */
const harness = (w: FakeWorld, db: MessagingDb, sender = scriptedSender([], 50, () => w.now)) => {
  const deps = depsOf(w, { messaging: sender, db });
  const consumer = createMessagesConsumer(() => deps);
  const open: OpenStage = async (_env, _stage, _org, fn) =>
    fn({
      query: async (sql: string, params?: readonly unknown[]) => {
        if (sql === REPLAN_SQL) return [{ replanned: 0 }];
        if (sql === CLAIM_SQL) return claimDue(w, Number(params?.[0]));
        if (sql === CLOSE_DRIVES_SQL) return [{ closed: 0 }];
        if (sql === PURGE_SQL) return [{ purged: 0 }];
        throw new Error('unexpected sql');
      },
    } as unknown as SqlTx);
  const tick = async (at: number): Promise<number> => {
    w.now = at;
    const enqueued: unknown[] = [];
    const queue = {
      sendBatch: async (msgs: Iterable<{ body: unknown }>) => {
        for (const m of msgs) enqueued.push(m.body);
      },
    } as unknown as Queue;
    await messagesClaimFor({ ...ENV, MESSAGES_QUEUE: queue } as Env, open, { sink: () => {} });
    const raws = enqueued.map((b) => fakeMessage(b, 1, new Date(at)));
    if (raws.length > 0) await consumer(batchOf(raws), ENV, CTX);
    return enqueued.length;
  };
  return { tick, sender, deps };
};

describe('M2-REV-4: a provider call whose outcome was not recorded is never repeated by the reclaim', () => {
  it('invite: reclaim -> record_send lost -> reclaim ends failed timeout; one email, one rotation, its link works', async () => {
    const w = await world();
    const m = plan(w);
    const start = w.now;
    const h = harness(w, alwaysFailing(w, 'recordSend', 'record_send', sqlError('08006')));

    expect(await h.tick(start)).toBe(1);
    expect(h.sender.sent).toHaveLength(1);
    expect(h.deps.lines.join('\n')).toContain('"event":"messaging.record_send_lost"');
    expect(m.status).toBe('queued');

    // 16 minutes on, the claim is stale: the provider may have accepted it, so the row ends failed `timeout`.
    expect(await h.tick(start + 16 * MIN)).toBe(0);
    expect(m.status).toBe('failed');
    expect(m.lastErrorCode).toBe('timeout');
    for (let k = 2; k <= 10; k += 1) expect(await h.tick(start + 16 * k * MIN)).toBe(0);

    expect(h.sender.attempts).toHaveLength(1);
    expect(w.calls.filter((c) => c === 'rotate')).toHaveLength(1);
    const token = /\/i#([A-Za-z0-9_-]{43})/.exec(h.sender.sent[0]!.bodyText)?.[1];
    expect(w.invitations.get(INVITATION)!.linkTokenHash).toBe(await sha256Hex(token!));
  });

  it('reminder: mark_send_started marks the call the same way; one reminder only', async () => {
    const w = await world();
    const m = plan(w, { purpose: 'reminder', idempotencyKey: `${INVITATION}:reminder:0:1` });
    const start = w.now;
    const h = harness(w, alwaysFailing(w, 'recordSend', 'record_send', sqlError('22023')));

    expect(await h.tick(start)).toBe(1);
    expect(w.calls).toContain('mark_send');
    expect(w.calls).not.toContain('rotate');
    for (let k = 1; k <= 10; k += 1) await h.tick(start + 16 * k * MIN);
    expect(h.sender.attempts).toHaveLength(1);
    expect(m.status).toBe('failed');
    expect(m.lastErrorCode).toBe('timeout');
  });

  it('a recorded provider failure clears the mark: the reclaim retries it and it is sent', async () => {
    const w = await world();
    const m = plan(w);
    const start = w.now;
    const sender = scriptedSender(
      [new MessagingSendError('provider_unavailable')],
      50,
      () => w.now,
    );
    const h = harness(w, fakeDb(w), sender);

    await h.tick(start);
    expect(m.status).toBe('queued');
    expect(m.lastErrorCode).toBe('provider_unavailable');
    // The Queue retry is dropped here, so the reclaim takes the row 16 minutes on and the send goes through.
    expect(await h.tick(start + 16 * MIN)).toBe(1);
    expect(m.status).toBe('sent');
    expect(m.reclaims).toBe(1);
    expect(sender.sent).toHaveLength(1);
  });
});

describe('M2-REV-4: exits that record nothing are reclaimed at most seven times', () => {
  it('a delivery that never gets past send_context: eight claims, then failed reclaim_exhausted; nothing is sent', async () => {
    const w = await world();
    const m = plan(w);
    const start = w.now;
    const h = harness(w, alwaysFailing(w, 'sendContext', 'send_context', sqlError('08006')));

    for (let k = 0; k <= 7; k += 1) {
      expect(await h.tick(start + 16 * k * MIN)).toBe(1);
      expect(m.status).toBe('queued');
      expect(m.reclaims).toBe(k);
    }
    expect(await h.tick(start + 16 * 8 * MIN)).toBe(0);
    expect(m.status).toBe('failed');
    expect(m.lastErrorCode).toBe('reclaim_exhausted');
    expect(m.reclaims).toBe(8);
    for (let k = 9; k <= 12; k += 1) expect(await h.tick(start + 16 * k * MIN)).toBe(0);
    expect(w.calls.filter((c) => c === 'send_context')).toHaveLength(8);
    expect(h.sender.attempts).toHaveLength(0);
  });

  it('a delivery past its lease budget (claim_expiring) is bounded the same way', async () => {
    const w = await world();
    const m = plan(w);
    const start = w.now;
    // Every delivery reaches the consumer 13 minutes after its claim (a backlog): claim_expiring, nothing recorded.
    const sender = scriptedSender([], 50, () => w.now);
    const deps = depsOf(w, { messaging: sender, now: () => w.now + 13 * MIN });
    const consumer = createMessagesConsumer(() => deps);
    let deliveries = 0;
    for (let k = 0; k <= 12; k += 1) {
      w.now = start + 16 * k * MIN;
      const raws = claimDue(w, 10).map((r) =>
        fakeMessage({ orgId: r.org_id, id: r.id, claimId: r.claim_id }, 1, new Date(w.now)),
      );
      deliveries += raws.length;
      if (raws.length > 0) await consumer(batchOf(raws), ENV, CTX);
    }
    expect(deliveries).toBe(8);
    expect(deps.lines.join('\n')).toContain('"event":"messaging.claim_expiring"');
    expect(m.status).toBe('failed');
    expect(m.lastErrorCode).toBe('reclaim_exhausted');
    expect(sender.attempts).toHaveLength(0);
  });
});

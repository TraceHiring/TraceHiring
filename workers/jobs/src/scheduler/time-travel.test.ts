// AT-M2-05, jobs half (spec m2 §6.3, §6.4, M2-13, E8, E9, R2-16): a fake clock drives the real every-minute claim
// stage (messagesClaimFor) and the real trace-messages consumer over the fake world, so reminders leave at the right
// times and only then. The plan itself (which reminder rows exist and their scheduled_for, the past-offset skip, the
// A -> B -> A plan_no) is SQL and is proved in supabase/tests/rls_m2_messages.test.sql; here the rows are seeded as
// that planner writes them, and the claim rule is the fakes' claimDue (planned rows due, queued rows older than 15
// min). What this file proves on top: the cron tick and the consumer send nothing early, each reminder once, a
// cancelled reminder never, a reminder after a start never, and the rendered time is the slot's (or, in an open
// window, the deadline's) in IST.
import type { SqlTx } from '@trace/shared/jobs';
import { describe, expect, it } from 'vitest';
import { createMessagesConsumer } from '../messaging/consumer.js';
import {
  CTX,
  ENV,
  INVITATION,
  batchOf,
  claimDue,
  depsOf,
  fakeMessage,
  plan,
  scriptedSender,
  world,
  type FakeMessage,
  type FakeWorld,
} from '../messaging/fakes.test-helpers.js';
import {
  CLAIM_SQL,
  CLOSE_DRIVES_SQL,
  PURGE_SQL,
  REPLAN_SQL,
  messagesClaimFor,
  type OpenStage,
} from './claim-stage.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
// The world's slot T (Wed 4 Nov 2026, 10:00 am IST) and open-window deadline (Mon 30 Nov 2026, 6:00 pm IST).
const T = Date.parse('2026-11-04T04:30:00Z');
const DEADLINE = Date.parse('2026-11-30T12:30:00Z');

/** One cron tick at `at`, then one consumer invocation over whatever the tick enqueued; returns the subjects sent. */
const harness = (w: FakeWorld) => {
  const sender = scriptedSender([], 50, () => w.now);
  const deps = depsOf(w, { messaging: sender });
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
  const tick = async (at: number): Promise<typeof sender.sent> => {
    w.now = at;
    const enqueued: unknown[] = [];
    const queue = {
      sendBatch: async (msgs: Iterable<{ body: unknown }>) => {
        for (const m of msgs) enqueued.push(m.body);
      },
    } as unknown as Queue;
    const before = sender.sent.length;
    await messagesClaimFor({ ...ENV, MESSAGES_QUEUE: queue } as Env, open, { sink: () => {} });
    // Each queue message carries this tick's enqueue time (the consumer's claim lease budget, DB-B3-3).
    const raws = enqueued.map((b) => fakeMessage(b, 1, new Date(at)));
    if (raws.length > 0) await consumer(batchOf(raws), ENV, CTX);
    return sender.sent.slice(before);
  };
  return { tick, sender };
};

const reminder = (w: FakeWorld, at: number, planNo = 0): FakeMessage =>
  plan(w, {
    purpose: 'reminder',
    scheduledFor: at,
    idempotencyKey: `${INVITATION}:reminder:${planNo}:${Math.floor(at / 1000)}`,
  });

describe('AT-M2-05: reminders fire at the right times (fake clock over the claim stage and consumer)', () => {
  it('scheduled drive, offsets 24 h and 1 h: the invite now, nothing early, each reminder once at its time', async () => {
    const w = await world();
    const start = w.now; // T - 48 h
    expect(start).toBe(T - 48 * HOUR);
    const invite = plan(w, { purpose: 'invite', scheduledFor: start });
    const r24 = reminder(w, T - 24 * HOUR);
    const r1 = reminder(w, T - HOUR);
    const { tick } = harness(w);

    const first = await tick(start);
    expect(first.map((s) => s.purpose)).toEqual(['invite']);
    expect(first[0]!.outboundMessageId).toBe(invite.id);

    expect(await tick(T - 24 * HOUR - MIN)).toEqual([]);
    const at24 = await tick(T - 24 * HOUR);
    expect(at24.map((s) => s.outboundMessageId)).toEqual([r24.id]);
    expect(at24[0]!.bodyText).toContain('When: Wed 4 Nov 2026, 10:00 am IST');
    expect(at24[0]!.bodyText).not.toContain('/i#');
    expect(await tick(T - 24 * HOUR + MIN)).toEqual([]);

    expect(await tick(T - HOUR - MIN)).toEqual([]);
    const at1 = await tick(T - HOUR);
    expect(at1.map((s) => s.outboundMessageId)).toEqual([r1.id]);
    expect(at1[0]!.idempotencyKey).not.toBe(at24[0]!.idempotencyKey);

    // After the slot nothing else is ever sent, and every row has settled as sent.
    expect(await tick(T + MIN)).toEqual([]);
    expect(await tick(T + 2 * HOUR)).toEqual([]);
    expect([invite, r24, r1].map((m) => m.status)).toEqual(['sent', 'sent', 'sent']);
  });

  it('a late cron still sends a due reminder once; a second tick at the same instant sends nothing more', async () => {
    const w = await world();
    const r24 = reminder(w, T - 24 * HOUR);
    const { tick } = harness(w);
    expect(await tick(T - 30 * HOUR)).toEqual([]);
    const late = await tick(T - 23 * HOUR); // the ticks around T - 24 h were missed
    expect(late.map((s) => s.outboundMessageId)).toEqual([r24.id]);
    expect(await tick(T - 23 * HOUR)).toEqual([]);
  });

  it('after a reschedule the cancelled reminders never leave; the new slot reminders render the new time (E9)', async () => {
    const w = await world();
    const old24 = reminder(w, T - 24 * HOUR);
    const old1 = reminder(w, T - HOUR);
    const { tick } = harness(w);
    expect(await tick(T - 30 * HOUR)).toEqual([]);

    // The reschedule (SQL) cancels the old plan, moves the slot one day later and plans plan_no 1.
    const T2 = T + 24 * HOUR;
    old24.status = 'cancelled';
    old1.status = 'cancelled';
    w.invitations.get(INVITATION)!.slotStartsAt = T2;
    const new24 = reminder(w, T2 - 24 * HOUR, 1);
    const new1 = reminder(w, T2 - HOUR, 1);

    expect(await tick(T - 24 * HOUR)).toEqual([]);
    expect(await tick(T - HOUR)).toEqual([]);
    const at24 = await tick(T2 - 24 * HOUR);
    expect(at24.map((s) => s.outboundMessageId)).toEqual([new24.id]);
    expect(at24[0]!.bodyText).toContain('When: Thu 5 Nov 2026, 10:00 am IST');
    const at1 = await tick(T2 - HOUR);
    expect(at1.map((s) => s.outboundMessageId)).toEqual([new1.id]);
    expect([old24.status, old1.status]).toEqual(['cancelled', 'cancelled']);
  });

  it('a reminder that comes due after the candidate started is closed, never sent', async () => {
    const w = await world();
    const r24 = reminder(w, T - 24 * HOUR);
    const r1 = reminder(w, T - HOUR);
    const { tick, sender } = harness(w);
    expect((await tick(T - 24 * HOUR)).map((s) => s.outboundMessageId)).toEqual([r24.id]);

    w.invitations.get(INVITATION)!.status = 'started';
    expect(await tick(T - HOUR)).toEqual([]);
    expect(r1.status).toBe('failed');
    expect(r1.lastErrorCode).toBe('invitation_closed');
    expect(sender.attempts).toHaveLength(1);
  });

  it('open window: reminders anchored to the deadline render "Any time before" the deadline in IST (M2-13)', async () => {
    const w = await world({ driveMode: 'open_window' });
    const r24 = reminder(w, DEADLINE - 24 * HOUR);
    const { tick } = harness(w);
    expect(await tick(DEADLINE - 24 * HOUR - MIN)).toEqual([]);
    const sent = await tick(DEADLINE - 24 * HOUR);
    expect(sent.map((s) => s.outboundMessageId)).toEqual([r24.id]);
    expect(sent[0]!.bodyText).toContain('When: Any time before Mon 30 Nov 2026, 6:00 pm IST');
  });
});

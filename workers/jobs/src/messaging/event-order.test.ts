// AT-M2-26 (specs/m2-scheduling-invites.md R3-5, R3-6, R2-15, M2-1): a delivery event that arrives before the consumer
// recorded `sent` is kept unmatched and reconciled by record_send; statuses move by rank only (a late `send` never undoes
// `delivered`; a complaint after delivery is accepted); two consumers on one message (a reclaim gave it a new claim)
// send it once, also when the reclaim lands after the old consumer's rotation or read (the lease budget, DB-B3-3). The
// load-sim's events reach record_message_event as the messaging worker of the event's org.
import { createMessagingV2, type LoadSimDeliveryEvent } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import {
  LEASE_BUDGET_MS,
  createMessagesConsumer,
  handleMessage,
  type MessagingSender,
} from './consumer.js';
import type { MessagingDb } from './store.js';
import { loadSimEventInput, recordLoadSimEvent } from './events.js';
import {
  CTX,
  ENV,
  INVITATION,
  ORG,
  batchOf,
  capturedLog,
  claim,
  claimDue,
  depsOf,
  fakeDb,
  fakeMessage,
  fakeStore,
  plan,
  scriptedSender,
  world,
  type FakeWorld,
} from './fakes.test-helpers.js';
import { sha256Hex } from './link-token.js';

/** A scheduler that runs each load-sim timer on the next macrotask, whatever its delay (deterministic and fast). */
const nextTickScheduler = { schedule: (_ms: number, fn: () => void) => void setTimeout(fn, 0) };
const ticks = async (n: number): Promise<void> => {
  for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 0));
};

describe('loadSimEventInput', () => {
  it('maps delivered to delivery and bounced to a permanent bounce', () => {
    const base: LoadSimDeliveryEvent = {
      provider: 'loadsim',
      providerEventId: 'loadsim-event-a',
      providerMessageId: 'loadsim-a',
      orgId: ORG,
      outboundMessageId: null,
      event: 'delivered',
      occurredAt: '2026-11-02T04:30:01.000Z',
    };
    expect(loadSimEventInput(base)).toMatchObject({
      event: 'delivery',
      bounceKind: null,
      orgId: ORG,
    });
    expect(loadSimEventInput({ ...base, event: 'bounced' })).toMatchObject({
      event: 'bounce',
      bounceKind: 'permanent',
    });
  });
});

describe('event ordering (AT-M2-26)', () => {
  it('an event before `sent` is kept unmatched, then applied by record_send', async () => {
    const w = await world();
    const m = plan(w);
    const { log } = capturedLog();
    const db = fakeDb(w);
    const inner = scriptedSender();
    // The provider reports delivery before send() returns (the worst case R3-5 allows for real providers).
    const early: MessagingSender = {
      sendRatePerSecond: () => 50,
      send: async (msg) => {
        const r = await inner.send(msg);
        const outcome = await recordLoadSimEvent(db, log, {
          provider: 'loadsim',
          providerEventId: 'loadsim-event-early',
          providerMessageId: r.providerMessageId,
          orgId: msg.orgId,
          outboundMessageId: msg.outboundMessageId ?? null,
          event: 'delivered',
          occurredAt: new Date(w.now).toISOString(),
        });
        expect(outcome).toBe('unmatched');
        return r;
      },
    };
    expect((await handleMessage(claim(w, m), 1, depsOf(w, { messaging: early }))).outcome).toBe(
      'sent',
    );
    expect(w.unmatched).toHaveLength(0);
    expect(m.status).toBe('delivered');
    expect(w.events.map((e) => e.event)).toEqual(['delivery']);
  });

  it('moves by rank: a late send event keeps delivered; a complaint after delivery is accepted; a replay is a no-op', async () => {
    const w = await world();
    const m = plan(w);
    await handleMessage(claim(w, m), 1, depsOf(w));
    const s = fakeStore(w, ORG);
    const ev = (providerEventId: string, event: 'send' | 'delivery' | 'complaint') =>
      s.recordEvent({
        provider: 'loadsim',
        providerEventId,
        providerMessageId: m.providerMessageId!,
        event,
        bounceKind: null,
        occurredAt: new Date(w.now).toISOString(),
        orgId: ORG,
      });
    expect(await ev('e1', 'delivery')).toBe('applied');
    expect(m.status).toBe('delivered');
    expect(await ev('e2', 'send')).toBe('applied');
    expect(m.status).toBe('delivered');
    expect(await ev('e3', 'complaint')).toBe('applied');
    expect(m.status).toBe('complained');
    expect(await ev('e3', 'complaint')).toBe('duplicate');
  });

  it('an event is recorded as the worker of the event’s own org only', async () => {
    const w = await world();
    const opened: string[] = [];
    const { log } = capturedLog();
    await recordLoadSimEvent(fakeDb(w, opened), log, {
      provider: 'loadsim',
      providerEventId: 'loadsim-event-org',
      providerMessageId: 'loadsim-unknown',
      orgId: ORG,
      outboundMessageId: null,
      event: 'delivered',
      occurredAt: new Date(w.now).toISOString(),
    });
    expect(opened).toEqual([ORG]);
  });
});

describe('two consumers on one message (R3-6 lease)', () => {
  it('after a reclaim the old claim sends nothing and the new one sends once', async () => {
    const w = await world();
    const m = plan(w);
    const first = claim(w, m);
    w.now += 16 * 60_000;
    const [re] = claimDue(w, 10);
    expect(re).toMatchObject({ id: m.id, reclaimed: true });
    const sender = scriptedSender();
    const deps = depsOf(w, { messaging: sender });
    expect((await handleMessage(first, 1, deps)).outcome).toBe('claim_lost');
    expect(
      (await handleMessage({ orgId: re!.org_id, id: re!.id, claimId: re!.claim_id }, 1, deps))
        .outcome,
    ).toBe('sent');
    expect(sender.sent).toHaveLength(1);
  });

  it('a reclaim between the read and the rotation stops the old consumer before its send', async () => {
    const w = await world();
    const m = plan(w);
    const first = claim(w, m);
    const sender = scriptedSender();
    const base = depsOf(w, { messaging: sender });
    const db = fakeDb(w);
    let reclaimed: { orgId: string; id: string; claimId: string } | null = null;
    const racing = {
      ...base,
      db: {
        run: (orgId, fn) => {
          // Just before consumer A's rotation, the cron reclaims the message for consumer B.
          if (w.calls.at(-1) === 'contact_keys' && reclaimed === null) {
            w.now += 16 * 60_000;
            const [r] = claimDue(w, 10);
            reclaimed = { orgId: r!.org_id, id: r!.id, claimId: r!.claim_id };
          }
          return db.run(orgId, fn);
        },
      } satisfies MessagingDb,
    };
    expect((await handleMessage(first, 1, racing)).outcome).toBe('claim_lost');
    expect(sender.attempts).toHaveLength(0);
    expect((await handleMessage(reclaimed!, 1, base)).outcome).toBe('sent');
    expect(sender.sent).toHaveLength(1);
  });
});

describe('the claim lease budget (DB-B3-3)', () => {
  /** A db that runs `after` once, right after the named call returned. */
  const afterCall = (w: FakeWorld, name: string, after: () => void): MessagingDb => {
    const db = fakeDb(w);
    let done = false;
    return {
      run: async (orgId, fn) => {
        const out = await db.run(orgId, fn);
        if (!done && w.calls.at(-1) === name) {
          done = true;
          after();
        }
        return out;
      },
    };
  };
  const reclaim = (w: FakeWorld): { orgId: string; id: string; claimId: string } => {
    w.now += 16 * 60_000;
    const [r] = claimDue(w, 10);
    return { orgId: r!.org_id, id: r!.id, claimId: r!.claim_id };
  };

  it('a reclaim after the rotation (M2-REV-4): no second claim; the old consumer sends once with the working link and its record corrects the timeout', async () => {
    const w = await world();
    const m = plan(w);
    const claimedAt = w.now;
    const first = claim(w, m);
    const sender = scriptedSender();
    let reclaimed: unknown[] | null = null;
    const racing = depsOf(w, {
      messaging: sender,
      db: afterCall(w, 'rotate', () => {
        w.now += 16 * 60_000;
        reclaimed = claimDue(w, 10);
      }),
    });
    // The rotation marked the provider call, so the reclaim hands the row to no one (failed `timeout`); the old
    // consumer's send is the only email, its link is the one that works, and record_send under the marked claim moves the
    // row failed -> sent (fix round 1, db F3 / sec F3).
    expect((await handleMessage(first, 1, racing, claimedAt)).outcome).toBe('sent');
    expect(reclaimed).toEqual([]);
    expect(m.status).toBe('sent');
    expect(m.lastErrorCode).toBeNull();
    expect(w.invitations.get(INVITATION)!.status).toBe('sent');
    expect(sender.sent).toHaveLength(1);
    const token = /\/i#([A-Za-z0-9_-]{43})/.exec(sender.sent[0]!.bodyText)?.[1];
    expect(w.invitations.get(INVITATION)!.linkTokenHash).toBe(await sha256Hex(token!));
  });

  it('a reclaim after send_context for a reminder: exactly one reminder is sent', async () => {
    const w = await world();
    const m = plan(w, { purpose: 'reminder', idempotencyKey: `${INVITATION}:reminder:0:1` });
    const claimedAt = w.now;
    const first = claim(w, m);
    const sender = scriptedSender();
    let second: { orgId: string; id: string; claimId: string } | null = null;
    const racing = depsOf(w, {
      messaging: sender,
      db: afterCall(w, 'send_context', () => {
        second = reclaim(w);
      }),
    });
    expect((await handleMessage(first, 1, racing, claimedAt)).outcome).toBe('claim_expiring');
    expect((await handleMessage(second!, 1, depsOf(w, { messaging: sender }))).outcome).toBe(
      'sent',
    );
    expect(sender.sent).toHaveLength(1);
  });

  it('a delivery whose enqueue time is past the budget sends nothing (the consumer reads raw.timestamp)', async () => {
    const w = await world();
    const m = plan(w);
    const body = claim(w, m);
    const sender = scriptedSender();
    const raw = fakeMessage(body, 1, new Date(w.now - LEASE_BUDGET_MS - 1));
    await createMessagesConsumer(depsOf(w, { messaging: sender }))(batchOf([raw]), ENV, CTX);
    expect(raw.acks).toBe(1);
    expect(sender.attempts).toHaveLength(0);
    expect(w.calls).not.toContain('rotate');
    expect(m.status).toBe('queued');

    const fresh = plan(w, { idempotencyKey: `${INVITATION}:invite:1` });
    const ok = fakeMessage(claim(w, fresh), 1, new Date(w.now - LEASE_BUDGET_MS + 1000));
    await createMessagesConsumer(depsOf(w, { messaging: sender }))(batchOf([ok]), ENV, CTX);
    expect(fresh.status).toBe('sent');
  });
});

describe('the load-sim end to end', () => {
  it('sends through createMessagingV2 and its delivery event lands after record_send', async () => {
    const w = await world();
    const m = plan(w);
    const { log } = capturedLog();
    const db = fakeDb(w);
    const messaging = createMessagingV2({
      traceEnv: 'dev',
      emailProvider: 'loadsim',
      loadSim: {
        scheduler: nextTickScheduler,
        transientFailureRate: 0,
        permanentFailureRate: 0,
        sink: { emit: (e) => recordLoadSimEvent(db, log, e).then(() => undefined) },
      },
    });
    expect((await handleMessage(claim(w, m), 1, depsOf(w, { messaging }))).outcome).toBe('sent');
    // The event timer fires only after the send resolved and record_send ran (R3-5).
    expect(w.unmatched).toHaveLength(0);
    for (let i = 0; i < 20 && m.status !== 'delivered'; i += 1) await ticks(1);
    expect(m.status).toBe('delivered');
    expect(w.unmatched).toHaveLength(0);
  });
});

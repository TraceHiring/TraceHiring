// The messaging claim stage and the consumer's store against the real local schema, grants, RLS and guards (spec m2
// §6.3, R5-9, R5-45; AT-M2-35's claim-stage half; Wave 2 lead decision e). Each stage runs as production runs it, on a
// login that holds only trace_messaging_worker, SET LOCAL ROLE and trace.job_org_id, and every transaction is rolled
// back (messaging-fixtures.ts): the claim functions are cross-org, so nothing here may commit a claim, a close or a
// purge in the shared database. What this proves: the constant SQL of claim-stage.ts and store.ts resolves against the
// functions as built, the messaging role may EXECUTE them with no org (claim) or its own org (store), the claim and
// template rows parse into the shapes the code expects, a foreign org is refused, and a stale queue message is acked
// without a send. The store and the consumer on a real CLAIMED row are messaging-claimed.db.test.ts (DB-B3-5).
// Fixture: one bare synthetic org (the unmatched-event row needs its FK), removed in afterAll.
import { MessagesQueueMessage } from '@trace/shared/contracts/m2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMessagesConsumer } from '../src/messaging/consumer.js';
import { rotateErrorKind, sqlMessagingStore, sqlStateOf } from '../src/messaging/store.js';
import { messagingDepsFor } from '../src/messaging/wiring.js';
import { ENQUEUE_BATCH, messagesClaimFor } from '../src/scheduler/claim-stage.js';
import { cleanupOrg, newId, openOperator, type Harness } from './harness.js';
import {
  openMessagingLogin,
  recordingQueue,
  seedMessagingOrg,
  type MessagingLogin,
} from './messaging-fixtures.js';

let admin: Harness['admin'];
let login: MessagingLogin;
const ORG = newId();
const OTHER_ORG = newId();

const envOf = (queue?: Queue): Env =>
  ({
    VERSION: 'dev',
    TRACE_ENV: 'dev',
    MESSAGES_QUEUE: queue,
    // No adapter may send from this test: outbox has no store in jobs (decision b).
    MESSAGING_EMAIL_PROVIDER: 'outbox',
  }) as unknown as Env;

const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

beforeAll(async () => {
  admin = openOperator();
  await seedMessagingOrg(admin, ORG);
  login = await openMessagingLogin(admin);
});

afterAll(async () => {
  await login?.close();
  await cleanupOrg(admin, ORG);
  await admin.end({ timeout: 2 });
});

describe('messaging claim stage on the real database (R5-45, AT-M2-35)', () => {
  it('re-plans, claims, closes and purges as trace_messaging_worker with no org; rows parse; batches of at most 50', async () => {
    login.opened.length = 0;
    const { queue, batches } = recordingQueue();
    const result = await messagesClaimFor(envOf(queue), login.open, { sink: () => {} });
    // Every part ran on the cross-org stage, never bound to an org: one re-plan batch or more (M2-REV-20), the claim,
    // the close and purge.
    expect(login.opened.length).toBeGreaterThanOrEqual(3);
    expect(login.opened.every((o) => o.stage === 'messaging_claim' && o.org === null)).toBe(true);
    for (const n of [
      result.replanned,
      result.claimed,
      result.reclaimed,
      result.closedDrives,
      result.purged,
    ]) {
      expect(Number.isInteger(n) && n >= 0).toBe(true);
    }
    expect(result.enqueued).toBe(result.claimed);
    for (const b of batches) expect(b.length).toBeLessThanOrEqual(ENQUEUE_BATCH);
    for (const m of batches.flat())
      expect(MessagesQueueMessage.safeParse(m.body).success).toBe(true);
  });

  it('without the queue binding nothing is claimed; the re-plan, the close and the purge still run', async () => {
    login.opened.length = 0;
    await expect(
      messagesClaimFor(envOf(undefined), login.open, { sink: () => {} }),
    ).rejects.toThrow('binding_unavailable');
    expect(login.opened.length).toBeGreaterThanOrEqual(2);
  });
});

describe('messaging store on the real database (§6.3)', () => {
  it('a message that is not claimed: no context, no rotation, no record (claim lost everywhere)', async () => {
    const msg = newId();
    const claim = newId();
    await login.rolledBack(ORG, async (tx) => {
      const s = sqlMessagingStore(tx, ORG);
      expect(await s.sendContext(msg, claim)).toBeNull();
      expect(await s.recordSend(msg, claim, 'loadsim', `loadsim-${newId()}`)).toBe(false);
      expect(await s.recordSendFailure(msg, claim, 'provider_unavailable', false, true)).toBeNull();
      return null;
    });
    // A rotation for an unclaimed message raises; the consumer reads it as a lost claim (ack, no send).
    const err = await login
      .rolledBack(ORG, (tx) => sqlMessagingStore(tx, ORG).rotateLink(msg, claim, 'a'.repeat(64)))
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(err).not.toBeNull();
    expect(rotateErrorKind(err)).toBe('claim_lost');
  });

  it('reads the seeded templates and parses them (invite, reminder, reschedule; English)', async () => {
    const rows = await login.rolledBack(ORG, async (tx) => {
      const s = sqlMessagingStore(tx, ORG);
      return Promise.all(
        (['invite', 'reminder', 'reschedule'] as const).map((p) => s.template(p, 'email', 'en')),
      );
    });
    for (const t of rows) {
      expect(t).not.toBeNull();
      expect(t?.language).toBe('en');
      expect(t?.version).toBeGreaterThanOrEqual(1);
      expect(t?.bodyTemplate.length).toBeGreaterThan(0);
    }
  });

  it('reads only its own org keys (none in a bare org)', async () => {
    const keys = await login.rolledBack(ORG, (tx) => sqlMessagingStore(tx, ORG).contactKeys([1]));
    expect(keys).toEqual([]);
  });

  it('an event for an unknown provider message is kept as unmatched (R3-5), then rolled back', async () => {
    const outcome = await login.rolledBack(ORG, (tx) =>
      sqlMessagingStore(tx, ORG).recordEvent({
        provider: 'loadsim',
        providerEventId: `ev-${newId()}`,
        providerMessageId: `loadsim-${newId()}`,
        event: 'delivery',
        bounceKind: null,
        occurredAt: new Date().toISOString(),
        orgId: ORG,
      }),
    );
    expect(outcome).toBe('unmatched');
  });

  it('denied: a store call for another org than the job org is refused (42501)', async () => {
    const err = await login
      .rolledBack(OTHER_ORG, (tx) => sqlMessagingStore(tx, ORG).sendContext(newId(), newId()))
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(sqlStateOf(err)).toBe('42501');
  });
});

describe('messaging consumer on the real database (lead decisions b, c, f)', () => {
  it('a stale queue message (no claim holds) is acked without a send', async () => {
    login.opened.length = 0;
    const settled: string[] = [];
    const body = { orgId: ORG, id: newId(), claimId: newId() };
    const message = {
      id: newId(),
      timestamp: new Date(),
      attempts: 1,
      body,
      ack: () => void settled.push('ack'),
      retry: () => void settled.push('retry'),
    };
    const batch = {
      queue: 'trace-messages-dev',
      messages: [message],
      ackAll: () => {},
      retryAll: () => {},
    } as unknown as MessageBatch<unknown>;
    const consumer = createMessagesConsumer((env, c) =>
      messagingDepsFor(env, c, { open: login.open, sink: () => {} }),
    );
    await consumer(batch, envOf(), ctx);
    expect(settled).toEqual(['ack']);
    expect(login.opened).toEqual([{ stage: 'messaging', org: ORG }]);
  });
});

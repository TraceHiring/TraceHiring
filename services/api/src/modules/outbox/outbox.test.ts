// AT-D18 (api half): the demo outbox never reaches production or a real address, and stores no address
// (spec D1-1, D1-2, L-11). The store runs on a fake of the DO SQLite surface that interprets only OUTBOX_SQL; a
// real-DO test needs the OUTBOX binding in the test pool's config (lead request).
import {
  createMessaging,
  MessagingInputError,
  MessagingMockInProductionError,
  OutboxMessagingV2,
  type MessagingEnv,
} from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { OUTBOX_KEEP, OUTBOX_KINDS, OutboxStore, outboxKindOf } from './outbox-store.js';
import { fakeOutboxNamespace, fakeOutboxSql } from './outbox.test-helpers.js';
import { createDemoOutbox, demoOutboxEnabled, outboxV2Store } from './outbox-writer.js';

const ORG = '11111111-1111-4111-8111-111111111111';

const message = (to = 'cand01@example.test', key = 'k1') => ({
  kind: 'otp' as const,
  to,
  candidateLabel: 'Candidate 1',
  bodyText: 'Your Trace sign-in code is 123456.',
  idempotencyKey: key,
});

describe('demoOutboxEnabled', () => {
  it.each([
    [{ TRACE_ENV: 'dev', DEMO_OUTBOX: '1' }, true],
    [{ TRACE_ENV: 'staging', DEMO_OUTBOX: '1' }, true],
    [{ TRACE_ENV: 'production', DEMO_OUTBOX: '1' }, false],
    [{ TRACE_ENV: 'staging', DEMO_OUTBOX: '0' }, false],
    [{ DEMO_OUTBOX: '1' }, false],
    [{ TRACE_ENV: '', DEMO_OUTBOX: '1' }, false],
    // Only the environments the vendors mock accepts (createMessaging refuses every other value).
    [{ TRACE_ENV: 'preview', DEMO_OUTBOX: '1' }, false],
    [{ TRACE_ENV: 'Production', DEMO_OUTBOX: '1' }, false],
  ])('%j -> %s', (env, expected) => {
    expect(demoOutboxEnabled(env)).toBe(expected);
  });
});

describe('createDemoOutbox', () => {
  it('has no writer in production, with the switch off, or without the binding', () => {
    const ns = fakeOutboxNamespace();
    expect(createDemoOutbox({ TRACE_ENV: 'production', DEMO_OUTBOX: '1' }, ns)).toBeNull();
    expect(createDemoOutbox({ TRACE_ENV: 'staging' }, ns)).toBeNull();
    expect(createDemoOutbox({ TRACE_ENV: 'staging', DEMO_OUTBOX: '1' }, undefined)).toBeNull();
  });

  it('refuses a recipient outside @example.test and writes nothing', async () => {
    const ns = fakeOutboxNamespace();
    const outbox = createDemoOutbox({ TRACE_ENV: 'dev', DEMO_OUTBOX: '1' }, ns);
    for (const to of ['someone@gmail.com', 'cand01@example.test.evil.com', 'CAND@example.test']) {
      await expect(outbox?.write(ORG, message(to))).rejects.toThrow(/^outbox_recipient_refused$/);
    }
    expect(ns.stores.size).toBe(0);
  });

  it('writes one entry per idempotency key, per org, newest first, and stores no address', async () => {
    const ns = fakeOutboxNamespace();
    const outbox = createDemoOutbox({ TRACE_ENV: 'dev', DEMO_OUTBOX: '1' }, ns);
    await outbox?.write(ORG, message('cand01@example.test', 'k1'));
    await outbox?.write(ORG, message('cand01@example.test', 'k1'));
    await outbox?.write(ORG, { ...message('cand01@example.test', 'k2'), kind: 'invite' });
    const entries = (await outbox?.list(ORG)) ?? [];
    expect(entries.map((e) => e.kind)).toEqual(['invite', 'otp']);
    expect(JSON.stringify(entries)).not.toContain('@example.test');
    expect(await outbox?.list('22222222-2222-4222-8222-222222222222')).toEqual([]);
  });
});

describe('createDemoOutbox through the vendors Messaging mock', () => {
  it('createMessaging itself refuses production and a missing TRACE_ENV', () => {
    const store = { append: async () => ({ id: 'x', created: true }), list: async () => [] };
    expect(() => createMessaging('production', store)).toThrow(MessagingMockInProductionError);
    expect(() => createMessaging(undefined as unknown as MessagingEnv, store)).toThrow(
      MessagingMockInProductionError,
    );
  });

  it('a message the vendors mock refuses (empty body) writes nothing', async () => {
    const ns = fakeOutboxNamespace();
    const outbox = createDemoOutbox({ TRACE_ENV: 'staging', DEMO_OUTBOX: '1' }, ns);
    await expect(outbox?.write(ORG, { ...message(), bodyText: '' })).rejects.toBeInstanceOf(
      MessagingInputError,
    );
    expect(await outbox?.list(ORG)).toEqual([]);
  });

  it('the DO append is idempotent and answers the first entry id', () => {
    const store = new OutboxStore(fakeOutboxSql());
    const entry = {
      kind: 'invite' as const,
      candidateLabel: 'Candidate 2',
      bodyText: 'x',
      idempotencyKey: 'k',
    };
    expect(store.append(entry, 'id-1', '2026-10-17T08:00:00.000Z')).toEqual({
      id: 'id-1',
      created: true,
    });
    expect(store.append(entry, 'id-2', '2026-10-17T08:00:01.000Z')).toEqual({
      id: 'id-1',
      created: false,
    });
    expect(store.list()).toHaveLength(1);
  });
});

describe('OutboxStore', () => {
  it('keeps at most OUTBOX_KEEP entries', () => {
    const sql = fakeOutboxSql();
    const store = new OutboxStore(sql);
    for (let i = 0; i < OUTBOX_KEEP + 5; i += 1) {
      store.append(
        { kind: 'otp', candidateLabel: 'Candidate 1', bodyText: 'x', idempotencyKey: `k${i}` },
        `id${i}`,
        '2026-10-17T08:00:00.000Z',
      );
    }
    expect(sql.rows.length).toBe(OUTBOX_KEEP);
    expect(store.list(1)[0]?.id).toBe(`id${OUTBOX_KEEP + 4}`);
  });
});

// DB-8 (lead-part review; build-notes "B1 first reviews" a): the demo outbox holds all four purposes, and the kind is
// mapped exhaustively both ways (a stored value outside the four fails closed instead of turning into `otp`).
describe('outbox kinds (DB-8)', () => {
  it.each(OUTBOX_KINDS)('stores and lists a %s entry as itself', (kind) => {
    const store = new OutboxStore(fakeOutboxSql());
    store.append(
      { kind, candidateLabel: 'Candidate 3', bodyText: 'x', idempotencyKey: `k-${kind}` },
      `id-${kind}`,
      '2026-10-17T08:00:00.000Z',
    );
    expect(store.list().map((e) => e.kind)).toEqual([kind]);
  });

  it.each(OUTBOX_KINDS)('outboxKindOf maps %s to itself', (kind) => {
    expect(outboxKindOf(kind)).toBe(kind);
  });

  it('outboxKindOf refuses anything else (no silent otp)', () => {
    for (const bad of ['', 'Invite', 'sms', null, 3]) {
      expect(() => outboxKindOf(bad)).toThrow(/^outbox_kind_unknown$/);
    }
  });

  it('a stored row with an unknown kind fails the list closed', () => {
    const sql = fakeOutboxSql();
    const store = new OutboxStore(sql);
    store.append(
      { kind: 'otp', candidateLabel: 'Candidate 1', bodyText: 'x', idempotencyKey: 'k' },
      'id-1',
      '2026-10-17T08:00:00.000Z',
    );
    const row = sql.rows[0];
    if (row !== undefined) row.kind = 'carrier_pigeon';
    expect(() => store.list()).toThrow(/^outbox_kind_unknown$/);
  });

  it.each(OUTBOX_KINDS)(
    'Messaging v2 over the demo outbox delivers a %s message to the org DO (no address stored)',
    async (purpose) => {
      const ns = fakeOutboxNamespace();
      const store = outboxV2Store({ TRACE_ENV: 'dev', DEMO_OUTBOX: '1' }, ns, ORG, 'Candidate 4');
      if (store === null) throw new Error('store');
      await new OutboxMessagingV2('dev', store).send({
        orgId: ORG,
        channel: 'email',
        purpose,
        to: 'cand04@example.test',
        subject: 'Synthetic subject',
        bodyText: 'Synthetic body.',
        idempotencyKey: `${purpose}:1`,
      });
      const entries = ns.stores.get(ORG)?.list() ?? [];
      expect(entries.map((e) => [e.kind, e.candidateLabel])).toEqual([[purpose, 'Candidate 4']]);
      expect(JSON.stringify(entries)).not.toContain('@example.test');
    },
  );

  it('the v2 store exists only where the demo outbox does (dev or staging, switch on, binding)', () => {
    const ns = fakeOutboxNamespace();
    const label = 'Candidate 1';
    expect(outboxV2Store({ TRACE_ENV: 'production', DEMO_OUTBOX: '1' }, ns, ORG, label)).toBeNull();
    expect(outboxV2Store({ TRACE_ENV: 'dev' }, ns, ORG, label)).toBeNull();
    expect(outboxV2Store({ TRACE_ENV: 'dev', DEMO_OUTBOX: '1' }, undefined, ORG, label)).toBeNull();
  });
});

// A drive row's OTP email (R5-22, R5-47; §6.3): the recipient ciphertext is decrypted in memory with the org's
// contacts key (DevKeyManager here), sent through Messaging v2 (the demo outbox here) and dropped; the outbox keeps
// the kind, label and body, never the address. Production and an unbuildable key manager fail closed (E18, AT-M2-33).
// Synthetic data only.
import { encryptField } from '@trace/pii-crypto';
import { DevKeyManager } from '@trace/vendors';
import { describe, expect, it, vi } from 'vitest';
import { keyManagerFromEnv } from '../candidates/org-keys.js';
import { messagingFromEnv } from '../messages/messaging-env.js';
import { fakeOutboxNamespace } from '../outbox/outbox.test-helpers.js';
import { ORG } from './candidate.test-helpers.js';
import { createOtpMailer, type OtpMail } from './otp-mail.js';
import { MIN, T0, at, m2Setup } from './schedule.test-helpers.js';

const ADDRESS = 'cand07@example.test';
const OUTBOX_ENV = { TRACE_ENV: 'dev', DEMO_OUTBOX: '1', MESSAGING_EMAIL_PROVIDER: 'outbox' };

const world = async () => {
  const km = new DevKeyManager('dev', { kek: crypto.getRandomValues(new Uint8Array(32)) });
  const dk = await km.generateDataKey(ORG, 'contacts', { keyVersion: 1 });
  const emailCt = await encryptField(
    dk.plaintext,
    { orgId: ORG, field: 'email', keyVersion: 1 },
    ADDRESS,
  );
  const mail: OtpMail = {
    orgId: ORG,
    candidateLabel: 'Candidate 7',
    purpose: 'lobby',
    code: '246810',
    idempotencyKey: 'challenge-7',
    recipient: { emailCt, keyVersion: 1 },
    contactsKey: {
      purpose: 'contacts',
      keyVersion: 1,
      kmsKeyRef: dk.kmsKeyRef,
      wrappedDek: dk.wrapped,
    },
  };
  const ns = fakeOutboxNamespace();
  return { km, mail, ns };
};

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (err) {
    return err instanceof Error ? err.message : 'non-error';
  }
};

describe('createOtpMailer', () => {
  it.each(['lobby', 'manage'] as const)(
    'sends the %s copy to the decrypted address; the outbox keeps no address',
    async (purpose) => {
      const { km, mail, ns } = await world();
      const mailer = createOtpMailer({
        keyManager: () => km,
        messaging: messagingFromEnv(OUTBOX_ENV, fetch, ns),
      });
      await mailer.send({ ...mail, purpose });
      const entries = ns.stores.get(ORG)?.list() ?? [];
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ kind: 'otp', candidateLabel: 'Candidate 7' });
      expect(entries[0]?.bodyText).toContain('246810');
      expect(entries[0]?.bodyText).toContain(
        purpose === 'manage' ? 'change your test time' : 'sign-in code',
      );
      expect(JSON.stringify(entries)).not.toContain(ADDRESS);
    },
  );

  it('a key of another org, a broken ciphertext or no key manager is unavailable (no plaintext fallback)', async () => {
    const { km, mail, ns } = await world();
    const messaging = messagingFromEnv(OUTBOX_ENV, fetch, ns);
    const mailer = createOtpMailer({ keyManager: () => km, messaging });
    expect(
      await code(mailer.send({ ...mail, orgId: '22222222-2222-4222-8222-222222222222' })),
    ).toBe('unavailable');
    expect(
      await code(mailer.send({ ...mail, recipient: { emailCt: 'v1.1.AAAA', keyVersion: 1 } })),
    ).toBe('unavailable');
    expect(await code(createOtpMailer({ keyManager: () => null, messaging }).send(mail))).toBe(
      'unavailable',
    );
    expect(ns.stores.get(ORG)?.list() ?? []).toEqual([]);
  });

  it('production, the switch off, or an unknown provider has no messaging (fail closed)', async () => {
    const { km, mail, ns } = await world();
    for (const env of [
      { ...OUTBOX_ENV, TRACE_ENV: 'production' },
      { ...OUTBOX_ENV, DEMO_OUTBOX: '0' },
      { ...OUTBOX_ENV, MESSAGING_EMAIL_PROVIDER: 'carrier' },
      { ...OUTBOX_ENV, MESSAGING_EMAIL_PROVIDER: 'ses' },
    ]) {
      const mailer = createOtpMailer({
        keyManager: () => km,
        messaging: messagingFromEnv(env, fetch, ns),
      });
      expect(await code(mailer.send(mail))).toBe('unavailable');
    }
    expect(ns.stores.size).toBe(0);
  });
});

describe('keyManagerFromEnv (AT-M2-33 api half)', () => {
  const kek = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  it('builds the dev key manager in dev', () => {
    expect(
      keyManagerFromEnv({
        TRACE_ENV: 'dev',
        KEY_MANAGER_PROVIDER: 'dev',
        KEY_MANAGER_DEV_KEK: kek,
      }),
    ).not.toBeNull();
  });
  it('production refuses dev; staging with kms and no ARN or credentials fails closed', () => {
    expect(
      keyManagerFromEnv({
        TRACE_ENV: 'production',
        KEY_MANAGER_PROVIDER: 'dev',
        KEY_MANAGER_DEV_KEK: kek,
      }),
    ).toBeNull();
    expect(
      keyManagerFromEnv({ TRACE_ENV: 'staging', KEY_MANAGER_PROVIDER: 'kms', KMS_KEY_ARN: '' }),
    ).toBeNull();
    expect(keyManagerFromEnv({ TRACE_ENV: 'dev', KEY_MANAGER_PROVIDER: 'dev' })).toBeNull();
    expect(keyManagerFromEnv({})).toBeNull();
  });

  it('one KeyManager per isolate and env, so its 300 s unwrap cache lasts across sends (DB-B2-5)', async () => {
    const kekBytes = crypto.getRandomValues(new Uint8Array(32));
    const env = {
      TRACE_ENV: 'dev',
      KEY_MANAGER_PROVIDER: 'dev',
      KEY_MANAGER_DEV_KEK: btoa(String.fromCharCode(...kekBytes)),
    };
    const first = keyManagerFromEnv(env);
    expect(first).not.toBeNull();
    expect(keyManagerFromEnv({ ...env })).toBe(first);
    // A different env value builds a different manager.
    const otherKek = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
    expect(keyManagerFromEnv({ ...env, KEY_MANAGER_DEV_KEK: otherKek })).not.toBe(first);

    // Two OTP sends through the candidate wiring (`keyManager: () => keyManagerFromEnv(env)`) unwrap once.
    const dk = await new DevKeyManager('dev', { kek: kekBytes }).generateDataKey(ORG, 'contacts', {
      keyVersion: 1,
    });
    const emailCt = await encryptField(
      dk.plaintext,
      { orgId: ORG, field: 'email', keyVersion: 1 },
      ADDRESS,
    );
    const unwrap = vi.spyOn(DevKeyManager.prototype, 'unwrap');
    try {
      const ns = fakeOutboxNamespace();
      const mailer = createOtpMailer({
        keyManager: () => keyManagerFromEnv(env),
        messaging: messagingFromEnv(OUTBOX_ENV, fetch, ns),
      });
      const mail: OtpMail = {
        orgId: ORG,
        candidateLabel: 'Candidate 8',
        purpose: 'lobby',
        code: '135790',
        idempotencyKey: 'challenge-8',
        recipient: { emailCt, keyVersion: 1 },
        contactsKey: {
          purpose: 'contacts',
          keyVersion: 1,
          kmsKeyRef: dk.kmsKeyRef,
          wrappedDek: dk.wrapped,
        },
      };
      await mailer.send(mail);
      await mailer.send({ ...mail, idempotencyKey: 'challenge-9' });
      expect(ns.stores.get(ORG)?.list() ?? []).toHaveLength(2);
      expect(unwrap).toHaveBeenCalledTimes(1);
    } finally {
      unwrap.mockRestore();
    }
  });
});

describe('no address or code in a log line or a thrown message (AT-M2-19, B2-SR-4)', () => {
  const CODE = '482916';
  /** A drive row in its lobby whose recipient is a real ciphertext of ADDRESS under a DevKeyManager key. */
  const lobbyRow = async () => {
    const ctx = await m2Setup();
    const km = new DevKeyManager('dev', { kek: crypto.getRandomValues(new Uint8Array(32)) });
    const dk = await km.generateDataKey(ORG, 'contacts', { keyVersion: 1 });
    ctx.fake.addDrive();
    const slot = ctx.fake.addSlot({ startsAt: at(T0 + 20 * MIN) });
    const inv = ctx.fake.addDriveInvitation(slot, { status: 'created' });
    ctx.fake.recipients.set(inv.id, {
      emailCt: await encryptField(
        dk.plaintext,
        { orgId: ORG, field: 'email', keyVersion: 1 },
        ADDRESS,
      ),
      keyVersion: 1,
    });
    ctx.fake.orgKeys.set(`${ORG}:contacts:1`, {
      orgId: ORG,
      purpose: 'contacts',
      keyVersion: 1,
      kmsKeyRef: dk.kmsKeyRef,
      wrappedDek: dk.wrapped,
    });
    const send = () =>
      ctx.run('messagingSend', {
        invitationId: inv.id,
        orgId: ORG,
        code: CODE,
        idempotencyKey: 'challenge-hygiene',
      });
    return { ctx, km, inv, send };
  };
  const leaks = (texts: readonly string[]) =>
    [ADDRESS, CODE].filter((v) => texts.some((t) => t.includes(v)));

  it('a sent OTP logs nothing; the address only reaches the messaging adapter', async () => {
    const { ctx, km, inv, send } = await lobbyRow();
    const sent: string[] = [];
    ctx.deps.mailer = createOtpMailer({
      keyManager: () => km,
      messaging: () => ({
        send: async (m) => {
          sent.push(m.to);
          return { provider: 'outbox', providerMessageId: 'synthetic-1', status: 'accepted' };
        },
      }),
    });
    expect(await send()).toEqual({ ok: true });
    expect(sent).toEqual([ADDRESS]);
    expect(ctx.lines).toEqual([]);
    expect(inv.status).toBe('sent');
  });

  it('a send failure carrying the address and code in its message is the constant unavailable', async () => {
    const { ctx, km, inv, send } = await lobbyRow();
    ctx.deps.mailer = createOtpMailer({
      keyManager: () => km,
      messaging: () => ({
        send: async (m) => {
          throw new Error(`refused ${m.to}: ${m.bodyText}`);
        },
      }),
    });
    const thrown = await send().then(
      () => 'ok',
      (err: unknown) => (err instanceof Error ? err.message : 'non-error'),
    );
    expect(thrown).toBe('unavailable');
    expect(leaks([thrown, ...ctx.lines])).toEqual([]);
    expect(inv.status).toBe('created');
  });

  it('a key manager or adapter that throws outside the mailer’s guard logs only the constant event', async () => {
    const { ctx, send } = await lobbyRow();
    ctx.deps.mailer = createOtpMailer({
      keyManager: () => {
        throw new Error(`kms down while sending ${CODE} to ${ADDRESS}`);
      },
      messaging: () => null,
    });
    const thrown = await send().then(
      () => 'ok',
      (err: unknown) => (err instanceof Error ? err.message : 'non-error'),
    );
    expect(thrown).toBe('unavailable');
    expect(ctx.lines).toHaveLength(1);
    expect(ctx.lines[0]).toContain('candidate_rpc.failed');
    expect(leaks([thrown, ...ctx.lines])).toEqual([]);
  });
});

// The trace-messages consumer (specs/m2-scheduling-invites.md §6.3, §6.4, E17, E18, R2-4, R3-6, R5-9; Wave 2 lead
// decisions b, c, d, f): an invite is decrypted in memory, rotated under the claim and sent with the claim's idempotency
// key; a reminder carries no link and rotates nothing; a lost claim acks without a send; configuration gaps fail closed
// with provider_unavailable (not final) and never send; retries happen only when record_send_failure says 'queued'.
import { KeyManagerError, MessagingSendError } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import {
  BATCH_CONCURRENCY,
  IN_FLIGHT_RETRY_SECONDS,
  RECORD_SEND_RETRY_MS,
  createMessagesConsumer,
  handleMessage,
} from './consumer.js';
import {
  CTX,
  ENV,
  INVITATION,
  ORG,
  ORIGIN,
  SYNTH,
  batchOf,
  claim,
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
import { FINAL_ATTEMPT } from './rate-limit.js';
import { MESSAGING_BAD_ROW, type MessagingDb } from './store.js';

describe('handleMessage: the happy paths', () => {
  it('sends an invite: rotated link under the claim, idempotency key with the claim, message id, then sent', async () => {
    const w = await world();
    const m = plan(w, { purpose: 'invite' });
    const body = claim(w, m);
    const sender = scriptedSender();
    const s = await handleMessage(body, 1, depsOf(w, { messaging: sender }));
    expect(s).toEqual({ action: 'ack', outcome: 'sent' });

    expect(sender.sent).toHaveLength(1);
    const sent = sender.sent[0]!;
    expect(sent.to).toBe(SYNTH.email);
    expect(sent.orgId).toBe(ORG);
    expect(sent.purpose).toBe('invite');
    expect(sent.channel).toBe('email');
    expect(sent.idempotencyKey).toBe(`${m.idempotencyKey}:${body.claimId}`);
    expect(sent.outboundMessageId).toBe(m.id);
    expect(sent.bodyText).toContain(`Hello ${SYNTH.firstName},`);

    // Only the SHA-256 of the token in the email reached the database; the token version moved by one.
    const token = /\/i#([A-Za-z0-9_-]{43})/.exec(sent.bodyText)?.[1];
    expect(token).toBeDefined();
    expect(sent.bodyText).toContain(`${ORIGIN}/i#${token}`);
    const inv = w.invitations.get(INVITATION)!;
    expect(inv.linkTokenHash).toBe(await sha256Hex(token!));
    expect(inv.tokenVersion).toBe(2);
    expect(inv.status).toBe('sent');

    expect(m.status).toBe('sent');
    expect(m.providerMessageId).toBe('loadsim-pm-1');
    expect(w.calls).toEqual(['send_context', 'template', 'contact_keys', 'rotate', 'record_send']);
  });

  it('sends a reminder with no link and no rotation', async () => {
    const w = await world();
    const m = plan(w, { purpose: 'reminder', idempotencyKey: `${INVITATION}:reminder:0:1` });
    const sender = scriptedSender();
    expect((await handleMessage(claim(w, m), 1, depsOf(w, { messaging: sender }))).outcome).toBe(
      'sent',
    );
    expect(sender.sent[0]!.bodyText).not.toContain('/i#');
    expect(w.calls).not.toContain('rotate');
    expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(1);
  });

  it('M3b: an extra_time message goes like a reminder: no link, no rotation, marked before the send', async () => {
    const w = await world();
    w.invitations.get(INVITATION)!.status = 'otp_verified';
    const m = plan(w, {
      purpose: 'extra_time',
      idempotencyKey: `${INVITATION}:extra_time:${ORG}`,
    });
    const sender = scriptedSender();
    const deps = depsOf(w, { messaging: sender, candidateOrigin: null });
    expect((await handleMessage(claim(w, m), 1, deps)).outcome).toBe('sent');
    expect(sender.sent[0]).toMatchObject({ purpose: 'extra_time', outboundMessageId: m.id });
    expect(sender.sent[0]!.bodyText).not.toContain('/i#');
    expect(w.calls).toContain('mark_send');
    expect(w.calls).not.toContain('rotate');
    expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(1);
  });

  it('a reminder still goes when the candidate app origin is missing (it carries no link)', async () => {
    const w = await world();
    const m = plan(w, { purpose: 'reminder', idempotencyKey: `${INVITATION}:reminder:0:1` });
    const s = await handleMessage(claim(w, m), 1, depsOf(w, { candidateOrigin: null }));
    expect(s.outcome).toBe('sent');
  });

  it('a reschedule rotates the link like an invite', async () => {
    const w = await world();
    w.invitations.get(INVITATION)!.status = 'otp_verified';
    const m = plan(w, {
      purpose: 'reschedule',
      idempotencyKey: `${INVITATION}:reschedule:${INVITATION}`,
    });
    const sender = scriptedSender();
    expect((await handleMessage(claim(w, m), 1, depsOf(w, { messaging: sender }))).outcome).toBe(
      'sent',
    );
    expect(sender.sent[0]!.bodyText).toMatch(/\/i#[A-Za-z0-9_-]{43}/);
    // otp_verified stays (record_send moves only created → sent).
    expect(w.invitations.get(INVITATION)!.status).toBe('otp_verified');
    expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(2);
  });
});

describe('handleMessage: no send', () => {
  it('acks without a send when the claim no longer holds (sent already, E17)', async () => {
    const w = await world();
    const m = plan(w);
    const body = claim(w, m);
    m.status = 'sent';
    const sender = scriptedSender();
    expect(await handleMessage(body, 1, depsOf(w, { messaging: sender }))).toEqual({
      action: 'ack',
      outcome: 'claim_lost',
    });
    expect(sender.attempts).toHaveLength(0);
  });

  it.each(['started', 'submitted', 'expired', 'revoked', 'blocked_age'])(
    'fails a message for a %s invitation as invitation_closed, final, without a send',
    async (status) => {
      const w = await world();
      w.invitations.get(INVITATION)!.status = status;
      const m = plan(w, { purpose: 'reminder', idempotencyKey: `${INVITATION}:reminder:0:1` });
      const sender = scriptedSender();
      const s = await handleMessage(claim(w, m), 1, depsOf(w, { messaging: sender }));
      expect(s).toEqual({ action: 'ack', outcome: 'failed_invitation_closed' });
      expect(m.status).toBe('failed');
      expect(m.lastErrorCode).toBe('invitation_closed');
      expect(sender.attempts).toHaveLength(0);
    },
  );

  it('lead decision b: no adapter (provider outbox) records provider_unavailable, not final, retries, never sends', async () => {
    const w = await world();
    const m = plan(w);
    const s = await handleMessage(claim(w, m), 1, depsOf(w, { messaging: null }));
    expect(s).toMatchObject({ action: 'retry', outcome: 'retry_provider_unavailable' });
    expect(m.status).toBe('queued');
    expect(m.attempts).toBe(1);
    expect(m.lastErrorCode).toBe('provider_unavailable');
    expect(w.calls).not.toContain('rotate');
  });

  it('lead decision d: an invite without a candidate app origin fails closed before any rotation', async () => {
    const w = await world();
    const m = plan(w);
    const sender = scriptedSender();
    const s = await handleMessage(
      claim(w, m),
      1,
      depsOf(w, { candidateOrigin: null, messaging: sender }),
    );
    expect(s).toMatchObject({ action: 'retry', outcome: 'retry_provider_unavailable' });
    expect(sender.attempts).toHaveLength(0);
    expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(1);
  });

  it('B3-SR-4, DB-B3-4 (interim): a newer template than the planned one is never rendered, and is not final', async () => {
    const w = await world();
    // A later migration released invite v2; the message was planned with v1, and message_template returns the newest.
    const v2 = { ...w.templates[0]!, id: '5d0c6a52-41f3-4b8e-9c27-1e6f0a3b7d99', version: 2 };
    const inner = fakeDb(w);
    const db: MessagingDb = {
      run: (orgId, fn) =>
        inner.run(orgId, (s) =>
          fn({ ...s, template: async (...a) => (await s.template(...a), v2) }),
        ),
    };
    const m = plan(w);
    const sender = scriptedSender();
    const body = claim(w, m);
    const s = await handleMessage(body, 1, depsOf(w, { db, messaging: sender }));
    expect(s).toMatchObject({ action: 'retry', outcome: 'retry_render_failed' });
    expect(m.status).toBe('queued');
    expect(m.lastErrorCode).toBe('render_failed');
    expect(w.calls).not.toContain('rotate');
    expect(sender.attempts).toHaveLength(0);
    // The queue's last delivery acks to the reclaim (NEW-B3-1); the DB's 8th attempt ends it.
    const last = await handleMessage(body, FINAL_ATTEMPT, depsOf(w, { db, messaging: sender }));
    expect(last).toEqual({ action: 'ack', outcome: 'deferred_to_reclaim' });
    expect(m.status).toBe('queued');
  });

  it('E18: no key manager or KMS unavailable retries as crypto_unavailable; a missing key is final', async () => {
    const w = await world();
    const a = plan(w);
    expect((await handleMessage(claim(w, a), 1, depsOf(w, { keys: null }))).outcome).toBe(
      'retry_crypto_unavailable',
    );

    const kmsDown = {
      generateDataKey: () => Promise.reject(new KeyManagerError('kms_unavailable')),
      unwrap: () => Promise.reject(new KeyManagerError('kms_unavailable')),
    };
    const b = plan(w);
    expect((await handleMessage(claim(w, b), 1, depsOf(w, { keys: kmsDown }))).outcome).toBe(
      'retry_crypto_unavailable',
    );

    const wrongKey = {
      generateDataKey: () => Promise.reject(new KeyManagerError('unwrap_failed')),
      unwrap: () => Promise.reject(new KeyManagerError('unwrap_failed')),
    };
    const c = plan(w);
    expect((await handleMessage(claim(w, c), 1, depsOf(w, { keys: wrongKey }))).outcome).toBe(
      'failed_crypto_unavailable',
    );

    w.keys.set(ORG, []);
    const d = plan(w);
    expect((await handleMessage(claim(w, d), 1, depsOf(w))).outcome).toBe(
      'failed_crypto_unavailable',
    );
    // Nothing was rotated on any of these paths.
    expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(1);
    expect([a, b, c, d].map((m) => m.attempts)).toEqual([1, 1, 1, 1]);
  });

  it.each([
    ['name', { nameKeyVersion: 2 }],
    ['contact', { contactKeyVersion: 2 }],
  ])(
    'DB-B3-8: a stored %s key version that is not the ciphertext’s is final crypto_unavailable, no send',
    async (_label, patch) => {
      const w = await world();
      Object.assign(w.invitations.get(INVITATION)!, patch);
      const m = plan(w);
      const sender = scriptedSender();
      const s = await handleMessage(claim(w, m), 1, depsOf(w, { messaging: sender }));
      expect(s).toEqual({ action: 'ack', outcome: 'failed_crypto_unavailable' });
      expect(m.status).toBe('failed');
      expect(sender.attempts).toHaveLength(0);
      expect(w.calls).not.toContain('contact_keys');
      expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(1);
    },
  );

  it('a ciphertext that does not decrypt is final crypto_unavailable', async () => {
    const w = await world();
    const inv = w.invitations.get(INVITATION)!;
    inv.emailCt = inv.emailCt.slice(0, -4) + (inv.emailCt.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    const m = plan(w);
    expect((await handleMessage(claim(w, m), 1, depsOf(w))).outcome).toBe(
      'failed_crypto_unavailable',
    );
  });
});

describe('handleMessage: database errors and lost claims', () => {
  it('a database error before anything is recorded retries with backoff and reports a constant error', async () => {
    const w = await world();
    const m = plan(w);
    w.failNext.set('send_context', Object.assign(new Error('boom detail'), { code: '08006' }));
    const reports: unknown[] = [];
    const deps = depsOf(w, { reporter: { capture: (e) => reports.push(e) }, release: 'dev' });
    const s = await handleMessage(claim(w, m), 3, deps);
    expect(s).toEqual({ action: 'retry', delaySeconds: 20, outcome: 'db_error' });
    expect(reports).toHaveLength(1);
    expect(JSON.stringify(reports)).not.toContain('boom detail');
    expect(deps.lines.join('\n')).toContain('"sqlstate":"08006"');
  });

  const badRow = (): Error => new Error(MESSAGING_BAD_ROW);
  const sqlError = (code: string): Error => Object.assign(new Error('detail'), { code });

  it.each([
    ['send_context', 'a context row of an unexpected shape', badRow],
    ['template', 'a template row of an unexpected shape', badRow],
    ['send_context', 'a 22023 refusal', () => sqlError('22023')],
    ['contact_keys', 'a 42501 refusal', () => sqlError('42501')],
    ['rotate', 'a 22023 rotation refusal', () => sqlError('22023')],
  ])(
    'B3-SR-2, DB-B3-6: %s with %s is permanent: failed unknown, attempts advanced, acked, never sent',
    async (step, _label, err) => {
      const w = await world();
      const m = plan(w);
      w.failNext.set(step, err());
      const sender = scriptedSender();
      const s = await handleMessage(claim(w, m), 1, depsOf(w, { messaging: sender }));
      expect(s).toEqual({ action: 'ack', outcome: 'failed_unknown' });
      expect(m.status).toBe('failed');
      expect(m.lastErrorCode).toBe('unknown');
      expect(m.attempts).toBe(1);
      expect(sender.attempts).toHaveLength(0);
      // The 15-minute reclaim no longer picks it up.
      w.now += 16 * 60_000;
      expect(claimDue(w, 10)).toEqual([]);
    },
  );

  it('B3-SR-2: a transient database error on the queue’s last delivery ends the message failed', async () => {
    const w = await world();
    const m = plan(w);
    w.failNext.set('send_context', sqlError('08006'));
    const s = await handleMessage(claim(w, m), FINAL_ATTEMPT, depsOf(w));
    expect(s).toEqual({ action: 'ack', outcome: 'failed_unknown' });
    expect(m.status).toBe('failed');
    expect(m.lastErrorCode).toBe('unknown');
  });

  it('B3-SR-2: when the failure cannot be recorded either, it acks with a constant counter (no retry)', async () => {
    const w = await world();
    const m = plan(w);
    w.failNext.set('send_context', badRow());
    w.failNext.set('record_failure', sqlError('08006'));
    const deps = depsOf(w);
    const s = await handleMessage(claim(w, m), 1, deps);
    expect(s).toEqual({ action: 'ack', outcome: 'failure_unrecorded' });
    expect(m.status).toBe('queued');
    expect(deps.lines.join('\n')).toContain('"event":"messaging.failure_unrecorded"');
  });

  it('a transient error recording a send failure retries before the last delivery, acks on it', async () => {
    const w = await world();
    const a = plan(w);
    w.failNext.set('record_failure', sqlError('08006'));
    const early = await handleMessage(
      claim(w, a),
      2,
      depsOf(w, { messaging: scriptedSender([new MessagingSendError('provider_unavailable')]) }),
    );
    expect(early).toMatchObject({ action: 'retry', outcome: 'db_error' });

    const b = plan(w);
    w.failNext.set('record_failure', sqlError('08006'));
    const last = await handleMessage(
      claim(w, b),
      FINAL_ATTEMPT,
      depsOf(w, { messaging: scriptedSender([new MessagingSendError('provider_unavailable')]) }),
    );
    expect(last).toEqual({ action: 'ack', outcome: 'failure_unrecorded' });

    const c = plan(w);
    w.failNext.set('record_failure', sqlError('22023'));
    const permanent = await handleMessage(
      claim(w, c),
      1,
      depsOf(w, { messaging: scriptedSender([new MessagingSendError('provider_unavailable')]) }),
    );
    expect(permanent).toEqual({ action: 'ack', outcome: 'failure_unrecorded' });
  });

  /** A db whose record_send throws `err` the first `times` calls. */
  const recordSendFailing = (w: FakeWorld, times: number, err: Error): MessagingDb => {
    const db = fakeDb(w);
    let n = 0;
    return {
      run: (orgId, fn) =>
        db.run(orgId, (s) =>
          fn({
            ...s,
            recordSend: async (...args) => {
              if (n < times) {
                n += 1;
                w.calls.push('record_send');
                throw err;
              }
              return s.recordSend(...args);
            },
          }),
        ),
    };
  };

  it('B3-SR-3, DB-B3-2, SEC-B3-3: a transient record_send error after an accepted send is retried in process: one send, one rotation, the emailed link works', async () => {
    const w = await world();
    const m = plan(w);
    const sender = scriptedSender();
    const slept: number[] = [];
    const deps = depsOf(w, {
      db: recordSendFailing(w, 1, sqlError('08006')),
      messaging: sender,
      sleep: async (ms) => void slept.push(ms),
    });
    expect(await handleMessage(claim(w, m), 1, deps)).toEqual({ action: 'ack', outcome: 'sent' });
    expect(sender.attempts).toHaveLength(1);
    expect(w.calls.filter((c) => c === 'rotate')).toHaveLength(1);
    expect(w.calls.filter((c) => c === 'record_send')).toHaveLength(2);
    expect(slept).toEqual([RECORD_SEND_RETRY_MS[0]]);
    const token = /\/i#([A-Za-z0-9_-]{43})/.exec(sender.sent[0]!.bodyText)?.[1];
    expect(w.invitations.get(INVITATION)!.linkTokenHash).toBe(await sha256Hex(token!));
    expect(m.status).toBe('sent');
  });

  it('B3-SR-3, DB-B3-2: a record_send that keeps failing acks as record_send_lost; never a second send or rotation', async () => {
    const w = await world();
    const m = plan(w);
    const sender = scriptedSender();
    const slept: number[] = [];
    const reports: unknown[] = [];
    const deps = depsOf(w, {
      db: recordSendFailing(w, 99, sqlError('08006')),
      messaging: sender,
      sleep: async (ms) => void slept.push(ms),
      reporter: { capture: (e) => reports.push(e) },
    });
    expect(await handleMessage(claim(w, m), 1, deps)).toEqual({
      action: 'ack',
      outcome: 'record_send_lost',
    });
    expect(sender.attempts).toHaveLength(1);
    expect(w.calls.filter((c) => c === 'rotate')).toHaveLength(1);
    expect(w.calls.filter((c) => c === 'record_send')).toHaveLength(
      RECORD_SEND_RETRY_MS.length + 1,
    );
    expect(slept).toEqual([...RECORD_SEND_RETRY_MS]);
    expect(deps.lines.join('\n')).toMatch(
      /"event":"messaging.record_send_lost".*"sqlstate":"08006"/,
    );
    expect(reports.length).toBeGreaterThan(0);
    // Never recorded as failed: the provider accepted it.
    expect(m.status).toBe('queued');
    expect(w.calls).not.toContain('record_failure');
  });

  it('B3-SR-3: a deterministic record_send error is not retried in process and never resends', async () => {
    const w = await world();
    const m = plan(w);
    const sender = scriptedSender();
    const deps = depsOf(w, { db: recordSendFailing(w, 99, sqlError('22023')), messaging: sender });
    expect((await handleMessage(claim(w, m), 1, deps)).outcome).toBe('record_send_lost');
    expect(w.calls.filter((c) => c === 'record_send')).toHaveLength(1);
    expect(sender.attempts).toHaveLength(1);
  });

  it('a rotation refused for a lost claim acks without a send', async () => {
    const w = await world();
    const m = plan(w);
    const body = claim(w, m);
    w.failNext.set(
      'rotate',
      Object.assign(new Error('TRACE_GUARD: message not claimed'), { code: '42501' }),
    );
    const sender = scriptedSender();
    expect((await handleMessage(body, 1, depsOf(w, { messaging: sender }))).outcome).toBe(
      'claim_lost',
    );
    expect(sender.attempts).toHaveLength(0);
  });

  it('a rotation refused for a closed invitation fails it, final', async () => {
    const w = await world();
    const m = plan(w);
    const body = claim(w, m);
    w.failNext.set(
      'rotate',
      Object.assign(new Error('TRACE_GUARD: invitation_closed'), { code: '42501' }),
    );
    expect((await handleMessage(body, 1, depsOf(w))).outcome).toBe('failed_invitation_closed');
    expect(m.status).toBe('failed');
  });

  it('record_send false (the claim moved during the send) acks', async () => {
    const w = await world();
    const m = plan(w);
    const body = claim(w, m);
    const sender = scriptedSender();
    const deps = depsOf(w, {
      messaging: {
        sendRatePerSecond: () => 50,
        send: async (msg) => {
          const r = await sender.send(msg);
          m.claimId = '5d0c6a52-41f3-4b8e-9c27-1e6f0a3b7d98';
          return r;
        },
      },
    });
    expect(await handleMessage(body, 1, deps)).toEqual({
      action: 'ack',
      outcome: 'claim_lost_after_send',
    });
  });

  it('a record_send_failure that finds the claim gone acks (lead decision f)', async () => {
    const w = await world();
    const m = plan(w);
    const body = claim(w, m);
    const deps = depsOf(w, {
      messaging: {
        sendRatePerSecond: () => 50,
        send: async () => {
          m.claimId = '5d0c6a52-41f3-4b8e-9c27-1e6f0a3b7d97';
          throw new MessagingSendError('provider_unavailable');
        },
      },
    });
    expect(await handleMessage(body, 1, deps)).toEqual({
      action: 'ack',
      outcome: 'failed_provider_unavailable',
    });
  });
});

describe('createMessagesConsumer', () => {
  it('acks a malformed message without logging its body', async () => {
    const w = await world();
    const deps = depsOf(w);
    const raw = fakeMessage({ orgId: ORG, id: 'not-a-uuid', claimId: 'x', extra: SYNTH.email });
    await createMessagesConsumer(deps)(batchOf([raw]), ENV, CTX);
    expect(raw.acks).toBe(1);
    expect(deps.lines.join('\n')).toContain('messaging.message_invalid');
    expect(deps.lines.join('\n')).not.toContain(SYNTH.email);
  });

  it('settles every message of a batch, at most BATCH_CONCURRENCY at once', async () => {
    const w = await world();
    let active = 0;
    let peak = 0;
    const inner = scriptedSender();
    const deps = depsOf(w, {
      messaging: {
        sendRatePerSecond: () => 50,
        send: async (msg) => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 5));
          active -= 1;
          return inner.send(msg);
        },
      },
    });
    const raws = Array.from({ length: 10 }, (_, i) =>
      fakeMessage(claim(w, plan(w, { idempotencyKey: `${INVITATION}:invite:${i}` }))),
    );
    await createMessagesConsumer(() => deps)(batchOf(raws), ENV, CTX);
    expect(raws.every((r) => r.acks === 1 && r.retries === 0)).toBe(true);
    expect(inner.sent).toHaveLength(10);
    expect(peak).toBeLessThanOrEqual(BATCH_CONCURRENCY);
    expect(deps.lines.join('\n')).toMatch(/"event":"messaging.batch".*"size":10.*"sent":10/);
  });

  it('passes env and ctx to the deps factory', async () => {
    const w = await world();
    const seen: unknown[] = [];
    await createMessagesConsumer((env, ctx) => {
      seen.push(env, ctx);
      return depsOf(w);
    })(batchOf([]), ENV, CTX);
    expect(seen).toEqual([ENV, CTX]);
  });

  it('a second delivery of the same (id, claim) while the first is in flight waits, and sends once', async () => {
    const w = await world();
    const m = plan(w);
    const body = claim(w, m);
    const inner = scriptedSender();
    const deps = depsOf(w, {
      messaging: {
        sendRatePerSecond: () => 50,
        send: async (msg) => {
          await new Promise((r) => setTimeout(r, 10));
          return inner.send(msg);
        },
      },
    });
    const a = fakeMessage(body);
    const b = fakeMessage(body);
    const consumer = createMessagesConsumer(deps);
    await Promise.all([consumer(batchOf([a]), ENV, CTX), consumer(batchOf([b]), ENV, CTX)]);
    expect(inner.sent).toHaveLength(1);
    expect(a.acks + b.acks).toBe(1);
    expect([...a.delays, ...b.delays]).toEqual([IN_FLIGHT_RETRY_SECONDS]);
  });
});

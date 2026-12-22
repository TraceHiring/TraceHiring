// M2-REV-4 fix round 1 (m2-fix-B-review-db F1 = review-sec F1): a second delivery of the same {id, claimId} after its
// provider call was marked (an isolate that died before record_send, a duplicate on another isolate, or a transient
// error recording a `timeout`) starts no second provider call: rotate_link_for_send / mark_send_started refuse with
// `TRACE_GUARD: send already started`, the consumer acks with nothing sent or recorded, and the reclaim later ends the
// row failed `timeout`. A recorded transient failure clears the mark, so a real retry still sends. Synthetic data only.
// Fix round 2 (re-review sec 1, db B1, B3): only the delivery that made the provider call records a failure; a delivery
// that fails before its own provider call leaves a marked row as it is and acks.
import { KeyManagerError, MessagingSendError, type KeyManager } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { handleMessage, outcomeBucket, type MessagingDeps } from './consumer.js';
import {
  INVITATION,
  claim,
  claimDue,
  depsOf,
  fakeDb,
  plan,
  scriptedSender,
  world,
  type FakeMessage,
  type FakeWorld,
} from './fakes.test-helpers.js';
import { rotateErrorKind, type MessagingDb } from './store.js';

const sqlError = (code: string): Error => Object.assign(new Error('detail'), { code });

/** A db whose store method `name` throws `err` on the first `times` calls. */
const failing = (
  w: FakeWorld,
  name: 'recordSend' | 'recordSendFailure',
  call: string,
  times: number,
  err: Error,
): MessagingDb => {
  const db = fakeDb(w);
  let n = 0;
  return {
    run: (orgId, fn) =>
      db.run(orgId, (s) =>
        fn({
          ...s,
          [name]: async (...args: never[]) => {
            if (n < times) {
              n += 1;
              w.calls.push(call);
              throw err;
            }
            return (s[name] as (...a: never[]) => Promise<unknown>)(...args);
          },
        }),
      ),
  };
};

describe('M2-REV-4 fix round 1: a redelivery of a marked claim sends nothing', () => {
  it('the refusal reads as send_started and acks in its own bucket', () => {
    const err = Object.assign(new Error('TRACE_GUARD: send already started'), { code: '42501' });
    expect(rotateErrorKind(err)).toBe('send_started');
    expect(outcomeBucket('send_already_started')).toBe('sendStarted');
  });

  it.each(['invite', 'reminder'] as const)(
    '%s: a redelivery after an accepted send whose record was lost: no second send or rotation; the reclaim fails it timeout',
    async (purpose) => {
      const w = await world();
      const m = plan(w, {
        purpose,
        idempotencyKey:
          purpose === 'invite' ? `${INVITATION}:invite:0` : `${INVITATION}:reminder:0:1`,
      });
      const body = claim(w, m);
      const sender = scriptedSender();
      const lost = depsOf(w, {
        messaging: sender,
        db: failing(w, 'recordSend', 'record_send', 99, sqlError('08006')),
      });
      expect((await handleMessage(body, 1, lost)).outcome).toBe('record_send_lost');
      // The same queue message again (the isolate died before its ack, or a duplicate on another isolate).
      const again = depsOf(w, { messaging: sender });
      expect(await handleMessage(body, 2, again)).toEqual({
        action: 'ack',
        outcome: 'send_already_started',
      });
      expect(sender.attempts).toHaveLength(1);
      expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(purpose === 'invite' ? 2 : 1);
      expect(w.calls).not.toContain('record_failure');
      w.now += 16 * 60_000;
      expect(claimDue(w, 10)).toEqual([]);
      expect(m.status).toBe('failed');
      expect(m.lastErrorCode).toBe('timeout');
    },
  );

  it('a transient error recording a timeout retries, and the redelivery sends no second email', async () => {
    const w = await world();
    const m = plan(w);
    const body = claim(w, m);
    const sender = scriptedSender([new MessagingSendError('timeout')]);
    const first = depsOf(w, {
      messaging: sender,
      db: failing(w, 'recordSendFailure', 'record_failure', 1, sqlError('08006')),
    });
    expect(await handleMessage(body, 1, first)).toMatchObject({
      action: 'retry',
      outcome: 'db_error',
    });
    expect((await handleMessage(body, 2, depsOf(w, { messaging: sender }))).outcome).toBe(
      'send_already_started',
    );
    expect(sender.attempts).toHaveLength(1);
    expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(2);
    w.now += 16 * 60_000;
    expect(claimDue(w, 10)).toEqual([]);
    expect(m.lastErrorCode).toBe('timeout');
  });

  it('a recorded transient failure clears the mark: the Queue retry of the same claim sends', async () => {
    const w = await world();
    const m = plan(w);
    const body = claim(w, m);
    const sender = scriptedSender([new MessagingSendError('provider_unavailable')]);
    expect((await handleMessage(body, 1, depsOf(w, { messaging: sender }))).action).toBe('retry');
    expect((await handleMessage(body, 2, depsOf(w, { messaging: sender }))).outcome).toBe('sent');
    expect(sender.attempts).toHaveLength(2);
    expect(m.status).toBe('sent');
  });
});

/** A key manager whose unwrap throws `code` (a fresh isolate with no cached key). */
const kmsDown = (code: 'kms_unavailable' | 'kms_rejected'): KeyManager =>
  ({ unwrap: () => Promise.reject(new KeyManagerError(code)) }) as unknown as KeyManager;

/** How delivery 2 fails before its provider call: changes the world, or returns dependencies and a Queue attempt. */
type Fault = (w: FakeWorld, m: FakeMessage) => { deps?: Partial<MessagingDeps>; attempt?: number };
const FAULTS: readonly (readonly [string, Fault])[] = [
  ['a retryable KMS error', () => ({ deps: { keys: kmsDown('kms_unavailable') } })],
  ['a permanent KMS error', () => ({ deps: { keys: kmsDown('kms_rejected') } })],
  ['no key manager', () => ({ deps: { keys: null } })],
  ['no messaging adapter', () => ({ deps: { messaging: null } })],
  [
    'a missing key row',
    (w) => {
      w.keys = new Map();
      return {};
    },
  ],
  [
    'a key version mismatch',
    (w) => {
      w.invitations.get(INVITATION)!.contactKeyVersion = 2;
      return {};
    },
  ],
  [
    'an invitation revoked meanwhile',
    (w) => {
      w.invitations.get(INVITATION)!.status = 'revoked';
      return {};
    },
  ],
  [
    'a superseded template',
    (_w, m) => {
      m.templateId = INVITATION;
      return {};
    },
  ],
  [
    'no template',
    (w) => {
      w.templates = [];
      return {};
    },
  ],
  [
    'a template that does not render',
    (w) => {
      w.templates = w.templates.map((t) => ({ ...t, bodyTemplate: '{{not_a_variable}}' }));
      return {};
    },
  ],
  [
    'the last delivery failing to read the context',
    (w) => {
      w.failNext.set('send_context', sqlError('08006'));
      return { attempt: 8 };
    },
  ],
  [
    'a refused read of the template',
    (w) => {
      w.failNext.set('template', sqlError('42501'));
      return {};
    },
  ],
  [
    'the last delivery failing to rotate or mark',
    (w) => {
      w.failNext.set('rotate', sqlError('08006'));
      w.failNext.set('mark_send', sqlError('08006'));
      return { attempt: 8 };
    },
  ],
];

describe('M2-REV-4 fix round 2: a delivery that fails before its provider call leaves a marked row alone', () => {
  it.each(
    FAULTS.flatMap(([name, fault]) =>
      (['invite', 'reminder'] as const).map((purpose) => [purpose, name, fault] as const),
    ),
  )(
    '%s, %s: delivery 1 sent and its outcome is lost, 2 changes nothing, 3 sends nothing; the reclaim fails it timeout',
    async (purpose, _name, fault) => {
      const w = await world();
      const m = plan(w, {
        purpose,
        idempotencyKey:
          purpose === 'invite' ? `${INVITATION}:invite:0` : `${INVITATION}:reminder:0:1`,
      });
      const body = claim(w, m);
      const sender = scriptedSender();
      const started = { action: 'ack', outcome: 'send_already_started' };
      // Delivery 1: the provider accepts, and the outcome is never recorded.
      const lost = depsOf(w, {
        messaging: sender,
        db: failing(w, 'recordSend', 'record_send', 99, sqlError('08006')),
      });
      expect((await handleMessage(body, 1, lost)).outcome).toBe('record_send_lost');
      const sent = { ...m };
      const inv = { ...w.invitations.get(INVITATION)! };
      const { templates, keys } = w;
      // Delivery 2 fails before its own provider call.
      const { deps = {}, attempt = 2 } = fault(w, m);
      expect(await handleMessage(body, attempt, depsOf(w, { messaging: sender, ...deps }))).toEqual(
        started,
      );
      m.templateId = sent.templateId;
      expect(m).toEqual(sent);
      // Delivery 3 is healthy.
      Object.assign(w.invitations.get(INVITATION)!, inv);
      Object.assign(w, { templates, keys });
      expect(await handleMessage(body, 3, depsOf(w, { messaging: sender }))).toEqual(started);
      expect(sender.attempts).toHaveLength(1);
      expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(purpose === 'invite' ? 2 : 1);
      w.now += 16 * 60_000;
      expect(claimDue(w, 10)).toEqual([]);
      expect(m.status).toBe('failed');
      // What staff read as "may have been delivered" (InvitationRow.deliveryUncertain).
      expect(m.lastErrorCode).toBe('timeout');
    },
  );

  it('with no candidate origin the marked invite is left alone too', async () => {
    const w = await world();
    const m = plan(w);
    const body = claim(w, m);
    const sender = scriptedSender();
    const lost = depsOf(w, {
      messaging: sender,
      db: failing(w, 'recordSend', 'record_send', 99, sqlError('08006')),
    });
    await handleMessage(body, 1, lost);
    const sent = { ...m };
    const s = await handleMessage(body, 2, depsOf(w, { messaging: sender, candidateOrigin: null }));
    expect(s).toEqual({ action: 'ack', outcome: 'send_already_started' });
    expect(m).toEqual(sent);
  });

  it('only the failure of the provider call itself is recorded as started', async () => {
    const w = await world();
    const m = plan(w);
    const body = claim(w, m);
    const started: boolean[] = [];
    const db = fakeDb(w);
    const spy: MessagingDb = {
      run: (orgId, fn) =>
        db.run(orgId, (s) =>
          fn({
            ...s,
            recordSendFailure: (id, claimId, code, final, sendStarted) => {
              started.push(sendStarted);
              return s.recordSendFailure(id, claimId, code, final, sendStarted);
            },
          }),
        ),
    };
    const sender = scriptedSender([new MessagingSendError('provider_throttled')]);
    const run = (attempt: number, patch: Partial<MessagingDeps> = {}) =>
      handleMessage(body, attempt, depsOf(w, { db: spy, messaging: sender, ...patch }));
    expect((await run(1, { keys: kmsDown('kms_unavailable') })).outcome).toBe(
      'retry_crypto_unavailable',
    );
    expect((await run(2)).outcome).toBe('retry_throttled');
    expect(started).toEqual([false, true]);
    // The provider call's transient failure cleared the mark, so the real retry sends.
    expect((await run(3)).outcome).toBe('sent');
    expect(sender.attempts).toHaveLength(2);
    expect(m.status).toBe('sent');
  });
});

describe('M2-REV-4 fix round 1: a send that could not be recorded has its own bucket', () => {
  it('claim_lost_after_send is counted as sentUnrecorded, not claimLost', () => {
    expect(outcomeBucket('claim_lost_after_send')).toBe('sentUnrecorded');
    expect(outcomeBucket('claim_lost')).toBe('claimLost');
  });
});

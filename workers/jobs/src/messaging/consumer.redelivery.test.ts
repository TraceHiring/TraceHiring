// M2-REV-4 fix round 1 (m2-fix-B-review-db F1 = review-sec F1): a second delivery of the same {id, claimId} after its
// provider call was marked (an isolate that died before record_send, a duplicate on another isolate, or a transient
// error recording a `timeout`) starts no second provider call: rotate_link_for_send / mark_send_started refuse with
// `TRACE_GUARD: send already started`, the consumer acks with nothing sent or recorded, and the reclaim later ends the
// row failed `timeout`. A recorded transient failure clears the mark, so a real retry still sends. Synthetic data only.
import { MessagingSendError } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { handleMessage, outcomeBucket } from './consumer.js';
import {
  INVITATION,
  claim,
  claimDue,
  depsOf,
  fakeDb,
  plan,
  scriptedSender,
  world,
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

describe('M2-REV-4 fix round 1: a send that could not be recorded has its own bucket', () => {
  it('claim_lost_after_send is counted as sentUnrecorded, not claimLost', () => {
    expect(outcomeBucket('claim_lost_after_send')).toBe('sentUnrecorded');
    expect(outcomeBucket('claim_lost')).toBe('claimLost');
  });
});

// M2-REV-5 (docs/reviews/M2.md; spec m2 §6.3, E17; lead decision: conservative): a send that may have reached the
// provider (the adapter's `timeout`: a network error, an abort or the timeout once the request may have left) is treated
// like provider_bad_response: the message ends failed `timeout` at once, acked, with no Queue retry and no second
// rotation, so the link in an email SES may have accepted keeps working; the recruiter resends. Synthetic data only.
import { MessagingSendError } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { handleMessage, sendErrorOf } from './consumer.js';
import {
  INVITATION,
  claim,
  claimDue,
  depsOf,
  plan,
  scriptedSender,
  world,
} from './fakes.test-helpers.js';
import { FINAL_ATTEMPT } from './rate-limit.js';

describe('M2-REV-5: a send that may have reached the provider is never retried', () => {
  it('sendErrorOf maps timeout to the permanent timeout code', () => {
    expect(sendErrorOf(new MessagingSendError('timeout'))).toEqual({
      code: 'timeout',
      permanent: true,
    });
  });

  it.each([1, FINAL_ATTEMPT - 1])(
    'an invite whose send times out on delivery %i ends failed timeout, acked; one rotation, no retry, no reclaim',
    async (attempt) => {
      const w = await world();
      const m = plan(w);
      const sender = scriptedSender([new MessagingSendError('timeout')]);
      const s = await handleMessage(claim(w, m), attempt, depsOf(w, { messaging: sender }));
      expect(s).toEqual({ action: 'ack', outcome: 'failed_timeout' });
      expect(m.status).toBe('failed');
      expect(m.lastErrorCode).toBe('timeout');
      expect(m.attempts).toBe(1);
      expect(sender.attempts).toHaveLength(1);
      expect(w.calls.filter((c) => c === 'rotate')).toHaveLength(1);
      // The link that may have been emailed is the latest one, and stays so.
      expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(2);
      expect(w.invitations.get(INVITATION)!.status).toBe('created');
      w.now += 16 * 60_000;
      expect(claimDue(w, 10)).toEqual([]);
      expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(2);
    },
  );

  it('a reminder whose send times out ends failed timeout the same way', async () => {
    const w = await world();
    const m = plan(w, { purpose: 'reminder', idempotencyKey: `${INVITATION}:reminder:0:1` });
    const sender = scriptedSender([new MessagingSendError('timeout')]);
    const s = await handleMessage(claim(w, m), 1, depsOf(w, { messaging: sender }));
    expect(s).toEqual({ action: 'ack', outcome: 'failed_timeout' });
    expect(m.status).toBe('failed');
    expect(sender.attempts).toHaveLength(1);
  });
});

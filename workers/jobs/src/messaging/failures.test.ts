// AT-M2-24 (specs/m2-scheduling-invites.md R2-6, §4 Outbound message, M2-14, E14): a permanent delivery failure ends the
// message `failed` with a code from record_send_failure's list, at once and without a retry, so the recruiter sees it
// per candidate (private.drive_invitations reads the latest status per purpose); a transient one stays queued for the
// Queue's retry until the eighth attempt. Nothing automatic happens to the invitation (rule 2: no rejection, no revoke).
import { MessagingSendError, type MessagingSendErrorCode } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { handleMessage, sendErrorOf } from './consumer.js';
import { INVITATION, claim, depsOf, plan, scriptedSender, world } from './fakes.test-helpers.js';

describe('permanent failures (AT-M2-24)', () => {
  it.each<[MessagingSendErrorCode, string]>([
    ['bad_recipient', 'bad_recipient'],
    ['provider_rejected', 'provider_rejected'],
    // Fix round 1 (sec F5): a 2xx without a usable MessageId may have been sent, as `timeout`.
    ['provider_bad_response', 'timeout'],
    // M2-REV-5: the request may have reached SES (a network error, an abort or the timeout): never retried.
    ['timeout', 'timeout'],
    ['channel_disabled', 'provider_unavailable'],
    ['bad_subject', 'render_failed'],
  ])(
    '%s ends the message failed with %s at once, acked, the invitation untouched',
    async (thrown, code) => {
      const w = await world();
      const m = plan(w);
      const sender = scriptedSender([new MessagingSendError(thrown)]);
      const s = await handleMessage(claim(w, m), 1, depsOf(w, { messaging: sender }));
      expect(s).toEqual({ action: 'ack', outcome: `failed_${code}` });
      expect(m.status).toBe('failed');
      expect(m.lastErrorCode).toBe(code);
      expect(m.attempts).toBe(1);
      expect(sender.attempts).toHaveLength(1);
      // The rotation ran before the send; the invitation's state is never changed by a failure (rule 2).
      const inv = w.invitations.get(INVITATION)!;
      expect(inv.status).toBe('created');
    },
  );

  it('a permanent bounce event after acceptance ends the message bounced (load-sim permanent failure)', async () => {
    const w = await world();
    const m = plan(w);
    await handleMessage(claim(w, m), 1, depsOf(w));
    const { fakeStore } = await import('./fakes.test-helpers.js');
    const outcome = await fakeStore(w, m.orgId).recordEvent({
      provider: 'loadsim',
      providerEventId: 'loadsim-event-1',
      providerMessageId: m.providerMessageId!,
      event: 'bounce',
      bounceKind: 'permanent',
      occurredAt: new Date(w.now).toISOString(),
      orgId: m.orgId,
    });
    expect(outcome).toBe('applied');
    expect(m.status).toBe('bounced');
    expect(w.invitations.get(INVITATION)!.status).toBe('sent');
  });
});

describe('transient failures', () => {
  it.each<[MessagingSendErrorCode, string]>([
    ['provider_unavailable', 'provider_unavailable'],
    ['provider_throttled', 'throttled'],
  ])('%s stays queued as %s for the Queue retry', async (thrown, code) => {
    const w = await world();
    const m = plan(w);
    const s = await handleMessage(
      claim(w, m),
      1,
      depsOf(w, { messaging: scriptedSender([new MessagingSendError(thrown)]) }),
    );
    expect(s).toMatchObject({ action: 'retry', outcome: `retry_${code}` });
    expect(m.status).toBe('queued');
    expect(m.lastErrorCode).toBe(code);
  });

  it('an error that is not a Messaging error is unknown and retried', () => {
    expect(sendErrorOf(new Error('x'))).toEqual({ code: 'unknown', permanent: false });
  });
});

// M2-REV-1 (docs/reviews/M2.md; specs/m2-scheduling-invites.md §4, E24, R5-13): a message of a drive that is no longer
// scheduled (cancelled, closed) is never sent, even when it was claimed before the drive changed: the consumer fails it
// invitation_closed, final, before any rotate, decrypt or send. A scheduled drive's message still goes out.
import { describe, expect, it } from 'vitest';
import { handleMessage } from './consumer.js';
import { INVITATION, claim, depsOf, plan, scriptedSender, world } from './fakes.test-helpers.js';

describe('handleMessage: a drive that is no longer scheduled (M2-REV-1)', () => {
  it.each([
    ['cancelled', 'invite'],
    ['cancelled', 'reminder'],
    ['cancelled', 'reschedule'],
    ['closed', 'invite'],
    ['closed', 'reminder'],
  ] as const)(
    'a %s drive: the %s is failed invitation_closed, final, with no rotate and no send',
    async (driveStatus, purpose) => {
      const w = await world();
      const inv = w.invitations.get(INVITATION)!;
      inv.driveStatus = driveStatus;
      const m = plan(w, { purpose, idempotencyKey: `${INVITATION}:${purpose}:1` });
      const sender = scriptedSender();
      const s = await handleMessage(claim(w, m), 1, depsOf(w, { messaging: sender }));
      expect(s).toEqual({ action: 'ack', outcome: 'failed_invitation_closed' });
      expect(m.status).toBe('failed');
      expect(m.lastErrorCode).toBe('invitation_closed');
      expect(sender.attempts).toHaveLength(0);
      expect(w.calls).not.toContain('rotate');
      expect(inv.tokenVersion).toBe(1);
    },
  );

  it('the invitation is still open (sent): the drive status alone closes it', async () => {
    const w = await world();
    const inv = w.invitations.get(INVITATION)!;
    inv.status = 'sent';
    inv.driveStatus = 'cancelled';
    const m = plan(w, { purpose: 'reminder', idempotencyKey: `${INVITATION}:reminder:0:1` });
    const sender = scriptedSender();
    const s = await handleMessage(claim(w, m), 1, depsOf(w, { messaging: sender }));
    expect(s.outcome).toBe('failed_invitation_closed');
    expect(sender.attempts).toHaveLength(0);
  });

  it('control: a scheduled drive sends the invite', async () => {
    const w = await world();
    expect(w.invitations.get(INVITATION)!.driveStatus).toBe('scheduled');
    const m = plan(w, { purpose: 'invite' });
    const sender = scriptedSender();
    const s = await handleMessage(claim(w, m), 1, depsOf(w, { messaging: sender }));
    expect(s).toEqual({ action: 'ack', outcome: 'sent' });
    expect(sender.sent).toHaveLength(1);
  });
});

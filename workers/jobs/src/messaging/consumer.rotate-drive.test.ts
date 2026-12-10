// M2-REV-1 (stream A review-sec F3): rotate_link_for_send and mark_send_started refuse once the invitation's drive is no
// longer scheduled (`TRACE_GUARD: invitation_closed`), so a drive cancelled after the claim and after the send context
// was read gets no rotation and no send: the consumer fails the row `invitation_closed`, final. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { handleMessage } from './consumer.js';
import {
  INVITATION,
  claim,
  depsOf,
  fakeDb,
  plan,
  scriptedSender,
  world,
  type FakeWorld,
} from './fakes.test-helpers.js';
import type { MessagingDb } from './store.js';

/** A db that cancels the drive right after the send context was read (the recruiter cancels mid-flight). */
const cancelAfterContext = (w: FakeWorld): MessagingDb => {
  const db = fakeDb(w);
  return {
    run: async (orgId, fn) => {
      const out = await db.run(orgId, fn);
      if (w.calls.at(-1) === 'send_context')
        w.invitations.get(INVITATION)!.driveStatus = 'cancelled';
      return out;
    },
  };
};

describe('M2-REV-1: no rotation or mark once the drive is not scheduled', () => {
  it.each(['invite', 'reminder'] as const)(
    'a %s whose drive is cancelled after the context read fails invitation_closed with no send',
    async (purpose) => {
      const w = await world();
      const m = plan(w, {
        purpose,
        idempotencyKey:
          purpose === 'invite' ? `${INVITATION}:invite:0` : `${INVITATION}:reminder:0:1`,
      });
      const sender = scriptedSender();
      const s = await handleMessage(
        claim(w, m),
        1,
        depsOf(w, { messaging: sender, db: cancelAfterContext(w) }),
      );
      expect(s).toEqual({ action: 'ack', outcome: 'failed_invitation_closed' });
      expect(m.status).toBe('failed');
      expect(m.lastErrorCode).toBe('invitation_closed');
      expect(sender.attempts).toHaveLength(0);
      expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(1);
    },
  );
});

// M2-REV-19 (docs/reviews/M2.md; spec m2 §6.3, R3-6; DB-B3-3): rotate_link_for_send and mark_send_started refuse a claim
// older than 12 minutes on the database clock (`TRACE_GUARD: claim lease expired`), whatever the Worker clock and the
// Queue message's timestamp say. The consumer reads that refusal as a lost claim: it acks, sends nothing and records
// nothing, so the 15-minute reclaim retries the row (no provider call was marked). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { handleMessage } from './consumer.js';
import {
  INVITATION,
  claim,
  claimDue,
  depsOf,
  plan,
  scriptedSender,
  world,
} from './fakes.test-helpers.js';
import { rotateErrorKind } from './store.js';

const leaseExpired = (): Error =>
  Object.assign(new Error('TRACE_GUARD: claim lease expired'), { code: '42501' });

describe('M2-REV-19: the database-clock lease fence', () => {
  it('rotateErrorKind reads the fence refusal as claim_lost', () => {
    expect(rotateErrorKind(leaseExpired())).toBe('claim_lost');
  });

  it.each([
    ['invite', 'rotate'],
    ['reminder', 'mark_send'],
  ] as const)(
    'a %s whose %s is fenced acks claim_lost: no send, no record, the reclaim retries it',
    async (purpose, step) => {
      const w = await world();
      const m = plan(w, {
        purpose,
        idempotencyKey:
          purpose === 'invite' ? `${INVITATION}:invite:0` : `${INVITATION}:reminder:0:1`,
      });
      w.failNext.set(step, leaseExpired());
      const sender = scriptedSender();
      const deps = depsOf(w, { messaging: sender });
      expect(await handleMessage(claim(w, m), 1, deps)).toEqual({
        action: 'ack',
        outcome: 'claim_lost',
      });
      expect(sender.attempts).toHaveLength(0);
      expect(w.calls).not.toContain('record_failure');
      expect(deps.lines.join('\n')).toContain(`"step":"${step}"`);
      expect(m.status).toBe('queued');
      expect(m.attempts).toBe(0);
      expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(1);

      w.now += 16 * 60_000;
      expect(claimDue(w, 10).map((r) => r.id)).toEqual([m.id]);
      expect(m.reclaims).toBe(1);
    },
  );

  it('the fence holds when the Worker clock and the message timestamp say the lease is fresh', async () => {
    const w = await world();
    const m = plan(w);
    const claimedAt = w.now;
    const body = claim(w, m);
    // The database clock is 13 minutes past the claim; the Worker clock still reads the claim time.
    w.now = claimedAt + 13 * 60_000;
    const sender = scriptedSender();
    const deps = depsOf(w, { messaging: sender, now: () => claimedAt });
    expect((await handleMessage(body, 1, deps, claimedAt)).outcome).toBe('claim_lost');
    expect(w.calls).toContain('rotate');
    expect(sender.attempts).toHaveLength(0);
    expect(m.sendClaimId).toBeNull();
  });
});

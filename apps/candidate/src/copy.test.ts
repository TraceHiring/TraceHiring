// The candidate copy that is fixed word for word (specs/m3a-session-authority.md §7, W2-14), and that its numbers are
// those of the connectivity policy (Q38), so a later policy version cannot leave the rules screen behind.
import { CONNECTIVITY_POLICY_V1 as POLICY } from '@trace/shared/connectivity-policy';
import { describe, expect, it } from 'vitest';
import { COPY } from './copy';

const RULE =
  'The timer starts when you press Start test. If your connection is lost or this page is closed for more than 2 minutes, your time is paused until you are back: up to 3 times, and up to 30 minutes in all. After that your test is put on hold and the recruiter will contact you. Your answers are saved as you type.';

describe('M3a copy', () => {
  it('W2-14: the rules screen states the connectivity rule, and no longer that the timer keeps running', () => {
    expect(COPY.rules.items).toContain(RULE);
    expect(COPY.rules.items.join(' ')).not.toMatch(/keeps running/);
    expect(RULE).toContain(`more than ${POLICY.pauseAfterSeconds / 60} minutes`);
    expect(RULE).toContain(`up to ${POLICY.resumesMax} times`);
    expect(RULE).toContain(`up to ${POLICY.creditMaxSeconds / 60} minutes in all`);
  });

  it('§7: the pause, the credit and the suspended texts', () => {
    expect(`${COPY.test.paused} ${COPY.test.savedHere}`).toBe(
      'Connection lost. Your time is paused. Your answers are saved on this device.',
    );
    expect(`${COPY.test.connectionLost} ${COPY.test.savedHere}`).toBe(
      'Connection lost. Your answers are saved on this device.',
    );
    expect(COPY.test.offlineNotSaving).toBe(
      'Offline: keep this page open so your answers can be sent.',
    );
    expect(COPY.test.pausedFor(20)).toBe('Your time was paused for 20 min');
    expect(COPY.test.keepOpen).toBe('Keep this page open');
    expect(COPY.suspended.body).toBe(
      'Your test is on hold because the connection was lost for too long. Your answers so far are kept. The recruiter will contact you to continue.',
    );
  });
});

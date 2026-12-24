// The candidate copy that is fixed word for word (specs/m3a-session-authority.md §7, W2-14), and that its numbers are
// those of the connectivity policy (Q38), so a later policy version cannot leave the rules screen behind.
import { describe, expect, it } from 'vitest';
import { statusCopy } from './status/copy';
import { testCopy } from './test/copy';
import { say } from './i18n/define';

describe('M3a copy', () => {
  it('§7: the pause, the credit and the suspended texts', () => {
    expect(`${testCopy['test.paused'].en} ${testCopy['test.savedHere'].en}`).toBe(
      'Connection lost. Your time is paused. Your answers are saved on this device.',
    );
    expect(`${testCopy['test.connectionLost'].en} ${testCopy['test.savedHere'].en}`).toBe(
      'Connection lost. Your answers are saved on this device.',
    );
    expect(testCopy['test.offlineNotSaving'].en).toBe(
      'Offline: keep this page open so your answers can be sent.',
    );
    expect(say(testCopy['test.pausedFor'], 'en', { n: 20 })).toBe(
      'Your time was paused for 20 min',
    );
    expect(testCopy['test.keepOpen'].en).toBe('Keep this page open');
    expect(statusCopy['hold.body'].en).toBe(
      'Your test is on hold because the connection was lost for too long. Your answers so far are kept. The recruiter will contact you to continue.',
    );
  });
});

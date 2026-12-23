// AT-M3b-09, B-14: what this device keeps outlives the longest session there can be, and nothing longer. The sweep itself is in
// buffer.test.ts; stream D7 adds the recordings.
import { CONNECTIVITY_POLICY_V1 } from '@trace/shared/connectivity-policy';
import { VOICE_POLICY_V1 } from '@trace/shared/voice-policy';
import { expect, it } from 'vitest';
import { STALE_AFTER_MS } from './stale';

/** `SESSION_TTL_CAP_SECONDS` of both token verifiers: a 120-minute test with +100 % time and its hour of slack. */
const TOKEN_CAP_SECONDS = 18_000;

it('a store is stale only after the longest token, the whole credit and the settle window, and within 6 h', () => {
  const longest =
    TOKEN_CAP_SECONDS +
    CONNECTIVITY_POLICY_V1.creditMaxSeconds +
    VOICE_POLICY_V1.voiceUploadGraceSeconds;
  expect(STALE_AFTER_MS).toBeGreaterThanOrEqual(longest * 1000);
  expect(STALE_AFTER_MS).toBe(6 * 60 * 60_000);
});

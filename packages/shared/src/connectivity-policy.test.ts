// The versioned connectivity policy (specs/m3a-session-authority.md A-30). A later version is a new constant, never
// an edit: private.conn_policy('conn-v1') in the database returns (1800, 3), so these pins and that function agree.
import { describe, expect, expectTypeOf, it } from 'vitest';
import { CONNECTIVITY_POLICY_V1, type ConnectivityPolicy } from './connectivity-policy.js';

describe('CONNECTIVITY_POLICY_V1', () => {
  it('pins the caps the database enforces: 1800 s of credit over 3 resumes', () => {
    const { id, creditMaxSeconds, resumesMax } = CONNECTIVITY_POLICY_V1;
    expect([id, creditMaxSeconds, resumesMax]).toEqual(['conn-v1', 1800, 3]);
  });
  it('is exactly A-30, and frozen', () => {
    expect(CONNECTIVITY_POLICY_V1).toEqual({
      id: 'conn-v1',
      pauseAfterSeconds: 120,
      creditMaxSeconds: 1800,
      resumesMax: 3,
      pausedEditToleranceSeconds: 15,
      nearThresholdSeconds: 180,
      tailWindowSeconds: 900,
    });
    expect(Object.isFrozen(CONNECTIVITY_POLICY_V1)).toBe(true);
  });
  it('is a ConnectivityPolicy', () => {
    expectTypeOf<typeof CONNECTIVITY_POLICY_V1>().toExtend<ConnectivityPolicy>();
  });
});

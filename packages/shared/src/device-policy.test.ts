import { describe, expect, it } from 'vitest';
import { DEVICE_TIER_POLICY_V1, deviceTier, monitoringLevelV1 } from './device-policy.js';

describe('device policy v1 (B-6, AT-M3b-11)', () => {
  const { tier3MaxMs, tier2MaxMs } = DEVICE_TIER_POLICY_V1;
  it('takes the best run and its bounds are inclusive', () => {
    expect(deviceTier([tier3MaxMs])).toBe(3);
    expect(deviceTier([tier3MaxMs + 1])).toBe(2);
    expect(deviceTier([tier2MaxMs])).toBe(2);
    expect(deviceTier([tier2MaxMs + 1])).toBe(1);
    expect(deviceTier([5000, tier3MaxMs, 900])).toBe(3);
  });
  it('without a usable run the tier is unknown, which monitors least', () => {
    for (const runs of [[], [0], [NaN, -1, Infinity]]) expect(deviceTier(runs)).toBe('unknown');
    expect(([1, 2, 3, 'unknown'] as const).map(monitoringLevelV1)).toEqual([
      ...['low', 'standard', 'full', 'low'],
    ]);
  });
  it('the id fits sessions.device_policy', () => {
    expect(DEVICE_TIER_POLICY_V1.id).toMatch(/^dev-v[0-9]+$/);
  });
});

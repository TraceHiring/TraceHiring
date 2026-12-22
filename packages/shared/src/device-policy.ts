// The device tier and the monitoring level it sets (specs/m3b-candidate-experience.md B-6, B-36, B-40). Versioned config,
// client-reported context only (T3): no result can refuse a start or lower a server-side signal. No zod here: the
// candidate app bundles this file.

export type DeviceTier = 1 | 2 | 3 | 'unknown';
export type MonitoringLevel = 'low' | 'standard' | 'full';

export const DEVICE_TIER_POLICY_V1 = Object.freeze({
  id: 'dev-v1',
  /** The benchmark's run time is capped; the best of its runs counts (E28: a throttled background tab). */
  benchmarkMaxMs: 3000,
  runs: 3,
  /**
   * Upper bounds in ms of the best run, for tiers 3 and 2; slower is tier 1. Provisional until DC-M3b-3 measures a real
   * low-end phone: they decide nothing before M4 reads the level.
   */
  tier3MaxMs: 60,
  tier2MaxMs: 180,
} as const);

/** The tier of the benchmark's runs, in ms each. No usable run is `unknown`. */
export function deviceTier(runsMs: readonly number[]): DeviceTier {
  const best = Math.min(...runsMs.filter((ms) => Number.isFinite(ms) && ms > 0));
  if (!Number.isFinite(best)) return 'unknown';
  if (best <= DEVICE_TIER_POLICY_V1.tier3MaxMs) return 3;
  return best <= DEVICE_TIER_POLICY_V1.tier2MaxMs ? 2 : 1;
}

const LEVELS = Object.freeze({ 1: 'low', 2: 'standard', 3: 'full', unknown: 'low' } as const);
/** `unknown` counts as the lowest tier (E28). */
export const monitoringLevelV1 = (tier: DeviceTier): MonitoringLevel => LEVELS[tier];

// The connectivity policy (specs/m3a-session-authority.md A-30, Q38). Versioned config: the SessionDO pins the id at
// first start and uses only that version's values. A later version is a new constant, never an edit, and needs a
// migration that extends private.conn_policy. No zod here: the candidate app bundles this file.

export interface ConnectivityPolicy {
  readonly id: string;
  /** Silence longer than this is an outage; the timer pauses from this point. */
  readonly pauseAfterSeconds: number;
  /** The most time a session gets back over all its outages. */
  readonly creditMaxSeconds: number;
  /** How many outages or re-logins may be credited. */
  readonly resumesMax: number;
  /** How far past the pause an edit's own stamp may run before it is refused (timer jitter). */
  readonly pausedEditToleranceSeconds: number;
  /** An outage up to this long counts as "near the threshold": context only, never a flag (rule 3). */
  readonly nearThresholdSeconds: number;
  /** How long after the return a retired stream's unacknowledged tail may still arrive. */
  readonly tailWindowSeconds: number;
}

export const CONNECTIVITY_POLICY_V1 = Object.freeze({
  id: 'conn-v1',
  pauseAfterSeconds: 120,
  creditMaxSeconds: 1800,
  resumesMax: 3,
  pausedEditToleranceSeconds: 15,
  nearThresholdSeconds: 180,
  tailWindowSeconds: 900,
} as const satisfies ConnectivityPolicy);

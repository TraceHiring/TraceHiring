// The M3a parts every final message carries (specs/m3a-session-authority.md §3.7): a synthetic authority block, and the
// chain file its evidence names. For the test worlds of every stage; no stage reads the chain file.
import type { SessionAuthorityMirror } from '@trace/shared/contracts/candidate';

/** Zero counters, one chain link; `patch` overrides fields. */
export const authority = (patch: Partial<SessionAuthorityMirror> = {}): SessionAuthorityMirror => ({
  policyId: 'conn-v1',
  creditedSeconds: 0,
  creditedResumes: 0,
  reloginCount: 0,
  amnestyRelogins: 0,
  streamCount: 1,
  outageCount: 0,
  outageSecondsSum: 0,
  outagesNearThreshold: 0,
  pausedEditRefusals: 0,
  nonceMismatches: 0,
  clockRegressions: 0,
  chainHead: 'e'.repeat(64),
  chainLength: 1,
  lastEventSeq: 0,
  suspendedAt: null,
  outages: [],
  tails: [],
  ...patch,
});

/** The chain keys of a session's evidence. */
export const chainOf = (org: string, session: string) => ({
  chainKey: `sessions/${org}/${session}/chain.ndjson`,
  chainSha256: 'e'.repeat(64),
});

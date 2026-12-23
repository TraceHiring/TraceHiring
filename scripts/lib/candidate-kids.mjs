// The candidate-token key id (specs/d1-demo-slice.md §4.3; specs/m3a-session-authority.md A-20): `d1-YYYY-MM`, a real
// month, plus one lower-case letter (`d1-YYYY-MM-b`) for a second key in one month. One definition for the key
// scripts, the local stack, the deploy check and the live probe: a copy of KID_RE of packages/shared/src/contracts.ts,
// which both Workers' verifiers use (scripts/test/candidate-kids.test.mjs). Pure.

export const CANDIDATE_KID_RE = /^d1-\d{4}-(0[1-9]|1[0-2])(-[a-z])?$/;

export const isCandidateKid = (kid) => typeof kid === 'string' && CANDIDATE_KID_RE.test(kid);

/** The public list a Worker verifies with holds one key, or two during a rotation. */
export const MAX_LIVE_KIDS = 2;

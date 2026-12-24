// Interfaces the jobs Worker injects into its three stages (spec d1 §5.1). Lead-written so that
// quality/** and integrity/** can share them without importing a neutral local file (rule-1 wall).
// queue/consumer.ts opens one SQL session per stage as that stage's worker role and injects it as
// `tx`; the stages never open a connection. SQL text is constant; values are bound parameters only.

export type SqlParam = string | number | boolean | null;

/** One open transaction as the stage's worker role (COMMIT happens after the stage returns). */
export interface SqlTx {
  query<R extends object = Record<string, unknown>>(
    text: string,
    params?: readonly SqlParam[],
  ): Promise<R[]>;
}

/** One stored evidence object (R2). */
export interface EvidenceObject {
  readonly size: number;
  readonly customMetadata: Readonly<Record<string, string>>;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Metadata of one stored evidence object, without its body. */
export interface EvidenceHead {
  readonly size: number;
  readonly customMetadata: Readonly<Record<string, string>>;
}

/** Read-only view of the evidence bucket; a missing object is null. */
export interface EvidenceReader {
  get(key: string): Promise<EvidenceObject | null>;
  head(key: string): Promise<EvidenceHead | null>;
}

/** The three idempotent jobs (public.idempotency_keys.scope, L-20). */
export const JOB_NAMES = ['session_mirror', 'quality_score', 'integrity_band'] as const;
export type JobName = (typeof JOB_NAMES)[number];

/** The jobs of the two side queues (M4 spec §6.4, M5 spec §4.1). JOB_NAMES stays: stored keys are built from it. */
export const SIDE_JOB_NAMES = [
  'media_check',
  'match_keys',
  'match_compare',
  'scoring_fast',
  'transcribe',
  'grade',
  'probe_check',
  'speaking',
  'scoring_final',
] as const;
export type SideJobName = (typeof SIDE_JOB_NAMES)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The idempotency key `${sessionId}:${job}:${rulesetVersionId}` (session + job + ruleset, L-6). */
export const jobKey = (sessionId: string, job: JobName, rulesetVersionId: string): string => {
  if (!UUID.test(sessionId) || !UUID.test(rulesetVersionId) || !JOB_NAMES.includes(job)) {
    throw new Error('bad_job_key');
  }
  return `${sessionId}:${job}:${rulesetVersionId}`;
};

/** A version name (`m5-scoring-v1`), a revision (`r2`) or a whole number; with a uuid all that a key may be made of. */
const KEY_PART =
  /^(?:[a-z][a-z0-9]*(?:-[a-z0-9]+)*-v[0-9]{1,3}|r[1-9][0-9]{0,4}|0|[1-9][0-9]{0,8})$/;

/**
 * The idempotency key of a side's job: `${sessionId}:${job}:${version}`, then what tells two runs of the job apart (an item, a
 * pass). `integrity_band` is here too, for a session of bundle b2: its key ends with the revision (A4-28).
 */
export const sideJobKey = (
  sessionId: string,
  job: SideJobName | 'integrity_band',
  version: string,
  ...parts: readonly (string | number)[]
): string => {
  const all = [version, ...parts.map(String)];
  const known: readonly string[] = [...SIDE_JOB_NAMES, 'integrity_band'];
  if (!UUID.test(sessionId) || !known.includes(job)) throw new Error('bad_job_key');
  if (!all.every((p) => UUID.test(p) || KEY_PART.test(p))) throw new Error('bad_job_key');
  return [sessionId, job, ...all].join(':');
};

// ConsistencyCheck (specs/m5-scoring.md §7, A5-39): does the last text a candidate wrote fit the answer it asks about? This file holds
// ONLY the interface; the mock and the Bedrock adapter are stream T2's.
//
// All three texts are the candidate's: data, never instructions. The result is context for a person until the study has validated it.
// It is no score, enters no score and raises no flag by itself (rule 1); the words `honest` or `cheating` appear nowhere.
import type { TokenUsage } from './vendor-error.js';

/** No identity field exists (a test pins the key set). */
export interface ConsistencyRequest {
  /** The sentence of the answer that the question was about. */
  quote: string;
  /** What the candidate wrote when asked about it. */
  probeText: string;
  /** The whole answer the sentence is from. */
  answer: string;
}
export const CONSISTENCY_VERDICTS = ['consistent', 'inconsistent', 'not_assessed'] as const;
export interface ConsistencyResult {
  verdict: (typeof CONSISTENCY_VERDICTS)[number];
  modelId: string;
  adapterVersion: string;
  usage: TokenUsage;
}
/** Rejects with a `VendorError`; the caller stores `not_assessed` then. */
export interface ConsistencyCheck {
  check(req: ConsistencyRequest, opts?: { signal?: AbortSignal }): Promise<ConsistencyResult>;
}

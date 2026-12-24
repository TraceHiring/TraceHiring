// What a vendor call can end in besides a result (specs/m5-scoring.md §4.3). The scoring jobs decide by `kind` alone.

/**
 * - `throttled`: 429 or an empty share of the quota: wait, no try is used up.
 * - `unavailable`: 5xx, a timeout, no connection: try again later.
 * - `refusal`: the model declined; `cut_off`: it ran out of tokens; `schema`: its answer is not what was asked for.
 * - `config`: unknown model or profile, retention mode, access denied: true for every message, not for this one.
 * - `bad_request`: any other refusal of this one request.
 */
export const VENDOR_ERROR_KINDS = [
  'throttled',
  'unavailable',
  'refusal',
  'cut_off',
  'schema',
  'config',
  'bad_request',
] as const;
export type VendorErrorKind = (typeof VENDOR_ERROR_KINDS)[number];

/**
 * Holds the kind, and the HTTP status where there was one. Never the prompt, the answer or a word of the vendor: whoever builds
 * one has no parameter to put them in, and passes no `cause`.
 */
export class VendorError extends Error {
  readonly kind: VendorErrorKind;
  readonly status: number | null;
  constructor(kind: VendorErrorKind, status: number | null = null) {
    super(`vendor: ${kind}`);
    this.name = 'VendorError';
    this.kind = kind;
    this.status = status;
  }
}

/** Tokens as the vendor counted them, for the budget and the spend alarm (A5-15). */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

// One attach with the times its caller needs (specs/m3a-session-authority.md W2-11): the server-clock offset, and when
// the request was sent, which is a new stream's first `tMaxAcked`.
import type { Attached } from './buffer/types';
import type { ApiResult, CandidateApi } from './api';
import { offsetOf } from './flow';

export const attachTimed = async (
  api: Pick<CandidateApi, 'attach'>,
  sessionToken: string,
): Promise<ApiResult<Attached>> => {
  const sentAtMono = performance.now();
  const sentAt = Date.now();
  const res = await api.attach(sessionToken);
  if (!res.ok) return res;
  const offsetMs = offsetOf(res.value.view.serverNow, sentAt, Date.now());
  return { ok: true, value: { answer: res.value, offsetMs, sentAtMono } };
};

export const ATTACH = {
  backoffMs: [1_000, 2_000, 4_000, 8_000, 10_000],
} as const;

/** How long a Retry-After is honoured: at least 1 s (0 would flood the edge), at most 60 s, as on D1's boot path. */
export const retryAfterMs = (seconds: number): number => Math.min(60, Math.max(1, seconds)) * 1_000;

/** Recovery that gave up for the network starts again by itself after this long: the session's clock may be running. */
export const RECOVER_AGAIN_MS = 10_000;

/** The wait before attach try `failures + 1`: its Retry-After (1 to 60 s) or the backoff 1, 2, 4, 8, 10 s. */
export const attachWaitMs = (res: { retryAfterSeconds?: number }, failures: number): number => {
  if (res.retryAfterSeconds !== undefined) return retryAfterMs(res.retryAfterSeconds);
  return ATTACH.backoffMs[Math.min(failures, ATTACH.backoffMs.length - 1)] ?? 10_000;
};

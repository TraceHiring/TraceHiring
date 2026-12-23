// One attach with the times its caller needs (specs/m3a-session-authority.md W2-11): the server-clock offset, and when
// the request was sent, which is a new stream's first `tMaxAcked`.
import { retryAfterMs } from './buffer/retry-after';
import type { Attached } from './buffer/types';
import type { ApiResult, CandidateApi } from './api';
import { offsetOf } from './flow';
import { pageNow } from './page-clock';

export const attachTimed = async (
  api: Pick<CandidateApi, 'attach'>,
  sessionToken: string,
): Promise<ApiResult<Attached>> => {
  const sentAtMono = performance.now();
  const sentAt = pageNow();
  const res = await api.attach(sessionToken);
  if (!res.ok) return res;
  const offsetMs = offsetOf(res.value.view.serverNow, sentAt, pageNow());
  return { ok: true, value: { answer: res.value, offsetMs, sentAtMono } };
};

export const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const ATTACH = {
  backoffMs: [1_000, 2_000, 4_000, 8_000, 10_000],
} as const;

/** Recovery that gave up for the network starts again by itself after this long: the session's clock may be running. */
export const RECOVER_AGAIN_MS = 10_000;

/** The wait before attach try `failures + 1`: its Retry-After (1 to 60 s) or the backoff 1, 2, 4, 8, 10 s. */
export const attachWaitMs = (res: { retryAfterSeconds?: number }, failures: number): number => {
  if (res.retryAfterSeconds !== undefined) return retryAfterMs(res.retryAfterSeconds);
  return ATTACH.backoffMs[Math.min(failures, ATTACH.backoffMs.length - 1)] ?? 10_000;
};

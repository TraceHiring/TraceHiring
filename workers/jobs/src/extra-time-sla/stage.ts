// The production wiring of the extra-time job (specs/m3b-candidate-experience.md §3.5); index.ts runs extraTimeSlaFor on every
// cron tick. The provider is the messaging consumer's (messaging/wiring.ts), refused in the same places.
import { resolveVersion } from '@trace/shared';
import { createLogger } from '@trace/shared/log';
import { loadSimProfileOf, messagingWith, recruiterOriginOf } from '../messaging/wiring.js';
import type { OpenStage } from '../messaging/wiring.js';
import { withStageConnection } from '../queue/stage-db.js';
import { runExtraTime, type ExtraTimeDeps } from './job.js';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const extraTimeDepsFor = (
  env: Env,
  open: OpenStage = withStageConnection,
): ExtraTimeDeps => ({
  run: (fn) => open(env, 'extra_time', null, fn),
  // The tick awaits each send, so the load-sim's latency needs no waitUntil. A reminder has no message row, so the load-sim's
  // delivery events have nothing to update.
  messaging: messagingWith(env, () => ({
    scheduler: { schedule: (delayMs, fn) => void setTimeout(fn, delayMs) },
    sink: { emit: () => undefined },
    ...(loadSimProfileOf(env) === 'transient_only' ? { permanentFailureRate: 0 } : {}),
  })),
  recruiterOrigin: recruiterOriginOf(env),
  now: Date.now,
  sleep,
  log: createLogger({ service: 'jobs', version: resolveVersion(env.VERSION) }),
});

/** One tick. */
export const extraTimeSlaFor = (env: Env): Promise<void> => runExtraTime(extraTimeDepsFor(env));

// Worker entrypoint: a thin adapter over createApp (fetch: /health), the queue consumers (queue) and the sweep cron
// (scheduled); lead-wired (spec d1 §11; specs/m1-test-authoring.md R5-13).
// Errors from all three go to Sentry through the shared adapter, and only when SENTRY_DSN_WORKERS
// holds a DSN (spec m0-foundations §9.2; d1 AT-D22).
// queue() dispatches on the batch's queue (queue/wiring.ts dispatchQueue): the session mirror (v1 and v2), the AI
// drafting job (§6.4) and member provisioning (M1-20), each on its own worker role (stream A3b, wired by the lead at
// merge); any other queue is an error. M2 R5-9: trace-messages runs stream B3's consumer (messaging/consumer.ts,
// deps per env and ctx) and every cron tick runs B3's claim stage (scheduler/claim-stage.ts; lead-wired at the
// Wave 2 merge, decision c).
// The stages (stream R2) are built per invocation from its env (queue/wiring.ts): each runs in its own
// transaction as its own worker role; a missing secret or binding fails closed, so the message is retried and
// then dead-lettered, never acked without its results. trace-scoring and trace-integrity (M4 bridge) go to the side that owns
// them (queue/registry.ts). The sweep reads three lists, each on the login of its side; the same
// cron fails stranded queued drafting jobs as the authoring worker (drafting/sweep.ts, R5-64 m).
import { resolveVersion } from '@trace/shared';
import { reportError } from '@trace/shared/log';
import { createApp } from './app.js';
import { createDraftingConsumer } from './drafting/consumer.js';
import { draftSweepFor } from './drafting/sweep.js';
import { draftingDepsFor } from './drafting/wiring.js';
import { sentryReporter, withErrorReporting } from './error-reporting.js';
import { extraTimeSlaFor } from './extra-time-sla/stage.js';
import { createMembersConsumer } from './members/consumer.js';
import { membersDepsFor } from './members/wiring.js';
import { createMessagesConsumer } from './messaging/consumer.js';
import { messagingDepsFor } from './messaging/wiring.js';
import { createQueueHandlers } from './queue/handlers.js';
import {
  dispatchQueue,
  markSweptFor,
  ownSweepsFor,
  pendingStagesFor,
  sideConsumerFor,
  stagesFor,
} from './queue/wiring.js';
import { messagesClaimFor } from './scheduler/claim-stage.js';

const app = createApp({ reporter: sentryReporter });

const { queue: mirrorQueue, scheduled } = createQueueHandlers({
  reporter: sentryReporter,
  stages: (env) => stagesFor(env),
  pendingStages: (limit, env) =>
    pendingStagesFor(limit, env, undefined, (error) =>
      reportError(sentryReporter, error, { release: resolveVersion(env.VERSION) }),
    ),
  markSwept: (rows, env) => markSweptFor(rows, env),
  draftSweep: (env) => draftSweepFor(env),
  messagesClaim: async (env) => messagesClaimFor(env),
  extraTimeSla: (env) => extraTimeSlaFor(env),
  ownSweeps: (env) => ownSweepsFor(env),
});

const queue = dispatchQueue({
  mirror: mirrorQueue,
  drafting: createDraftingConsumer((env) =>
    draftingDepsFor(env, undefined, { reporter: sentryReporter }),
  ),
  members: createMembersConsumer((env) =>
    membersDepsFor(env, undefined, { reporter: sentryReporter }),
  ),
  messages: createMessagesConsumer((env, ctx) =>
    messagingDepsFor(env, ctx, { reporter: sentryReporter }),
  ),
  scoring: sideConsumerFor('quality', sentryReporter),
  integrity: sideConsumerFor('integrity', sentryReporter),
});

export default withErrorReporting({
  fetch: (request, env, ctx) => app.fetch(request, env, ctx),
  queue,
  scheduled,
}) satisfies ExportedHandler<Env>;

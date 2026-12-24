// The consumer of trace-scoring-<env> and trace-integrity-<env> (specs/m4-capture-integrity.md §12.2). Neutral code (rule 1): it
// knows a side's schema and handler, nothing of what they do.
// - A message that does not parse is retried, so it reaches the dead-letter queue: it may be all that says a job is missing.
// - A handler that throws is retried with the mirror's back-off (retryDelaySeconds) and reported by a constant code and ids.
// - `again` sends the same message anew after a delay and then acknowledges this one; if the send fails, this one is retried.
// - Different sessions run side by side up to the side's `concurrency`; the messages of one session run one after another, in
//   arrival order. One message's failure never affects another's.
// The log lines hold ids, job names and constants: never the body, never another text of an error.
import { reportError, type ErrorReporter, type Logger } from '@trace/shared/log';
import type { SendOptions, SessionIds, SideRegistration } from '@trace/shared/stage-registry';
import { errorClassOf, failureOf, retryDelaySeconds } from './consumer.js';

/** What a side's queue holds: ids and the name of a job. */
export type SideMessage = SessionIds & { jobKind: string };

export interface SideConsumerDeps<M> {
  registration: SideRegistration<M>;
  /** The side's own queue. */
  resend(message: M, options: SendOptions): Promise<void>;
  log: Logger;
  reporter: ErrorReporter;
  release: string;
}

/** Reported for a message that is none of its side's; the class name is all that reaches the reporter. */
export class SideMessageInvalidError extends Error {
  override readonly name = 'SideMessageInvalidError';
}

/** Never throws: the platform redelivers a message that nobody settled. */
const retry = (raw: Message<unknown>): void => {
  try {
    raw.retry({ delaySeconds: retryDelaySeconds(raw.attempts) });
  } catch {
    // Nothing more to do.
  }
};

export const processSideBatch = async <M extends SideMessage>(
  batch: MessageBatch<unknown>,
  { registration, resend, log, reporter, release }: SideConsumerDeps<M>,
): Promise<void> => {
  const { side } = registration;
  const report = (error: unknown): void => reportError(reporter, error, { release });

  const settle = async (raw: Message<unknown>, message: M): Promise<void> => {
    const ids = { side, job: message.jobKind, sessionId: message.sessionId };
    const org = { orgId: message.orgId };
    try {
      const handled = await registration.handle(message);
      if ('again' in handled) {
        await resend(message, handled.again);
        log.info('side.job_again', { ...ids, delaySeconds: handled.again.delaySeconds }, org);
      }
    } catch (err) {
      const why = { errorClass: errorClassOf(err), failure: failureOf(err) };
      log.error('side.job_failed', { ...ids, ...why }, { err, ...org });
      report(err);
      retry(raw);
      return;
    }
    try {
      raw.ack();
    } catch (err) {
      log.error('side.settle_failed', ids, { err, ...org });
      retry(raw);
    }
  };

  const lanes = new Map<string, { raw: Message<unknown>; message: M }[]>();
  for (const raw of batch.messages) {
    const parsed = registration.message.safeParse(raw.body);
    if (!parsed.success) {
      log.error('side.message_invalid', { side });
      report(new SideMessageInvalidError('side_message_invalid'));
      retry(raw);
      continue;
    }
    const lane = lanes.get(parsed.data.sessionId) ?? [];
    lane.push({ raw, message: parsed.data });
    lanes.set(parsed.data.sessionId, lane);
  }
  const waiting = [...lanes.values()];
  const runLanes = async (): Promise<void> => {
    for (let lane = waiting.shift(); lane !== undefined; lane = waiting.shift()) {
      for (const { raw, message } of lane) await settle(raw, message);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(registration.concurrency, waiting.length) }, runLanes),
  );
};

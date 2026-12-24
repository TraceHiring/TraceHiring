// The consumer of the messaging queue `trace-messages-<env>` (specs/m2-scheduling-invites.md §6.3, §6.4, E17, E18,
// R2-4, R3-5, R3-6, R4-7, R5-9; Wave 2 lead decisions b, c, f). The lead swaps messaging/stub.ts for it in index.ts:
//   messages: createMessagesConsumer((env, ctx) => messagingDepsFor(env, ctx))
// Per message (ids only on the queue: { orgId, id, claimId }), as trace_messaging_worker bound to the message's org:
//   1. message_send_context under the claim; nothing → the claim no longer holds (sent, reclaimed): ack, no send.
//   2. An invitation past otp_verified is closed: failed `invitation_closed` (no send, no rotation).
//   3. No messaging adapter (MESSAGING_EMAIL_PROVIDER `outbox` in jobs, or a refused configuration) or, for a link, no
//      candidate app origin: `provider_unavailable`, not final (lead decisions b, d); nothing is sent.
//   4. The stored key versions must be the ciphertexts' (DB-B3-8). The template (its id must be the planned one; a
//      newer release retries, not final, B3-SR-4), the org's contacts key(s), unwrap (cached ≤ 300 s), decrypt the
//      name and the email in memory.
//      M3b (specs/m3b-candidate-experience.md §3.5): an extra_time message takes the reminder's path everywhere below.
//   5. invite / reschedule only: a fresh 256-bit link token; render (in memory).
//   6. Wait for the (org, channel) send slot (≤ MAX_SEND_WAIT_MS; a longer wait books nothing and defers through the
//      Queue, SEC-B3-2). A delivery enqueued longer than LEASE_BUDGET_MS ago acks as `claim_expiring` and rotates and
//      sends nothing (checked after the wait): the 15-minute reclaim owns it (DB-B3-3), at most seven times (M2-REV-4).
//   7. invite / reschedule: rotate_link_for_send with the token's SHA-256 under the claim, after the wait (only the
//      latest link works, R2-4, R3-6); a reminder: mark_send_started. Both mark the provider call under the claim, so a
//      reclaim of a claim whose outcome was never recorded ends it failed `timeout` instead of sending it again
//      (M2-REV-4). A refusal for a lost claim, or for a claim whose provider call already started (a redelivery),
//      acks without a send; a closed invitation or a drive no longer scheduled (M2-REV-1) fails `invitation_closed`.
//   8. Send with idempotency key `${idempotency_key}:${claim_id}` and the message id as outboundMessageId, then
//      record_send. false (claim lost) acks. Once the provider accepted, nothing rotates
//      or sends again for this claim: a record_send error is retried in process (RECORD_SEND_RETRY_MS), then acked as
//      `record_send_lost` (B3-SR-3, DB-B3-2, SEC-B3-3), and the reclaim later ends the row failed `timeout`.
// Failures go through record_send_failure with a code from its list: retry (Queue, with backoff) only when it returns
// 'queued'; ack on 'failed' or null (lead decision f), and on 'send_started': the failure came before this delivery's
// own provider call, but an earlier delivery of the claim started one, so the row is left to the reclaim (M2-REV-4). A permanent error, or the row's own 8th recorded attempt, is final
// (NEW-B3-1: rate deferrals use Queue deliveries but no attempt); a non-final failure on the Queue's last delivery is
// recorded and acked, and the 15-minute reclaim owns the row. A
// transient database error before the send retries while the Queue has deliveries left; a deterministic one (a row of
// an unexpected shape, 22023, 42501) or the last delivery records final `unknown`, and when even that fails the message
// is acked with a constant `failure_unrecorded` log (B3-SR-2, DB-B3-6). Nothing decrypted, no token, subject, body or
// recipient is ever logged or reported (AT-M2-19): logs carry ids, codes, counts and SQLSTATEs; reports carry one
// constant error.
import { MessagesQueueMessage } from '@trace/shared/contracts/m2';
import { reportError, type ErrorReporter, type Logger } from '@trace/shared/log';
import { PiiCryptoError, ciphertextKeyVersion, decryptField } from '@trace/pii-crypto';
import {
  KeyManagerError,
  MessagingSendError,
  type DataKeyHandle,
  type KeyManager,
  type MessageChannel,
  type MessagingSendErrorCode,
  type OutboundMessageV2,
  type SendResultV2,
} from '@trace/vendors';
import { inviteUrl, newLinkToken, type LinkToken } from './link-token.js';
import { FINAL_ATTEMPT, retryDelaySeconds, type SendRateLimiter } from './rate-limit.js';
import { RENDER_FAILED, renderMessage } from './render.js';
import {
  deterministicDbError,
  rotateErrorKind,
  sqlStateOf,
  type MessagingDb,
  type OrgKeyRow,
  type SendContext,
  type SendErrorCode,
  type TemplateRow,
} from './store.js';

/** The constant error a report carries. */
export const MESSAGING_JOB_ERROR = 'messaging_job_error';

/** Messages of one batch handled at once (a Worker invocation holds at most six open connections). */
export const BATCH_CONCURRENCY = 4;

/** The in-process waits before each retry of record_send after an accepted send (B3-SR-3): four tries at most. */
export const RECORD_SEND_RETRY_MS: readonly number[] = [250, 500, 1000];

/**
 * The longest in-process wait for a send slot (SEC-B3-2); a longer one defers through the Queue. Far under the
 * 15-minute reclaim, and short next to a Worker invocation.
 */
export const MAX_SEND_WAIT_MS = 30_000;

/**
 * The claim lease budget (DB-B3-3): a delivery enqueued longer ago than this rotates and sends nothing. The claim stage
 * enqueues right after the claim commits, and private.claim_due_messages reclaims a queued row 15 minutes after its
 * claim, so the 3-minute margin keeps a consumer from sending under a claim the reclaim may already have replaced.
 */
export const LEASE_BUDGET_MS = 12 * 60_000;

/** Cloudflare Queues' longest retry delay (12 hours). */
export const QUEUE_MAX_DELAY_SECONDS = 43_200;

/** The Queue delay for a message whose (id, claim) is already being handled in this isolate. */
export const IN_FLIGHT_RETRY_SECONDS = 30;

/** Invitation states a message may still be sent for (rotate_link_for_send's own list). */
const OPEN_INVITATION_STATES: readonly string[] = ['created', 'sent', 'otp_verified'];

/** The send surface the consumer needs (createMessagingV2's RoutedMessagingV2). */
export interface MessagingSender {
  send(msg: OutboundMessageV2): Promise<SendResultV2>;
  sendRatePerSecond(channel: MessageChannel): number;
}

export interface MessagingDeps {
  db: MessagingDb;
  /** null: no adapter may send here (provider `outbox` in jobs, or a refused configuration). */
  messaging: MessagingSender | null;
  /** null: the key manager could not be built (crypto_unavailable, retried). */
  keys: KeyManager | null;
  /** The candidate app origin (wiring candidateOriginOf), or null: invite and reschedule then fail closed (decision d). */
  candidateOrigin: string | null;
  limiter: SendRateLimiter;
  sleep(ms: number): Promise<void>;
  /** The clock for the claim lease budget (epoch ms). Default Date.now. */
  now?: (() => number) | undefined;
  /** Default newLinkToken (crypto.getRandomValues). */
  newLinkToken?: (() => Promise<LinkToken>) | undefined;
  /** (id:claim) keys being handled in this isolate (a duplicate delivery waits). Default: none shared. */
  inFlight?: Set<string> | undefined;
  log: Logger;
  reporter?: ErrorReporter | undefined;
  release?: string | undefined;
}

export type Settlement =
  { action: 'ack'; outcome: string } | { action: 'retry'; delaySeconds: number; outcome: string };

/** A queue() consumer (batch, env, ctx), as queue/wiring.ts QueueConsumer. */
export type MessagesConsumer = (
  batch: MessageBatch<unknown>,
  env: Env,
  ctx: ExecutionContext,
) => Promise<void>;

const ack = (outcome: string): Settlement => ({ action: 'ack', outcome });
const retry = (attempt: number, outcome: string): Settlement => ({
  action: 'retry',
  delaySeconds: retryDelaySeconds(attempt),
  outcome,
});

/** A Messaging v2 error code → the outbound_messages code and whether it is permanent. */
export const sendErrorOf = (err: unknown): { code: SendErrorCode; permanent: boolean } => {
  if (!(err instanceof MessagingSendError)) return { code: 'unknown', permanent: false };
  const code: MessagingSendErrorCode = err.code;
  switch (code) {
    case 'provider_throttled':
      return { code: 'throttled', permanent: false };
    case 'provider_unavailable':
      return { code: 'provider_unavailable', permanent: false };
    case 'bad_recipient':
      return { code: 'bad_recipient', permanent: true };
    case 'provider_rejected':
      return { code: 'provider_rejected', permanent: true };
    case 'channel_refused':
    case 'channel_disabled':
    case 'purpose_refused':
      return { code: 'provider_unavailable', permanent: true };
    case 'provider_bad_response':
    case 'timeout':
      // The provider may have sent it (a 2xx without a usable MessageId, or a network error, an abort or the timeout
      // after dispatch; M2-REV-5): failed `timeout` ("may have been delivered") at once, no Queue retry and no second
      // rotation; the recruiter resends. `unknown` stays for our own errors before any send.
      return { code: 'timeout', permanent: true };
    default:
      // Every other code is a message the adapter refused before sending (our rendering).
      return { code: 'render_failed', permanent: true };
  }
};

const keyError = (err: unknown): boolean => err instanceof KeyManagerError && err.retryable;

/**
 * Handles one queue message and says how to settle it. Never throws: every path ends in a settlement, and an error is
 * logged with ids and a code or SQLSTATE only.
 */
export const handleMessage = async (
  msg: MessagesQueueMessage,
  attempt: number,
  deps: MessagingDeps,
  /** When the claim stage enqueued this delivery (epoch ms; the Queue message's timestamp), for the lease budget. */
  claimedAt?: number,
): Promise<Settlement> => {
  const { db, log } = deps;
  const { orgId, id, claimId } = msg;
  /** DB-B3-3: true when the lease budget is spent; the 15-minute reclaim then owns the message. */
  const leaseSpent = (step: string): boolean => {
    if (claimedAt === undefined || !Number.isFinite(claimedAt)) return false;
    const held = (deps.now ?? Date.now)() - claimedAt;
    if (held <= LEASE_BUDGET_MS) return false;
    log.warn('messaging.claim_expiring', { outboundId: id, step, heldMs: Math.round(held) });
    return true;
  };
  const report = (): void => {
    if (deps.reporter === undefined) return;
    reportError(
      deps.reporter,
      Object.assign(new Error(MESSAGING_JOB_ERROR), { code: MESSAGING_JOB_ERROR }),
      deps.release === undefined ? undefined : { release: deps.release },
    );
  };
  const logDbError = (step: string, err: unknown): boolean => {
    const permanent = deterministicDbError(err);
    log.error('messaging.db_error', {
      outboundId: id,
      step,
      sqlstate: sqlStateOf(err) ?? 'none',
      permanent,
      attempt,
    });
    report();
    return permanent;
  };
  /** Nothing could be recorded for this delivery: ack (no retry loop); the row stays as it was for the reclaim. */
  const unrecorded = (step: string, err: unknown): Settlement => {
    log.error('messaging.failure_unrecorded', {
      outboundId: id,
      step,
      sqlstate: sqlStateOf(err) ?? 'none',
      attempt,
    });
    return ack('failure_unrecorded');
  };
  /** The row's recorded attempts (known once send_context has read it). */
  let dbAttempts = 0;
  const fail = async (
    code: SendErrorCode,
    permanent: boolean,
    afterDbError = false,
    /** True only when this delivery's own provider call failed: its outcome is then known (M2-REV-4 fix round 2). */
    sendStarted = false,
  ): Promise<Settlement> => {
    // NEW-B3-1: final on a permanent error or the row's own 8th recorded attempt. The Queue's delivery count also
    // includes rate deferrals, so it never ends a message by itself.
    const final = permanent || dbAttempts + 1 >= FINAL_ATTEMPT;
    let status: 'queued' | 'failed' | 'send_started' | null;
    try {
      status = await db.run(orgId, (s) =>
        s.recordSendFailure(id, claimId, code, final, sendStarted),
      );
    } catch (err) {
      if (afterDbError) return unrecorded('record_failure', err);
      const deterministic = logDbError('record_failure', err);
      // Retried only while the Queue has deliveries left and the error may pass (B3-SR-2).
      if (!deterministic && attempt < FINAL_ATTEMPT) return retry(attempt, 'db_error');
      return unrecorded('record_failure', err);
    }
    if (status === 'send_started') {
      // An earlier delivery of this claim started the provider call and recorded no outcome: nothing is recorded or
      // sent again; the reclaim ends the row failed `timeout`.
      log.warn('messaging.send_already_started', {
        outboundId: id,
        step: 'record_failure',
        attempt,
      });
      return ack('send_already_started');
    }
    log.warn('messaging.send_failed', {
      outboundId: id,
      errorCode: code,
      final,
      attempt,
      status: status ?? 'claim_lost',
    });
    if (status !== 'queued') return ack(`failed_${code}`);
    // The Queue's last delivery cannot retry: the failure is recorded and the 15-minute reclaim owns the row.
    if (attempt >= FINAL_ATTEMPT) return ack('deferred_to_reclaim');
    return retry(attempt, `retry_${code}`);
  };
  /**
   * A database error before anything was sent (B3-SR-2, DB-B3-6). A transient one retries through the Queue while it has
   * deliveries left; a deterministic one (a row of an unexpected shape, 22023, 42501) or the Queue's last delivery ends
   * the message failed `unknown`, so the 15-minute reclaim does not loop it forever.
   */
  const dbError = async (step: string, err: unknown): Promise<Settlement> => {
    const deterministic = logDbError(step, err);
    if (!deterministic && attempt < FINAL_ATTEMPT) return retry(attempt, 'db_error');
    return fail('unknown', true, true);
  };

  // 1. The claimed message.
  let ctx: SendContext | null;
  try {
    ctx = await db.run(orgId, (s) => s.sendContext(id, claimId));
  } catch (err) {
    return dbError('send_context', err);
  }
  if (ctx === null) {
    log.info('messaging.claim_lost', { outboundId: id, step: 'send_context' });
    return ack('claim_lost');
  }
  dbAttempts = ctx.attempts;

  // 2. A closed invitation gets nothing (a reminder after a start, a revoke or an expiry), nor does any invitation of a
  // drive that is no longer scheduled (M2-REV-1: a message claimed before the drive was cancelled or closed).
  if (!OPEN_INVITATION_STATES.includes(ctx.invitationStatus) || ctx.driveStatus !== 'scheduled')
    return fail('invitation_closed', true);

  // 3. Fail closed on configuration.
  const linked = ctx.purpose === 'invite' || ctx.purpose === 'reschedule';
  if (deps.messaging === null) {
    log.warn('messaging.unavailable', { outboundId: id, cause: 'provider' });
    return fail('provider_unavailable', false);
  }
  if (linked && deps.candidateOrigin === null) {
    log.warn('messaging.unavailable', { outboundId: id, cause: 'candidate_origin' });
    return fail('provider_unavailable', false);
  }
  if (deps.keys === null) {
    log.warn('messaging.unavailable', { outboundId: id, cause: 'key_manager' });
    return fail('crypto_unavailable', false);
  }

  // 4. Template and keys; decrypt in memory.
  let nameVersion: number;
  let emailVersion: number;
  try {
    nameVersion = ciphertextKeyVersion(ctx.fullNameCt);
    emailVersion = ciphertextKeyVersion(ctx.emailCt);
  } catch {
    return fail('crypto_unavailable', true);
  }
  // DB-B3-8: the stored key versions must be the ciphertexts' own (a mismatch is never decrypted with a guessed key).
  if (nameVersion !== ctx.nameKeyVersion || emailVersion !== ctx.contactKeyVersion) {
    log.warn('messaging.key_version_mismatch', { outboundId: id });
    return fail('crypto_unavailable', true);
  }
  const context = ctx;
  let template: TemplateRow | null;
  let keyRows: OrgKeyRow[];
  try {
    [template, keyRows] = await db.run(
      orgId,
      async (s) =>
        [
          await s.template(context.purpose, context.channel, context.language),
          await s.contactKeys([nameVersion, emailVersion]),
        ] as const,
    );
  } catch (err) {
    return dbError('template_keys', err);
  }
  if (template === null) return fail('render_failed', true);
  // A message renders only the template version it was planned with (everything is versioned). Until the lead adds a
  // claim-bound read of the planned version (B3-SR-4, DB-B3-4), private.message_template gives the newest one only, so
  // a newer release is refused without rendering, and not final: one template release does not end every message
  // already planned at once (the Queue's last delivery still ends it).
  if (template.id !== ctx.templateId) {
    log.warn('messaging.template_superseded', { outboundId: id, version: template.version });
    return fail('render_failed', false);
  }

  const unwrapped = new Map<number, DataKeyHandle>();
  for (const v of new Set([nameVersion, emailVersion])) {
    const row = keyRows.find((k) => k.keyVersion === v);
    if (row === undefined) return fail('crypto_unavailable', true);
    try {
      unwrapped.set(
        v,
        await deps.keys.unwrap(orgId, 'contacts', row.wrappedDek, row.kmsKeyRef, row.keyVersion),
      );
    } catch (err) {
      log.warn('messaging.key_unavailable', {
        outboundId: id,
        errorCode: err instanceof KeyManagerError ? err.code : 'unknown',
      });
      return fail('crypto_unavailable', !keyError(err));
    }
  }
  let fullName: string;
  let email: string;
  try {
    [fullName, email] = await Promise.all([
      decryptField(unwrapped.get(nameVersion)!, { orgId, field: 'full_name' }, ctx.fullNameCt),
      decryptField(unwrapped.get(emailVersion)!, { orgId, field: 'email' }, ctx.emailCt),
    ]);
  } catch (err) {
    log.warn('messaging.decrypt_failed', {
      outboundId: id,
      errorCode: err instanceof PiiCryptoError ? err.code : 'unknown',
    });
    return fail('crypto_unavailable', true);
  }

  // 5. Token and render, in memory.
  let token: LinkToken | null = null;
  let rendered: ReturnType<typeof renderMessage>;
  try {
    token = linked ? await (deps.newLinkToken ?? newLinkToken)() : null;
    rendered = renderMessage(template, {
      purpose: ctx.purpose,
      fullName,
      orgName: ctx.orgName,
      testName: ctx.testName,
      driveMode: ctx.driveMode,
      startsAt: ctx.slotStartsAt,
      deadlineAt: ctx.deadlineAt,
      durationSeconds: ctx.durationSeconds,
      inviteUrl: token === null ? null : inviteUrl(deps.candidateOrigin as string, token.token),
    });
  } catch (err) {
    log.warn('messaging.render_failed', {
      outboundId: id,
      errorCode:
        err instanceof Error && err.message === RENDER_FAILED ? RENDER_FAILED : 'link_token',
    });
    return fail('render_failed', true);
  }

  // 6. The (org, channel) send slot comes before the rotation (SEC-B3-2): the rotation's claim compare-and-set then
  //    runs after the wait, so a claim lost while waiting rotates and sends nothing. A wait over the cap books nothing
  //    and defers through the Queue (no failure recorded); on the last delivery the 15-minute reclaim takes it.
  const wait = deps.limiter.reserve(
    orgId,
    ctx.channel,
    deps.messaging.sendRatePerSecond(ctx.channel),
    MAX_SEND_WAIT_MS,
  );
  if (wait > MAX_SEND_WAIT_MS) {
    log.info('messaging.rate_deferred', { outboundId: id, waitMs: Math.ceil(wait), attempt });
    if (attempt >= FINAL_ATTEMPT) return ack('deferred_to_reclaim');
    return {
      action: 'retry',
      delaySeconds: Math.min(Math.ceil(wait / 1000), QUEUE_MAX_DELAY_SECONDS),
      outcome: 'rate_deferred',
    };
  }
  if (wait > 0) await deps.sleep(wait);
  if (leaseSpent('before_rotate')) return ack('claim_expiring');

  // 7. invite / reschedule: rotate under the claim, so only the link about to be sent works; a reminder marks its
  //    provider call instead. Either way the claim now carries the mark (M2-REV-4): if this delivery records no outcome,
  //    the reclaim ends the row failed `timeout` and never sends it again. No lease check follows the mark: a send that
  //    is then skipped would leave a row failed with no email, while a late send is never repeated by a reclaim.
  const step = token === null ? 'mark_send' : 'rotate';
  try {
    if (token === null) await db.run(orgId, (s) => s.markSendStarted(id, claimId));
    else {
      const hash = token.hash;
      await db.run(orgId, (s) => s.rotateLink(id, claimId, hash));
    }
  } catch (err) {
    const kind = rotateErrorKind(err);
    if (kind === 'claim_lost') {
      log.info('messaging.claim_lost', { outboundId: id, step });
      return ack('claim_lost');
    }
    if (kind === 'invitation_closed') return fail('invitation_closed', true);
    if (kind === 'send_started') {
      // A redelivery of a claim whose provider call already started (fix round 1 of M2-REV-4): no second call and
      // nothing recorded; the reclaim ends the row failed `timeout`.
      log.warn('messaging.send_already_started', { outboundId: id, step, attempt });
      return ack('send_already_started');
    }
    return dbError(step, err);
  }

  // 8. Send, then record.
  let result: SendResultV2;
  try {
    result = await deps.messaging.send({
      orgId,
      channel: ctx.channel,
      purpose: ctx.purpose,
      to: email,
      subject: rendered.subject,
      bodyText: rendered.bodyText,
      bodyHtml: rendered.bodyHtml,
      idempotencyKey: `${ctx.idempotencyKey}:${claimId}`,
      outboundMessageId: id,
    });
  } catch (err) {
    const { code, permanent } = sendErrorOf(err);
    return fail(code, permanent, false, true);
  }
  // The provider accepted the message: from here nothing goes back through rotate and send for this claim (a second
  // rotation would kill the link just emailed, and a second send would duplicate it; B3-SR-3, DB-B3-2, SEC-B3-3).
  // record_send is retried in process with the result in hand; if it still fails the message is acked as lost.
  let recorded: boolean | null = null;
  for (let i = 0; recorded === null; i += 1) {
    try {
      recorded = await db.run(orgId, (s) =>
        s.recordSend(id, claimId, result.provider, result.providerMessageId),
      );
    } catch (err) {
      const delay = RECORD_SEND_RETRY_MS[i];
      if (deterministicDbError(err) || delay === undefined) {
        log.error('messaging.record_send_lost', {
          outboundId: id,
          sqlstate: sqlStateOf(err) ?? 'none',
          tries: i + 1,
          attempt,
        });
        report();
        return ack('record_send_lost');
      }
      await deps.sleep(delay);
    }
  }
  if (!recorded) {
    log.warn('messaging.claim_lost', { outboundId: id, step: 'record_send' });
    return ack('claim_lost_after_send');
  }
  log.info('messaging.sent', { outboundId: id, purpose: ctx.purpose, attempt });
  return ack('sent');
};

/** The fixed batch-log bucket of an outcome (fixed keys: a dynamic key such as a code could be blanked by the redactor). */
export const outcomeBucket = (outcome: string): string => {
  if (outcome === 'sent') return 'sent';
  if (outcome.startsWith('failed_')) return 'failed';
  if (outcome.startsWith('retry_') || outcome === 'db_error') return 'retried';
  // An email went out that the row could not record (fix round 1): with the R4-7 inputs, not with the lost claims.
  if (outcome === 'claim_lost_after_send') return 'sentUnrecorded';
  if (outcome.startsWith('claim_lost')) return 'claimLost';
  if (outcome === 'claim_expiring') return 'claimExpiring';
  if (outcome === 'invalid') return 'invalid';
  if (outcome === 'in_flight') return 'inFlight';
  if (outcome === 'failure_unrecorded') return 'unrecorded';
  if (outcome === 'send_already_started') return 'sendStarted';
  if (outcome === 'rate_deferred' || outcome === 'deferred_to_reclaim') return 'deferred';
  // R4-7's duplicate-send input: a send the provider accepted that could not be recorded.
  if (outcome === 'record_send_lost') return 'recordSendLost';
  return 'unsettled';
};

const settleOne = async (raw: Message<unknown>, deps: MessagingDeps): Promise<string> => {
  const parsed = MessagesQueueMessage.safeParse(raw.body);
  if (!parsed.success) {
    deps.log.warn('messaging.message_invalid');
    raw.ack();
    return 'invalid';
  }
  const key = `${parsed.data.id}:${parsed.data.claimId}`;
  if (deps.inFlight?.has(key) === true) {
    raw.retry({ delaySeconds: IN_FLIGHT_RETRY_SECONDS });
    return 'in_flight';
  }
  deps.inFlight?.add(key);
  try {
    const enqueuedAt = raw.timestamp instanceof Date ? raw.timestamp.getTime() : Number.NaN;
    const s = await handleMessage(parsed.data, raw.attempts, deps, enqueuedAt);
    if (s.action === 'ack') raw.ack();
    else raw.retry({ delaySeconds: s.delaySeconds });
    return s.outcome;
  } finally {
    deps.inFlight?.delete(key);
  }
};

/** The messaging consumer; `deps` is built per invocation from its env and ctx (the load-sim needs ctx.waitUntil). */
export const createMessagesConsumer =
  (
    depsFor: MessagingDeps | ((env: Env, ctx: ExecutionContext) => MessagingDeps),
  ): MessagesConsumer =>
  async (batch, env, ctx) => {
    const deps = typeof depsFor === 'function' ? depsFor(env, ctx) : depsFor;
    const queue = [...batch.messages];
    const counts: Record<string, number> = {};
    const worker = async (): Promise<void> => {
      for (let raw = queue.shift(); raw !== undefined; raw = queue.shift()) {
        let outcome: string;
        try {
          outcome = await settleOne(raw, deps);
        } catch {
          // ack()/retry() threw (M2-REV-22). This is not rethrown: Cloudflare Queues acknowledges every message not
          // settled explicitly once queue() resolves, so this one is not redelivered. Nothing is lost: the row is
          // still `queued` (or already recorded), and the 15-minute reclaim retries it (up to about 15 minutes late,
          // bounded by the reclaim cap, M2-REV-4). Rethrowing would only trade that delay for a failed invocation and a
          // redelivery that, after an ack() that threw, finds the claim settled and acks as claim_lost.
          outcome = 'unsettled';
        }
        const bucket = outcomeBucket(outcome);
        counts[bucket] = (counts[bucket] ?? 0) + 1;
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(BATCH_CONCURRENCY, batch.messages.length) }, worker),
    );
    // DC-M2-3 inputs: per-batch outcome counts in fixed buckets (ids never; counts only).
    deps.log.info('messaging.batch', { size: batch.messages.length, ...counts });
  };

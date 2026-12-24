// The extra-time job of the every-minute cron (specs/m3b-candidate-experience.md §3.5, B-11, W0-4, W1-2; AT-M3b-08), on the
// `extra_time` stage as trace_worker with no job org: the three functions are cross-org by design, like the sweep. Each tick:
//   1. private.extra_time_sla: requests nobody decided within 47 h 55 min are closed with the automatic amount. Silence never
//      approves (founder, F-M3b-2). The audit and, for a drive row, the neutral message to the candidate are planned in the
//      same database transaction; the messaging worker sends that one.
//   2. private.extra_time_reminders: one email to each person who may decide a request that has waited 24 hours. The call
//      claims the rows under a 10-minute lease and commits; only then is anything sent, with no transaction open, and each
//      outcome is recorded under its claim (extra_time_reminder_result). A failed or unrecorded send is tried again under the
//      same idempotency key, so a reminder is at least once: a second one harms nobody, a lost one would.
// The decisions come first, so nobody is reminded of a request that this tick closes. The parts are independent: the second
// runs whether or not the first failed, and the tick fails, by a constant code, if either did.
// Where no provider or no app origin is configured the claims are released as not sent, so nothing counts as delivered.
// The email names no candidate and no percentage. Logs carry ids, counts and codes only: a claimed row holds an address.
import type { SqlTx } from '@trace/shared/jobs';
import type { Logger } from '@trace/shared/log';
import { MessagingSendError } from '@trace/vendors';
import { z } from 'zod';
import type { MessagingSender } from '../messaging/consumer.js';
import { emailHtml, escapeHtml, formatIst, oneLine } from '../messaging/render.js';
import { constantError } from '../mirror/handler.js';

/** Requests closed per transaction, and the most transactions of one tick (as the reminder re-plan of M2-REV-20). */
export const SLA_BATCH = 500;
export const SLA_MAX_BATCHES = 10;
/**
 * Reminders claimed per tick. They go out one after another, so a tick where every send runs into the adapter's 10-second
 * timeout still ends well inside the 10-minute lease.
 */
export const REMINDER_LIMIT = 25;

export const SLA_SQL = 'select count(*)::int as closed from private.extra_time_sla($1::int)';
export const REMINDERS_SQL =
  'select r.request_id::text as request_id, r.org_id::text as org_id, r.user_id::text as user_id, ' +
  'r.claim_id::text as claim_id, r.email, r.org_name, r.workspace_name, ' +
  '(extract(epoch from r.decision_due_at) * 1000)::float8 as due_ms ' +
  'from private.extra_time_reminders($1::int) as r';
export const REMINDER_RESULT_SQL =
  'select private.extra_time_reminder_result($1::uuid, $2::uuid, $3::uuid, $4::boolean) as recorded';

/** The constant errors of a tick. */
export const EXTRA_TIME_BAD_RESULT = 'extra_time_bad_result';
export const SLA_FAILED = 'extra_time_sla_failed';
export const REMINDERS_FAILED = 'extra_time_reminders_failed';

export interface ExtraTimeDeps {
  /** Runs `fn` in one transaction on the extra_time stage (no job org). */
  run<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T>;
  /** null: no provider may send here. */
  messaging: MessagingSender | null;
  /** The recruiter app's origin (messaging/wiring.ts recruiterOriginOf), or null: a reminder then has no link to give. */
  recruiterOrigin: string | null;
  now(): number;
  sleep(ms: number): Promise<void>;
  log: Logger;
}

const Reminder = z.object({
  request_id: z.uuid(),
  org_id: z.uuid(),
  user_id: z.uuid(),
  claim_id: z.uuid(),
  email: z.string().min(1).max(254),
  org_name: z.string().min(1),
  workspace_name: z.string().min(1),
  due_ms: z.number(),
});
type Reminder = z.infer<typeof Reminder>;

/** The reminder's text. English, as the recruiter app is. */
export const reminderEmail = (
  names: { orgName: string; workspaceName: string },
  dueAt: number,
  url: string,
): { subject: string; bodyText: string; bodyHtml: string } => {
  const subject = 'A request for extra time is waiting for a decision';
  const place = `${oneLine(names.workspaceName)} (${oneLine(names.orgName)})`;
  const paragraphs = [
    'Hello,',
    `A request for extra time is waiting for a decision in ${place}.`,
    `You can approve or deny it until ${formatIst(dueAt)}. If nobody decides by then, only the automatic amount of extra time is granted.`,
  ];
  const last = 'You get this email because you can decide such requests in this workspace.';
  const html = (text: string): string => `<p>${escapeHtml(text)}</p>`;
  const link = `<p>See the list of requests:<br><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>`;
  return {
    subject,
    bodyText: [...paragraphs, `See the list of requests:\n${url}`, last].join('\n\n'),
    bodyHtml: emailHtml('en', subject, paragraphs.map(html).join('') + link + html(last)),
  };
};

const closeUndecided = async (deps: ExtraTimeDeps): Promise<void> => {
  let closed = 0;
  let last = SLA_BATCH;
  for (let i = 0; i < SLA_MAX_BATCHES && last === SLA_BATCH; i += 1) {
    const [row] = await deps.run((tx) => tx.query<{ closed: unknown }>(SLA_SQL, [SLA_BATCH]));
    if (typeof row?.closed !== 'number') throw new Error(EXTRA_TIME_BAD_RESULT);
    last = row.closed;
    closed += last;
  }
  if (closed > 0) deps.log.info('extra_time.closed', { closed, capped: last === SLA_BATCH });
};

/** Sends one reminder; what it returns goes into the outbox row of its claim. */
const sendReminder = async (deps: ExtraTimeDeps, r: Reminder): Promise<boolean> => {
  const notSent = (failure: string): false => {
    deps.log.warn('extra_time.reminder_not_sent', { requestId: r.request_id, failure });
    return false;
  };
  const { messaging, recruiterOrigin } = deps;
  if (messaging === null) return notSent('no_provider');
  if (recruiterOrigin === null) return notSent('no_origin');
  if (r.due_ms <= deps.now()) return notSent('decision_due');
  try {
    await messaging.send({
      orgId: r.org_id,
      channel: 'email',
      purpose: 'extra_time_reminder',
      to: r.email,
      ...reminderEmail(
        { orgName: r.org_name, workspaceName: r.workspace_name },
        r.due_ms,
        `${recruiterOrigin}/accommodations`,
      ),
      idempotencyKey: `${r.request_id}:extra_time_reminder:${r.user_id}`,
    });
    return true;
  } catch (err) {
    return notSent(err instanceof MessagingSendError ? err.code : 'unknown');
  }
};

const remind = async (deps: ExtraTimeDeps): Promise<void> => {
  const rows = await deps.run((tx) => tx.query(REMINDERS_SQL, [REMINDER_LIMIT]));
  let sent = 0;
  let unrecorded: unknown = null;
  let badRows = 0;
  const rate = deps.messaging?.sendRatePerSecond('email') ?? 0;
  for (const [i, row] of rows.entries()) {
    // The claims have committed: a row that cannot be used is left to its lease and never holds up the others.
    const parsed = Reminder.safeParse(row);
    if (!parsed.success) {
      badRows += 1;
      continue;
    }
    const r = parsed.data;
    if (i > 0 && rate > 0) await deps.sleep(Math.ceil(1000 / rate));
    const ok = await sendReminder(deps, r);
    if (ok) sent += 1;
    try {
      const [result] = await deps.run((tx) =>
        tx.query<{ recorded: unknown }>(REMINDER_RESULT_SQL, [
          r.request_id,
          r.user_id,
          r.claim_id,
          ok,
        ]),
      );
      if (result?.recorded !== true) {
        deps.log.warn('extra_time.claim_lost', { requestId: r.request_id });
      }
    } catch (err) {
      unrecorded ??= err;
    }
  }
  if (rows.length > 0)
    deps.log.info('extra_time.reminded', { claimed: rows.length, sent, badRows });
  if (unrecorded !== null) throw unrecorded;
  if (badRows > 0) throw new Error(EXTRA_TIME_BAD_RESULT);
};

/** One tick: the decisions, then the reminders. Throws the first failure, as a constant, after both have ended. */
export const runExtraTime = async (deps: ExtraTimeDeps): Promise<void> => {
  const failures: Error[] = [];
  for (const [part, fallback] of [
    [closeUndecided, SLA_FAILED],
    [remind, REMINDERS_FAILED],
  ] as const) {
    try {
      await part(deps);
    } catch (err) {
      failures.push(constantError(err, fallback));
    }
  }
  if (failures[0] !== undefined) throw failures[0];
};

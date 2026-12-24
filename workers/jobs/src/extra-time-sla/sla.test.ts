// AT-M3b-08, jobs half (specs/m3b-candidate-experience.md §3.5, §1.9 F-M3b-2, W0-4, W1-2): the every-minute job over an
// injected clock. It closes a request nobody decided at 47 h 55 min with the automatic amount, never the requested one, and
// reminds the people who may decide once, after 24 h. The fake below keeps the rules of the three database functions
// (private.extra_time_sla, extra_time_reminders, extra_time_reminder_result); the real ones run in
// db-test/m3b-extra-time.db.test.ts and in rls_m3b_extra_time. Synthetic data only.
import type { SqlParam, SqlTx } from '@trace/shared/jobs';
import { MessagingSendError, type OutboundMessageV2 } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { capturedLog } from '../messaging/fakes.test-helpers.js';
import type { StageDbName } from '../queue/stage-db.js';
import { extraTimeDepsFor, extraTimeSlaFor } from './stage.js';
import {
  REMINDERS_SQL,
  REMINDER_LIMIT,
  REMINDER_RESULT_SQL,
  SLA_BATCH,
  SLA_SQL,
  reminderEmail,
  runExtraTime,
  type ExtraTimeDeps,
} from './job.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.parse('2026-12-01T04:30:00.000Z');
const DUE = 47 * HOUR + 55 * MIN;
const uuid = (n: number): string => `3c5e7a91-4b2d-4f68-9a10-${n.toString(16).padStart(12, '0')}`;
const ORIGIN = 'https://recruiter.example.test';
const OWNER = { id: uuid(0xa1), email: 'owner@example.test' };
const RECRUITER = { id: uuid(0xa2), email: 'recruiter@example.test' };

interface Request {
  id: string;
  requestedAt: number;
  requestedPct: number;
  policyMaxPct: number;
  drive: boolean;
  /** The invitation: `otp_verified`, or closed by a withdrawal, a start, an expiry. */
  invitation: string;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  grantedPct: number | null;
  decidedAt: number | null;
  remindedAt: number | null;
}
interface Send {
  request: string;
  user: string;
  claim: string | null;
  attempts: number;
  availableAt: number;
  sentAt: number | null;
  closed: boolean;
}

class World {
  now = T0;
  requests: Request[] = [];
  sends: Send[] = [];
  members = [OWNER, RECRUITER];
  /** The neutral candidate messages the database plans with a decision on a drive row, by idempotency key. */
  planned: string[] = [];
  audits: string[] = [];
  /** Transactions open right now, and what is called with it. */
  open = 0;
  claims = 0;
  sent: OutboundMessageV2[] = [];
  sendErrors: (Error | null)[] = [];
  failSql = new Map<string, Error>();
  stages: [StageDbName, string | null][] = [];

  ask(patch: Partial<Request> = {}): Request {
    const r: Request = {
      ...{ id: uuid(this.requests.length + 1), requestedAt: T0, requestedPct: 100 },
      ...{ policyMaxPct: 25, drive: true, invitation: 'otp_verified', status: 'pending' as const },
      ...{ grantedPct: null, decidedAt: null, remindedAt: null },
      ...patch,
    };
    this.requests.push(r);
    return r;
  }

  query(sql: string, p: readonly SqlParam[]): Record<string, unknown>[] {
    const error = this.failSql.get(sql);
    if (error !== undefined) throw error;
    const live = (r: Request) => r.invitation === 'otp_verified';
    if (sql === SLA_SQL) {
      const due = this.requests
        .filter((r) => r.status === 'pending' && r.requestedAt + DUE <= this.now)
        .slice(0, Number(p[0]));
      for (const r of due) {
        Object.assign(r, { status: 'expired', grantedPct: r.policyMaxPct, decidedAt: this.now });
        this.audits.push(`decided:${r.id}`);
        if (r.drive && live(r)) this.planned.push(`${r.id}:extra_time`);
      }
      return [{ closed: due.length }];
    }
    if (sql === REMINDERS_SQL) {
      for (const r of this.requests) {
        if (r.status !== 'pending' || r.remindedAt !== null || !live(r)) continue;
        if (r.requestedAt + 24 * HOUR > this.now || this.members.length === 0) continue;
        r.remindedAt = this.now;
        this.audits.push(`reminded:${r.id}`);
        for (const m of this.members) {
          this.sends.push({
            ...{ request: r.id, user: m.id, claim: null, attempts: 0 },
            ...{ availableAt: this.now, sentAt: null, closed: false },
          });
        }
      }
      const rows: Record<string, unknown>[] = [];
      for (const s of this.sends) {
        if (rows.length >= Number(p[0])) break;
        if (s.sentAt !== null || s.closed || s.availableAt > this.now) continue;
        const r = this.requests.find((x) => x.id === s.request)!;
        const member = this.members.find((m) => m.id === s.user);
        if (r.status !== 'pending' || !live(r) || member === undefined) {
          s.closed = true;
          continue;
        }
        this.claims += 1;
        Object.assign(s, { claim: uuid(0xc000 + this.claims), attempts: s.attempts + 1 });
        s.availableAt = this.now + 10 * MIN;
        rows.push({
          ...{ request_id: r.id, org_id: uuid(0xf1), user_id: s.user, claim_id: s.claim },
          ...{ email: member.email, org_name: 'Synthetic Org', workspace_name: 'Pune Hiring' },
          due_ms: r.requestedAt + DUE,
        });
      }
      return rows;
    }
    if (sql === REMINDER_RESULT_SQL) {
      const s = this.sends.find((x) => x.request === p[0] && x.user === p[1] && x.claim === p[2]);
      if (s === undefined || s.sentAt !== null || s.closed) return [{ recorded: false }];
      s.claim = null;
      if (p[3] === true) s.sentAt = this.now;
      else s.availableAt = this.now + Math.min(2 ** Math.min(s.attempts, 6), 60) * MIN;
      return [{ recorded: true }];
    }
    throw new Error('unexpected sql');
  }

  deps(patch: Partial<ExtraTimeDeps> = {}) {
    const { log, lines } = capturedLog();
    const deps: ExtraTimeDeps = {
      run: async (fn) => {
        this.open += 1;
        try {
          return await fn({
            query: async <R extends object>(sql: string, p: readonly SqlParam[] = []) =>
              this.query(sql, p) as R[],
          } satisfies SqlTx);
        } finally {
          this.open -= 1;
        }
      },
      messaging: {
        sendRatePerSecond: () => 50,
        send: async (m) => {
          expect(this.open).toBe(0); // never while a transaction is open
          const error = this.sendErrors.shift() ?? null;
          if (error !== null) throw error;
          this.sent.push(m);
          return { provider: 'ses', providerMessageId: 'synthetic', status: 'accepted' };
        },
      },
      recruiterOrigin: ORIGIN,
      now: () => this.now,
      sleep: () => Promise.resolve(),
      log,
      ...patch,
    };
    return { deps, lines };
  }
  /** One cron tick at `at`. */
  async tick(at: number, patch: Partial<ExtraTimeDeps> = {}): Promise<void> {
    this.now = at;
    await runExtraTime(this.deps(patch).deps);
  }
}

describe('the decision nobody made (AT-M3b-08, F-M3b-2)', () => {
  it('nothing at 47 h 54 min; the first run at 47 h 55 min closes it with the automatic amount', async () => {
    const w = new World();
    const r = w.ask({ requestedPct: 100, policyMaxPct: 10 });
    await w.tick(T0 + DUE - MIN);
    expect(r).toMatchObject({ status: 'pending', grantedPct: null });
    await w.tick(T0 + DUE);
    expect(r).toMatchObject({ status: 'expired', grantedPct: 10, decidedAt: T0 + DUE });
    expect(w.audits.filter((a) => a === `decided:${r.id}`)).toHaveLength(1);
    expect(w.planned).toEqual([`${r.id}:extra_time`]);
  });

  it('a second run changes nothing; a withdrawn invitation gets no message, its request is closed', async () => {
    const w = new World();
    const gone = w.ask({ invitation: 'withdrawn' });
    const direct = w.ask({ drive: false });
    await w.tick(T0 + DUE);
    await w.tick(T0 + DUE + MIN);
    expect([gone.status, direct.status]).toEqual(['expired', 'expired']);
    expect(w.planned).toEqual([]);
    expect(w.audits.filter((a) => a.startsWith('decided:'))).toHaveLength(2);
  });

  it('every request is closed inside 48 h, whatever second it was made and the job runs at', async () => {
    for (let phase = 0; phase < MIN; phase += 7_000) {
      const w = new World();
      const r = w.ask({ requestedAt: T0 + phase });
      // The scheduler runs on whole minutes; the runs around the due time are the ones that matter.
      for (let at = T0 + 47 * HOUR; at <= T0 + 48 * HOUR + MIN; at += MIN) await w.tick(at);
      expect(r.status).toBe('expired');
      expect(r.decidedAt! - r.requestedAt).toBeGreaterThanOrEqual(DUE);
      expect(r.decidedAt! - r.requestedAt).toBeLessThan(48 * HOUR);
    }
  });

  it('a backlog larger than one batch is closed in one tick', async () => {
    const w = new World();
    for (let i = 0; i < SLA_BATCH + 3; i += 1) w.ask({ requestedAt: T0 - i });
    await w.tick(T0 + DUE);
    expect(w.requests.every((r) => r.status === 'expired')).toBe(true);
  });
});

describe('the one reminder (F-M3b-2, W0-4)', () => {
  it('none at 23 h 59 min; at the first run after 24 h exactly one per person, and never again', async () => {
    const w = new World();
    const r = w.ask();
    await w.tick(T0 + 24 * HOUR - MIN);
    expect(w.sent).toEqual([]);
    for (let at = T0 + 24 * HOUR; at < T0 + 25 * HOUR; at += MIN) await w.tick(at);
    expect(w.sent.map((m) => [m.to, m.idempotencyKey])).toEqual([
      [OWNER.email, `${r.id}:extra_time_reminder:${OWNER.id}`],
      [RECRUITER.email, `${r.id}:extra_time_reminder:${RECRUITER.id}`],
    ]);
    expect(w.audits).toEqual([`reminded:${r.id}`]);
  });

  it('is an email with its own purpose and no message row', async () => {
    const w = new World();
    w.ask();
    await w.tick(T0 + 24 * HOUR);
    expect(w.sent[0]).toMatchObject({ channel: 'email', purpose: 'extra_time_reminder' });
    expect(w.sent[0]).not.toHaveProperty('outboundMessageId');
  });

  it.each([
    ['decided', { status: 'approved' as const, grantedPct: 100 }],
    ['withdrawn', { invitation: 'withdrawn' }],
    ['started', { invitation: 'started' }],
  ])('none for a %s request', async (_label, patch) => {
    const w = new World();
    w.ask(patch);
    await w.tick(T0 + 25 * HOUR);
    expect(w.sent).toEqual([]);
  });

  it('says that a request waits, until when, what silence grants, and where the list is; nothing more', async () => {
    const w = new World();
    w.ask({ requestedPct: 75, policyMaxPct: 10 });
    await w.tick(T0 + 24 * HOUR);
    const { subject, bodyText, bodyHtml } = w.sent[0]!;
    expect(subject).toBe('A request for extra time is waiting for a decision');
    expect(bodyText).toContain('Pune Hiring (Synthetic Org)');
    // 1 Dec 2026, 10:00 am IST and 47 h 55 min.
    expect(bodyText).toContain('Thu 3 Dec 2026, 9:55 am IST');
    expect(bodyText).toContain('only the automatic amount of extra time is granted');
    expect(bodyText).toContain(`${ORIGIN}/accommodations`);
    expect(bodyHtml).toContain(`<a href="${ORIGIN}/accommodations">`);
    for (const text of [subject, bodyText, bodyHtml?.replace(/<style.*|style="[^"]*"/g, '')]) {
      expect(text).not.toMatch(/%|percent|\b(10|25|50|75|100)\b|candidate|reason|condition/i);
      expect(text).not.toContain(uuid(1));
    }
  });

  it('escapes the names and keeps them on one line', () => {
    const m = reminderEmail(
      { orgName: 'A <b>&\r\nBcc: x', workspaceName: 'W"1' },
      T0,
      `${ORIGIN}/accommodations`,
    );
    expect(m.bodyHtml).toContain('W&quot;1 (A &lt;b&gt;&amp;  Bcc: x)');
    expect(m.bodyText).toContain('W"1 (A <b>&  Bcc: x)');
  });
});

describe('a reminder that could not be sent (W1-2, W0-4)', () => {
  it('without a provider the claim is released as not sent, and it goes out once there is one', async () => {
    const w = new World();
    w.ask();
    await w.tick(T0 + 24 * HOUR, { messaging: null });
    expect(w.sends.map((s) => [s.claim, s.sentAt, s.closed])).toEqual([
      [null, null, false],
      [null, null, false],
    ]);
    await w.tick(T0 + 24 * HOUR + 2 * MIN);
    expect(w.sent).toHaveLength(2);
    expect(w.sends.every((s) => s.sentAt !== null)).toBe(true);
  });

  it('nor without the origin of the recruiter app: a reminder with no link would lead nowhere', async () => {
    const w = new World();
    w.ask();
    await w.tick(T0 + 24 * HOUR, { recruiterOrigin: null });
    expect(w.sent).toEqual([]);
    expect(w.sends.every((s) => s.claim === null && s.sentAt === null)).toBe(true);
  });

  it('a failed send does not stop the others and is repeated under the same key', async () => {
    const w = new World();
    w.ask();
    w.sendErrors = [new MessagingSendError('provider_throttled')];
    await w.tick(T0 + 24 * HOUR);
    expect(w.sent.map((m) => m.to)).toEqual([RECRUITER.email]);
    await w.tick(T0 + 24 * HOUR + MIN);
    expect(w.sent).toHaveLength(1);
    await w.tick(T0 + 24 * HOUR + 2 * MIN);
    expect(w.sent.map((m) => m.to)).toEqual([RECRUITER.email, OWNER.email]);
    expect(w.sent[1]?.idempotencyKey).toBe(`${uuid(1)}:extra_time_reminder:${OWNER.id}`);
  });

  it('a run killed after the claim loses nothing: the lease ends and the next run sends it', async () => {
    const w = new World();
    w.ask();
    w.now = T0 + 24 * HOUR;
    w.query(REMINDERS_SQL, [REMINDER_LIMIT]); // claimed, and the run died
    await w.tick(T0 + 24 * HOUR + 9 * MIN);
    expect(w.sent).toEqual([]);
    await w.tick(T0 + 24 * HOUR + 10 * MIN);
    expect(w.sent).toHaveLength(2);
  });

  it('nothing is sent once the time to decide is over', async () => {
    const w = new World();
    w.ask();
    w.failSql.set(SLA_SQL, new Error('server is down')); // the request is still pending past its due time
    await expect(w.tick(T0 + DUE)).rejects.toThrow(/^extra_time_sla_failed$/);
    expect(w.sent).toEqual([]);
    expect(w.sends.every((s) => s.claim === null && s.sentAt === null)).toBe(true);
  });
});

describe('the two parts are independent, and the tick fails if either did', () => {
  it('reminders go out although the decisions failed', async () => {
    const w = new World();
    w.ask();
    w.failSql.set(SLA_SQL, Object.assign(new Error('row (owner@example.test)'), { code: '40P01' }));
    await expect(w.tick(T0 + 24 * HOUR)).rejects.toMatchObject({
      message: 'extra_time_sla_failed',
      code: '40P01',
    });
    expect(w.sent).toHaveLength(2);
  });

  it('decisions are made although the reminders failed', async () => {
    const w = new World();
    const r = w.ask();
    w.failSql.set(REMINDERS_SQL, new Error('row (owner@example.test)'));
    await expect(w.tick(T0 + DUE)).rejects.toThrow(/^extra_time_reminders_failed$/);
    expect(r.status).toBe('expired');
  });

  it('an outcome that could not be recorded fails the tick after the other sends', async () => {
    const w = new World();
    w.ask();
    w.failSql.set(REMINDER_RESULT_SQL, new Error('connection lost'));
    await expect(w.tick(T0 + 24 * HOUR)).rejects.toThrow(/^extra_time_reminders_failed$/);
    expect(w.sent).toHaveLength(2);
  });

  it('a claimed row of another shape is skipped, the others are sent, the tick fails', async () => {
    const w = new World();
    w.ask();
    const good = w.query.bind(w);
    w.query = (sql, p) => {
      const rows = good(sql, p);
      if (sql === REMINDERS_SQL && rows[0] !== undefined) rows[0]['email'] = null;
      return rows;
    };
    await expect(w.tick(T0 + 24 * HOUR)).rejects.toThrow(/^extra_time_bad_result$/);
    expect(w.sent.map((m) => m.to)).toEqual([RECRUITER.email]);
  });
});

describe('logs', () => {
  it('carry ids, counts and constant codes: no address, name, percentage or text', async () => {
    const w = new World();
    w.ask({ requestedPct: 75 });
    w.sendErrors = [new MessagingSendError('bad_recipient'), new Error('to owner@example.test')];
    const { deps, lines } = w.deps();
    w.now = T0 + 24 * HOUR;
    await runExtraTime(deps);
    w.now = T0 + DUE;
    await runExtraTime(deps);
    const all = lines.join('\n');
    expect(all).toContain('extra_time.reminder_not_sent');
    expect(all).toContain('extra_time.closed');
    for (const secret of [OWNER.email, RECRUITER.email, 'Synthetic Org', 'Pune Hiring']) {
      expect(all).not.toContain(secret);
    }
    expect(all).not.toContain('accommodations');
    // What a line may hold, by name: a percentage has no place. (A search for its digits would also find a clock time.)
    const keys = lines.flatMap((l) => Object.keys((JSON.parse(l) as { data?: object }).data ?? {}));
    expect([...new Set(keys)].sort()).toEqual(
      ['badRows', 'capped', 'claimed', 'closed', 'failure', 'requestId', 'sent'].sort(),
    );
  });
});

describe('the wiring (§3.5, W1-2, P7)', () => {
  const env = (patch: Record<string, unknown> = {}): Env =>
    ({ VERSION: 'dev', TRACE_ENV: 'dev', ...patch }) as unknown as Env;

  it('runs on the extra_time stage with no org', async () => {
    const w = new World();
    const calls: [StageDbName, string | null][] = [];
    const deps = extraTimeDepsFor(env(), async (_env, stage, org, fn) => {
      calls.push([stage, org]);
      return fn({ query: async (sql, p = []) => w.query(sql, p) as never });
    });
    await runExtraTime(deps);
    expect(new Set(calls.map((c) => c.join('|')))).toEqual(new Set(['extra_time|']));
  });

  it.each([
    [{ MESSAGING_EMAIL_PROVIDER: 'outbox' }, false],
    [{}, false],
    [{ MESSAGING_EMAIL_PROVIDER: 'loadsim', TRACE_ENV: 'production' }, false],
    [{ MESSAGING_EMAIL_PROVIDER: 'loadsim' }, true],
  ])('%j may send: %s', (patch, sends) => {
    expect(extraTimeDepsFor(env(patch)).messaging !== null).toBe(sends);
  });

  it.each([
    [{ RECRUITER_APP_ORIGIN: ORIGIN }, ORIGIN],
    [{ RECRUITER_APP_ORIGIN: 'http://localhost:5174' }, 'http://localhost:5174'],
    [{ RECRUITER_APP_ORIGIN: 'http://localhost:5174', TRACE_ENV: 'staging' }, null],
    [{ RECRUITER_APP_ORIGIN: `${ORIGIN}/path` }, null],
    [{ CANDIDATE_APP_ORIGIN: ORIGIN }, null],
  ])('the link of %j starts at %s, by the rule of the candidate app origin', (patch, origin) => {
    expect(extraTimeDepsFor(env(patch)).recruiterOrigin).toBe(origin);
  });

  it('without a database the tick fails with a constant', async () => {
    await expect(extraTimeSlaFor(env())).rejects.toThrow(/^stage_db_unavailable$/);
  });
});

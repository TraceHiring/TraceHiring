// The extra-time job against the real functions, grants and guards (specs/m3b-candidate-experience.md §3.5, W0-4;
// AT-M3b-08): private.extra_time_sla, extra_time_reminders and extra_time_reminder_result, called as the cron tick calls them,
// for one candidate of a drive who asked for more than the automatic amount. The functions are cross-org, so every case runs
// in one transaction that is rolled back (messaging-fixtures.ts), in which the request's own times are moved into the past:
// inside a transaction now() stands still. Synthetic data only.
import type { SqlTx } from '@trace/shared/jobs';
import { createLogger } from '@trace/shared/log';
import type { OutboundMessageV2 } from '@trace/vendors';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runExtraTime, type ExtraTimeDeps } from '../src/extra-time-sla/job.js';
import { handleMessage } from '../src/messaging/consumer.js';
import { createSendRateLimiter } from '../src/messaging/rate-limit.js';
import { renderMessage } from '../src/messaging/render.js';
import { sqlMessagingStore } from '../src/messaging/store.js';
import { openOperator, type Harness } from './harness.js';
import {
  FIXTURE_CANDIDATE,
  withClaimedFixture,
  type ClaimedFixture,
} from './messaging-fixtures.js';

let admin: Harness['admin'];
beforeAll(() => {
  admin = openOperator();
});
afterAll(async () => {
  await admin.end({ timeout: 2 });
});

const ORIGIN = 'https://recruiter.example.test';

/** Runs `fn` as `role` inside the fixture's transaction, then goes back to the operator. */
const as = async <T>(fx: ClaimedFixture, role: string, fn: (tx: SqlTx) => Promise<T>) => {
  await fx.tx.query(`grant ${role} to current_user with inherit false, set true`);
  await fx.tx.query(`set local role ${role}`);
  const out = await fn(fx.tx);
  await fx.asOperator();
  return out;
};
const one = async (fx: ClaimedFixture, sql: string, params: string[] = [fx.invitation]) =>
  (await fx.tx.query<Record<string, unknown>>(sql, params))[0];

/** The fixture's invitation past its consent, with a pending request for 100 percent. */
const ask = async (fx: ClaimedFixture): Promise<void> => {
  await fx.asOperator();
  await fx.tx.query(
    "update auth.users set email_confirmed_at = now() where id = current_setting('fx.owner')::uuid",
  );
  await as(fx, 'trace_api', async (tx) => {
    await tx.query("select set_config('trace.api_org_id', $1, true)", [fx.org]);
    for (const status of ['sent', 'otp_verified']) {
      await tx.query(
        'update public.invitations set status = $2::text::public.invitation_status where id = $1::uuid',
        [fx.invitation, status],
      );
    }
  });
  await fx.tx.query(
    "select set_config('request.jwt.claims', jsonb_build_object('sub', i.candidate_id, 'org_id', i.org_id, " +
      "'invitation_id', i.id, 'candidate_id', i.candidate_id, 'typ', 'lobby')::text, true), " +
      "set_config('fx.tv', i.test_version_id::text, true), set_config('fx.rs', v.ruleset_version_id::text, true), " +
      "set_config('fx.nv', v.notice_version_id::text, true) from public.invitations as i " +
      'join public.test_versions as v on v.id = i.test_version_id where i.id = $1::uuid',
    [fx.invitation],
  );
  await as(fx, 'trace_candidate', async (tx) => {
    await tx.query('update public.invitations set adult_self_declared = true where id = $1::uuid', [
      fx.invitation,
    ]);
    await tx.query(
      'insert into public.consents (org_id, invitation_id, test_version_id, ruleset_version_id, notice_version_id, ' +
        "rendered_sha256, language, event) values ($1::uuid, $2::uuid, current_setting('fx.tv')::uuid, " +
        "current_setting('fx.rs')::uuid, current_setting('fx.nv')::uuid, repeat('a', 64), 'en', 'granted')",
      [fx.org, fx.invitation],
    );
    await tx.query(
      'insert into public.extra_time_requests (org_id, invitation_id, requested_pct, choice) ' +
        "values ($1::uuid, $2::uuid, 100, 'ask')",
      [fx.org, fx.invitation],
    );
  });
};

/** Moves the request (and what waits in its outbox) back in time; the guard is off for the one statement. */
const older = async (fx: ClaimedFixture, by: string): Promise<void> => {
  await fx.tx.query(
    'alter table public.extra_time_requests disable trigger extra_time_requests_guard',
  );
  await fx.tx.query(
    'update public.extra_time_requests set requested_at = requested_at - $2::text::interval, ' +
      'decision_due_at = decision_due_at - $2::text::interval where invitation_id = $1::uuid',
    [fx.invitation, by],
  );
  await fx.tx.query(
    'alter table public.extra_time_requests enable always trigger extra_time_requests_guard',
  );
  await fx.tx.query(
    'update private.extra_time_reminder_sends set available_at = available_at - $2::text::interval ' +
      'where org_id = $1::uuid',
    [fx.org, by],
  );
};

const depsOf = (fx: ClaimedFixture, patch: Partial<ExtraTimeDeps> = {}) => {
  const sent: OutboundMessageV2[] = [];
  const deps: ExtraTimeDeps = {
    run: (fn) =>
      as(fx, 'trace_worker', async (tx) => {
        await tx.query("select set_config('trace.job_org_id', '', true)");
        return fn(tx);
      }),
    messaging: {
      sendRatePerSecond: () => 1000,
      send: (m) => {
        // The functions read every org: only this fixture's mail is of interest.
        if (m.orgId === fx.org) sent.push(m);
        return Promise.resolve({
          ...{ provider: 'ses' as const, providerMessageId: 'synthetic' },
          status: 'accepted' as const,
        });
      },
    },
    recruiterOrigin: ORIGIN,
    now: Date.now,
    sleep: () => Promise.resolve(),
    log: createLogger({ service: 'jobs', version: 'dev', sink: () => undefined }),
    ...patch,
  };
  return { deps, sent };
};
const request = (fx: ClaimedFixture) =>
  one(
    fx,
    'select status, granted_pct::int as granted, policy_max_pct::int as automatic, decided_by_kind as by, ' +
      '(reminded_at is not null) as reminded from public.extra_time_requests where invitation_id = $1::uuid',
  );
const outbox = (fx: ClaimedFixture) =>
  one(
    fx,
    'select count(*)::int as n, count(sent_at)::int as sent, count(claim_id)::int as claimed, ' +
      'count(closed_at)::int as closed from private.extra_time_reminder_sends where org_id = $1::uuid',
    [fx.org],
  );
const planned = async (fx: ClaimedFixture) =>
  (
    await fx.tx.query<{ key: string }>(
      'select m.idempotency_key as key from public.outbound_messages as m ' +
        "where m.invitation_id = $1::uuid and m.purpose = 'extra_time' and m.status = 'planned'",
      [fx.invitation],
    )
  ).map((r) => r.key);

describe('the extra-time job on the real functions (AT-M3b-08)', () => {
  it('reminds once after 24 h, then closes the request with the automatic amount and plans one message', async () => {
    await withClaimedFixture(admin, async (fx) => {
      await ask(fx);
      const { deps, sent } = depsOf(fx);
      await older(fx, '23 hours 59 minutes');
      await runExtraTime(deps);
      expect(sent).toEqual([]);
      expect(await request(fx)).toMatchObject({ status: 'pending', reminded: false });

      await older(fx, '1 minute');
      await runExtraTime(deps);
      await runExtraTime(deps);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ purpose: 'extra_time_reminder', orgId: fx.org });
      expect(sent[0]?.bodyText).toContain('Default (Jobs messaging DB test)');
      expect(sent[0]?.bodyText).toContain(`${ORIGIN}/accommodations`);
      expect(await outbox(fx)).toEqual({ n: 1, sent: 1, claimed: 0, closed: 0 });

      await older(fx, '23 hours 54 minutes');
      await runExtraTime(deps);
      expect(await request(fx)).toMatchObject({ status: 'pending' });
      expect(await planned(fx)).toEqual([]);

      await older(fx, '1 minute');
      await runExtraTime(deps);
      const closed = { status: 'expired', granted: 25, automatic: 25, by: 'sla', reminded: true };
      expect(await request(fx)).toEqual(closed);
      expect(await planned(fx)).toHaveLength(1);
      await runExtraTime(deps);
      expect(await request(fx)).toEqual(closed);
      expect(await planned(fx)).toHaveLength(1);
      expect(sent).toHaveLength(1);
      return null;
    });
  });

  it('without a provider the claim is released as not sent and the reminder goes out later', async () => {
    await withClaimedFixture(admin, async (fx) => {
      await ask(fx);
      await older(fx, '24 hours');
      await runExtraTime(depsOf(fx, { messaging: null }).deps);
      expect(await outbox(fx)).toEqual({ n: 1, sent: 0, claimed: 0, closed: 0 });
      const { deps, sent } = depsOf(fx);
      await runExtraTime(deps); // waits: two minutes after a first failure
      expect(sent).toEqual([]);
      await older(fx, '2 minutes');
      await runExtraTime(deps);
      expect(sent).toHaveLength(1);
      expect(await outbox(fx)).toEqual({ n: 1, sent: 1, claimed: 0, closed: 0 });
      return null;
    });
  });

  it('after a withdrawal: no reminder, no message, and the request is still closed', async () => {
    await withClaimedFixture(admin, async (fx) => {
      await ask(fx);
      await as(fx, 'trace_candidate', (tx) =>
        tx.query(
          'insert into public.withdrawal_requests (org_id, invitation_id) values ($1::uuid, $2::uuid)',
          [fx.org, fx.invitation],
        ),
      );
      const { deps, sent } = depsOf(fx);
      await older(fx, '25 hours');
      await runExtraTime(deps);
      await older(fx, '23 hours');
      await runExtraTime(deps);
      expect(sent).toEqual([]);
      expect(await request(fx)).toMatchObject({ status: 'expired', by: 'sla', reminded: false });
      expect(await planned(fx)).toEqual([]);
      return null;
    });
  });
});

describe('the message about the decision (B-11, B-42)', () => {
  it('the row the database planned is sent by the messaging worker, with no link and no outcome', async () => {
    await withClaimedFixture(admin, async (fx) => {
      await ask(fx);
      await older(fx, '47 hours 55 minutes');
      await runExtraTime(depsOf(fx).deps);
      const row = await one(
        fx,
        "select id::text as id from public.outbound_messages where invitation_id = $1::uuid and purpose = 'extra_time'",
      );
      const id = String(row?.['id']);
      const claimId = await fx.claim(id);
      await fx.asWorker();
      const sent: OutboundMessageV2[] = [];
      const settled = await handleMessage({ orgId: fx.org, id, claimId }, 1, {
        db: { run: (org, fn) => fn(sqlMessagingStore(fx.tx, org)) },
        messaging: {
          sendRatePerSecond: () => 50,
          send: (m) => {
            sent.push(m);
            return Promise.resolve({
              ...{ provider: 'loadsim', providerMessageId: 'loadsim-dbtest-x' },
              status: 'accepted',
            });
          },
        },
        keys: fx.keyManager,
        candidateOrigin: null,
        limiter: createSendRateLimiter(),
        sleep: () => Promise.resolve(),
        log: createLogger({ service: 'jobs', version: 'dev', sink: () => undefined }),
      });
      expect(settled).toEqual({ action: 'ack', outcome: 'sent' });
      expect(sent[0]).toMatchObject({ to: FIXTURE_CANDIDATE.email, purpose: 'extra_time' });
      expect(sent[0]?.bodyText).not.toMatch(/http|\/i#|%|approved|denied|granted|extra time/i);
      return null;
    });
  });

  it('every stored template renders in its own language, times included', async () => {
    await withClaimedFixture(admin, async (fx) => {
      await fx.asWorker();
      const store = sqlMessagingStore(fx.tx, fx.org);
      for (const purpose of ['invite', 'reminder', 'reschedule', 'extra_time'] as const) {
        for (const language of ['en', 'hi']) {
          const template = await store.template(purpose, 'email', language);
          expect([purpose, template?.language]).toEqual([purpose, language]);
          const linked = purpose === 'invite' || purpose === 'reschedule';
          const { bodyText } = renderMessage(template!, {
            ...{ purpose, fullName: 'Asha Synthetic', orgName: 'Org', testName: 'Aptitude' },
            ...{ driveMode: 'open_window', startsAt: null, durationSeconds: 1800 },
            deadlineAt: Date.parse('2026-11-30T18:30:00Z'),
            inviteUrl: linked ? `https://candidate.example.test/i#${'A'.repeat(43)}` : null,
          });
          if (language === 'hi') expect(bodyText).not.toMatch(/Any time|Dec|Tue|laptop/);
          if (purpose !== 'extra_time') {
            expect(bodyText).toContain(language === 'hi' ? '1 दिसंबर 2026' : '1 Dec 2026');
          }
        }
      }
      return null;
    });
  });
});

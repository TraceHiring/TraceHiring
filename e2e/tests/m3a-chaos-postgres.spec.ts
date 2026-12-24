// AT-M3a-13 (specs/m3a-session-authority.md §14, E14; exit gate): Postgres is gone for the Workers for 30 minutes while
// two candidates are in their tests. Both go on, one reloads, both submit meanwhile; afterwards each
// result is there exactly once. The cut is scripts/lib/pg-fault-proxy.mjs, in front of the api and jobs Workers only;
// this file's own reads go straight to the database. The recruiter's lists read through PostgREST, not through the
// proxy, so the probe is a candidate link, which api resolves in Postgres.
// Real time. Local stack only (scripts/e2e-local.mjs --pg-fault-proxy). No failure message holds an answer or a link.
import { expect, test, type APIRequestContext, type Browser } from '@playwright/test';
import { edgeClient, sha256Hex } from '../support/candidate.js';
import type { CandidateUi } from '../support/candidate-ui.js';
import { readDb } from '../support/db.js';
import {
  env,
  expectRefusal,
  expectStatus,
  jsonOf,
  poll,
  requireLocalHosts,
  sleep,
} from '../support/http.js';
import { disconnectRows, expectChain, M3aRun, sessionRow, typeAnswer } from '../support/m3a.js';
import {
  caretToEnd,
  finalMatches,
  recordFacts,
  waitChoiceAcked,
  waitTextAcked,
} from '../support/m3a-chaos.js';
import { MCQ_OPTIONS } from '../support/recruiter.js';

test.skip(
  process.env['E2E_LOCAL'] !== '1' || process.env['E2E_M3A_CHAOS'] !== '1',
  'set E2E_LOCAL=1 and E2E_M3A_CHAOS=1 (scripts/e2e-local.mjs --pg-fault-proxy) to run',
);

const OUTAGE_MINUTES = Number(process.env['E2E_M3A_OUTAGE_MINUTES'] || 30);
const OUTAGE_MS = OUTAGE_MINUTES * 60_000;
const DURATION_MINUTES = 60;
const ITEMS = 3;
/** Each candidate types at least this often, far inside the 120 s that would make an outage. */
const TYPE_EVERY_MS = 20_000;
/** A queue batch and three stages, on a busy CI runner. */
const STAGES_MS = 90_000;
const QUIET_MS = 120_000;

/**
 * The longest wait for the next try of a message first tried `ms` ago. The consumer waits min(30 * 2^a, 600) s after
 * try a (workers/jobs/src/queue/consumer.ts). Real tries run a little later than this schedule, so no more have been
 * made and the next delay is at most this one: at most 600 s. The sweep adds nothing: it lists a session 15 minutes
 * after its submit at the earliest, and `wrangler dev` runs no cron.
 */
const nextTryWithinMs = (ms: number): number => {
  let at = 0;
  let delay = 30;
  while (at + delay <= ms / 1_000) {
    at += delay;
    delay = Math.min(delay * 2, 600);
  }
  return delay * 1_000;
};

interface ProxyState {
  mode: 'pass' | 'fail';
  live: number;
  accepted: number;
  refused: number;
  dropped: number;
}
const faultProxy = (request: APIRequestContext) => {
  const url = env('E2E_PG_FAULT_URL');
  requireLocalHosts({ E2E_PG_FAULT_URL: url });
  const what = 'the fault proxy';
  return {
    state: async () => jsonOf<ProxyState>(await request.get(`${url}/state`), 200, what),
    fail: async () => jsonOf<ProxyState>(await request.post(`${url}/fail`), 200, what),
    pass: async () => jsonOf<ProxyState>(await request.post(`${url}/pass`), 200, what),
  };
};

/** Everything the jobs wrote for one session: counts, times (epoch ms) and hashes, no answer. */
interface Results {
  sessions: number;
  /** Postgres's version of the row: it changes with every write to it. */
  row_version: string | null;
  quality_cards: number[];
  scores: number[];
  grader_runs: number;
  integrity_cards: number[];
  integrity_results: number[];
  reports: number;
  keys: string[];
  answers: string[];
}
const timesIn = (table: string) =>
  `(select coalesce(jsonb_agg((extract(epoch from computed_at) * 1000)::bigint order by id), '[]')
      from ${table} where session_id = :'sid')`;
const resultsOf = (sessionId: string): Results => {
  const [line] = readDb(
    `select jsonb_build_object(
       'sessions', (select count(*) from public.sessions where id = :'sid'),
       'row_version', (select xmin::text from public.sessions where id = :'sid'),
       'quality_cards', ${timesIn('public.quality_cards')},
       'scores', ${timesIn('quality.scores')},
       'grader_runs', (select count(*) from quality.grader_runs where session_id = :'sid'),
       'integrity_cards', ${timesIn('public.integrity_cards')},
       'integrity_results', ${timesIn('integrity.results')},
       'reports', (select count(*) from public.reports where session_id = :'sid'),
       'keys', (select coalesce(jsonb_agg(scope order by scope), '[]')
                  from public.idempotency_keys where key like :'sid' || ':%'),
       'answers', (select coalesce(jsonb_agg(answer_sha256 order by answer_sha256), '[]')
                     from public.responses where session_id = :'sid'));`,
    { sid: sessionId },
    'reading the results',
  );
  if (line === undefined) throw new Error('reading the results: no line');
  return JSON.parse(line) as Results;
};
const dbNowMs = (): number => {
  const sql = 'select (extract(epoch from clock_timestamp()) * 1000)::bigint;';
  return Number(readDb(sql, {}, 'reading the database clock')[0]);
};

/** One candidate in a browser context of their own. */
class Sitting {
  typed = '';
  submittedAt = 0;
  /** Whether the start mirror had landed when Postgres went. */
  landed = false;
  private words = 0;

  private constructor(
    readonly who: string,
    readonly ui: CandidateUi,
    readonly sessionId: string,
    readonly startedAt: number,
  ) {}

  static async begin(run: M3aRun, browser: Browser, who: string): Promise<Sitting> {
    const context = await browser.newContext();
    const ui = await run.candidate(await context.newPage());
    const { view } = await run.enter(ui, await run.invite(`chaos-postgres-${who}`));
    const s = new Sitting(who, ui, view.sessionId, Date.parse(view.startedAt));
    await ui.option(MCQ_OPTIONS[0]).check();
    await ui.button('Next question').click();
    await expect(ui.question(2, ITEMS)).toBeVisible();
    await ui.option(MCQ_OPTIONS[1]).check();
    await ui.button('Next question').click();
    await expect(ui.question(3, ITEMS)).toBeVisible();
    await waitChoiceAcked(ui, 1, 'a');
    await waitChoiceAcked(ui, 2, 'b');
    await s.answer();
    return s;
  }

  /** One more word, acknowledged by the edge; the page never says it is offline or paused. */
  async answer(): Promise<void> {
    this.words += 1;
    this.typed += await typeAnswer(this.ui, ` ${this.who}${this.words}`);
    await waitTextAcked(this.ui, 3, this.typed);
    // Asked once: an expectation that waits would let a line that comes and goes pass.
    expect(await this.ui.page.getByText(/^(Offline|Connection lost)/).count()).toBe(0);
  }

  /** The page loaded again on the same device: a new attach, every answer back. */
  async reload(): Promise<void> {
    const before = this.ui.net.attaches.length;
    await this.ui.page.reload();
    for (const [k, option] of [MCQ_OPTIONS[0], MCQ_OPTIONS[1]].entries()) {
      await expect(this.ui.question(k + 1, ITEMS)).toBeVisible({ timeout: 30_000 });
      await expect(this.ui.option(option)).toBeChecked();
      await this.ui.button('Next question').click();
    }
    const box = this.ui.page.getByLabel('Your answer');
    await expect.poll(async () => (await box.inputValue()) === this.typed).toBe(true);
    expect(this.ui.net.attaches.length).toBeGreaterThan(before);
    await caretToEnd(this.ui);
  }

  async submit(): Promise<void> {
    const ref = await this.ui.submit();
    const receipt = await poll('the receipt answer', { timeoutMs: 10_000, everyMs: 100 }, () =>
      Promise.resolve(this.ui.net.state.receipt ?? undefined),
    );
    // The screen puts "TR-" before the number (apps/candidate/src/steps/SubmittedStep.tsx).
    expect(ref).toBe(`TR-${receipt.receiptRef}`);
    this.submittedAt = Date.parse(receipt.submittedAt);
  }
}

const postgresOutage = async (run: M3aRun, browser: Browser, request: APIRequestContext) => {
  const proxy = faultProxy(request);
  const edge = edgeClient(request, env('E2E_EDGE_URL'));
  const spare = await run.invite('chaos-postgres-probe');
  try {
    const a = await Sitting.begin(run, browser, 'a');
    const b = await Sitting.begin(run, browser, 'b');
    const both = [a, b];

    // The probe works while Postgres is there, so its failure below means that it is not.
    await expectStatus(await edge.resolve(spare.token), 200, 'the probe before the cut');
    const expectDown = async () =>
      expectRefusal(await edge.resolve(spare.token), 503, 'unavailable', 'the probe in the cut');

    for (const s of both) s.landed = sessionRow(s.sessionId) !== null;
    const before = await proxy.state();
    expect(before.accepted).toBeGreaterThan(0);
    const cutAt = Date.now();
    const cut = await proxy.fail();
    expect(cut.mode).toBe('fail');

    let reloaded = false;
    let jobsRefused = 0;
    await test.step(
      `${OUTAGE_MINUTES} minutes without Postgres: both go on, B reloads, both submit`,
      async () => {
        const endAt = cutAt + OUTAGE_MS;
        while (Date.now() < endAt) {
          const round = Date.now();
          if (a.submittedAt === 0) await a.answer();
          if (b.submittedAt === 0) await b.answer();
          if (!reloaded && Date.now() >= cutAt + OUTAGE_MS / 3) {
            await b.reload();
            reloaded = true;
          }
          if (a.submittedAt === 0 && Date.now() >= cutAt + (OUTAGE_MS * 2) / 3) {
            // No probe runs meanwhile, so whoever connects now is the jobs Worker with a mirror.
            const { refused } = await proxy.state();
            await a.submit();
            jobsRefused = await poll(
              'the jobs Worker refused by the proxy',
              { timeoutMs: 60_000, everyMs: 500 },
              async () => {
                const grown = (await proxy.state()).refused - refused;
                return grown > 0 ? grown : undefined;
              },
            );
          }
          // B too: a session that was loaded again without Postgres also ends without it.
          if (b.submittedAt === 0 && Date.now() >= cutAt + (OUTAGE_MS * 5) / 6) await b.submit();
          await expectDown();
          await sleep(Math.max(0, Math.min(round + TYPE_EVERY_MS, endAt) - Date.now()));
        }
      },
      { timeout: OUTAGE_MS + 3 * 60_000 },
    );
    expect(reloaded).toBe(true);

    // It was down to the end: no connection got through, and nothing of either submit is in the database.
    await expectDown();
    const down = await proxy.state();
    expect(down.mode).toBe('fail');
    expect(down.accepted).toBe(cut.accepted);
    expect(down.refused).toBeGreaterThan(cut.refused);
    for (const s of both) {
      expect(sessionRow(s.sessionId)?.state ?? 'in_progress').toBe('in_progress');
      expect(resultsOf(s.sessionId)).toMatchObject({
        quality_cards: [],
        integrity_cards: [],
        keys: [],
      });
    }

    const dbRestoredAt = dbNowMs();
    const restoredAt = Date.now();
    expect((await proxy.pass()).mode).toBe('pass');
    for (const s of both) {
      expect(s.submittedAt).toBeGreaterThan(cutAt);
      expect(s.submittedAt).toBeLessThan(restoredAt);
    }
    await poll('the probe after the cut', { timeoutMs: 60_000, everyMs: 1_000 }, async () =>
      (await edge.resolve(spare.token)).status() === 200 ? true : undefined,
    );

    /** Waits for both cards until `from + withinMs`; how long after `from` they were seen. */
    const landedAfter = async (s: Sitting, from: number, withinMs: number) => {
      await poll(
        `both cards of ${s.who}`,
        { timeoutMs: Math.max(1_000, from + withinMs - Date.now()), everyMs: 1_000 },
        async () => {
          const r = resultsOf(s.sessionId);
          return r.quality_cards.length > 0 && r.integrity_cards.length > 0 ? true : undefined;
        },
      );
      return Date.now() - from;
    };
    const [aLandedMs, bLandedMs] = await Promise.all([
      landedAfter(a, restoredAt, nextTryWithinMs(restoredAt - a.submittedAt) + STAGES_MS),
      landedAfter(b, restoredAt, nextTryWithinMs(restoredAt - b.submittedAt) + STAGES_MS),
    ]);

    const settled = both.map((s) => resultsOf(s.sessionId));
    await test.step(
      'a quiet period, past the last retry of a start mirror that was still on its way',
      async () => {
        const late = both
          .filter((s) => !s.landed)
          .map((s) => restoredAt + nextTryWithinMs(restoredAt - s.startedAt) + 30_000);
        await sleep(Math.max(QUIET_MS, ...late.map((t) => t - Date.now())));
      },
      { timeout: 12 * 60_000 },
    );

    for (const [k, s] of both.entries()) {
      await test.step(
        `candidate ${s.who}: final once, scored once, one band, every answer`,
        async () => {
          const results = resultsOf(s.sessionId);
          // Nothing ran again: the same rows, the same times, the session row never written after its final.
          expect(results).toEqual(settled[k]);
          expect(results).toMatchObject({
            sessions: 1,
            grader_runs: 1,
            reports: 1,
            keys: ['integrity_band', 'quality_score', 'session_mirror'],
          });
          for (const ran of [
            results.quality_cards,
            results.scores,
            results.integrity_cards,
            results.integrity_results,
          ]) {
            expect(ran).toHaveLength(1);
            expect(ran[0]).toBeGreaterThanOrEqual(dbRestoredAt);
          }
          const hashes = ['a', 'b', s.typed].map((t) => sha256Hex(t)).sort();
          expect(JSON.stringify(results.answers) === JSON.stringify(hashes)).toBe(true);

          const final = await run.finalAnswers(s.sessionId);
          expect(final.size).toBe(ITEMS);
          expect(
            finalMatches(final, { 1: { choice: 'a' }, 2: { choice: 'b' }, 3: { text: s.typed } }),
          ).toEqual({ 1: true, 2: true, 3: true });

          const row = sessionRow(s.sessionId);
          if (row === null) throw new Error('no session row');
          // Start mirror 1, final 2: no other mirror was made.
          expect(row).toMatchObject({
            state: 'submitted',
            submit_kind: 'candidate',
            mirror_seq: 2,
            outage_count: 0,
            outage_seconds_total: 0,
            credited_seconds: 0,
            credited_resumes: 0,
            relogin_count: 0,
            paused_edit_refusals: 0,
            nonce_mismatches: 0,
            clock_regressions: 0,
          });
          expect(Date.parse(row.submitted_at ?? '')).toBe(s.submittedAt);
          expect(Date.parse(row.server_deadline_at) - Date.parse(row.started_at)).toBe(
            DURATION_MINUTES * 60_000,
          );
          expect(disconnectRows(s.sessionId)).toEqual([]);

          const chain = await run.chain(s.sessionId);
          expectChain(s.sessionId, chain, row.chain_head);
          expect(chain.length).toBe(row.chain_length);
          expect(chain.filter((l) => l.kind !== 'batch').map((l) => l.kind)).toEqual([
            'start',
            'finalise',
          ]);
          // No session route ever refused or failed, the cut included.
          expect(s.ui.net.refusals).toEqual([]);
          expect(s.ui.net.batches.flatMap((x) => x.refusedSeqs)).toEqual([]);
        },
        { timeout: 60_000 },
      );
    }

    return {
      session_a: a.sessionId,
      session_b: b.sessionId,
      outage_minutes: OUTAGE_MINUTES,
      cut_ms: restoredAt - cutAt,
      start_mirror_a_before_cut: a.landed,
      start_mirror_b_before_cut: b.landed,
      proxy_dropped: down.dropped - before.dropped,
      proxy_refused: down.refused - before.refused,
      jobs_refused_after_submit: jobsRefused,
      a_submitted_before_restore_ms: restoredAt - a.submittedAt,
      a_results_after_restore_ms: aLandedMs,
      b_results_after_restore_ms: bLandedMs,
      b_attaches: b.ui.net.attaches.length,
    };
  } finally {
    // The contexts are closed by Playwright at the end of the test; the proxy is shared with the next spec.
    await proxy.pass().catch(() => undefined);
  }
};

test(`AT-M3a-13: ${OUTAGE_MINUTES} minutes without Postgres stop no test and lose no result`, async ({
  browser,
  request,
}, testInfo) => {
  // The outage, at most 11.5 minutes to A's results, at most 10.5 minutes of quiet after the restore, and the set-up.
  test.setTimeout(OUTAGE_MS + 25 * 60_000);
  const run = await M3aRun.open('M3A_CHAOS_POSTGRES', 'E2E M3a database outage', {
    mcq: 2,
    written: 1,
    durationMinutes: DURATION_MINUTES,
  });
  try {
    await recordFacts(testInfo, 'm3a-at13', await postgresOutage(run, browser, request));
  } finally {
    await run.close();
  }
});

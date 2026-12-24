// AT-M3a-01 (specs/m3a-session-authority.md §14, E2; exit gate): the network goes for 20 minutes in the middle of a
// test. No answer is lost, the time is given back, and the question is out of the page while the test is paused (its
// number stays, for the keyboard focus).
// Real time. Local stack only (scripts/e2e-local.mjs --pg-fault-proxy). No failure message holds an answer.
import { expect, test, type Page } from '@playwright/test';
import type { CandidateUi } from '../support/candidate-ui.js';
import { sleep } from '../support/http.js';
import {
  disconnectRows,
  expectChain,
  M3A_COPY,
  M3aRun,
  POLICY,
  setNetwork,
  typeAnswer,
  typeUntil,
  waitSessionRow,
} from '../support/m3a.js';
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

const OUTAGE_MINUTES = Number(process.env['E2E_M3A_OUTAGE_MINUTES'] || 20);
const OUTAGE_MS = OUTAGE_MINUTES * 60_000;
const PAUSE_MS = POLICY.pauseAfterSeconds * 1_000;
const TYPING_MS = 90_000;
const DURATION_MINUTES = 60;
const ITEMS = 4;
/** The gate's tolerance, and that of the pause's own timer. */
const SLACK_MS = 2_000;
/** How the prompts of support/recruiter.ts begin. */
const PROMPTS = ['Synthetic question', 'Synthetic task'];
const PAUSED_LINE = `${M3A_COPY.paused} ${M3A_COPY.savedHere}`;

/** What the page showed from `at` on, until the next entry. */
interface Sight {
  at: number;
  item: boolean;
  paused: boolean;
  timer: string;
}

/** Notes every change of the question, the paused line and the clock, in the page: it is gone after a reload. */
const startWatch = (page: Page) =>
  page.evaluate(
    ({ prompts, paused }) => {
      const log: { at: number; item: boolean; paused: boolean; timer: string }[] = [];
      const look = () => {
        const text = document.body.textContent ?? '';
        const now = {
          item:
            document.querySelector('textarea, input[type="radio"]') !== null ||
            prompts.some((p) => text.includes(p)),
          paused: text.includes(paused),
          timer: document.querySelector('[data-testid="timer"]')?.textContent ?? '',
        };
        const last = log.at(-1);
        if (last?.item === now.item && last.paused === now.paused && last.timer === now.timer) {
          return;
        }
        log.push({ at: Date.now(), ...now });
      };
      look();
      new MutationObserver(look).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      (globalThis as unknown as { __e2eSights?: typeof log }).__e2eSights = log;
    },
    { prompts: PROMPTS, paused: M3A_COPY.paused },
  );
const readWatch = async (page: Page): Promise<Sight[]> => {
  const log = await page.evaluate(
    () => (globalThis as unknown as { __e2eSights?: Sight[] }).__e2eSights ?? null,
  );
  if (log === null) throw new Error('the page was loaded again');
  return log;
};

/**
 * What M3b put beside the question, and all that still works in a pause: none of it answers, moves on or submits. Every other
 * button is off, and so is the text field of the notes (`Scratchpad`, disabled with the answers).
 */
const BESIDE_THE_QUESTION = [
  'Skip to the question',
  'English',
  'हिन्दी',
  'Help',
  'Notes',
  'Something happened?',
];

/** The question is not in the document at all, nothing takes an answer, and the page says why. */
const expectPaused = async (ui: CandidateUi, typed: readonly string[]) => {
  await expect(ui.page.getByText(PAUSED_LINE, { exact: true })).toBeVisible();
  const seen = await ui.page.evaluate(
    ({ prompts, answers }) => {
      const html = document.documentElement.outerHTML;
      return {
        prompt: prompts.some((p) => html.includes(p)),
        answer: answers.some((a) => html.includes(a)),
        fields: document.querySelectorAll('textarea, input, select, [contenteditable]').length,
        enabled: [...document.querySelectorAll('button')]
          .filter((b) => !b.disabled)
          .map((b) => b.textContent?.trim() ?? ''),
      };
    },
    { prompts: PROMPTS, answers: [...typed] },
  );
  expect({ ...seen, enabled: seen.enabled.filter((b) => b !== 'Return to full screen') }).toEqual({
    prompt: false,
    answer: false,
    fields: 0,
    enabled: BESIDE_THE_QUESTION,
  });
};

const networkOutage = async (run: M3aRun, page: Page) => {
  const ui = await run.candidate(page);
  const { net } = ui;
  const box = page.getByLabel('Your answer');
  /** When the edge answered a session request: each one it answers is a contact. */
  const answersAt: number[] = [];
  page.on('response', (res) => {
    if (res.request().method() === 'OPTIONS') return;
    if (new URL(res.url()).pathname.startsWith('/v1/session/')) answersAt.push(Date.now());
  });

  const start = await run.enter(ui, await run.invite('chaos-network'));
  const { sessionId } = start.view;
  let documents = 0;
  page.on('domcontentloaded', () => (documents += 1));

  const first = { 3: 'Jobs go on a queue', 4: 'Every step has a stable key' };
  const typed = { ...first };
  const add = async (item: 3 | 4, text: string) => {
    typed[item] += await typeAnswer(ui, text);
  };
  const next = async (to: number) => {
    await ui.button('Next question').click();
    await expect(ui.question(to, ITEMS)).toBeVisible();
  };

  await test.step('online: both choices and both written answers', async () => {
    await ui.option(MCQ_OPTIONS[0]).check();
    await next(2);
    await ui.option(MCQ_OPTIONS[1]).check();
    await next(3);
    await typeAnswer(ui, first[3]);
    await next(4);
    await typeAnswer(ui, first[4]);
    await waitChoiceAcked(ui, 1, 'a');
    await waitChoiceAcked(ui, 2, 'b');
    await waitTextAcked(ui, 3, typed[3]);
    await startWatch(page);
    await add(4, ' befor');
  });
  // The newest acknowledged event is raised after this and before its answer: the pause is due 120 s after it.
  const newestAfter = Date.now();
  await add(4, 'e');
  await waitTextAcked(ui, 4, typed[4]);
  const deadlineBefore = Date.parse(net.batches.at(-1)?.deadlineAt ?? '');
  const offlineAt = await setNetwork(page, false);

  await test.step('offline: 90 s of typing in two answers, and another choice', async () => {
    typed[4] += await typeUntil(ui, 'late', offlineAt + 40_000);
    await ui.button('Previous question').click();
    await ui.button('Previous question').click();
    await expect(ui.question(2, ITEMS)).toBeVisible();
    await ui.option(MCQ_OPTIONS[2]).check();
    await next(3);
    await caretToEnd(ui);
    typed[3] += await typeUntil(ui, 'early', offlineAt + TYPING_MS);
    await expect(box).toBeVisible();
  });

  await test.step(
    `paused until ${OUTAGE_MINUTES} minutes have passed`,
    async () => {
      await expect(box).toHaveCount(0, { timeout: PAUSE_MS - TYPING_MS + 15_000 });
      await expectPaused(ui, [first[3], first[4]]);
      await sleep(Math.max(0, offlineAt + OUTAGE_MS - Date.now()));
      await expectPaused(ui, [first[3], first[4]]);
    },
    { timeout: OUTAGE_MS + 60_000 },
  );

  const onlineAt = Date.now();
  await setNetwork(page, true);
  let pausedLine = '';
  await test.step(
    'back: the page recovers by itself and goes on',
    async () => {
      await expect(box).toBeVisible({ timeout: 60_000 });
      await expect(ui.question(3, ITEMS)).toBeVisible();
      await expect(page.getByText(M3A_COPY.pausedFor)).toBeVisible();
      pausedLine = (await page.getByText(M3A_COPY.pausedFor).textContent()) ?? '';
      await expect(page.getByText(M3A_COPY.notRestored)).toHaveCount(0);
      // The caret is where the page put it back.
      await add(3, ' and after the break');
      await next(4);
      await caretToEnd(ui);
      await add(4, ' and after it too');
      await waitTextAcked(ui, 3, typed[3]);
      await waitTextAcked(ui, 4, typed[4]);
    },
    { timeout: 150_000 },
  );

  const newest = net.batches.at(-1);
  if (newest === undefined) throw new Error('no batch was acknowledged');
  const deadlineAfter = Date.parse(newest.deadlineAt);
  const credited = newest.connectivity.creditedSeconds;
  const lastContact = Math.max(...answersAt.filter((t) => t <= offlineAt + 500));
  const firstContact = Math.min(...answersAt.filter((t) => t >= onlineAt));
  const gapSeconds = (firstContact - lastContact) / 1_000;
  const sights = await readWatch(page);
  const gone = sights.find((s) => s.at >= offlineAt && !s.item);
  if (gone === undefined) throw new Error('the question never left the page');

  await test.step('the time given back is the outage', async () => {
    // The network was really gone, for all of it.
    expect(answersAt.filter((t) => t > offlineAt + 500 && t < onlineAt)).toEqual([]);
    expect(gapSeconds).toBeGreaterThanOrEqual(OUTAGE_MINUTES * 60);
    expect(Math.abs(credited - gapSeconds)).toBeLessThanOrEqual(2);
    expect(deadlineAfter - deadlineBefore).toBe(credited * 1_000);
    expect(newest.connectivity.creditedResumes).toBe(1);
    const minutes = Math.max(1, Math.round(credited / 60));
    expect(pausedLine).toBe(`Your time was paused for ${minutes} min`);
    const left = (deadlineAfter - Date.now()) / 1_000;
    expect(Math.abs((await ui.timerSeconds()) - left)).toBeLessThanOrEqual(3);
  });

  await test.step('what the page showed: there for 120 s, then gone until the return', () => {
    // The watch works: the clock ran before the pause.
    const before = sights.filter((s) => s.at >= offlineAt && s.at < gone.at);
    expect(before.length).toBeGreaterThan(60);
    expect(before.some((s) => s.paused)).toBe(false);
    expect(gone.at).toBeGreaterThanOrEqual(newestAfter + PAUSE_MS);
    expect(gone.at).toBeLessThanOrEqual(lastContact + PAUSE_MS + SLACK_MS);
    // Nothing changed after that: no question, the paused line up, the clock standing.
    expect(sights.filter((s) => s.at > gone.at + 1_000 && s.at < onlineAt)).toEqual([]);
    const during = sights.filter((s) => s.at < onlineAt).at(-1);
    expect(during).toMatchObject({ item: false, paused: true });
    const stood = (during?.timer ?? '').split(':').reduce((sum, p) => sum * 60 + Number(p), 0);
    const due = (deadlineBefore - lastContact - PAUSE_MS) / 1_000;
    expect(Math.abs(stood - due)).toBeLessThanOrEqual(3);
  });

  await test.step('one page and one start; the old stream was carried, nothing refused', () => {
    expect(documents).toBe(0);
    const starts = net.seen.filter((r) => r.path === '/v1/session/start' && r.method === 'POST');
    expect(starts.length).toBe(1);
    expect(net.refusals.map((r) => r.code).filter((c) => c !== 'stream_closed')).toEqual([]);
    expect(net.batches.flatMap((b) => b.refusedSeqs)).toEqual([]);
    const carried = net.batches.filter((b) => b.originId !== null).flatMap((b) => b.events);
    expect(carried.some((e) => e.kind === 'answer.text' && e.item === 3)).toBe(true);
    expect(carried.some((e) => e.kind === 'answer.text' && e.item === 4)).toBe(true);
    expect(carried.some((e) => e.kind === 'answer.choice' && e.item === 2)).toBe(true);
  });

  await ui.submit(); // the receipt, and no outcome word on the screen
  await expect(page.getByText(M3A_COPY.notRestored)).toHaveCount(0);

  await test.step(
    'final.json holds every edit, before, during and after',
    async () => {
      const final = await run.finalAnswers(sessionId);
      expect(final.size).toBe(ITEMS);
      expect(
        finalMatches(final, {
          1: { choice: 'a' },
          2: { choice: 'c' },
          3: { text: typed[3] },
          4: { text: typed[4] },
        }),
      ).toEqual({ 1: true, 2: true, 3: true, 4: true });
    },
    { timeout: 60_000 },
  );

  const row = await waitSessionRow(sessionId, 'final', 180_000, (r) => r.state !== 'in_progress');
  await test.step(
    'the database and the chain: one outage, credited once',
    async () => {
      expect(row).toMatchObject({
        state: 'submitted',
        submit_kind: 'candidate',
        suspended_at: null,
        credited_seconds: credited,
        credited_resumes: 1,
        relogin_count: 0,
        outage_count: 1,
        outage_seconds_total: credited,
        paused_edit_refusals: 0,
        nonce_mismatches: 0,
        clock_regressions: 0,
      });
      expect(Date.parse(row.server_deadline_at)).toBe(deadlineAfter);
      expect(Date.parse(row.server_deadline_at) - Date.parse(row.started_at)).toBe(
        (DURATION_MINUTES * 60 + credited) * 1_000,
      );
      const outages = disconnectRows(sessionId);
      expect(outages).toHaveLength(1);
      const outage = outages[0];
      if (outage === undefined) throw new Error('no outage row');
      expect(outage).toMatchObject({
        seq: 1,
        seconds: credited,
        credited: true,
        ended_by: 'contact',
        label: 'connectivity',
      });
      const from = Date.parse(outage.started_at);
      const to = Date.parse(outage.ended_at);
      expect(Math.abs(from - lastContact)).toBeLessThanOrEqual(SLACK_MS);
      expect(Math.abs(to - firstContact)).toBeLessThanOrEqual(SLACK_MS);

      const chain = await run.chain(sessionId);
      expectChain(sessionId, chain, row.chain_head);
      expect(chain.length).toBe(row.chain_length);
      const moves = chain.filter((l) => l.kind !== 'batch');
      expect(moves.map((l) => l.kind)).toEqual(['start', 'outage', 'finalise']);
      const link = moves[1]?.data ?? {};
      expect(link).toMatchObject({ seconds: credited, credited: true, endedBy: 'contact' });
      expect(Date.parse(String(link['from']))).toBe(from);
      expect(Date.parse(String(link['to']))).toBe(to);
    },
    { timeout: 60_000 },
  );

  return {
    session_id: sessionId,
    outage_minutes: OUTAGE_MINUTES,
    measured_gap_s: gapSeconds,
    credited_s: credited,
    deadline_moved_ms: deadlineAfter - deadlineBefore,
    item_hidden_after_last_contact_ms: gone.at - lastContact,
    back_after_ms: firstContact - onlineAt,
    typed_chars: typed[3].length + typed[4].length,
    chain_length: row.chain_length,
    streams: row.stream_count,
  };
};

test(`AT-M3a-01: ${OUTAGE_MINUTES} minutes without a network lose no answer and no time`, async ({
  page,
}, testInfo) => {
  test.setTimeout(OUTAGE_MS + 12 * 60_000);
  const run = await M3aRun.open('M3A_CHAOS_NETWORK', 'E2E M3a network outage', {
    mcq: 2,
    written: 2,
    durationMinutes: DURATION_MINUTES,
  });
  try {
    await recordFacts(testInfo, 'm3a-at01', await networkOutage(run, page));
  } finally {
    await run.close();
  }
});

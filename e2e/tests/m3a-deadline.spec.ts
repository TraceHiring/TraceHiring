// The E2E half of AT-M3a-15 (specs/m3a-session-authority.md §14, §3.1, §3.2, E5): the end of the time. The shortest
// test the product makes is 5 minutes (CreateTestRequest), so that is the "2-minute test" here (lead ruling B4-1).
//  - `left`: the page stays open and online and nobody touches it. At zero the app itself flushes and submits, inside
//    the 60 s grace, so the session is `submitted` by the candidate's own page (`submit_kind` candidate).
//  - `gone`: the page is closed less than 2 minutes before the end, so no pause can begin before the deadline (E5).
//    Nobody submits; the object's alarm does at the deadline + 60 s: `auto_submitted`, `submit_kind` deadline.
import { expect, test } from '@playwright/test';
import { OUTCOME_WORDS, visibleText, type CandidateUi } from '../support/candidate-ui.js';
import { readDb } from '../support/db.js';
import { sleep } from '../support/http.js';
import { disconnectRows, expectChain, M3A_COPY, M3aRun, waitSessionRow } from '../support/m3a.js';
import { addToAnswer, waitChoiceAcked, waitTextAcked } from '../support/m3a-devices.js';
import { MCQ_OPTIONS } from '../support/recruiter.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');

const SHAPE = { mcq: 1, written: 1, durationMinutes: 5 };
const ITEMS = 2;
const WRITTEN = 2;
const GRACE_MS = 60_000;
/** The page reads the server's clock through an estimated offset, so its submit may be a moment early. */
const PAGE_CLOCK_MS = 1_000;

let run: M3aRun | undefined;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3A_DEADLINE', 'E2E M3a deadline', SHAPE);
});
test.afterAll(() => run?.close());

/** From the link to both answers acknowledged. */
const answerAll = async (m3a: M3aRun, ui: CandidateUi, who: string) => {
  const { view } = await m3a.enter(ui, await m3a.invite(`deadline-${who}`));
  await ui.option(MCQ_OPTIONS[2]).check();
  await ui.button('Next question').click();
  await expect(ui.question(WRITTEN, ITEMS)).toBeVisible();
  const text = await addToAnswer(ui, `The answer of the candidate who is ${who}.`);
  await waitChoiceAcked(ui, 1, 'c');
  await waitTextAcked([ui], WRITTEN, text);
  return { sessionId: view.sessionId, deadline: Date.parse(view.deadlineAt), text };
};
type Answered = Awaited<ReturnType<typeof answerAll>>;

const submitsSent = (ui: CandidateUi): number =>
  ui.net.seen.filter((s) => s.method === 'POST' && s.path === '/v1/session/submit').length;

/**
 * What holds for both ends: answers intact, no time given, finalised and mirrored once, chain whole. Returns when the
 * server submitted.
 */
const expectEnded = async (
  m3a: M3aRun,
  { sessionId, deadline, text }: Answered,
  state: 'submitted' | 'auto_submitted',
  kind: 'candidate' | 'deadline',
): Promise<number> => {
  const row = await waitSessionRow(sessionId, 'final', 60_000, (r) => r.state !== 'in_progress');
  expect(row).toMatchObject({
    state,
    submit_kind: kind,
    credited_seconds: 0,
    credited_resumes: 0,
    outage_count: 0,
    relogin_count: 0,
    suspended_at: null,
  });
  expect(Date.parse(row.server_deadline_at)).toBe(deadline);
  expect(deadline - Date.parse(row.started_at)).toBe(SHAPE.durationMinutes * 60_000);
  expect(disconnectRows(sessionId)).toEqual([]);

  const final = await m3a.finalAnswers(sessionId);
  expect([...final.keys()]).toEqual([1, WRITTEN]);
  expect(final.get(1)?.choice === 'c').toBe(true);
  expect(final.get(WRITTEN)?.text === text).toBe(true);

  const lines = await m3a.chain(sessionId);
  expectChain(sessionId, lines, row.chain_head);
  expect(lines.length).toBe(row.chain_length);
  expect(lines.filter((l) => l.kind === 'finalise')).toHaveLength(1);
  expect(lines.at(-1)?.kind).toBe('finalise');
  expect(lines.at(-1)?.data?.['state']).toBe(state);

  // One final mirror: its number is the row's, so nothing landed after it, and its key was taken once.
  const mirror = JSON.parse((await m3a.evidence(sessionId, 'mirror.json')) ?? '{}') as {
    mirrorSeq?: number;
    state?: string;
  };
  expect(mirror.state).toBe(state);
  expect(mirror.mirrorSeq).toBe(row.mirror_seq);
  const keys = readDb(
    `select count(*) from public.idempotency_keys
     where scope = 'session_mirror' and key like :'sid' || ':%';`,
    { sid: sessionId },
    'counting the final mirror',
  );
  expect(keys).toEqual(['1']);
  return Date.parse(row.submitted_at ?? '');
};

test('AT-M3a-15: at the end of the time the answers are submitted, page open or not', async ({
  page,
  browser,
}) => {
  test.setTimeout(600_000);
  if (run === undefined) throw new Error('the run is not open');
  const closing = await browser.newContext();
  try {
    // The one who goes first ends last (its deadline + 60 s), so the file takes one test's time.
    const gone = await run.candidate(await closing.newPage());
    const goneAnswers = await answerAll(run, gone, 'gone');
    const left = await run.candidate(page);
    const leftAnswers = await answerAll(run, left, 'left');

    await sleep(goneAnswers.deadline - 80_000 - Date.now());
    // Online until now: its newest acknowledged batch is seconds old, so its silence starts here.
    expect(Date.now() - (gone.net.batches.at(-1)?.at ?? 0)).toBeLessThan(20_000);
    await gone.page.close();
    expect(submitsSent(gone)).toBe(0);
    expect(submitsSent(left)).toBe(0);

    // ---- left open: the receipt comes by itself
    await expect(left.heading(M3A_COPY.submitted)).toBeVisible({
      timeout: Math.max(0, leftAnswers.deadline - Date.now()) + GRACE_MS,
    });
    await expect(page.getByTestId('receipt-ref')).toHaveText(/^TR-[0-9A-Z]{8}$/);
    expect(await visibleText(page)).not.toMatch(OUTCOME_WORDS);
    expect(submitsSent(left)).toBeGreaterThan(0);
    const leftAt = await expectEnded(run, leftAnswers, 'submitted', 'candidate');
    expect(leftAt).toBeGreaterThanOrEqual(leftAnswers.deadline - PAGE_CLOCK_MS);
    // At zero, not at some point of the grace.
    expect(leftAt).toBeLessThanOrEqual(leftAnswers.deadline + 10_000);
    expect(Date.parse(left.net.state.receipt?.submittedAt ?? '')).toBe(leftAt);

    // ---- closed: the alarm submits
    await sleep(goneAnswers.deadline + GRACE_MS - Date.now());
    const goneAt = await expectEnded(run, goneAnswers, 'auto_submitted', 'deadline');
    expect(goneAt).toBeGreaterThanOrEqual(goneAnswers.deadline + GRACE_MS);
    expect(goneAt).toBeLessThanOrEqual(goneAnswers.deadline + GRACE_MS + 15_000);
  } finally {
    await closing.close();
  }
});

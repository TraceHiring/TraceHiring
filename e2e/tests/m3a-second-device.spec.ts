// AT-M3a-14 and the E2E half of AT-M3a-18 (specs/m3a-session-authority.md §14, §3.3, E7, E8): the candidate goes on
// with the test on another device. The first device is offline, with an edit nobody has, while the second logs in; its
// next request therefore really tries to change the session. Proof: `final.json`, `sessions`, `consents`, and the
// edge's own answers to the first device's token.
import { expect, test, type APIResponse } from '@playwright/test';
import { edgeClient, sha256Hex } from '../support/candidate.js';
import type { Notice } from '../support/candidate-ui.js';
import { readDb } from '../support/db.js';
import { env, expectRefusal, poll, sleep } from '../support/http.js';
import {
  disconnectRows,
  expectChain,
  M3A_COPY,
  M3aRun,
  setNetwork,
  waitSessionRow,
} from '../support/m3a.js';
import {
  addToAnswer,
  appliedEdits,
  appliedEvents,
  expectAnswerShown,
  waitChoiceAcked,
  waitStart,
  waitTextAcked,
} from '../support/m3a-devices.js';
import { MCQ_OPTIONS } from '../support/recruiter.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');

const SHAPE = { mcq: 2, written: 1, durationMinutes: 30 };
const ITEMS = 3;
const WRITTEN = 3;

let run: M3aRun | undefined;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3A_SECOND_DEVICE', 'E2E M3a second device', SHAPE);
});
test.afterAll(() => run?.close());

test('AT-M3a-14, AT-M3a-18: a second device takes over; the consent is the notice shown', async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  if (run === undefined) throw new Error('the run is not open');
  const invitation = await run.invite('second-device');

  // ---- the first device
  const a = await run.candidate(page);
  // `enter` checks that the screen shows exactly this text (declareAdult).
  const noticeAnswer = page
    .waitForResponse(
      (r) => new URL(r.url()).pathname === '/v1/lobby/notice' && r.request().method() === 'GET',
      { timeout: 180_000 },
    )
    .then((r) => r.json() as Promise<Notice>);
  noticeAnswer.catch(() => undefined);
  const startA = await run.enter(a, invitation);
  const codeAt = Date.now();
  const notice = await noticeAnswer;
  const { sessionId, streamId } = startA.view;
  await a.option(MCQ_OPTIONS[1]).check();
  await waitChoiceAcked(a, 1, 'b');
  await a.button('Next question').click();
  await expect(a.question(2, ITEMS)).toBeVisible();
  await a.button('Next question').click();
  await expect(a.question(WRITTEN, ITEMS)).toBeVisible();
  const partA = await addToAnswer(a, 'Written on the first device.');
  await waitTextAcked([a], WRITTEN, partA);

  // The wait for the next code first, so that the gap stays far below the 2 minutes of an outage.
  await sleep(Math.max(0, codeAt + 31_000 - Date.now()));
  await setNetwork(page, false);
  const lost = await addToAnswer(a, ' Late words.');
  await expectAnswerShown(a, partA + lost);

  // ---- the second device: nothing shared
  const other = await browser.newContext();
  try {
    const b = await run.candidate(await other.newPage());
    await run.comeBack(b, invitation, codeAt);
    const startB = await waitStart(b);
    expect(startB.view.sessionId).toBe(sessionId);
    expect(startB.view.streamId).not.toBe(streamId);
    expect(startB.view.deadlineAt).toBe(startA.view.deadlineAt);
    // What the server itself had: the acknowledged answers, and not the late words.
    const { answers } = startB.view;
    expect(answers.map((x) => x.position)).toEqual([1, WRITTEN]);
    expect(answers[0]?.choice === 'b').toBe(true);
    expect(answers[1]?.text === partA).toBe(true);
    await expect(b.question(1, ITEMS)).toBeVisible({ timeout: 30_000 });
    await expect(b.option(MCQ_OPTIONS[1])).toBeChecked();

    // ---- the first device is back online with its late edit
    expect(a.net.refusals).toEqual([]);
    await setNetwork(page, true);
    const refusal = await poll(
      'the first device refused',
      { timeoutMs: 45_000, everyMs: 200 },
      () => Promise.resolve(a.net.refusals[0]),
    );
    expect(refusal).toEqual({ path: '/v1/session/events', status: 401, code: 'superseded' });
    await expect(page.getByText(M3A_COPY.superseded)).toBeVisible();
    await expect(page.getByLabel('Your answer')).toHaveCount(0);
    await expect(a.button('Submit test')).toHaveCount(0);

    // Nor can its token do anything, whatever the page does.
    const edge = edgeClient(request, new URL(env('E2E_EDGE_URL')).origin);
    const token = startA.sessionToken;
    const finalSeq = appliedEvents([a]).at(-1)?.seq ?? 0;
    const lastEdit = appliedEdits([a], WRITTEN).at(-1);
    if (lastEdit === undefined) throw new Error('the first device sent no edit');
    const { t, n } = lastEdit;
    const seq = finalSeq + 1;
    const edit = { seq, t, kind: 'answer.text', item: WRITTEN, p: 0, d: 0, i: 'x', n };
    const refused = async (what: string, answer: Promise<APIResponse>) =>
      expectRefusal(await answer, 401, 'superseded', `${what} with the first device's token`);
    await refused(
      'events',
      edge.sessionPost('/v1/session/events', token, { streamId, events: [edit] }),
    );
    await refused('an item', edge.sessionGet('/v1/session/items/1', token));
    await refused('attach', edge.sessionPost('/v1/session/attach', token, {}));
    await refused('submit', edge.sessionPost('/v1/session/submit', token, { streamId, finalSeq }));

    // ---- the second device goes on and submits
    await b.button('Next question').click();
    await expect(b.question(2, ITEMS)).toBeVisible();
    await expect(b.option(MCQ_OPTIONS[2])).toBeVisible();
    await expect(b.page.getByRole('radio', { checked: true })).toHaveCount(0);
    await b.option(MCQ_OPTIONS[2]).check();
    await waitChoiceAcked(b, 2, 'c');
    await b.button('Next question').click();
    await expectAnswerShown(b, partA);
    const partB = await addToAnswer(b, ' Finished on the second device.');
    await waitTextAcked([a, b], WRITTEN, partA + partB);
    await b.submit();
    // Nothing the first device did disturbed it.
    expect(b.net.refusals).toEqual([]);

    const row = await waitSessionRow(sessionId, 'final', 60_000, (r) => r.state !== 'in_progress');
    expect(row).toMatchObject({
      state: 'submitted',
      submit_kind: 'candidate',
      relogin_count: 1,
      credited_resumes: 1,
      credited_seconds: 0,
      outage_count: 0,
    });
    expect(Date.parse(row.server_deadline_at)).toBe(Date.parse(startA.view.deadlineAt));
    expect(Date.parse(row.server_deadline_at) - Date.parse(row.started_at)).toBe(
      SHAPE.durationMinutes * 60_000,
    );
    expect(disconnectRows(sessionId)).toEqual([]);
    const final = await run.finalAnswers(sessionId);
    expect([...final.keys()]).toEqual([1, 2, WRITTEN]);
    expect(final.get(1)?.choice === 'b').toBe(true);
    expect(final.get(2)?.choice === 'c').toBe(true);
    expect(final.get(WRITTEN)?.text === partA + partB).toBe(true);
    expectChain(sessionId, await run.chain(sessionId), row.chain_head);

    // ---- AT-M3a-18: the session's consent is this invitation's, for its ruleset, to the text the candidate saw
    const consents = readDb(
      `select json_build_object(
         'same_invitation', c.invitation_id = s.invitation_id and c.invitation_id = :'inv',
         'same_ruleset', c.ruleset_version_id = s.ruleset_version_id,
         'notice_version_id', c.notice_version_id,
         'rendered_sha256', c.rendered_sha256)
       from public.sessions s
       join public.consents c on c.org_id = s.org_id and c.id = s.consent_id
       where s.id = :'sid';`,
      { sid: sessionId, inv: invitation.invitationId },
      'reading the consent',
    ).map((line) => JSON.parse(line) as unknown);
    expect(consents).toEqual([
      {
        same_invitation: true,
        same_ruleset: true,
        notice_version_id: notice.noticeVersionId,
        rendered_sha256: sha256Hex(notice.bodyText),
      },
    ]);
  } finally {
    await other.close();
  }
});

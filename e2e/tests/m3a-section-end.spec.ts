// AT-M3a-01 with timed sections (specs/m3a-session-authority.md §3.1, E31, ruling FX-2; review finding REV-2): the
// network goes half a minute before the first section's time ends and comes back after the pause, when that section is
// long closed. What was typed before the section's end is kept; the section itself stays closed, and its lost seconds
// are not given back. The pause begins more than 60 s after the section's end, so a check of the late edits against the
// clock of the pause, or of their arrival, would refuse them.
import { expect, test, type APIRequestContext } from '@playwright/test';
import { jsonOf, sleep } from '../support/http.js';
import { OPEN_BOOK_SETTINGS } from '../support/m2-bulk.js';
import {
  disconnectRows,
  expectChain,
  M3A_COPY,
  M3aRun,
  POLICY,
  setNetwork,
  typeAnswer,
  waitSessionRow,
} from '../support/m3a.js';
import { addToAnswer, waitChoiceAcked, waitTextAcked } from '../support/m3a-devices.js';
import {
  DEFAULT_CUTOFF,
  MCQ_OPTIONS,
  WRITTEN_ANCHORS,
  type PublishedTest,
  type RecruiterCtx,
} from '../support/recruiter.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');

const SHAPE = { mcq: 1, written: 1, durationMinutes: 6 };
const FIRST_SECONDS = 90;
/** When the network goes, after the start: the section has half a minute left. */
const OFFLINE_AT_SECONDS = 60;

/** A written section of 90 s, then a choice section with the rest of the time (package v2). */
const publishTimed = async (
  request: APIRequestContext,
  ctx: RecruiterCtx,
  name: string,
): Promise<PublishedTest> => {
  const url = (path: string) => `${ctx.api}/v1/orgs/${ctx.orgId}${path}`;
  const headers = { Authorization: `Bearer ${ctx.jwt}` };
  const { durationMinutes } = SHAPE;
  const created = await jsonOf<{ test: { id: string }; version: { id: string } }>(
    await request.post(url('/tests'), { headers, data: { name, durationMinutes } }),
    201,
    'creating the test',
  );
  const { id } = created.test;
  const common = { mode: 'inline', shuffleItems: false, shuffleOptions: false };
  await jsonOf<unknown>(
    await request.put(url(`/tests/${id}/draft`), {
      headers,
      data: {
        name,
        durationMinutes,
        qualityCutoff: DEFAULT_CUTOFF,
        sections: [
          {
            ...common,
            format: 'written',
            name: 'Writing',
            weight: 40,
            navigation: 'forward_only',
            pasteRule: 'blocked',
            timeLimitSeconds: FIRST_SECONDS,
            items: [
              {
                format: 'written',
                prompt: 'Synthetic task: explain how a background job avoids doing work twice.',
                rubric: {
                  criteria: [
                    {
                      id: 'c1',
                      label: 'Names the delivery ideas',
                      maxPoints: 10,
                      anchors: [...WRITTEN_ANCHORS],
                      minHits: 2,
                    },
                  ],
                },
              },
            ],
          },
          {
            ...common,
            format: 'mcq',
            name: 'Reasoning',
            weight: 60,
            navigation: 'free',
            timeLimitSeconds: durationMinutes * 60 - FIRST_SECONDS,
            items: [
              {
                format: 'mcq',
                prompt: 'Synthetic question 1: which option is marked correct?',
                options: MCQ_OPTIONS.map((text, i) => ({ id: ['a', 'b', 'c'][i], text })),
                correctOptionId: 'a',
              },
            ],
          },
        ],
      },
    }),
    200,
    'saving the timed draft',
  );
  await jsonOf<unknown>(
    await request.put(url(`/tests/${id}/integrity`), {
      headers,
      data: { presetKey: 'open_book', values: OPEN_BOOK_SETTINGS },
    }),
    200,
    'saving the integrity settings',
  );
  await jsonOf<unknown>(
    await request.post(url(`/tests/${id}/publish`), {
      headers,
      data: { testVersionId: created.version.id },
    }),
    200,
    'publishing the timed test',
  );
  return { testId: id, versionId: created.version.id, name };
};

let run: M3aRun | undefined;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3A_SECTION_END', 'E2E M3a section end', SHAPE, publishTimed);
});
test.afterAll(() => run?.close());

test('AT-M3a-01: an answer typed before a section ends survives an outage over its end', async ({
  page,
}) => {
  test.setTimeout(420_000);
  if (run === undefined) throw new Error('the run is not open');
  const ui = await run.candidate(page);
  const { view } = await run.enter(ui, await run.invite('section-end'));
  const startedAt = Date.parse(view.startedAt);
  const online = await addToAnswer(ui, 'Typed while online');
  await waitTextAcked([ui], 1, online);

  await sleep(startedAt + OFFLINE_AT_SECONDS * 1_000 - Date.now());
  const offlineAt = await setNetwork(page, false);
  // Late machines: the case needs real time left in the section.
  expect(offlineAt).toBeLessThan(startedAt + (FIRST_SECONDS - 15) * 1_000);
  const typed = online + (await typeAnswer(ui, ', and typed without a network.'));
  expect(Date.now()).toBeLessThan(startedAt + FIRST_SECONDS * 1_000);

  await sleep(offlineAt + (POLICY.pauseAfterSeconds + 8) * 1_000 - Date.now());
  await setNetwork(page, true);
  await waitTextAcked([ui], 1, typed);
  expect(ui.net.batches.flatMap((b) => b.refusedSeqs)).toEqual([]);

  // The next section is open and works; nothing says that a change was lost.
  await expect(ui.option(MCQ_OPTIONS[1])).toBeVisible({ timeout: 30_000 });
  await ui.option(MCQ_OPTIONS[1]).check();
  await waitChoiceAcked(ui, 2, 'b');
  await expect(page.getByText(M3A_COPY.notRestored)).toHaveCount(0);
  await ui.submit();

  const { sessionId } = view;
  const row = await waitSessionRow(sessionId, 'final', 60_000, (r) => r.state !== 'in_progress');
  expect(row).toMatchObject({
    state: 'submitted',
    credited_resumes: 1,
    outage_count: 1,
    paused_edit_refusals: 0,
    nonce_mismatches: 0,
    clock_regressions: 0,
  });
  const [outage, ...others] = disconnectRows(sessionId);
  expect(others).toEqual([]);
  expect(outage).toMatchObject({ credited: true, ended_by: 'contact' });
  // The case itself: the section ended inside the outage, more than the 60 s grace before the pause began.
  const lastContact = Date.parse(outage?.started_at ?? '');
  const sectionEnd = startedAt + FIRST_SECONDS * 1_000;
  expect(sectionEnd).toBeGreaterThan(lastContact);
  expect(lastContact + POLICY.pauseAfterSeconds * 1_000).toBeGreaterThan(sectionEnd + 60_000);

  const final = await run.finalAnswers(sessionId);
  expect([...final.keys()]).toEqual([1, 2]);
  expect(final.get(1)?.text === typed).toBe(true);
  expect(final.get(2)?.choice === 'b').toBe(true);
  expectChain(sessionId, await run.chain(sessionId), row.chain_head);
});

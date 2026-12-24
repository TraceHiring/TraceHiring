// Whose test a browser opens, and what a browser may refuse, in a real Chromium against the local stack (M3a BUILD 4;
// owed by the Wave 1 and Wave 2 reviews):
//  - rule 5, W2-17: a second candidate who opens their link in a tab where another candidate's test runs gets their
//    own first step, whether the page loads again or stays open, and a plain reload after it opens nobody's test;
//  - rule 5, FX-1: an address that is neither a link nor the app's bare page opens no test, and nor does the reload;
//    in an open page, before the test, it ends the flow that was open (FX-4);
//  - rule 5, F-M3a-8: a new visit without a link opens no test, and nor does the reload after it; a real reload goes on;
//  - M3b W1-8: a page that was away for longer than two minutes asks for the link and a new code; the answers are there after;
//  - W2-17: a page the browser brings back from its memory ("Back") never shows the candidate who used the tab before;
//  - W2-10, W2-19: a browser that refuses storage loses nothing as long as the page stays open, also over an outage;
//  - two consents of one candidate at the same moment (a double click) leave one consent.
// Skipped unless E2E_LOCAL=1. Synthetic data only; no failure message holds a token, link, code or answer.
import { randomBytes } from 'node:crypto';
import { chromium, expect, test, type Page } from '@playwright/test';
import { edgeClient } from '../support/candidate.js';
import { cameraRecord, forgetCamera, visibleText } from '../support/candidate-ui.js';
import { readDb } from '../support/db.js';
import { env, jsonOf, sleep } from '../support/http.js';
import {
  disconnectRows,
  M3A_COPY,
  M3aRun,
  POLICY,
  setNetwork,
  typeAnswer,
  typeUntil,
  waitSessionRow,
} from '../support/m3a.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');
test.describe.configure({ mode: 'serial' });

const RUN = randomBytes(4).toString('hex');
const SESSION_KEY = 'trace.candidate.session';
const NO_LINK_TITLE = 'This link cannot be used';
let run: M3aRun;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3A_LINKS', `E2E M3a links ${RUN}`, {
    mcq: 1,
    written: 1,
    durationMinutes: 30,
  });
});

test.afterAll(() => run.close());

/** A candidate in the test, with an answer of their own on the screen that the edge holds. */
const inTest = async (page: Page, who: string) => {
  const invitation = await run.invite(`${who}-${RUN}`);
  const ui = await run.candidate(page);
  const start = await run.enter(ui, invitation);
  await ui.button('Next question').click();
  const text = await typeAnswer(ui, `Private words of ${who} ${RUN}`, 5);
  await expect
    .poll(() => {
      const applied = ui.net.batches.flatMap((b) =>
        b.events.filter((e) => e.kind === 'answer.text' && !b.refusedSeqs.includes(e.seq)),
      );
      return applied.map((e) => e.i ?? '').join('') === text;
    })
    .toBe(true);
  return { invitation, ui, text, sessionId: start.view.sessionId };
};
const shows = async (page: Page, text: string): Promise<boolean> =>
  (await visibleText(page)).includes(text) ||
  (
    await page
      .locator('textarea')
      .evaluateAll((all) => all.map((el) => (el as HTMLTextAreaElement).value))
  )
    .join('\n')
    .includes(text);
const storedSession = (page: Page) =>
  page.evaluate((key) => sessionStorage.getItem(key) !== null, SESSION_KEY);

test("a second candidate's link in the same tab never opens the first one's test (rule 5)", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const a = await inTest(page, 'first');
  expect(await shows(page, a.text)).toBe(true);
  expect(await storedSession(page)).toBe(true);

  await test.step('the link is opened on a new page load', async () => {
    const b = await run.invite(`second-${RUN}`);
    await a.ui.openLink(b.token, run.test.name);
    expect(await shows(page, a.text)).toBe(false);
    expect(await storedSession(page)).toBe(false);
    // Nor does the reload after it, which has no link.
    await page.reload();
    await expect(a.ui.heading(NO_LINK_TITLE)).toBeVisible();
    expect(await shows(page, a.text)).toBe(false);
  });

  await test.step('the link arrives in the open page', async () => {
    const c = await inTest(page, 'third');
    expect(c.sessionId).not.toBe(a.sessionId);
    const d = await run.invite(`fourth-${RUN}`);
    const attachesBefore = c.ui.net.attaches.length;
    const cameraCalls = async () => (await cameraRecord(page)).calls.length;
    const callsBefore = await cameraCalls();
    await page.evaluate((token) => {
      location.hash = token;
    }, d.token);
    await expect(c.ui.heading('Confirm it is you')).toBeVisible();
    expect(await page.evaluate(() => location.hash)).toBe('');
    expect(await shows(page, c.text)).toBe(false);
    expect(await storedSession(page)).toBe(false);
    expect(c.ui.net.attaches.length).toBe(attachesBefore);
    // It is the fourth candidate's own first visit: a new session, with nothing of the third one's in it.
    // On this very page, with the link the app now holds; the camera stayed off for the new candidate.
    expect(await cameraCalls()).toBe(callsBefore);
    await forgetCamera(page);
    const start = await run.enterFromCode(c.ui, d);
    expect([a.sessionId, c.sessionId]).not.toContain(start.view.sessionId);
    await c.ui.button('Next question').click();
    await expect(page.getByLabel('Your answer')).toHaveValue('');
  });
});

test('a damaged link opens no test, nor does the reload, and it ends an open lobby (rule 5, FX-1, FX-4)', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { ui, text } = await inTest(page, 'before-damage');
  const candidate = env('E2E_CANDIDATE_URL');
  const attaches = ui.net.attaches.length;
  // Made up, so it may stand in a navigation: its "#" arrived encoded, as a part of the path.
  await page.goto(new URL(`/i%23${'C'.repeat(43)}`, candidate).href);
  await expect(ui.heading(NO_LINK_TITLE)).toBeVisible();
  expect(await page.evaluate(() => location.href)).toBe(new URL('/i', candidate).href);
  expect(await shows(page, text)).toBe(false);
  expect(await storedSession(page)).toBe(false);
  await page.reload();
  await expect(ui.heading(NO_LINK_TITLE)).toBeVisible();
  expect(await shows(page, text)).toBe(false);
  expect(ui.net.attaches.length).toBe(attaches);

  // FX-4: in an open page, before the test, it ends the flow that was open. The browser reports an empty fragment too.
  const next = await run.invite(`after-damage-${RUN}`);
  await ui.openLink(next.token, run.test.name);
  await page.evaluate(() => {
    location.href = '/i#';
  });
  await expect(ui.heading(NO_LINK_TITLE)).toBeVisible();
  expect(await page.evaluate(() => location.href)).toBe(new URL('/i', candidate).href);
  await expect(ui.button('Email me a code')).toHaveCount(0);
});

test('without a link only a real reload goes on with the test of the tab (rule 5, F-M3a-8)', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { ui, text } = await inTest(page, 'before-visit');
  await page.reload();
  await ui.button('Next question').click();
  await expect.poll(() => shows(page, text)).toBe(true);
  expect(await storedSession(page)).toBe(true);
  const attaches = ui.net.attaches.length;

  await page.goto(new URL('/i', env('E2E_CANDIDATE_URL')).href);
  await expect(ui.heading(NO_LINK_TITLE)).toBeVisible();
  expect(await shows(page, text)).toBe(false);
  expect(await storedSession(page)).toBe(false);
  await page.reload();
  await expect(ui.heading(NO_LINK_TITLE)).toBeVisible();
  expect(await shows(page, text)).toBe(false);
  expect(ui.net.attaches.length).toBe(attaches);
});

test('a test page that was away for longer than two minutes asks for the link and a new code (M3b W1-8, M3A-REV-21)', async ({
  page,
}) => {
  test.setTimeout(360_000);
  // What a browser reports for a closed tab that somebody opens again is "Back"; leaving the page and going back is the same
  // to the app, and Playwright can do it.
  const { ui, text, invitation } = await inTest(page, 'closed-page');
  const lastCodeAt = Date.now();
  const away = new URL('/version.json', env('E2E_CANDIDATE_URL')).href;
  await page.goto(away);
  await page.goBack();
  await ui.button('Next question').click();
  await expect.poll(() => shows(page, text)).toBe(true);

  const attaches = ui.net.attaches.length;
  await page.goto(away);
  await sleep(125_000);
  await page.goBack();
  await expect(ui.heading(NO_LINK_TITLE)).toBeVisible();
  expect(await shows(page, text)).toBe(false);
  expect(await storedSession(page)).toBe(false);
  await page.reload();
  await expect(ui.heading(NO_LINK_TITLE)).toBeVisible();
  expect(ui.net.attaches.length).toBe(attaches);

  // The candidate comes back with their link and a new code, and every answer is there.
  await run.comeBack(ui, invitation, lastCodeAt);
  await ui.button('Next question').click();
  await expect.poll(() => shows(page, text)).toBe(true);
});

test('a page the browser restores from memory shows nothing of the candidate before (W2-17)', async () => {
  test.setTimeout(180_000);
  // A person's browser keeps pages for "Back"; Playwright switches that off, and its default headless shell cannot do it
  // at all, so this is the full Chromium with the switch gone.
  const browser = await chromium.launch({
    channel: 'chromium',
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    // Runs before the app's own listener: says that the page came from memory, and what is on it two frames later.
    const marks: string[] = [];
    page.on('console', (m) => {
      if (m.text().startsWith('e2e-restored')) marks.push(m.text());
    });
    await page.addInitScript((words) => {
      globalThis.addEventListener('pageshow', (event) => {
        if (!event.persisted) return;
        const visible = () =>
          document.body.innerText.includes(words) ||
          [...document.querySelectorAll('textarea')].some((el) => el.value.includes(words));
        console.log(`e2e-restored at once ${String(visible())}`);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => console.log(`e2e-restored painted ${String(visible())}`)),
        );
      });
    }, `Private words of memory ${RUN}`);
    const a = await inTest(page, 'memory');
    // Chromium never keeps a page that is in full screen, as the test is after Start. After a reload it is not, and the
    // page can be kept: that is the case to guard.
    await page.reload();
    await a.ui.button('Next question').click();
    await expect.poll(() => shows(page, a.text)).toBe(true);
    const b = await run.invite(`after-memory-${RUN}`);
    // Another page of the same origin, then the next candidate's link: the tab now belongs to them.
    await page.goto(new URL('/version.json', env('E2E_CANDIDATE_URL')).href);
    await a.ui.openLink(b.token, run.test.name);
    expect(await storedSession(page)).toBe(false);

    await page.evaluate(() => {
      history.go(-2);
    });
    await expect(a.ui.heading(NO_LINK_TITLE)).toBeVisible({ timeout: 30_000 });
    // The case is real only if the browser did restore the page; else it says why not (reason names only).
    const why = await page.evaluate(() => {
      const [entry] = performance.getEntriesByType('navigation') as (PerformanceEntry & {
        notRestoredReasons?: { reasons?: { reason: string }[] } | null;
      })[];
      return (entry?.notRestoredReasons?.reasons ?? []).map((r) => r.reason);
    });
    expect({ first: marks[0], why }).toEqual({ first: 'e2e-restored at once true', why: [] });
    expect(marks).not.toContain('e2e-restored painted true');
    expect(await shows(page, a.text)).toBe(false);
    expect(await storedSession(page)).toBe(false);
  } finally {
    await browser.close();
  }
});

test('a browser that refuses storage: the page says so, and an outage loses nothing while it stays open', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('refused', 'SecurityError');
    };
  });
  const { ui, text: online, sessionId } = await inTest(page, 'refused');
  await expect(page.getByText(M3A_COPY.keepOpen, { exact: true })).toBeVisible();

  const offAt = await setNetwork(page, false);
  const offline = await typeUntil(ui, 'off', offAt + 60_000);
  await expect(page.getByText(M3A_COPY.paused)).toBeVisible({
    timeout: (POLICY.pauseAfterSeconds + 15) * 1_000,
  });
  // It is not saving, so it must not say that it is (W2-19).
  expect(await page.getByText(M3A_COPY.savedHere).count()).toBe(0);
  await sleep(Math.max(0, offAt + 135_000 - Date.now()));
  await setNetwork(page, true);
  await expect(page.getByLabel('Your answer')).toBeEnabled({ timeout: 60_000 });
  await expect(page.getByText(M3A_COPY.notRestored)).toHaveCount(0);
  const after = await typeAnswer(ui, ' and after');
  await ui.submit();

  const final = await run.finalAnswers(sessionId);
  expect(final.get(2)?.text === `${online}${offline}${after}`).toBe(true);
  const row = await waitSessionRow(sessionId, 'submitted', 60_000, (r) => r.state === 'submitted');
  expect(row).toMatchObject({ outage_count: 1, credited_resumes: 1, paused_edit_refusals: 0 });
  expect(disconnectRows(sessionId)).toMatchObject([
    { credited: true, ended_by: 'contact', label: 'connectivity', seconds: row.credited_seconds },
  ]);
});

test('two consents at the same moment leave one consent, a session and one audit row', async ({
  request,
}) => {
  test.setTimeout(120_000);
  const edge = edgeClient(request, env('E2E_EDGE_URL'));
  for (let k = 1; k <= 5; k += 1) {
    const invitation = await run.invite(`double-${k}-${RUN}`);
    const lobby = await run.lobbyToken(edge, invitation);
    await jsonOf(await edge.lobbyPost('/v1/lobby/age', lobby, { adult: true }), 200, 'the age');
    const notice = await jsonOf<{ noticeVersionId: string; renderedSha256: string }>(
      await edge.lobbyGet('/v1/lobby/notice', lobby),
      200,
      'the notice',
    );
    const consent = {
      noticeVersionId: notice.noticeVersionId,
      renderedSha256: notice.renderedSha256,
      accepted: true,
    };
    const answers = await Promise.all(
      [1, 2].map(() => edge.lobbyPost('/v1/lobby/consent', lobby, consent)),
    );
    expect(answers.map((r) => r.status())).toEqual([200, 200]);
    const [state] = readDb(
      `select (select count(*) from public.consents where invitation_id = :'inv')
         || '|' || (select count(session_id) from public.invitations where id = :'inv')
         || '|' || (select count(*) from public.audit_log
                     where action = 'consent.granted' and details ->> 'invitation_id' = :'inv');`,
      { inv: invitation.invitationId },
      'counting what the two consents left',
    );
    expect(state).toBe('1|1|1');
  }
});

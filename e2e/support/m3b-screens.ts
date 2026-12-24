// What the M3b specs about the last screens share (specs/m3b-candidate-experience.md B-27, B-29, §3.6, §4.5): their copy, a device
// of its own for each candidate, the help panel with the withdrawal dialog, the facts of the status page, and what the
// database holds of a candidate's consent. Local stack only, synthetic data only; no message here holds a token, a link or a code.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { CandidateUi } from './candidate-ui.js';
import { readDb } from './db.js';
import { env, jsonOf, poll, sleep } from './http.js';
import type { M3aRun } from './m3a.js';
import type { Invitation } from './recruiter.js';

/** apps/candidate/src/{help,status,lobby,i18n}, typed by hand: a change to that copy is a change here. */
export const SCREEN_COPY = {
  help: 'Help',
  close: 'Close',
  back: 'Back',
  continue: 'Continue',
  withdrawOpen: 'Withdraw from this test',
  withdrawTitle: 'Withdraw from this test?',
  withdrawByLink: 'To withdraw, open your invitation link again.',
  understood: 'I understand',
  cancel: 'Cancel',
  confirm: 'Withdraw',
  unconfirmed: 'We could not confirm it yet. Keep this page open, we are asking again.',
  newCode: 'To withdraw, confirm with a new code that it is you.',
  unconfirmedLine: 'We could not confirm your withdrawal. It may not be recorded.',
  checkAgain: 'Check or withdraw again',
  withdrawnTitle: 'You have withdrawn from this test',
  withdrawn: 'Your withdrawal is recorded. The test has ended.',
  withdrawnPending:
    'Your withdrawal is recorded and will be completed shortly. The test has ended.',
  statusEntry: 'Check your status or withdraw',
  statusCheck: 'Check your status',
  statusTitle: 'Your test status',
  statusCode: /^To see your status, confirm with a code that it is you\./,
  statusCodeToWithdraw: /^To withdraw, first confirm with a code that it is you\./,
  statusNothing:
    'There is no status to show for this link. If you have a question, contact the person who invited you.',
  storedLater: 'What is stored is listed here a little after the end of your test.',
  noLinkTitle: 'This link cannot be used',
  revoked:
    'This invitation is no longer valid. Contact the person who invited you if you think this is a mistake.',
  extraTitle: 'Your request for extra time',
  extraAdded: 'Your test has 25 % extra time.',
} as const;

// ---- a device for each candidate ---------------------------------------------------------------------------------------

/** How long a device may take to go. */
const CLOSES_WITHIN_MS = 30_000;

/**
 * Runs `use` with a browser context of its own, another device to the app, so that several candidates can go side by side. When it
 * fails, a picture of each open page goes into the report: such a context has no video.
 */
export const onOwnDevice = async <T>(
  browser: Browser,
  who: string,
  use: (context: BrowserContext) => Promise<T>,
): Promise<T> => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  try {
    return await use(context);
  } catch (error) {
    for (const [k, page] of context.pages().entries()) {
      const body = await page.screenshot({ fullPage: true, timeout: 5_000 }).catch(() => null);
      if (body !== null)
        await test.info().attach(`${who}-${k + 1}`, { body, contentType: 'image/png' });
    }
    throw error;
  } finally {
    // A page that was crashed on purpose can leave Chromium waiting here for ever (CI run 51489893076), and the candidates beside it
    // would run into the time limit of the test. Everything is checked by now; the browser goes with its worker.
    await Promise.race([context.close(), sleep(CLOSES_WITHIN_MS)]);
  }
};

/** Runs the candidates of one test side by side, each to its end, and then names every one that failed. */
export const sideBySide = async (
  candidates: Record<string, () => Promise<void>>,
): Promise<void> => {
  const names = Object.keys(candidates);
  const ends = await Promise.allSettled(
    Object.entries(candidates).map(([name, go]) => test.step(name, go)),
  );
  const failures = ends.flatMap((end, k) =>
    end.status === 'rejected' ? [`${names[k] ?? ''}: ${String(end.reason)}`] : [],
  );
  expect(failures).toEqual([]);
};

/** The link opened on this page, whatever screen it leads to. The link is in no navigation and in no step title (SEC-W5-3). */
export const openLinkTo = async (ui: CandidateUi, token: string, heading: string) => {
  await ui.page.goto(new URL('/i', env('E2E_CANDIDATE_URL')).href);
  await expect(ui.heading(SCREEN_COPY.noLinkTitle)).toBeVisible();
  await ui.page.evaluate((value) => {
    location.hash = value;
  }, token);
  await expect(ui.heading(heading)).toBeVisible();
};

/** The recruiter takes the link back. It works only before the first login. */
export const takeBack = async (
  { ctx, test: { testId } }: M3aRun,
  request: BrowserContext['request'],
  { invitationId }: Invitation,
): Promise<void> => {
  await jsonOf<unknown>(
    await request.post(
      `${ctx.api}/v1/orgs/${ctx.orgId}/tests/${testId}/invitations/${invitationId}/revoke`,
      { headers: { Authorization: `Bearer ${ctx.jwt}` } },
    ),
    200,
    'revoking the invitation',
  );
};

/** The tab is closed the way a person does it: the page's own handlers for leaving run, and nobody stays because of them. */
export const closeTab = async (page: Page): Promise<void> => {
  page.on('dialog', (dialog) => void dialog.accept());
  const closed = page.waitForEvent('close');
  await page.close({ runBeforeUnload: true });
  await closed;
};

/** The tab's process dies, without a word to the page. */
export const crashTab = async (page: Page): Promise<void> => {
  const crashed = page.waitForEvent('crash');
  await page.goto('chrome://crash').catch(() => undefined);
  await crashed;
  await page.close();
};

// ---- the withdrawal ----------------------------------------------------------------------------------------------------

/** What the server's database holds of one candidate's consent, and where their test stands. */
export interface ConsentState {
  invitation: string;
  session: string | null;
  consents: string[];
  requests: { stage: string; status: string }[];
}
export const consentState = (invitationId: string): ConsentState => {
  const [line] = readDb(
    `select jsonb_build_object(
       'invitation', i.status,
       'session', (select s.state from public.sessions s where s.org_id = i.org_id and s.invitation_id = i.id),
       'consents', (select coalesce(jsonb_agg(c.event order by c.event), '[]'::jsonb)
                    from public.consents c where c.org_id = i.org_id and c.invitation_id = i.id),
       'requests', (select coalesce(jsonb_agg(jsonb_build_object('stage', w.stage, 'status', w.status)), '[]'::jsonb)
                    from public.withdrawal_requests w where w.org_id = i.org_id and w.invitation_id = i.id))
     from public.invitations i where i.id = :'inv';`,
    { inv: invitationId },
    'reading the consent',
  );
  if (line === undefined) throw new Error('the invitation is not in the database');
  return JSON.parse(line) as ConsentState;
};

/** The consent stands: nobody has withdrawn. */
export const standing = (invitation: string, session: string | null): ConsentState => ({
  ...{ invitation, session },
  ...{ consents: ['granted'], requests: [] },
});
/** The candidate withdrew at this stage (§3.6). */
export const withdrawnAt = (
  stage: 'lobby' | 'in_test' | 'after_end',
  invitation: string,
  session: string | null,
): ConsentState => ({
  ...{ invitation, session },
  ...{ consents: ['granted', 'withdrawn'], requests: [{ stage, status: 'recorded' }] },
});

/** Waits for a state that comes with the session's next message. */
export const waitConsentState = async (invitationId: string, state: ConsentState) => {
  await expect
    .poll(() => consentState(invitationId), { timeout: 90_000, intervals: [1_000] })
    .toEqual(state);
};

/** The withdrawals that a page has sent, by path. */
export const withdrawalsSent = (ui: CandidateUi): string[] =>
  ui.net.seen.filter((r) => r.method === 'POST' && r.path.endsWith('/withdraw')).map((r) => r.path);

export const dialogOf = (page: Page) =>
  page.getByRole('dialog', { name: SCREEN_COPY.withdrawTitle, exact: true });

const helpPanel = (page: Page) => page.getByRole('region', { name: SCREEN_COPY.help, exact: true });
/** Help, and what it says about a withdrawal here. The panel is open afterwards. */
export const expectWithdrawalOffered = async (ui: CandidateUi, offered: boolean): Promise<void> => {
  await ui.button(SCREEN_COPY.help).click();
  const panel = helpPanel(ui.page);
  await expect(panel.getByRole('heading', { name: 'Contact', exact: true })).toBeVisible();
  await expect(
    panel.getByRole('button', { name: SCREEN_COPY.withdrawOpen, exact: true }),
  ).toHaveCount(offered ? 1 : 0);
};
export const closeHelp = async (ui: CandidateUi): Promise<void> => {
  await helpPanel(ui.page).getByRole('button', { name: SCREEN_COPY.close, exact: true }).click();
  await expect(ui.button(SCREEN_COPY.help)).toBeFocused();
};

/** From the open help panel, or a page with the button, to the dialog: Cancel has the focus, and nothing can be sent yet. */
export const openDialog = async (ui: CandidateUi): Promise<void> => {
  await ui.button(SCREEN_COPY.withdrawOpen).click();
  const dialog = dialogOf(ui.page);
  await expect(dialog.getByRole('button', { name: SCREEN_COPY.cancel, exact: true })).toBeFocused();
  await expect(
    dialog.getByRole('button', { name: SCREEN_COPY.confirm, exact: true }),
  ).toBeDisabled();
};

/** The dialog is left twice, by Cancel with the box ticked and by Escape. Each time the focus is back on its button, and nothing was sent. */
export const leaveDialog = async (ui: CandidateUi): Promise<void> => {
  const sent = withdrawalsSent(ui).length;
  const dialog = dialogOf(ui.page);
  await openDialog(ui);
  await dialog.getByLabel(SCREEN_COPY.understood).check();
  await dialog.getByRole('button', { name: SCREEN_COPY.cancel, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(ui.button(SCREEN_COPY.withdrawOpen)).toBeFocused();
  await openDialog(ui);
  await ui.page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(ui.button(SCREEN_COPY.withdrawOpen)).toBeFocused();
  expect(withdrawalsSent(ui)).toHaveLength(sent);
};

/** The box and "Withdraw" in the open dialog. What comes of it is for the caller to assert. */
export const confirmWithdrawal = async (ui: CandidateUi): Promise<void> => {
  const dialog = dialogOf(ui.page);
  await dialog.getByLabel(SCREEN_COPY.understood).check();
  await dialog.getByRole('button', { name: SCREEN_COPY.confirm, exact: true }).click();
};

/** What the edge would send, for an answer that is made in the page's own browser. */
const fromEdge = (status: number, answer: unknown) => ({
  status,
  headers: {
    'access-control-allow-origin': new URL(env('E2E_CANDIDATE_URL')).origin,
    'content-type': 'application/json',
  },
  body: JSON.stringify(answer),
});

/**
 * The next withdrawal from this page is answered 503. `lost: 'request'`: the edge never hears of it; `lost: 'answer'`: the edge took it
 * and only its answer is replaced. Every later one goes through.
 */
export const failNextWithdrawal = (page: Page, lost: 'request' | 'answer') =>
  page.route(
    /\/v1\/(lobby|session|portal)\/withdraw$/,
    async (route) => {
      if (lost === 'answer') {
        const taken = await route.fetch();
        if (taken.status() !== 200) throw new Error(`the withdrawal: HTTP ${taken.status()}`);
      }
      await route.fulfill(fromEdge(503, { error: 'unavailable' }));
    },
    { times: 1 },
  );

// ---- what does not arrive ----------------------------------------------------------------------------------------------

/** The script of a part of the app that comes on its own, as the build names it (apps/candidate/src/parts.ts). */
export const partFile = (name: 'HelpPanel' | 'Practice' | 'Test'): RegExp =>
  new RegExp(`/assets/${name}-[\\w-]+\\.js$`);

/** No request of this page to such an address arrives until the returned function is called. */
export const stopRequests = async (page: Page, url: RegExp): Promise<() => Promise<void>> => {
  await page.route(url, (route) => route.abort('connectionfailed'));
  return () => page.unroute(url);
};

/** They wait, and go on once the returned function is called. */
export const holdRequests = async (page: Page, url: RegExp): Promise<() => void> => {
  let letGo = () => {};
  const free = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  await page.route(url, async (route) => {
    await free;
    await route.continue();
  });
  return () => letGo();
};

/** The part arrives, and fails as soon as the page shows it. Until the returned function is called. */
export const breakPart = async (page: Page, url: RegExp): Promise<() => Promise<void>> => {
  await page.route(url, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: "export default () => { throw new Error('broken on purpose by the E2E test'); };",
    }),
  );
  return () => page.unroute(url);
};

/** The page gets these answers, by path, and the edge is not asked. The app checks their shape as it does any other's. */
export const answerInstead = async (
  page: Page,
  answers: Readonly<Record<string, () => unknown>>,
): Promise<void> => {
  const edge = new URL(env('E2E_EDGE_URL')).origin;
  for (const [path, answer] of Object.entries(answers))
    await page.route(`${edge}${path}`, (route) => route.fulfill(fromEdge(200, answer())));
};

// ---- the status page (B-29) --------------------------------------------------------------------------------------------

/** The facts on the page, in their order: the name of each and what stands beside it. */
export const factsOn = async (page: Page): Promise<[string, string][]> => {
  const text = async (role: 'term' | 'definition') =>
    (await page.getByRole(role).allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  const [names, facts] = [await text('term'), await text('definition')];
  expect(facts).toHaveLength(names.length);
  return names.map((name, k) => [name, facts[k] ?? '']);
};

/**
 * `4:12 pm IST` and `12 December 2026` for an instant, as the app prints them (apps/candidate/src/schedule/time.tsx). Worked out by the
 * page's own browser, whose spaces and am/pm may differ from Node's.
 */
export const indiaTime = (page: Page, iso: string): Promise<{ clock: string; date: string }> =>
  page.evaluate((value) => {
    const say = (options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...options })
        .format(new Date(value))
        .replace(/\s+/g, ' ');
    return { clock: `${say({ timeStyle: 'short' })} IST`, date: say({ dateStyle: 'long' }) };
  }, iso);

/** The session's facts that the status page shows, from the database, once the last message is there. */
export const submittedRow = (sessionId: string) =>
  poll('the submitted session in the database', { timeoutMs: 60_000, everyMs: 1_000 }, async () => {
    const [line] = readDb(
      `select jsonb_build_object('submittedAt', submitted_at, 'receiptRef', receipt_ref, 'reportDueAt', report_release_due_at)
       from public.sessions where id = :'sid' and state = 'submitted';`,
      { sid: sessionId },
      'reading the submitted session',
    );
    return line === undefined
      ? undefined
      : (JSON.parse(line) as { submittedAt: string; receiptRef: string; reportDueAt: string });
  });

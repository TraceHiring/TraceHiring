// axe-core on the candidate's screens in a real Chromium against the local stack (specs/m3b-candidate-experience.md B-33;
// DC-M3b-4, the baseline; AT-M3b-06 grows from here with each new screen, in English and Hindi).
// Skipped unless E2E_LOCAL=1. Synthetic data only.
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { M3aRun } from '../support/m3a.js';
import { axeFindings } from '../support/m3b.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');

const RUN = randomBytes(4).toString('hex');
test('the scan finds what it is for (control)', async ({ page }) => {
  await page.setContent(`<!doctype html><html lang="en"><title>Control</title><main><h1>Control</h1>
    <p style="color:#aaa;background:#fff">Pale text</p>
    <button style="width:8px;height:8px;padding:0"></button><button style="width:8px;height:8px;padding:0"></button>
  </main></html>`);
  const rules = (await axeFindings(page, 'control')).map((line) => line.split(' ')[1]);
  expect([...new Set(rules)].sort()).toEqual(['button-name', 'color-contrast', 'target-size']);
});

test('every screen from the link to the receipt has no WCAG 2.2 AA finding', async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  const run = await M3aRun.open('M3B_AXE', `E2E M3b axe ${RUN}`, {
    mcq: 1,
    written: 1,
    durationMinutes: 30,
  });
  const found: string[] = [];
  const scanned: string[] = [];
  const scan = async (screen: string, on = page) => {
    scanned.push(screen);
    found.push(...(await axeFindings(on, screen)));
  };
  const invitation = await run.invite(`axe-${RUN}`);
  const ui = await run.candidate(page);
  await ui.openLink(invitation.token, run.test.name);
  await scan('one-time code');
  await run.codeOnly(ui, invitation);
  await scan('age');
  const notice = await ui.declareAdult();
  await scan('notice');
  await ui.button('Agree and continue').click();
  await scan('notice, not agreed yet');
  await ui.consent(notice);
  await scan('device check');
  await ui.checkDevice();
  await scan('rules');
  await ui.acceptRules();
  await scan('start photo');
  await ui.button('Turn on camera').click();
  await expect(ui.button('Take photo')).toBeVisible();
  await scan('start photo, camera on');
  await ui.button('Take photo').click();
  await expect(ui.button('Use this photo')).toBeEnabled({ timeout: 30_000 });
  await scan('start photo, taken');
  await ui.button('Use this photo').click();
  await expect(ui.heading('Ready to start')).toBeVisible();
  await scan('ready to start');
  await ui.startTest(run.items);
  await scan('choice question');
  await ui.button('Next question').click();
  await scan('written question');
  await page.getByLabel('Your answer').fill('A short answer.');
  await ui.button('Submit test').click();
  await expect(page.getByRole('heading', { level: 2, name: 'Submit your test?' })).toBeVisible();
  await scan('submit question');
  await ui.button('Yes, submit now').click();
  await expect(ui.heading('Your test is submitted')).toBeVisible();
  await scan('receipt');

  const minor = await run.invite(`axe-minor-${RUN}`);
  const other = await context.newPage();
  const second = await run.candidate(other);
  await second.openLink(minor.token, run.test.name);
  await run.codeOnly(second, minor);
  await second.declareMinor();
  await scan('blocked', other);

  await run.close();
  expect(scanned).toHaveLength(15);
  expect(found).toEqual([]);
});

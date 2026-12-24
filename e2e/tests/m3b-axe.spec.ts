// axe-core on the candidate's screens in a real Chromium against the local stack, in Hindi and in English
// (specs/m3b-candidate-experience.md B-33, §4.6, AT-M3b-06, and AT-M3b-24's part in a browser). One candidate goes the whole way
// in Hindi, from the link to the withdrawal; others reach the states that this way does not pass: what is refused, what does not
// arrive, and a time that is moved. Each screen is scanned in both languages, and nothing on it may be left in the other one.
// The screens of a drive's time (M2) are the only ones on answers that this file makes up: the link of a drive's invitation is
// only in an email that the local jobs Worker does not hand on, so no spec can open one (candidate-ui.ts, DRIVE_COPY).
// On hold, and the status page then: m3b-voice-hold.spec.ts (HOLD_STATES).
// Skipped unless E2E_LOCAL=1. Synthetic data only; no failure message holds a token, link or code.
import { randomBytes, randomUUID } from 'node:crypto';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { typeQuietly, type CandidateUi } from '../support/candidate-ui.js';
import { readDb } from '../support/db.js';
import { env, sleep } from '../support/http.js';
import { M3A_COPY, M3aRun, POLICY, setNetwork } from '../support/m3a.js';
import { axeFindings, publishSpoken, type SpokenShape } from '../support/m3b.js';
import {
  answerInstead,
  breakPart,
  confirmWithdrawal,
  dialogOf,
  holdRequests,
  onOwnDevice,
  openDialog,
  openLinkTo,
  partFile,
  SCREEN_COPY,
  sideBySide,
  stopRequests,
  takeBack,
} from '../support/m3b-screens.js';
import {
  beginRecording,
  expectAllTracksOff,
  holdPieces,
  recordUntil,
  STANDARD,
  stopRecording,
  VOICE_COPY,
  voiceItem,
} from '../support/m3b-voice.js';
import {
  inLanguage,
  scannerOf,
  strayWords,
  switchTo,
  type Language,
  type Words,
} from '../support/m3b-walk.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');

const RUN = randomBytes(4).toString('hex');
const TEST_NAME = `E2E M3b axe ${RUN}`;
const SHAPE: SpokenShape = {
  ...{ mcq: 1, written: 1, voice: 1, durationMinutes: 60 },
  ...{ prepSeconds: 120, maxAnswerSeconds: 300, settings: STANDARD },
};

/** Every state that has to be scanned (§4.6 and what stands between its states), by the words that only this screen shows. */
const STATES = {
  // Before anything can be opened, and when it cannot.
  'link being opened': {
    en: 'One moment while we check your link.',
    hi: 'एक क्षण रुकें, हम आपका लिंक जाँच रहे हैं।',
  },
  'no link': {
    en: /^Open the test link from your invitation email\./,
    hi: /^अपने आमंत्रण ईमेल से टेस्ट का लिंक खोलें।/,
  },
  'link taken back': {
    en: /^This invitation is no longer valid\./,
    hi: /^यह आमंत्रण अब मान्य नहीं है।/,
  },
  'service out of reach': {
    en: 'We could not reach the test service. Check your connection and try again.',
    hi: 'हम टेस्ट सेवा तक नहीं पहुँच सके। अपना कनेक्शन देखें और फिर से कोशिश करें।',
  },
  // A part of the page that does not arrive: in place of the step, and beside it.
  'a step that did not load': { en: 'There is a problem', hi: 'एक समस्या है' },
  'help that did not load': {
    en: /^This part of the page could not be opened\. Check your connection and try again\./,
    hi: /^पेज का यह हिस्सा नहीं खुल सका। अपना कनेक्शन देखें और फिर से कोशिश करें।/,
  },
  'help that did not load, in the test': {
    en: /^This part of the page could not be opened\. Your test goes on\./,
    hi: /^पेज का यह हिस्सा नहीं खुल सका। आपका टेस्ट चल रहा है।/,
  },
  'the test did not load': {
    en: /^We could not open your test on this page yet\./,
    hi: /^हम इस पेज पर आपका टेस्ट अभी नहीं खोल सके।/,
  },
  'the test broke': {
    en: /^Your test stopped on this page\./,
    hi: /^इस पेज पर आपका टेस्ट रुक गया है।/,
  },
  // The time of a drive's test (M2).
  'time, too early': { en: 'Your test is not open yet', hi: 'आपका टेस्ट अभी खुला नहीं है' },
  'time, missed, a new one offered': {
    en: 'The time to start this test has ended. You can choose a new time once.',
    hi: 'यह टेस्ट शुरू करने का समय समाप्त हो गया है। आप एक बार नया समय चुन सकते हैं।',
  },
  'time, before the code': { en: 'Change your test time', hi: 'अपने टेस्ट का समय बदलें' },
  'time, the choice': { en: 'Times you can choose', hi: 'आप ये समय चुन सकते हैं' },
  'time, none chosen yet': {
    en: 'Choose a new time before you confirm.',
    hi: 'पुष्टि करने से पहले नया समय चुनें।',
  },
  'time, changed': { en: 'Your test time has changed', hi: 'आपके टेस्ट का समय बदल गया है' },
  // The invitation and the practice test.
  invitation: {
    en: /^We will email a 6-digit code to the address .* Nothing starts until you enter it\.$/,
    hi: /^हम उस पते पर 6 अंकों का कोड ईमेल करेंगे .* कुछ भी शुरू नहीं होता।$/,
  },
  'practice, choice': { en: 'Practice question 1 of 3', hi: 'अभ्यास प्रश्न 1, कुल 3' },
  'practice, written': { en: 'Practice question 2 of 3', hi: 'अभ्यास प्रश्न 2, कुल 3' },
  'practice, spoken': {
    en: /^In this practice the microphone stays off\./,
    hi: /^इस अभ्यास में माइक्रोफ़ोन बंद रहता है।/,
  },
  // Before the consent.
  'code, empty': { en: 'Numbers only.', hi: 'केवल अंक।' },
  'code, wrong': {
    en: 'That code is not right. Check it and try again.',
    hi: 'यह कोड सही नहीं है। इसे जाँचें और फिर से कोशिश करें।',
  },
  age: { en: 'Are you 18 or older?', hi: 'क्या आपकी उम्र 18 वर्ष या उससे अधिक है?' },
  'age, asked once more': {
    en: 'You said you are under 18. Is that correct?',
    hi: 'आपने बताया कि आपकी उम्र 18 वर्ष से कम है। क्या यह सही है?',
  },
  blocked: { en: 'You can’t take this test', hi: 'आप यह टेस्ट नहीं दे सकते' },
  notice: {
    en: 'I have read this notice and agree',
    hi: 'मैंने यह सूचना पढ़ ली है और मैं सहमति देता/देती हूँ',
  },
  'notice, not agreed yet': {
    en: 'Tick the box to agree before you continue.',
    hi: 'आगे बढ़ने से पहले सहमति देने के लिए बॉक्स पर निशान लगाएँ।',
  },
  'notice, the full text open': {
    en: 'This test is only for people aged 18 or over.',
    hi: 'यह टेस्ट केवल 18 वर्ष या उससे अधिक उम्र के लोगों के लिए है।',
  },
  // From the consent to the start.
  'device check': { en: 'Start the check', hi: 'जाँच शुरू करें' },
  'device check, all done': {
    en: 'The microphone works: we heard a sound. It is off now.',
    hi: 'माइक्रोफ़ोन काम करता है: हमें आवाज़ सुनाई दी। अभी वह बंद है।',
  },
  'device check, camera and microphone denied': {
    en: /^Your browser did not let this page use the camera\. To allow it/,
    hi: /^आपके ब्राउज़र ने इस पेज को कैमरा इस्तेमाल नहीं करने दिया। अनुमति देने के लिए/,
  },
  rules: { en: 'Do you need an accommodation?', hi: 'क्या आपको किसी विशेष सुविधा की ज़रूरत है?' },
  'rules, not read yet': {
    en: 'Tick the box to confirm you have read the rules.',
    hi: 'नियम पढ़ लेने की पुष्टि के लिए बॉक्स पर निशान लगाएँ।',
  },
  'rules, more time than the employer gives': {
    en: /^The employer has to agree to 50 %/,
    hi: /^50 % के लिए नियोक्ता की सहमति ज़रूरी है/,
  },
  'extra time, waiting': {
    en: 'Your request for extra time',
    hi: 'अतिरिक्त समय के लिए आपका अनुरोध',
  },
  'start photo': { en: 'Turn on camera', hi: 'कैमरा चालू करें' },
  'start photo, camera on': { en: 'Take photo', hi: 'फ़ोटो लें' },
  'start photo, taken': {
    en: 'Photo taken. The camera is off.',
    hi: 'फ़ोटो ले ली गई है। कैमरा बंद है।',
  },
  'start photo, camera denied': {
    en: 'The camera is not allowed',
    hi: 'कैमरे की अनुमति नहीं है',
  },
  'ready to start': { en: 'Your photo is saved.', hi: 'आपकी फ़ोटो सहेज ली गई है।' },
  // The test.
  'choice question': { en: 'Choose one answer', hi: 'एक उत्तर चुनें' },
  'full screen left': { en: 'You have left full screen', hi: 'आप फ़ुल स्क्रीन से बाहर आ गए हैं' },
  'notes open': { en: 'Close notes', hi: 'नोट्स बंद करें' },
  'diary open': { en: 'I had to step away', hi: 'मुझे उठकर जाना पड़ा' },
  'help open': { en: 'Questions and answers', hi: 'सवाल और जवाब' },
  'withdrawal dialog': {
    en: 'Withdraw from this test?',
    hi: 'क्या आप इस टेस्ट के लिए अपनी सहमति वापस लेना चाहते हैं?',
  },
  'a withdrawal that nobody confirmed': {
    en: 'We could not confirm your withdrawal. It may not be recorded.',
    hi: 'हम सहमति की वापसी की पुष्टि नहीं कर सके। हो सकता है कि यह दर्ज न हुई हो।',
  },
  'finish the section?': {
    en: 'Finish this section?',
    hi: 'क्या आप यह भाग समाप्त करना चाहते हैं?',
  },
  'section closed': {
    en: 'This section is closed. Its answers are saved and can no longer be changed.',
    hi: 'यह भाग बंद हो गया है। इसके उत्तर सहेजे गए हैं और अब बदले नहीं जा सकते।',
  },
  'written question': { en: 'Your answer', hi: 'आपका उत्तर' },
  'spoken question, preparing': { en: 'I’m ready', hi: 'मैं तैयार हूँ' },
  'spoken question, leave it without an answer?': {
    en: 'Leave this question without an answer?',
    hi: 'क्या इस प्रश्न को बिना उत्तर के छोड़ना है?',
  },
  'spoken question, leave it while recording?': {
    en: 'You are still recording',
    hi: 'रिकॉर्डिंग अभी चल रही है',
  },
  'spoken question, recording': { en: 'Stop and save', hi: 'रोकें और सहेजें' },
  'spoken question, saved': { en: 'Saved', hi: 'सहेजा गया' },
  'spoken question, microphone denied': {
    en: 'Allow the microphone to answer',
    hi: 'उत्तर देने के लिए माइक्रोफ़ोन की अनुमति दें',
  },
  'spoken question, a new one offered': {
    en: 'Record again with a new question',
    hi: 'नए प्रश्न के साथ फिर से रिकॉर्ड करें',
  },
  paused: {
    en: /^Connection lost\. Your time is paused\./,
    hi: /^कनेक्शन टूट गया है। आपका समय रोक दिया गया है।/,
  },
  'submit the test?': { en: 'Submit your test?', hi: 'क्या आप अपना टेस्ट जमा करना चाहते हैं?' },
  // After it.
  'receipt, an answer is being sent': {
    en: 'Your spoken answers are still being saved. Keep this page open.',
    hi: 'आपके बोले हुए उत्तर अभी सहेजे जा रहे हैं। यह पेज खुला रखें।',
  },
  'status page, an answer is being sent': {
    en: /^\d+ of \d+ parts are saved\.$/,
    hi: /^\d+ में से \d+ हिस्से सहेजे गए हैं।$/,
  },
  receipt: { en: 'Your spoken answers are saved.', hi: 'आपके बोले हुए उत्तर सहेज लिए गए हैं।' },
  'status page, before the code': {
    en: /^To see your status, confirm with a code that it is you\./,
    hi: /^अपनी स्थिति देखने के लिए कोड से पुष्टि करें कि यह आप ही हैं।/,
  },
  'status page': {
    en: 'Your test is submitted. Your answers have been received.',
    hi: 'आपका टेस्ट जमा हो गया है। आपके उत्तर मिल गए हैं।',
  },
  withdrawn: { en: 'You have withdrawn from this test', hi: 'आपने अपनी सहमति वापस ले ली है' },
} as const satisfies Record<string, Words>;

/** What the author and the employer of this synthetic test wrote: the sections' names, and who the notice names. */
const NAMES = [TEST_NAME, 'Reasoning', 'Writing', 'Speaking', 'E2E local'];
const { scanned, found, scan } = scannerOf(STATES, NAMES);

let run: M3aRun;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3B_AXE', TEST_NAME, SHAPE, publishSpoken(SHAPE));
});
test.afterAll(() => run?.close());

/** The edge sends a new code at the earliest 30 s after the last one. */
const waitForNextCode = (lastCodeAt: number) =>
  sleep(Math.max(0, lastCodeAt + 31_000 - Date.now()));

/** The whole way in Hindi: every button and every field is found by its Hindi name. */
const theWholeWayInHindi = async (context: BrowserContext): Promise<void> => {
  const page = await context.newPage();
  const ui = await run.candidate(page);
  const hi = inLanguage(page, 'hi');
  const invitation = await run.invite(`hindi-${RUN}`);

  await ui.openLink(invitation.token, run.test.name);
  await switchTo(page, 'hi');
  await scan(ui, 'invitation');
  await hi.button('practice').click();
  await scan(ui, 'practice, choice');
  await hi.button('next').click();
  await scan(ui, 'practice, written');
  await hi.button('next').click();
  await scan(ui, 'practice, spoken');
  await hi.button('back').click();

  const code = await run.codeFor(invitation, async () => {
    await hi.button('sendCode').click();
    await expect(hi.field('code')).toBeVisible();
  });
  let codeAt = Date.now();
  await scan(ui, 'code, empty');
  await typeQuietly(hi.field('code'), code === '000000' ? '000001' : '000000');
  await hi.button('continue').click();
  await scan(ui, 'code, wrong');
  await typeQuietly(hi.field('code'), code);
  await hi.button('continue').click();

  await scan(ui, 'age');
  await hi.button('no').click();
  await scan(ui, 'age, asked once more');
  await hi.button('no').click();
  await hi.button('yes').click();
  await scan(ui, 'notice');
  // Another language is another text: it has to be read and agreed to again.
  const press = (key: 'agreeAndGo' | 'readFull') => (language: Language) =>
    inLanguage(page, language).button(key).click();
  await hi.button('agreeAndGo').click();
  await scan(ui, 'notice, not agreed yet', press('agreeAndGo'));
  await hi.button('readFull').click();
  await scan(ui, 'notice, the full text open', press('readFull'));
  await hi.field('agree').check();
  await hi.button('agreeAndGo').click();

  await scan(ui, 'device check');
  await hi.button('startCheck').click();
  await expect(page.getByText(STATES['device check, all done'].hi, { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await scan(ui, 'device check, all done');
  await hi.button('continue').click();
  await scan(ui, 'rules');
  await hi.button('continue').click();
  await scan(ui, 'rules, not read yet');
  await hi.field('halfMore').check();
  await scan(ui, 'rules, more time than the employer gives');
  await hi.field('noExtra').check();
  await hi.field('rulesRead').check();
  await hi.button('continue').click();

  await scan(ui, 'start photo');
  await hi.button('cameraOn').click();
  await scan(ui, 'start photo, camera on');
  await hi.button('takePhoto').click();
  await expect(hi.button('usePhoto')).toBeEnabled({ timeout: 30_000 });
  await scan(ui, 'start photo, taken');
  await hi.button('usePhoto').click();
  await scan(ui, 'ready to start');
  await hi.button('start').click();

  await expect(hi.question(1, run.items)).toBeVisible();
  await scan(ui, 'choice question');
  await page.getByRole('radio', { name: 'The correct option', exact: true }).check();
  // The start asked for full screen; leaving it is what Escape does, which no script of the browser can press for real.
  expect(await page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  await page.evaluate(() => document.exitFullscreen());
  await scan(ui, 'full screen left');
  await hi.button('stay').click();
  await hi.button('notes').click();
  await scan(ui, 'notes open');
  await hi.button('closeNotes').click();
  await hi.button('diary').click();
  await scan(ui, 'diary open');
  await hi.button('steppedAway').click();
  await hi.button('help').click();
  for (const question of await page.locator('summary').all()) await question.click();
  await scan(ui, 'help open');
  await hi.button('withdraw').click();
  // The page behind the dialog is out of reach, its language switch too: the two languages are two visits.
  for (const language of ['hi', 'en'] as const) {
    const now = inLanguage(page, language);
    if (language === 'en') {
      await switchTo(page, 'en');
      await now.button('withdraw').click();
    }
    await scanDialog(page, language);
    await now.button('cancel').click();
  }
  await switchTo(page, 'hi');
  await hi.button('help').click();

  await hi.button('finish').click();
  await scan(ui, 'finish the section?');
  await hi.button('finishYes').click();
  await expect(hi.question(2, run.items)).toBeVisible();
  await page.getByRole('button', { name: /^प्रश्न 1, कुल 3/ }).click();
  await scan(ui, 'section closed');
  await hi.button('next').click();
  await scan(ui, 'written question');
  await hi.field('answer').fill('एक क्यू, और दोबारा कोशिश।');
  await hi.button('next').click();
  await scan(ui, 'spoken question, preparing');
  await hi.button('cannotSpeak').click();
  await scan(ui, 'spoken question, leave it without an answer?');
  await hi.button('goBack').click();
  await hi.button('ready').click();
  await scan(ui, 'spoken question, recording');
  // The section of the first question is closed, and it can still be looked at.
  await page.getByRole('button', { name: /^प्रश्न 1, कुल 3/ }).click();
  await scan(ui, 'spoken question, leave it while recording?');
  await hi.button('keepRecording').click();
  await hi.button('stop').click();
  await scan(ui, 'spoken question, saved');
  await hi.button('submit').click();
  await scan(ui, 'submit the test?');
  await hi.button('submitYes').click();
  await scan(ui, 'receipt');

  await hi.button('status').click();
  await scan(ui, 'status page, before the code');
  await waitForNextCode(codeAt);
  const again = await run.codeFor(invitation, async () => {
    await hi.button('sendCode').click();
    await expect(hi.field('code')).toBeVisible();
  });
  codeAt = Date.now();
  await typeQuietly(hi.field('code'), again);
  await hi.button('continue').click();
  await scan(ui, 'status page');
  await expect(page.getByRole('definition').filter({ hasText: /^हिन्दी$/ })).toBeVisible();
  // The consent is the one to the Hindi text.
  expect(
    readDb(
      `select language from public.consents where invitation_id = :'inv' and event = 'granted';`,
      { inv: invitation.invitationId },
      'reading the language of the consent',
    ),
  ).toEqual(['hi']);
  await hi.button('withdraw').click();
  await hi.field('understood').check();
  await hi.button('confirmWithdraw').click();
  await scan(ui, 'withdrawn');
  // A reload keeps the language.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
};

const scanDialog = async (page: Page, language: Language): Promise<void> => {
  const screen = `withdrawal dialog, ${language}`;
  await expect(
    page.getByRole('dialog').getByText(STATES['withdrawal dialog'][language], { exact: true }),
  ).toBeVisible();
  scanned.push(screen);
  found.push(...(await axeFindings(page, screen)));
  found.push(...(await strayWords(page, NAMES)).map((line) => `${screen}: ${line}`));
};

/** From the first spoken question: a recording that cannot leave, a pause, and a receipt that waits for it. */
const aSlowLine = async (context: BrowserContext): Promise<void> => {
  const page = await context.newPage();
  const ui = await run.candidate(page);
  await run.enter(ui, await run.invite(`slow-${RUN}`));
  for (let n = 2; n <= run.items; n += 1) {
    await ui.button('Next question').click();
    await expect(ui.question(n, run.items)).toBeVisible();
  }
  const letGo = await holdPieces(page, run.items, 1);
  await beginRecording(ui);
  await recordUntil(ui, 6);
  await stopRecording(ui);
  await expect(ui.button(VOICE_COPY.again)).toBeVisible({ timeout: 60_000 });
  await scan(ui, 'spoken question, a new one offered');
  await setNetwork(page, false);
  await expect(page.getByText(M3A_COPY.paused)).toBeVisible({
    timeout: (POLICY.pauseAfterSeconds + 15) * 1_000,
  });
  await scan(ui, 'paused');
  await setNetwork(page, true);
  await expect(voiceItem(page)).toBeVisible({ timeout: 60_000 });
  await ui.submit();
  await scan(ui, 'receipt, an answer is being sent');
  await ui.button(SCREEN_COPY.statusEntry).click();
  await expect(ui.heading(SCREEN_COPY.statusTitle)).toBeVisible();
  await scan(ui, 'status page, an answer is being sent');
  await letGo();
  await expect(page.getByText(VOICE_COPY.uploadDone, { exact: true })).toBeVisible({
    timeout: 60_000,
  });
};

/** A browser that lets no page use the camera or the microphone, and a request for more time than the employer gives. */
const nothingAllowed = async (): Promise<void> => {
  const browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream=deny'],
  });
  try {
    await onOwnDevice(browser, 'nothing-allowed', async (context) => {
      const page = await context.newPage();
      const ui = await run.candidate(page);
      const invitation = await run.invite(`denied-${RUN}`);
      await ui.openLink(invitation.token, run.test.name);
      await run.codeOnly(ui, invitation);
      await ui.consent(await ui.declareAdult());
      const en = inLanguage(page, 'en');
      await en.button('startCheck').click();
      await scan(ui, 'device check, camera and microphone denied');
      await ui.checkDevice();
      await en.field('rulesRead').check();
      await en.field('halfMore').check();
      await en.button('ask').click();
      await scan(ui, 'extra time, waiting');
      await ui.button('Start now with 25 % extra time').click();
      await en.button('cameraOn').click();
      await scan(ui, 'start photo, camera denied');
      await en.button('noPhoto').click();
      await en.button('start').click();
      for (let n = 1; n < run.items; n += 1) {
        await expect(ui.question(n, run.items)).toBeVisible();
        await en.button('next').click();
      }
      await en.button('ready').click();
      await scan(ui, 'spoken question, microphone denied');
      await expectAllTracksOff(page);
    });
  } finally {
    await browser.close();
  }
};

const RESOLVE = /\/v1\/invite\/resolve$/;

/** Nothing to open, nobody who answers, an answer that takes its time, parts that do not arrive, and a link that was taken back. */
const noWayIn = async (context: BrowserContext): Promise<void> => {
  const page = await context.newPage();
  const ui = await run.candidate(page);
  const en = inLanguage(page, 'en');
  const { token } = await run.invite(`no-way-in-${RUN}`);
  await page.goto(new URL('/i', env('E2E_CANDIDATE_URL')).href);
  await scan(ui, 'no link');
  const reach = await stopRequests(page, RESOLVE);
  await openLinkTo(ui, token, 'Something went wrong');
  await scan(ui, 'service out of reach');
  await reach();
  const answer = await holdRequests(page, RESOLVE);
  await en.button('again').click();
  await scan(ui, 'link being opened');
  answer();
  await expect(ui.heading('Confirm it is you')).toBeVisible();

  const bringHelp = await stopRequests(page, partFile('HelpPanel'));
  await en.button('help').click();
  await scan(ui, 'help that did not load');
  await en.button('close').click();
  await bringHelp();
  const bringPractice = await stopRequests(page, partFile('Practice'));
  await en.button('practice').click();
  await scan(ui, 'a step that did not load');
  await bringPractice();
  await en.button('again').click();
  await expect(page.getByText(STATES['practice, choice'].en, { exact: true })).toBeVisible();

  const gone = await run.invite(`taken-back-${RUN}`);
  await takeBack(run, context.request, gone);
  await openLinkTo(ui, gone.token, SCREEN_COPY.noLinkTitle);
  await scan(ui, 'link taken back');
};

/** A test that runs, on a page that is loaded again: its help, then the test itself does not arrive, or breaks. */
const partsMissing = async (context: BrowserContext): Promise<void> => {
  const page = await context.newPage();
  const ui = await run.candidate(page);
  const en = inLanguage(page, 'en');
  await run.enter(ui, await run.invite(`parts-${RUN}`));
  const bringHelp = await stopRequests(page, partFile('HelpPanel'));
  await page.reload();
  await expect(ui.question(1, run.items)).toBeVisible();
  await en.button('help').click();
  await scan(ui, 'help that did not load, in the test');
  await en.button('close').click();
  await bringHelp();
  await stopRequests(page, partFile('Test'));
  await page.reload();
  await scan(ui, 'the test did not load');
  // The page tries again by itself too, so the broken one has to be there before the way is free.
  const mendTest = await breakPart(page, partFile('Test'));
  await en.button('again').click();
  await scan(ui, 'the test broke');
  await mendTest(); // everything that stood in the way of this file goes
  await page.reload();
  await expect(ui.question(1, run.items)).toBeVisible();

  await stopRequests(page, /\/v1\/session\/withdraw$/);
  await en.button('help').click();
  await openDialog(ui);
  await confirmWithdrawal(ui);
  const dialog = dialogOf(page);
  await expect(dialog.getByText(SCREEN_COPY.unconfirmed)).toBeVisible();
  await dialog.getByRole('button', { name: SCREEN_COPY.close, exact: true }).click();
  await scan(ui, 'a withdrawal that nobody confirmed');
};

/** The three screens of a drive's time (M2), from "too early" to a new time. See the top of the file for the answers. */
const anotherTime = async (context: BrowserContext): Promise<void> => {
  const page = await context.newPage();
  const ui = await run.candidate(page);
  const en = inLanguage(page, 'en');
  const HOUR = 3_600_000;
  const now = Math.floor(Date.now() / HOUR) * HOUR;
  const inHours = (n: number) => new Date(now + n * HOUR).toISOString();
  let phase = 'wait_lobby';
  await answerInstead(page, {
    '/v1/invite/resolve': () => ({
      ...{ state: 'sent', title: TEST_NAME, durationMinutes: 60 },
      schedule: {
        ...{ mode: 'scheduled', phase, slotStartsAt: inHours(24) },
        ...{ lobbyOpensAt: inHours(23), startWindowEndsAt: inHours(25) },
      },
    }),
    '/v1/otp/request': () => ({
      ...{ resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' },
    }),
    '/v1/otp/verify': () => ({ portalToken: 'made.for.e2e', expiresAt: inHours(2) }),
    '/v1/portal/slots': () => ({
      slots: [
        { slotId: randomUUID(), startsAt: inHours(24), available: true },
        { slotId: randomUUID(), startsAt: inHours(48), available: true },
        { slotId: randomUUID(), startsAt: inHours(72), available: false },
      ],
    }),
    '/v1/portal/reschedule': () => ({ ok: true, slotStartsAt: inHours(48) }),
  });
  await openLinkTo(ui, randomBytes(32).toString('base64url'), 'Your test is not open yet');
  await scan(ui, 'time, too early');
  phase = 'reschedule_offer';
  await en.button('checkAgain').click();
  await scan(ui, 'time, missed, a new one offered');
  await en.button('moveTime').click();
  await scan(ui, 'time, before the code');
  await en.button('sendCode').click();
  await typeQuietly(en.field('code'), '000000');
  await en.button('continue').click();
  await scan(ui, 'time, the choice');
  await en.button('confirmTime').click();
  await scan(ui, 'time, none chosen yet');
  // The time there is now and the one that is full cannot be chosen.
  await page.getByRole('radio', { disabled: false }).check();
  await en.button('confirmTime').click();
  await scan(ui, 'time, changed');
};

const under18 = async (context: BrowserContext): Promise<void> => {
  const ui: CandidateUi = await run.candidate(await context.newPage());
  const invitation = await run.invite(`minor-${RUN}`);
  await ui.openLink(invitation.token, run.test.name);
  await run.codeOnly(ui, invitation);
  await ui.declareMinor();
  await scan(ui, 'blocked');
};

test('the scan finds what it is for (control)', async ({ page }) => {
  await page.setContent(`<!doctype html><html lang="en"><title>Control</title><main><h1>Control</h1>
    <p style="color:#aaa;background:#fff">Pale text</p>
    <button style="width:8px;height:8px;padding:0"></button><button style="width:8px;height:8px;padding:0"></button>
  </main></html>`);
  const rules = (await axeFindings(page, 'control')).map((line) => line.split(' ')[1]);
  expect([...new Set(rules)].sort()).toEqual(['button-name', 'color-contrast', 'target-size']);

  await page.setContent(`<!doctype html><html lang="hi"><title>Control</title><main><h1>नमस्ते Trace</h1>
    <p>Left in English</p><p hidden>Nobody reads this</p><p lang="en">A question in English</p>
    <p lang="en">सवाल</p><button aria-label="Close">बंद करें</button><p>TR-8F2K9QWE, someone@example.test</p>
    <p>संस्करण dev</p></main><footer><p>संस्करण dev</p><p>Version dev</p></footer></html>`);
  expect(await strayWords(page, [])).toEqual([
    'hi, p: Left in English',
    'en, p: सवाल',
    'hi, p: संस्करण dev',
    'hi, p: Version dev',
    'hi, aria-label: Close',
  ]);
});

test('every screen in Hindi and in English has no WCAG 2.2 AA finding and no word of the other language (AT-M3b-06, 24)', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  await sideBySide({
    'the whole way in Hindi': () => onOwnDevice(browser, 'hindi', theWholeWayInHindi),
    'a slow line': () => onOwnDevice(browser, 'slow', aSlowLine),
    'nothing allowed': nothingAllowed,
    'parts that do not arrive': () => onOwnDevice(browser, 'parts', partsMissing),
    // Short ones, one after the other: each candidate more at once slows the recordings of the others down.
    'under 18, no way in, another time': async () => {
      await onOwnDevice(browser, 'minor', under18);
      await onOwnDevice(browser, 'no-way-in', noWayIn);
      await onOwnDevice(browser, 'another-time', anotherTime);
    },
  });
  // A state without a scan is a failure, in each language.
  const wanted = Object.keys(STATES).flatMap((s) => [`${s}, en`, `${s}, hi`]);
  expect([...new Set(scanned)].sort()).toEqual(wanted.sort());
  expect(found).toEqual([]);
});

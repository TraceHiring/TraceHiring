// The candidate UI as the E2E specs drive and watch it (extracted from tests/candidate-ui.spec.ts for the D1 slice,
// specs/d1-demo-slice.md §7.2). Two parts:
//  - instrumentation: a getUserMedia wrapper installed before any page script, and a network watcher that keeps what
//    the page sent and the edge acknowledged (requests, sockets, event batches, the consent response time, and the
//    session start and submit answers);
//  - `CandidateUi`: the screens a person walks through (link, code, age, notice and consent, photo, rules, test,
//    submit), with the selectors of apps/candidate.
// Tokens, links, codes and bodies stay in variables; nothing here prints one.
import { expect, type Locator, type Page, type Request } from '@playwright/test';
import { sha256Hex } from './candidate.js';
import { sleep } from './http.js';
import type { OutboxReader } from './outbox.js';

export interface MediaRecord {
  calls: { at: number; constraints: unknown }[];
  tracks: { kind: string; readyState: string }[];
}
export interface Seen {
  method: string;
  origin: string;
  path: string;
  /** The whole URL, for a token check only (never printed). */
  url: string;
  contentType: string;
  body: Buffer | null;
}
export interface PhotoPut {
  body: Buffer;
  sha256Header: string;
  contentType: string;
  status: number;
  answer: unknown;
}
export interface AckedEvent {
  kind?: string;
  item?: number;
  option?: string | null;
  i?: string;
  /** The signal name of a `signal` event (§4.6). */
  sig?: string;
  len?: number;
}
/** What `POST /v1/session/start` answered (the token stays in memory, never printed). */
export interface StartAnswer {
  sessionToken: string;
  view: { sessionId: string; streamId: string; startedAt: string; deadlineAt: string };
}
/** One event batch the edge answered 200 (M3a A-13). An `answer.*` whose `seq` is in `refusedSeqs` was not applied. */
export interface Batch {
  at: number;
  /** The stream the request named, and the older stream it carried events of, if any. */
  streamId: string;
  originId: string | null;
  events: (AckedEvent & { seq: number; t?: string })[];
  ackSeq: number;
  ackStreamId: string;
  refusedSeqs: number[];
  deadlineAt: string;
  connectivity: { creditedSeconds: number; creditedResumes: number };
}
/** What `POST /v1/session/attach` answered; a suspended view has no stream. */
export interface AttachAnswer {
  at: number;
  view: {
    sessionId: string;
    state: string;
    streamId?: string;
    deadlineAt: string;
    connectivity?: { creditedSeconds: number; creditedResumes: number };
  };
}
export interface ReceiptAnswer {
  receiptRef: string;
  submittedAt: string;
}

/**
 * Wraps `navigator.mediaDevices.getUserMedia` before any page script runs, on every document: it records when it is
 * called (wall clock, comparable with Node's) and with which constraints, and keeps the tracks it returned.
 */
export const instrumentCamera = (page: Page) =>
  page.addInitScript(() => {
    const store = globalThis as unknown as {
      __e2eCamera?: { calls: { at: number; constraints: unknown }[]; tracks: MediaStreamTrack[] };
    };
    const record = {
      calls: [] as { at: number; constraints: unknown }[],
      tracks: [] as MediaStreamTrack[],
    };
    store.__e2eCamera = record;
    const devices = navigator.mediaDevices;
    if (typeof devices === 'undefined') return;
    const original = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async (constraints?: MediaStreamConstraints) => {
      record.calls.push({
        at: Date.now(),
        constraints: JSON.parse(JSON.stringify(constraints ?? null)) as unknown,
      });
      const stream = await original(constraints);
      record.tracks.push(...stream.getTracks());
      return stream;
    };
  });

export const cameraRecord = (page: Page): Promise<MediaRecord> =>
  page.evaluate(() => {
    const store = globalThis as unknown as {
      __e2eCamera?: { calls: { at: number; constraints: unknown }[]; tracks: MediaStreamTrack[] };
    };
    const rec = store.__e2eCamera;
    return {
      calls: rec?.calls ?? [],
      tracks: (rec?.tracks ?? []).map((t) => ({ kind: t.kind, readyState: t.readyState })),
    };
  });

/** Forgets the camera calls so far, for a second candidate on a page that was not loaded again. */
export const forgetCamera = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const store = globalThis as unknown as {
      __e2eCamera?: { calls: unknown[]; tracks: unknown[] };
    };
    store.__e2eCamera?.calls.splice(0);
    store.__e2eCamera?.tracks.splice(0);
  });

/** Everything the page sends and receives that the assertions need, collected from page events. */
export const watchNetwork = (page: Page) => {
  const seen: Seen[] = [];
  const sockets: string[] = [];
  /** Every event of an accepted batch. No proof of storage: a refused or carried event is in here too (`batches`). */
  const acked: AckedEvent[] = [];
  const batches: Batch[] = [];
  const attaches: AttachAnswer[] = [];
  /** What the edge refused on the session routes: path, status and constant code. */
  const refusals: { path: string; status: number; code: string | null }[] = [];
  const state: {
    consentResponseAt: number | null;
    consentStatus: number | null;
    consentRequests: number;
    start: StartAnswer | null;
    receipt: ReceiptAnswer | null;
    submittedAt: number | null;
  } = {
    consentResponseAt: null,
    consentStatus: null,
    consentRequests: 0,
    start: null,
    receipt: null,
    submittedAt: null,
  };
  page.on('request', (req: Request) => {
    let url: URL;
    try {
      url = new URL(req.url());
    } catch {
      return;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    if (req.method() === 'POST' && url.pathname === '/v1/lobby/consent') state.consentRequests += 1;
    seen.push({
      method: req.method(),
      origin: url.origin,
      path: url.pathname,
      url: req.url(),
      contentType: req.headers()['content-type'] ?? '',
      body: req.postDataBuffer(),
    });
  });
  page.on('websocket', (ws) => sockets.push(ws.url()));
  page.on('response', (res) => {
    const req = res.request();
    let path = '';
    try {
      path = new URL(res.url()).pathname;
    } catch {
      return;
    }
    if (path.startsWith('/v1/session/') && res.status() >= 400) {
      const status = res.status();
      void res
        .json()
        .then((body: unknown) => (body as { error?: unknown }).error)
        .catch(() => null)
        .then((code) =>
          refusals.push({ path, status, code: typeof code === 'string' ? code : null }),
        );
    }
    if (req.method() !== 'POST') return;
    if (path === '/v1/session/attach' && res.status() === 200) {
      const at = Date.now();
      void res
        .json()
        .then((body: unknown) => attaches.push({ at, view: (body as AttachAnswer).view }))
        .catch(() => undefined);
    }
    if (path === '/v1/lobby/consent') {
      state.consentResponseAt = Date.now();
      state.consentStatus = res.status();
    }
    if (path === '/v1/session/events' && res.status() === 200) {
      try {
        const sent = req.postDataJSON() as { events?: AckedEvent[] } | null;
        acked.push(...(sent?.events ?? []));
        const at = Date.now();
        const batch = sent as unknown as Pick<Batch, 'streamId' | 'events'> & {
          origin?: { streamId: string };
        };
        void res
          .json()
          .then((body: unknown) => {
            const ack = body as Omit<Batch, 'refusedSeqs'> & { refusedSeqs?: number[] };
            batches.push({
              at,
              streamId: batch.streamId,
              originId: batch.origin?.streamId ?? null,
              events: batch.events,
              ackSeq: ack.ackSeq,
              ackStreamId: ack.ackStreamId,
              refusedSeqs: ack.refusedSeqs ?? [],
              deadlineAt: ack.deadlineAt,
              connectivity: ack.connectivity,
            });
          })
          .catch(() => undefined);
      } catch {
        // a body that is not JSON is not an event batch
      }
    }
    if (path === '/v1/session/start' && res.status() === 200) {
      void res
        .json()
        .then((body: unknown) => {
          const b = body as Partial<StartAnswer>;
          if (typeof b.sessionToken === 'string' && b.view !== undefined) {
            state.start = { sessionToken: b.sessionToken, view: b.view };
          }
        })
        .catch(() => undefined);
    }
    if (path === '/v1/session/submit' && res.status() === 200) {
      state.submittedAt = Date.now();
      void res
        .json()
        .then((body: unknown) => {
          state.receipt = body as ReceiptAnswer;
        })
        .catch(() => undefined);
    }
  });
  return { seen, sockets, acked, batches, attaches, refusals, state };
};
export type NetworkWatch = ReturnType<typeof watchNetwork>;

export const waitUntil = async (what: string, timeoutMs: number, probe: () => boolean) => {
  const deadline = Date.now() + timeoutMs;
  while (!probe()) {
    if (Date.now() >= deadline)
      throw new Error(`${what}: not within ${Math.round(timeoutMs / 1000)} s`);
    await sleep(200);
  }
};

export const isPhotoPut = (r: Request) =>
  r.method() === 'PUT' && new URL(r.url()).pathname === '/v1/lobby/photo';

/** `mm:ss` or `h:mm:ss` (the timer's text) in seconds. */
export const secondsOf = (text: string): number => {
  expect(text).toMatch(/^\d{1,2}(:\d{2}){1,2}$/);
  return text.split(':').reduce((total, part) => total * 60 + Number(part), 0);
};

/**
 * Puts `value` into a React-controlled input without `fill` (SEC-W5-4: a fill step's title is the typed text). The
 * native value setter plus an `input` event is what React's onChange listens for; the value travels as an evaluate
 * argument, which no step title shows. Used only before the test screen, where no signal listener runs.
 */
export const typeQuietly = async (field: Locator, value: string): Promise<void> => {
  await field.waitFor({ state: 'visible' });
  await field.evaluate((el, v) => {
    if (!(el instanceof HTMLInputElement)) throw new Error('not an input');
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (setter === undefined) throw new Error('no value setter');
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  // A boolean, so a failure never prints the code; React keeps the value only if its onChange took it.
  await expect
    .poll(async () => (await field.inputValue()) === value, { timeout: 5_000 })
    .toBe(true);
};

/** The notice as the edge sent it (GET /v1/lobby/notice). */
export interface Notice {
  noticeVersionId: string;
  bodyText: string;
  renderedSha256: string;
}

/** Words that must never appear on a candidate's last screen (rules 1 and 5). */
export const OUTCOME_WORDS =
  /\b(scores?|bands?|clear|review|strong concern|integrity|quality|rank(ed|ing)?|rating|percent(age)?|pass(ed)?|fail(ed)?|shortlist(ed)?|rejected?|flags?|flagged)\b|%/i;

/** The screens of apps/candidate, driven the way a person does (labels from the copy.ts files of apps/candidate/src). */
export class CandidateUi {
  readonly page: Page;
  readonly net: NetworkWatch;
  private readonly origin: string;

  private constructor(page: Page, origin: string, net: NetworkWatch) {
    this.page = page;
    this.origin = origin;
    this.net = net;
  }

  /** Instruments the camera and the network of a fresh page; call before the first navigation. */
  static async on(page: Page, candidateOrigin: string): Promise<CandidateUi> {
    await instrumentCamera(page);
    return new CandidateUi(page, candidateOrigin, watchNetwork(page));
  }

  heading = (name: string) => this.page.getByRole('heading', { level: 1, name, exact: true });
  button = (name: string) => this.page.getByRole('button', { name, exact: true });
  question = (n: number, of: number) =>
    this.page.getByRole('heading', { level: 2, name: `Question ${n} of ${of}`, exact: true });
  option = (name: string) => this.page.getByRole('radio', { name, exact: true });

  /**
   * Opens `/i#token`; the test is named and the fragment is gone from the address. SEC-W5-3: the token is never part
   * of a navigation URL (call logs and step titles print those). The page goes to `/i`, and a one-shot init script
   * (an argument, never printed) puts the fragment back with history.replaceState before the app's first script
   * reads it; it is removed as soon as that document has loaded, so a later reload is untouched. A navigation error
   * is rethrown with a constant message.
   */
  async openLink(token: string, testName: string): Promise<void> {
    const once = await this.page.addInitScript(
      ({ value }) => {
        if (location.pathname === '/i' && location.hash === '') {
          history.replaceState(history.state, '', `/i#${value}`);
        }
      },
      { value: token },
    );
    try {
      await this.page.goto(`${this.origin}/i`);
    } catch {
      throw new Error('opening the candidate link failed');
    } finally {
      await once.dispose();
    }
    await expect(this.heading('Confirm it is you')).toBeVisible();
    await expect(this.page.getByText(testName)).toBeVisible();
    const href = await this.page.evaluate(() => location.href);
    // Booleans only: a failure must not print the link.
    expect(href.includes('#')).toBe(false);
    expect(href.includes(token)).toBe(false);
  }

  /**
   * Asks for a code, reads it from the demo outbox, enters it; the age step follows. The outbox is org-wide and
   * labels are per test, so the code is the one OTP entry for `label` created after a baseline taken just before
   * the request (strict: a second new entry for that label fails the step).
   */
  async enterCode(outbox: OutboxReader, label: string): Promise<void> {
    await this.sendCode(outbox, label);
    await expect(this.heading('Your age')).toBeVisible();
  }

  /** The same without the step that follows: a candidate who comes back goes to the rules, not to the age step. */
  async sendCode(outbox: OutboxReader, label: string): Promise<void> {
    const baseline = await outbox.ids();
    await this.button('Email me a code').click();
    await expect(this.page.getByText(/We sent a 6-digit code to your email/)).toBeVisible();
    const otp = await outbox.newOtp(label, baseline);
    await typeQuietly(this.page.getByLabel('6-digit code'), otp.code);
    await this.button('Continue').click();
  }

  /** "Yes, 18 or older": returns the notice the edge sent, after checking the screen shows exactly that text. */
  async declareAdult(): Promise<Notice> {
    const noticeResponse = this.page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/v1/lobby/notice' && r.request().method() === 'GET',
    );
    await this.button('Yes').click();
    await expect(this.heading('Before you start: exactly what is recorded')).toBeVisible();
    const res = await noticeResponse;
    expect(res.status()).toBe(200);
    const notice = (await res.json()) as Notice;
    expect(sha256Hex(notice.bodyText)).toBe(notice.renderedSha256);
    await expect(this.page.getByTestId('notice-text')).toBeVisible();
    expect(await this.page.getByTestId('notice-text').textContent()).toBe(notice.bodyText);
    expect((await cameraRecord(this.page)).calls).toHaveLength(0);
    return notice;
  }

  /** "No", confirmed once (F-M3b-11): the neutral blocked screen. */
  async declareMinor(): Promise<void> {
    await this.button('No').click();
    await expect(this.heading('You said you are under 18. Is that correct?')).toBeVisible();
    await this.button('Yes').click();
    await expect(this.heading('You can’t take this test')).toBeVisible();
  }

  /** Agrees to the notice; the consent request names it; no camera call before its response. */
  async consent(notice: Notice): Promise<void> {
    // One page can walk a second candidate through (M3a W2-17): only this walk's answer counts.
    this.net.state.consentStatus = null;
    const consentRequest = this.page.waitForRequest(
      (r) => new URL(r.url()).pathname === '/v1/lobby/consent' && r.method() === 'POST',
    );
    await this.page.getByLabel('I have read this notice and agree').check();
    await this.button('Agree and continue').click();
    const sent = (await consentRequest).postDataJSON() as Record<string, unknown>;
    expect(sent).toEqual({
      language: 'en',
      noticeVersionId: notice.noticeVersionId,
      renderedSha256: notice.renderedSha256,
      accepted: true,
    });
    await expect(this.heading('Check your device')).toBeVisible();
    await waitUntil('the consent response', 10_000, () => this.net.state.consentStatus !== null);
    expect(this.net.state.consentStatus).toBe(200);
    expect((await cameraRecord(this.page)).calls).toHaveLength(0);
  }

  /** M3b §3.1: the device check, then the rules with nothing declared; the photo step follows. */
  async toPhoto(): Promise<void> {
    await this.checkDevice();
    await this.acceptRules();
  }

  /** "Continue" is there whatever the check found. */
  async checkDevice(): Promise<void> {
    await expect(this.heading('Check your device')).toBeVisible();
    await this.button('Continue').click();
    await expect(this.heading('Test rules')).toBeVisible();
  }

  async acceptRules(): Promise<void> {
    await this.page.getByLabel('I have read the rules').check();
    await this.button('Continue').click();
    await expect(this.heading('Start photo')).toBeVisible();
  }

  /** Camera on, photo, "Use this photo": the upload is accepted and every camera track is stopped. */
  async takePhoto(): Promise<PhotoPut> {
    await this.button('Turn on camera').click();
    await expect(this.button('Take photo')).toBeVisible();
    await this.button('Take photo').click();
    // Encoding runs on the CPU; a 2-vCPU CI runner took over 5 s, so allow 30 s.
    await expect(this.page.getByText('Photo taken. The camera is off.')).toBeVisible({
      timeout: 30_000,
    });
    const put = this.page.waitForRequest(isPhotoPut, { timeout: 30_000 });
    const response = this.page.waitForResponse((r) => isPhotoPut(r.request()), {
      timeout: 30_000,
    });
    void response.catch(() => undefined);
    await expect(this.button('Use this photo')).toBeEnabled({ timeout: 30_000 });
    await this.button('Use this photo').click();
    const request = await put;
    const res = await response;
    const body = request.postDataBuffer();
    if (body === null) throw new Error('the photo request has no body');
    const headers = await request.allHeaders();
    await expect(this.heading('Ready to start')).toBeVisible();
    const media = await cameraRecord(this.page);
    expect(media.tracks.length).toBeGreaterThan(0);
    expect(media.tracks.every((t) => t.readyState === 'ended')).toBe(true);
    return {
      body,
      sha256Header: headers['x-photo-sha256'] ?? '',
      contentType: headers['content-type'] ?? '',
      status: res.status(),
      answer: await res.json(),
    };
  }

  /**
   * "Start test" after the photo; the timer runs and question 1 is shown. Waits for the start answer and for the question itself: its
   * number is on the page before it, and a test that cuts the line in between would wait for it for ever (CI run 51505005136).
   */
  async startTest(items: number): Promise<StartAnswer> {
    this.net.state.start = null;
    await this.button('Start test').click();
    await expect(this.page.getByTestId('timer')).toBeVisible();
    await expect(this.question(1, items)).toBeVisible();
    await waitUntil('the session start answer', 10_000, () => this.net.state.start !== null);
    const start = this.net.state.start;
    if (start === null) throw new Error('no session start answer');
    await expect(this.page.getByText('Loading the question…', { exact: true })).toHaveCount(0);
    return start;
  }

  /** The same for a candidate who comes back: whatever the start opens (a question, the hold screen, a receipt). */
  async pressStart(): Promise<void> {
    await expect(this.heading('Test rules')).toBeVisible();
    await this.page.getByLabel('I have read the rules').check();
    await this.button('Start test').click();
  }

  /** Picks one option per choice item (in order), then types the written answer on the last item. */
  async answer(choices: readonly string[], written: string, items: number): Promise<void> {
    for (const [k, label] of choices.entries()) {
      await expect(this.question(k + 1, items)).toBeVisible();
      await this.option(label).check();
      await expect(this.option(label)).toBeChecked();
      await this.button('Next question').click();
    }
    await expect(this.question(items, items)).toBeVisible();
    const box = this.page.getByLabel('Your answer');
    await box.fill(written);
    await expect(box).toHaveValue(written);
  }

  /** Waits until the edge acknowledged every choice (option ids) and the written text. */
  async waitAnswersAcked(optionIds: readonly string[], written: string, items: number) {
    await waitUntil('the answers acknowledged', 30_000, () => {
      const choicesAcked = optionIds.every((id, k) =>
        this.net.acked.some(
          (e) => e.kind === 'answer.choice' && e.item === k + 1 && e.option === id,
        ),
      );
      const textAcked = this.net.acked.some(
        (e) => e.kind === 'answer.text' && e.item === items && e.i === written,
      );
      return choicesAcked && textAcked;
    });
  }

  /** Waits until the edge acknowledged a signal of this kind. */
  async waitSignalAcked(sig: string): Promise<AckedEvent> {
    await waitUntil(`a ${sig} signal acknowledged`, 30_000, () =>
      this.net.acked.some((e) => e.kind === 'signal' && e.sig === sig),
    );
    const found = this.net.acked.find((e) => e.kind === 'signal' && e.sig === sig);
    if (found === undefined) throw new Error(`no ${sig} signal`);
    return found;
  }

  async timerSeconds(): Promise<number> {
    return secondsOf((await this.page.getByTestId('timer').textContent()) ?? '');
  }

  /** After a reload: the answers are back (walking the items) and the written text is restored. */
  async expectAnswersRestored(choices: readonly string[], written: string, items: number) {
    for (const [k, label] of choices.entries()) {
      await expect(this.question(k + 1, items)).toBeVisible();
      await expect(this.option(label)).toBeChecked();
      await this.button('Next question').click();
    }
    await expect(this.question(items, items)).toBeVisible();
    await expect(this.page.getByLabel('Your answer')).toHaveValue(written);
  }

  /** "Submit test", "Yes, submit now": the receipt, and no outcome words on the screen (rules 1 and 5). */
  async submit(): Promise<string> {
    await this.button('Submit test').click();
    await expect(
      this.page.getByRole('heading', { level: 2, name: 'Submit your test?' }),
    ).toBeVisible();
    await this.button('Yes, submit now').click();
    await expect(this.heading('Your test is submitted')).toBeVisible();
    const receipt = this.page.getByTestId('receipt-ref');
    await expect(receipt).toBeVisible();
    const ref = (await receipt.textContent()) ?? '';
    expect(ref).toMatch(/^TR-[0-9A-Z]{8}$/);
    expect(await visibleText(this.page)).not.toMatch(OUTCOME_WORDS);
    return ref;
  }
}

// ---- M2 drive invitations: schedule, self-reschedule and start window (M2 BUILD 4 lead decision L9) -------------
// Role + exact text from apps/candidate/src/schedule/copy.ts and i18n/common.ts (startBetween, startUntil,
// outsideWindow) and the screens that render them: schedule/ScheduleStep.tsx, reschedule/RescheduleStep.tsx,
// steps/OtpStep.tsx, steps/RulesStep.tsx. A change to that copy is a change here. Not yet exercised by an M2 E2E: the
// local stack has no seam that hands a spec a drive invitation's link (the link token is only in the sent message),
// so these wait for that seam (deferred, BUILD 4 summary).

/** The candidate copy of M2 drive invitations, verbatim (apps/candidate/src/schedule/copy.ts). */
export const DRIVE_COPY = {
  waitTitle: 'Your test is not open yet',
  checkAgain: 'Check again',
  missedTitle: 'The start time is over',
  missed:
    'The time to start this test has ended. If you need a new time, contact the person who invited you.',
  offer: 'The time to start this test has ended. You can choose a new time once.',
  testTime: 'Test time',
  enterFrom: 'Entry opens at',
  startFrom: 'Opens at',
  startBy: 'Start by',
  otpWhen: (when: string) => `Your test starts at ${when}.`,
  manageEntry: 'Can’t make this time?',
  manageTitle: 'Change your test time',
  current: (when: string) => `Your current time: ${when}.`,
  back: 'Back',
  slotsTitle: 'Choose a new time',
  slotsLegend: 'Times you can choose',
  currentSlot: '(your current time)',
  notAvailable: '(not available)',
  noSlots:
    'There is no other time you can choose right now. If you need help, contact the person who invited you.',
  confirm: 'Confirm new time',
  used: 'You have already changed the time of this test once, so it cannot be changed again. If you need help, contact the person who invited you.',
  tooLate:
    'It is too late to change the time of this test: times cannot be changed close to the start time or once the test has started. If you need help, contact the person who invited you.',
  slotFull: 'That time is no longer available. Choose another time.',
  doneTitle: 'Your test time has changed',
  done: (when: string) => `Your test now starts at ${when}.`,
  newLink:
    'We will email you a new invitation link for the new time. Once it arrives, the link you used here stops working: use the new one.',
  startBetween: (from: string, until: string) =>
    `You can start this test from ${from} until ${until}.`,
  startUntil: (until: string) => `You can start this test until ${until}.`,
  outsideWindow:
    'This test cannot start right now. If its start time has not come yet, wait and press Start test again. If the start time is over, open your invitation link again to see what you can do.',
} as const;

/**
 * An instant as the candidate app prints it (schedule/time.tsx istTime: en-IN, Asia/Kolkata, medium date, short time,
 * then " IST"), formatted inside the page so the browser's own ICU decides the spacing and the am/pm form.
 */
export const istTimeOn = (page: Page, iso: string): Promise<string> =>
  page.evaluate((value) => {
    const format = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    return `${format.format(new Date(value))} IST`;
  }, iso);

/** The schedule and self-reschedule screens of a drive invitation (headings are level 1, StepHeading). */
export class DriveScheduleUi {
  constructor(readonly page: Page) {}

  heading = (name: string) => this.page.getByRole('heading', { level: 1, name, exact: true });
  button = (name: string) => this.page.getByRole('button', { name, exact: true });
  text = (value: string) => this.page.getByText(value, { exact: true });

  /** The "not open yet" screen: Check again, the reschedule entry and, when given, the slot's "Test time". */
  async expectWaiting(slotStartsAt?: string): Promise<void> {
    await expect(this.heading(DRIVE_COPY.waitTitle)).toBeVisible();
    await expect(this.button(DRIVE_COPY.checkAgain)).toBeVisible();
    await expect(this.button(DRIVE_COPY.manageEntry)).toBeVisible();
    if (slotStartsAt !== undefined) await this.expectTime(DRIVE_COPY.testTime, slotStartsAt);
  }

  /** One row of the times list: the term and its IST time (`<dt>` / `<dd><time>`). */
  async expectTime(term: string, iso: string): Promise<void> {
    await expect(this.text(term)).toBeVisible();
    await expect(this.text(await istTimeOn(this.page, iso))).toBeVisible();
  }

  async checkAgain(): Promise<void> {
    await this.button(DRIVE_COPY.checkAgain).click();
  }

  /** The "start time is over" screen; `offer` when a self-reschedule is still possible. */
  async expectMissed(offer: boolean): Promise<void> {
    await expect(this.heading(DRIVE_COPY.missedTitle)).toBeVisible();
    await expect(this.text(offer ? DRIVE_COPY.offer : DRIVE_COPY.missed)).toBeVisible();
  }

  /** The code step of a scheduled invitation names the slot. */
  async expectOtpWhen(slotStartsAt: string): Promise<void> {
    await expect(
      this.text(DRIVE_COPY.otpWhen(await istTimeOn(this.page, slotStartsAt))),
    ).toBeVisible();
  }

  /** "Can’t make this time?": the reschedule screen with the current time. */
  async openManage(currentSlotStartsAt?: string): Promise<void> {
    await this.button(DRIVE_COPY.manageEntry).click();
    await expect(this.heading(DRIVE_COPY.manageTitle)).toBeVisible();
    if (currentSlotStartsAt !== undefined) {
      const when = await istTimeOn(this.page, currentSlotStartsAt);
      await expect(this.text(DRIVE_COPY.current(when))).toBeVisible();
    }
  }

  /** After the portal code: the slot list (a fieldset, so a group named by its legend). */
  async expectSlots(): Promise<void> {
    await expect(this.heading(DRIVE_COPY.slotsTitle)).toBeVisible();
    await expect(
      this.page.getByRole('group', { name: DRIVE_COPY.slotsLegend, exact: true }),
    ).toBeVisible();
  }

  /** A slot's radio; its name is the IST time plus " (your current time)" or " (not available)" when so. */
  async slot(iso: string, mark: 'none' | 'current' | 'not_available' = 'none') {
    const when = await istTimeOn(this.page, iso);
    const suffix =
      mark === 'current'
        ? ` ${DRIVE_COPY.currentSlot}`
        : mark === 'not_available'
          ? ` ${DRIVE_COPY.notAvailable}`
          : '';
    return this.page
      .getByRole('group', { name: DRIVE_COPY.slotsLegend, exact: true })
      .getByRole('radio', { name: `${when}${suffix}`, exact: true });
  }

  /** Picks a new slot and confirms: the done screen names the new time and the new-link note. */
  async chooseAndConfirm(newSlotStartsAt: string): Promise<void> {
    const radio = await this.slot(newSlotStartsAt);
    await radio.check();
    await expect(radio).toBeChecked();
    await this.button(DRIVE_COPY.confirm).click();
    await expect(this.heading(DRIVE_COPY.doneTitle)).toBeVisible();
    const when = await istTimeOn(this.page, newSlotStartsAt);
    await expect(this.text(DRIVE_COPY.done(when))).toBeVisible();
    await expect(this.text(DRIVE_COPY.newLink)).toBeVisible();
  }

  async back(): Promise<void> {
    await this.button(DRIVE_COPY.back).click();
  }

  /** The rules screen's start window: from the slot (or opening) until the end of the start window. */
  async expectStartWindow(fromIso: string | null, untilIso: string): Promise<void> {
    const until = await istTimeOn(this.page, untilIso);
    const line =
      fromIso === null
        ? DRIVE_COPY.startUntil(until)
        : DRIVE_COPY.startBetween(await istTimeOn(this.page, fromIso), until);
    await expect(this.text(line)).toBeVisible();
  }

  /** A start refused outside the window (RulesStep `outside_start_window`). */
  async expectOutsideWindow(): Promise<void> {
    await expect(this.text(DRIVE_COPY.outsideWindow)).toBeVisible();
  }
}

/** The page's visible text without the E2E caption banner (support/caption.ts). */
export const visibleText = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const banner = document.getElementById('e2e-caption');
    const before = banner?.style.display ?? '';
    if (banner) banner.style.display = 'none';
    const text = document.body.innerText;
    if (banner) banner.style.display = before;
    return text;
  });

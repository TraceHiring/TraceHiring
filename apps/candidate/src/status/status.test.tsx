// @vitest-environment happy-dom
// AT-M3b-37, the screen (B-29, §4.5; W0-27, W2-6, W2-7, W2-15): the status page asks for a code of its own purpose, shows the candidate's own
// facts in plain sentences and never a result, words a refusal without saying why, and hands the app the way to withdraw only
// while there is something to withdraw. The portal token stays inside. Both languages.
import type { PortalStatusRes, WithdrawRes } from '@trace/shared/contracts/candidate';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiFailure, ApiResult } from '../api';
import { buttonByText, deferred, h1Text, settle, typeInto } from '../dom.test-helpers';
import { LINK_TOKEN, statusRes, SUPPORT } from '../fixtures.test-helpers';
import { helpCopy } from '../help/copy';
import { commonCopy } from '../i18n/common';
import type { Language } from '../i18n/define';
import { lobbyCopy } from '../lobby/copy';
import { PORTAL_TOKEN } from '../schedule/fixtures.test-helpers';
import {
  describedBy,
  englishIn,
  OUTCOME,
  pressFocused as click,
  show,
  unnamed,
  type Screen,
} from '../steps/screens.test-helpers';
import { statusCopy } from './copy';
import StatusPage, { type StatusPageProps } from './StatusPage';

type Api = StatusPageProps['api'];
const said = (key: keyof typeof statusCopy, language: Language = 'en') => statusCopy[key][language];
const no = (code: ApiFailure['code'], status: number): ApiFailure => ({ ok: false, code, status });
const plain = (root: Element) => (root.textContent ?? '').replace(/\s/g, ' ');
const TITLE = statusRes().title;
const WITHDREW_AT = '2026-10-20T04:30:00.000Z';

let screen: Screen | undefined;
const otpRequest = vi.fn<Api['otpRequest']>();
const otpVerify = vi.fn<Api['otpVerify']>();
const portalStatus = vi.fn<Api['portalStatus']>();
const portalWithdraw = vi.fn<Api['portalWithdraw']>();
const onBack = vi.fn();
const onBlocked = vi.fn();
const onWithdrawal = vi.fn<StatusPageProps['onWithdrawal']>();
const onWithdraw = vi.fn();
const onSupport = vi.fn();
const onFacts = vi.fn();

const open = async (over: Partial<StatusPageProps> = {}, language: Language = 'en') => {
  screen = await show(
    <StatusPage
      api={{ otpRequest, otpVerify, portalStatus, portalWithdraw }}
      linkToken={LINK_TOKEN}
      withdraw={false}
      onBack={onBack}
      onBlocked={onBlocked}
      onWithdrawal={onWithdrawal}
      onWithdraw={onWithdraw}
      onSupport={onSupport}
      onFacts={onFacts}
      unconfirmed={0}
      upload={null}
      allArrived
      {...over}
    />,
    language,
  );
  return screen.container;
};
const send = (c: Element, language: Language = 'en') =>
  click(buttonByText(c, lobbyCopy['otp.send'][language]) as HTMLElement);
const enter = async (c: Element, language: Language = 'en') => {
  await typeInto(c.querySelector('input') as HTMLInputElement, '123456');
  await click(buttonByText(c, commonCopy['common.continue'][language]) as HTMLElement);
  await settle();
};
const logIn = async (over: Partial<StatusPageProps> = {}, language: Language = 'en') => {
  const c = await open(over, language);
  await send(c, language);
  await enter(c, language);
  return c;
};
const facts = (status: Partial<PortalStatusRes>, language: Language = 'en') => {
  portalStatus.mockResolvedValue({ ok: true, value: statusRes(status) });
  return logIn({}, language);
};
const alert = (c: Element) => c.querySelector('[role="alert"]')?.textContent ?? '';
const withdrawButton = (c: Element) => buttonByText(c, helpCopy['withdraw.open'].en);

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  for (const fn of [onBack, onBlocked, onWithdrawal, onWithdraw, onSupport, onFacts])
    fn.mockReset();
  otpRequest.mockReset().mockResolvedValue({
    ok: true,
    value: { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' },
  });
  otpVerify.mockReset().mockResolvedValue({
    ok: true,
    value: { portalToken: PORTAL_TOKEN, expiresAt: '2026-10-19T11:00:00.000Z' },
  });
  portalStatus.mockReset().mockResolvedValue({ ok: true, value: statusRes() });
  portalWithdraw.mockReset().mockResolvedValue({
    ok: true,
    value: { state: 'withdrawn', pending: false },
  });
});
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
});

it('says that all answers have been received only when nothing of them is still here (M3B-REV-23)', async () => {
  portalStatus.mockResolvedValue({ ok: true, value: statusRes({ progress: 'submitted' }) });
  const all = await logIn();
  expect(all.textContent).toContain(said('status.progress.submitted'));
  await screen?.unmount();
  const some = await logIn({ allArrived: false });
  expect(some.textContent).not.toContain(said('status.progress.submitted'));
  expect(some.textContent).toContain(said('status.progress.submittedSoFar'));
});

describe('the login of the status page', () => {
  it('sends nothing by itself, asks for a code of purpose `status`, and keeps the token inside', async () => {
    const c = await open();
    expect(h1Text(c)).toBe(said('status.title'));
    expect(document.activeElement).toBe(c.querySelector('h1'));
    expect(otpRequest).not.toHaveBeenCalled();
    await send(c);
    expect(otpRequest.mock.calls).toEqual([[LINK_TOKEN, 'status']]);
    expect(document.activeElement).toBe(c.querySelector('input'));
    await enter(c);
    expect(otpVerify.mock.calls).toEqual([[LINK_TOKEN, '123456']]);
    expect(portalStatus.mock.calls).toEqual([[PORTAL_TOKEN]]);
    expect(c.innerHTML).not.toContain(PORTAL_TOKEN);
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain(PORTAL_TOKEN);
    expect(location.href).not.toContain(PORTAL_TOKEN);
    expect(onSupport).toHaveBeenCalledWith(SUPPORT);
  });

  it('says on every screen of it, right under the heading, what is still on its way (M3B-REV-2)', async () => {
    const upload = <p data-testid="upload">on its way</p>;
    const under = (c: Element) => c.querySelector('h1')?.nextElementSibling?.textContent;
    let answers: (res: Awaited<ReturnType<Api['portalStatus']>>) => void = () => undefined;
    portalStatus.mockReturnValue(
      new Promise((resolve) => {
        answers = resolve;
      }),
    );
    const c = await open({ upload });
    expect(under(c)).toBe('on its way');
    await send(c);
    expect(under(c)).toBe('on its way');
    await enter(c);
    expect(c.textContent).toContain(commonCopy['common.loading'].en);
    expect(under(c)).toBe('on its way');
    answers({ ok: true, value: statusRes() });
    await settle();
    expect(c.querySelector('dl')).not.toBeNull();
    expect(under(c)).toBe('on its way');
    await screen?.unmount();
    otpRequest.mockResolvedValue(no('step_required', 403));
    const none = await open({ upload });
    await send(none);
    expect(none.textContent).toContain(said('status.nothing'));
    expect(under(none)).toBe('on its way');
  });

  it.each(['en', 'hi'] as const)('says in %s what the code is for', async (language) => {
    for (const [withdraw, key] of [
      [false, 'status.code'],
      [true, 'status.codeToWithdraw'],
    ] as const) {
      const c = await open({ withdraw }, language);
      expect(c.textContent).toContain(said(key, language));
      expect(unnamed(c)).toEqual([]);
      if (language === 'hi') expect(englishIn(c)).toEqual([]);
      await screen?.unmount();
    }
    screen = undefined;
  });

  it.each([
    ['link_expired', 410],
    ['link_revoked', 410],
    ['closed', 410],
  ] as const)(
    'on a link that is over (%s) a code that does not work is only that (W2-7)',
    async (code, status) => {
      otpVerify.mockResolvedValue(no(code, status));
      const c = await logIn();
      expect(alert(c)).toContain('That code did not work. Check it, or ask for a new one.');
      const field = c.querySelector('input');
      expect(field?.getAttribute('aria-invalid')).toBe('true');
      expect(describedBy(c, field)).toContain('That code did not work.');
      await screen?.speak('hi');
      expect(alert(c)).toContain(said('status.didNotWork', 'hi'));
      expect(englishIn(c)).toEqual([]);
    },
  );

  it.each([
    ['otp_wrong', 401, 'That code is not right'],
    ['token_expired', 401, 'That code has expired'],
    ['network', 0, 'We could not reach the test service'],
    ['unavailable', 503, 'We could not reach the test service'],
  ] as const)('another refusal of a code (%s) keeps the form', async (code, status, words) => {
    otpVerify.mockResolvedValue(no(code, status));
    const c = await logIn();
    expect(alert(c)).toContain(words);
    expect(c.querySelector('input')).not.toBeNull();
  });

  it('a lobby login fits nothing here', async () => {
    otpVerify.mockResolvedValue({
      ok: true,
      value: { lobbyToken: 'a.b.c', expiresAt: '2026-10-19T11:00:00.000Z', next: 'age' },
    });
    const c = await logIn();
    expect(alert(c)).toContain('Please try again');
    expect(portalStatus).not.toHaveBeenCalled();
  });

  it('two submits at once check one code', async () => {
    otpVerify.mockReturnValue(deferred<never>().promise);
    const c = await open();
    await send(c);
    await typeInto(c.querySelector('input') as HTMLInputElement, '123456');
    const form = c.querySelector('form') as HTMLFormElement;
    await act(async () => {
      for (let k = 0; k < 2; k += 1)
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(otpVerify).toHaveBeenCalledTimes(1);
  });
});

describe('a link without a status', () => {
  /** What would tell somebody why (W0-27). */
  const WHY = /consent|agree|expired|revoked|not found|invalid|age|18|code did not|सहमति|उम्र/i;
  const refusals = [
    ['step_required', 403],
    ['link_expired', 410],
    ['link_revoked', 410],
    ['closed', 410],
    ['invalid_link', 404],
  ] as const;

  it.each(refusals)(
    'asking for a code (%s) gets the same kind words as every other',
    async (code, status) => {
      otpRequest.mockResolvedValue(no(code, status));
      const c = await open();
      await send(c);
      expect(c.querySelector('section')?.textContent).toBe(
        `${said('status.title')}${said('status.nothing')}${commonCopy['common.back'].en}`,
      );
      expect(said('status.nothing')).not.toMatch(WHY);
      expect(said('status.nothing', 'hi')).not.toMatch(WHY);
      expect(document.activeElement).toBe(c.querySelector('h1'));
      await screen?.speak('hi');
      expect(englishIn(c)).toEqual([]);
      await click(c.querySelector('button') as HTMLElement);
      expect(onBack).toHaveBeenCalledTimes(1);
      expect(onWithdrawal.mock.calls.flat().filter((s) => s !== null)).toEqual([]);
    },
  );

  it('so do the check of a code and the status itself', async () => {
    otpVerify.mockResolvedValue(no('step_required', 403));
    expect((await logIn()).textContent).toContain(said('status.nothing'));
    await screen?.unmount();
    otpVerify.mockResolvedValue({
      ok: true,
      value: { portalToken: PORTAL_TOKEN, expiresAt: '2026-10-19T11:00:00.000Z' },
    });
    portalStatus.mockResolvedValue(no('step_required', 403));
    expect((await logIn()).textContent).toContain(said('status.nothing'));
  });

  it('without a way back there is no button', async () => {
    otpRequest.mockResolvedValue(no('step_required', 403));
    const c = await open({ onBack: null });
    await send(c);
    expect(c.querySelector('button')).toBeNull();
  });

  it('under 18 is the blocked screen, wherever it is said (E21, rule 9)', async () => {
    const minor = no('not_eligible', 403);
    otpRequest.mockResolvedValueOnce(minor);
    await send(await open());
    expect(onBlocked).toHaveBeenCalledTimes(1);
    await screen?.unmount();
    otpVerify.mockResolvedValueOnce(minor);
    await logIn();
    expect(onBlocked).toHaveBeenCalledTimes(2);
    await screen?.unmount();
    portalStatus.mockResolvedValueOnce(minor);
    await logIn();
    expect(onBlocked).toHaveBeenCalledTimes(3);
    expect(onWithdrawal.mock.calls.flat().filter((s) => s !== null)).toEqual([]);
  });
});

describe('when the status does not come', () => {
  it('it can be asked for again with the same login, and nothing is said about a withdrawal', async () => {
    portalStatus.mockResolvedValueOnce(no('unavailable', 503));
    const c = await logIn();
    expect(alert(c)).toContain('We could not reach the test service');
    expect(c.textContent).not.toMatch(/withdr/i);
    expect(onWithdrawal.mock.calls.flat().filter((s) => s !== null)).toEqual([]);
    // The button goes while the page asks again: the focus does not fall out of the page with it, whatever the answer.
    portalStatus.mockResolvedValueOnce(no('unavailable', 503));
    await click(buttonByText(c, 'Try again') as HTMLElement);
    await settle();
    expect(alert(c)).toContain('We could not reach the test service');
    expect(document.activeElement).toBe(c.querySelector('h1'));
    await click(buttonByText(c, 'Try again') as HTMLElement);
    await settle();
    expect(document.activeElement).toBe(c.querySelector('h1'));
    expect(alert(c)).toBe('');
    expect(c.textContent).toContain(TITLE);
    expect(portalStatus.mock.calls).toEqual([[PORTAL_TOKEN], [PORTAL_TOKEN], [PORTAL_TOKEN]]);
    expect(otpRequest).toHaveBeenCalledTimes(1);
  });

  it.each(['token_expired', 'token_invalid', 'superseded'] as const)(
    'a login that is over (%s) asks for a new code and takes the way to withdraw back',
    async (code) => {
      portalStatus.mockResolvedValueOnce(no(code, 401));
      const c = await logIn();
      expect(alert(c)).toContain(said('status.loginOver'));
      expect(onWithdrawal).toHaveBeenLastCalledWith(null);
      expect(buttonByText(c, lobbyCopy['otp.send'].en)).toBeDefined();
      await send(c);
      await enter(c);
      expect(c.textContent).toContain(TITLE);
    },
  );

  it('an answer that comes after the page was left does nothing', async () => {
    const held = deferred<ApiResult<PortalStatusRes>>();
    portalStatus.mockReturnValue(held.promise);
    await logIn({ withdraw: true });
    await screen?.unmount();
    screen = undefined;
    held.resolve({ ok: true, value: statusRes() });
    await settle();
    expect(onSupport).not.toHaveBeenCalled();
    expect(onFacts).not.toHaveBeenCalled();
    expect(onWithdraw).not.toHaveBeenCalled();
    expect(onWithdrawal.mock.calls.flat().filter((s) => s !== null)).toEqual([]);
  });

  it('so does a late answer to the request or the check of a code', async () => {
    const minor = no('not_eligible', 403);
    const leave = async () => {
      await screen?.unmount();
      screen = undefined;
    };
    const sending = deferred<Awaited<ReturnType<Api['otpRequest']>>>();
    otpRequest.mockReturnValueOnce(sending.promise);
    await send(await open());
    await leave();
    sending.resolve(minor);
    await settle();
    for (const answer of [
      minor,
      { ok: true, value: { portalToken: PORTAL_TOKEN, expiresAt: '2026-10-19T11:00:00.000Z' } },
    ] as const) {
      const checking = deferred<Awaited<ReturnType<Api['otpVerify']>>>();
      otpVerify.mockReturnValueOnce(checking.promise);
      await logIn();
      await leave();
      checking.resolve(answer);
      await settle();
    }
    expect(otpVerify).toHaveBeenCalledTimes(2);
    expect(onBlocked).not.toHaveBeenCalled();
    expect(portalStatus).not.toHaveBeenCalled(); // nobody is there to read it
  });
});

describe('the facts', () => {
  const PROGRESS = ['not_started', 'in_progress', 'submitted', 'on_hold', 'closed'] as const;
  const FULL: Partial<PortalStatusRes> = {
    extraTime: {
      status: 'approved',
      requestedPct: 50,
      grantedPct: 50,
      decisionDueAt: null,
    },
    media: {
      startPhoto: true,
      voiceAnswers: [
        { number: 1, attempt: 1, durationMs: 3_400, complete: false },
        { number: 1, attempt: 2, durationMs: 90_000, complete: true },
        { number: 2, attempt: 1, durationMs: 60_000, complete: true },
      ],
    },
  };

  it.each(['en', 'hi'] as const)(
    'stand in a list of terms, in %s, with no word of a result',
    async (language) => {
      for (const progress of PROGRESS) {
        const c = await facts({ ...FULL, progress }, language);
        expect(c.textContent).toContain(said(`status.progress.${progress}`, language));
        expect(c.textContent).not.toMatch(OUTCOME);
        const terms = [...c.querySelectorAll('dl dt')].map((dt) => dt.textContent);
        expect(new Set(terms).size).toBe(terms.length);
        expect(c.querySelectorAll('dl dd').length).toBeGreaterThanOrEqual(terms.length);
        expect(unnamed(c)).toEqual([]);
        expect(document.activeElement).toBe(c.querySelector('h1'));
        if (language === 'hi') expect(englishIn(c, TITLE)).toEqual([]);
        await screen?.unmount();
      }
      screen = undefined;
    },
  );

  it('are the time in India, the reference, the day of the report, the language and what is stored', async () => {
    const c = await facts(FULL);
    const text = plain(c);
    expect(text).toContain('Saved at 4:00 pm IST on 19 October 2026');
    expect(text).toContain('TR-ABCD2345');
    expect(text).toContain('Your report will be ready by 26 October 2026.');
    expect(text).toContain('50 % extra time is added to your test.');
    expect([...c.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Your start photo',
      'Spoken answer 1: 3 seconds, a part is missing',
      'Spoken answer 1, recorded again: 1 minute 30 seconds, complete',
      'Spoken answer 2: 1 minute, complete',
    ]);
    await screen?.speak('hi');
    expect(plain(c)).toContain('19 अक्टूबर 2026 को शाम 4:00 बजे IST सहेजा गया');
    expect(plain(c)).toContain('बोला हुआ उत्तर 1, दोबारा रिकॉर्ड किया हुआ: 1 मिनट 30 सेकंड, पूरा');
  });

  it.each(['en', 'hi'] as const)(
    'no list yet: on hold nothing is said of an end, in %s',
    async (language) => {
      const c = await facts({ progress: 'on_hold', submittedAt: null, media: null }, language);
      expect(c.textContent).toContain(said('status.stored.onHold', language));
      expect(c.textContent).not.toContain(said('status.stored.later', language));
      if (language === 'hi') expect(englishIn(c, TITLE)).toEqual([]);
      await screen?.unmount();
      const other = await facts({ progress: 'submitted', media: null }, language);
      expect(other.textContent).toContain(said('status.stored.later', language));
    },
  );

  it('the consent keeps the language it was given in (E22)', async () => {
    const c = await facts({ consentLanguage: 'hi' });
    const own = c.querySelector('[lang="hi"]');
    expect(own?.textContent).toBe('हिन्दी');
    await screen?.unmount();
    expect(
      (await facts({ consentLanguage: 'en' }, 'hi')).querySelector('[lang="en"]')?.textContent,
    ).toBe('English');
  });

  it.each(['en', 'hi'] as const)(
    'what is stored is not known yet: one sentence, and never that there is nothing, in %s',
    async (language) => {
      const c = await facts({ progress: 'submitted', media: null }, language);
      expect(c.textContent).toContain(said('status.stored.later', language));
      expect(c.textContent).not.toContain(said('status.photo.no', language));
      expect(c.textContent).not.toContain(said('status.voice.no', language));
      expect(c.querySelectorAll('li')).toHaveLength(0);
    },
  );

  it('nothing is promised or shown that is not there', async () => {
    const c = await facts({
      progress: 'on_hold',
      submittedAt: null,
      receiptRef: null,
      reportDueAt: null,
      media: { startPhoto: false, voiceAnswers: [] },
    });
    expect(c.textContent).not.toMatch(/report|TR-|Saved at/);
    expect(c.textContent).not.toContain(said('status.fact.extra'));
    expect([...c.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'No start photo',
      'No spoken answer',
    ]);
  });

  it.each([
    [{ status: 'pending', grantedPct: null }, 'The employer has not answered yet.'],
    [{ status: 'denied', grantedPct: 10 }, '10 % extra time is added to your test.'],
    [{ status: 'expired', grantedPct: 0 }, 'No extra time is added to your test.'],
  ] as const)('extra time: %o', async (over, words) => {
    const c = await facts({
      extraTime: { requestedPct: 50, decisionDueAt: null, ...over },
    });
    expect(c.textContent).toContain(words);
    // Only what holds for the test, never that somebody said no.
    expect(c.textContent).not.toMatch(/denied|refus|expired|said no/i);
  });
});

describe('the withdrawal', () => {
  const sender = () =>
    onWithdrawal.mock.calls.at(-1)?.[0] as (() => Promise<ApiResult<WithdrawRes>>) | null;

  it('is offered after the login while none stands: the app gets the way to send it, and nothing is sent', async () => {
    const c = await logIn();
    expect(sender()).toBeTypeOf('function');
    expect(onWithdraw).not.toHaveBeenCalled();
    expect(portalWithdraw).not.toHaveBeenCalled();
    await click(withdrawButton(c) as HTMLElement);
    expect(onWithdraw).toHaveBeenCalledTimes(1);
    expect(portalWithdraw).not.toHaveBeenCalled();
    await sender()?.();
    expect(portalWithdraw.mock.calls).toEqual([[PORTAL_TOKEN]]);
  });

  // D6-SEC-3: the way to send holds the portal token, which is for this page only (M2 R5-19).
  it('the way to send it goes with the page, and not before', async () => {
    await logIn();
    await screen?.speak('hi');
    expect(sender()).toBeTypeOf('function');
    await screen?.unmount();
    screen = undefined;
    expect(sender()).toBeNull();
  });

  it('is not offered a second time where only the progress says that it was made', async () => {
    portalStatus.mockResolvedValue({
      ok: true,
      value: statusRes({ progress: 'withdrawn', withdrawal: null }),
    });
    const c = await logIn({ withdraw: true });
    expect(c.textContent).toContain(said('status.progress.withdrawn'));
    expect(withdrawButton(c)).toBeUndefined();
    expect(sender()).toBeNull();
    expect(onWithdraw).not.toHaveBeenCalled();
  });

  it('a candidate who came to withdraw gets the dialog as soon as it can be sent, once', async () => {
    const order: string[] = [];
    onWithdrawal.mockImplementation((send) => void order.push(send === null ? 'none' : 'way'));
    onWithdraw.mockImplementation(() => void order.push('dialog'));
    await logIn({ withdraw: true });
    expect(order).toEqual(['way', 'dialog']);
    await screen?.speak('hi');
    expect(order).toEqual(['way', 'dialog']);
  });

  it.each([
    ['withdrawn', 'recorded'], // only the edge knows of it yet
    ['submitted', 'recorded'], // api does
    ['closed', 'processing'],
    ['withdrawn', 'done'],
  ] as const)(
    'that stands is told first, whatever `progress` says: %s, %s (W2-15)',
    async (progress, status) => {
      for (const language of ['en', 'hi'] as const) {
        onWithdrawal.mockReset();
        onWithdraw.mockReset();
        portalStatus.mockResolvedValue({
          ok: true,
          value: statusRes({
            progress,
            reportDueAt: '2026-10-26T10:30:00.000Z', // never beside a withdrawal (W2-6)
            extraTime: {
              status: 'pending',
              requestedPct: 50,
              grantedPct: null,
              decisionDueAt: null,
            },
            withdrawal: { status, requestedAt: WITHDREW_AT },
          }),
        });
        const c = await logIn({ withdraw: true }, language);
        const text = plain(c);
        expect(text).toContain(said('status.progress.withdrawn', language));
        expect(text).toContain(said(`status.withdrawal.${status}`, language));
        expect(text).toContain(
          language === 'en' ? '20 Oct 2026, 10:00 am IST' : '20 अक्टूबर 2026, सुबह 10:00 बजे IST',
        );
        if (progress !== 'withdrawn')
          expect(text).not.toContain(said(`status.progress.${progress}`, language));
        expect(text).not.toContain(said('status.fact.report', language));
        expect(text).not.toContain(said('status.fact.extra', language)); // nobody answers it any more
        expect(buttonByText(c, helpCopy['withdraw.open'][language])).toBeUndefined();
        expect(sender()).toBeNull();
        expect(onWithdraw).not.toHaveBeenCalled();
        if (language === 'hi') expect(englishIn(c, TITLE)).toEqual([]);
        await screen?.unmount();
      }
      screen = undefined;
    },
  );
});

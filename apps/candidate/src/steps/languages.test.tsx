// @vitest-environment happy-dom
// The first screens in both languages (specs/m3b-candidate-experience.md B-5, B-32, B-33): what a link opens to, the errors and the
// one-time code. No English word is left in Hindi, a change of language changes everything that is on the screen, errors are
// linked to the field, and a double submit checks one code. What the steps do is in the tests of the flow.
import { act, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiFailure, CandidateApi } from '../api';
import { buttonByText, click, deferred, typeInto } from '../dom.test-helpers';
import { LINK_TOKEN } from '../fixtures.test-helpers';
import type { ErrorWhy, UnavailableWhy } from '../flow';
import { scheduled } from '../schedule/fixtures.test-helpers';
import { ErrorStep, ResolvingStep, UnavailableStep } from './Message';
import { OtpStep } from './OtpStep';
import {
  describedBy,
  englishIn,
  OUTCOME,
  show,
  unnamed,
  type Screen,
} from './screens.test-helpers';

const TITLE = 'Synthetic aptitude test';
const no = () => undefined;
const WHY: UnavailableWhy[] = ['no_link', 'invalid', 'expired', 'revoked', 'closed', 'config'];
const ERRORS: ErrorWhy[] = ['superseded', 'invalid', 'network', 'step', 'generic', 'rate_limited'];

const SCREENS: [string, ReactElement][] = [
  ['resolving', <ResolvingStep key="a" />],
  ['restoring', <ResolvingStep key="b" restoring />],
  ...WHY.map((why): [string, ReactElement] => [
    why,
    <UnavailableStep key={why} why={why} onStatus={no} />,
  ]),
  ...ERRORS.map((why): [string, ReactElement] => [
    why,
    <ErrorStep key={why} why={why} onRetry={no} waitSeconds={1} />,
  ]),
];

let screen: Screen | undefined;
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
});

describe('the screens that only say something', () => {
  it.each(SCREENS)(
    '%s: each language has its own words, and no more than those',
    async (_name, node) => {
      screen = await show(node);
      const c = screen.container;
      const english = c.textContent;
      expect(english).not.toMatch(OUTCOME);
      expect(unnamed(c)).toEqual([]);
      expect(document.activeElement).toBe(c.querySelector('h1'));
      await screen.speak('hi');
      expect(englishIn(c)).toEqual([]);
      expect(c.textContent).not.toMatch(OUTCOME);
      await screen.speak('en');
      expect(c.textContent).toBe(english);
    },
  );
});

describe('the one-time code', () => {
  const failure = (code: ApiFailure['code'], status: number, wait?: number): ApiFailure => ({
    ok: false,
    code,
    status,
    ...(wait === undefined ? {} : { retryAfterSeconds: wait }),
  });
  const sent = async () => ({
    ok: true,
    value: { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' },
  });
  const open = async (over: object = {}) => {
    const api = { otpRequest: vi.fn(sent), otpVerify: vi.fn(), ...over };
    screen = await show(
      <OtpStep
        api={api as unknown as CandidateApi}
        linkToken={LINK_TOKEN}
        title={TITLE}
        durationMinutes={30}
        schedule={scheduled('lobby_open')}
        onVerified={no}
        onBlocked={no}
        onUnavailable={no}
        onWithdrawn={no}
        onManage={no}
        onPractice={no}
      />,
      'hi',
    );
    return screen.container;
  };
  const send = (c: Element) => click(c.querySelector('button') as HTMLElement);
  const field = (c: Element) => c.querySelector('input') as HTMLInputElement;
  const alert = (c: Element) => c.querySelector('[role="alert"]')?.textContent ?? '';

  it('is asked for and entered without an English word on a Hindi page', async () => {
    const c = await open();
    expect(englishIn(c, TITLE)).toEqual([]);
    expect(c.textContent).toContain('सुबह 10:00 बजे IST');
    expect(c.textContent).toContain('इसमें 30 मिनट का समय लगता है।'); // also right for one minute
    await send(c);
    expect(c.querySelector('[role="status"]')?.textContent).toContain('10 मिनट');
    expect(englishIn(c, TITLE)).toEqual([]);
    expect(unnamed(c)).toEqual([]);
    expect(field(c).autocomplete).toBe('one-time-code');
  });

  it.each([
    [failure('otp_wrong', 401), 'यह कोड सही नहीं है', true],
    [failure('token_expired', 401), 'इस कोड की अवधि समाप्त हो गई है', false],
    [failure('otp_locked', 429, 240), 'लगभग 4 मिनट बाद', false],
    [failure('otp_locked', 429), 'कृपया रुकें', false],
    [failure('resend_too_soon', 429, 1), '1 सेकंड रुकें', false],
    [failure('rate_limited', 429, 7), '7 सेकंड रुकें', false],
    [failure('network', 0), 'टेस्ट सेवा तक नहीं पहुँच सके', false],
    [failure('bad_request', 400), 'कृपया फिर से कोशिश करें', false],
  ])('a refusal is worded in the language of the page: %o', async (answer, words, aboutCode) => {
    const c = await open({ otpVerify: async () => answer });
    await send(c);
    await typeInto(field(c), '123456');
    await send(c);
    expect(alert(c)).toContain(words);
    expect(englishIn(c, TITLE)).toEqual([]);
    // Only what is wrong with the code is said about the field.
    expect(field(c).getAttribute('aria-invalid')).toBe(String(aboutCode));
    expect(describedBy(c, field(c)).includes(words)).toBe(aboutCode);
    await screen?.speak('en');
    expect(alert(c)).not.toMatch(/[\u0900-\u097F]/);
  });

  it('two submits at once check one code', async () => {
    const otpVerify = vi.fn(() => deferred<never>().promise);
    const c = await open({ otpVerify });
    await send(c);
    await typeInto(field(c), '123456');
    const form = c.querySelector('form') as HTMLFormElement;
    await act(async () => {
      for (let k = 0; k < 2; k += 1)
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(otpVerify).toHaveBeenCalledTimes(1);
    expect(buttonByText(c, 'आगे बढ़ें')?.disabled).toBe(true);
  });
});

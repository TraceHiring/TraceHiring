// @vitest-environment happy-dom
// The one-time code of the lobby (specs/m3b-candidate-experience.md B-2, B-33; M2 R5-19): where the focus is, what the field takes,
// what counts as a code, and that nothing leads away while one is asked for or checked. The words are in languages.test.tsx.
import type { OtpVerifyRes } from '@trace/shared/contracts/candidate';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CandidateApi } from '../api';
import { buttonByText, deferred, typeInto } from '../dom.test-helpers';
import { LINK_TOKEN, LOBBY_TOKEN } from '../fixtures.test-helpers';
import { commonCopy } from '../i18n/common';
import { lobbyCopy } from '../lobby/copy';
import { PORTAL_TOKEN } from '../schedule/fixtures.test-helpers';
import { OtpStep } from './OtpStep';
import { focusFixup, pressFocused, show, type Screen } from './screens.test-helpers';

const said = (key: keyof typeof lobbyCopy) => lobbyCopy[key].en;
const EXPIRES_AT = '2026-10-19T11:00:00.000Z';
const LOGIN: OtpVerifyRes = { lobbyToken: LOBBY_TOKEN, expiresAt: EXPIRES_AT, next: 'age' };
type Sent = Awaited<ReturnType<CandidateApi['otpRequest']>>;
type Checked = Awaited<ReturnType<CandidateApi['otpVerify']>>;
const SENT: Sent = {
  ok: true,
  value: { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' },
};
const NO_ANSWER = { ok: false, code: 'network', status: 0 } as const;

let screen: Screen | undefined;
const otpRequest = vi.fn<CandidateApi['otpRequest']>();
const otpVerify = vi.fn<CandidateApi['otpVerify']>();
const onVerified = vi.fn();
const onPractice = vi.fn();
const no = () => undefined;

const open = async () => {
  screen = await show(
    <OtpStep
      api={{ otpRequest, otpVerify } as unknown as CandidateApi}
      linkToken={LINK_TOKEN}
      title={undefined}
      durationMinutes={undefined}
      onVerified={onVerified}
      onBlocked={no}
      onUnavailable={no}
      onWithdrawn={no}
      onPractice={onPractice}
    />,
  );
  return screen.container;
};
const field = (c: Element) => c.querySelector('input') as HTMLInputElement;
const button = (c: Element, label: string) => buttonByText(c, label) as HTMLButtonElement;
const enter = async (c: Element, code: string) => {
  await typeInto(field(c), code);
  await pressFocused(button(c, commonCopy['common.continue'].en));
};
const practiceIn = (c: Element) => buttonByText(c, said('practice.entry'));
const alert = (c: Element) => c.querySelector('[role="alert"]')?.textContent ?? '';

beforeEach(() => {
  otpRequest.mockReset().mockResolvedValue(SENT);
  otpVerify.mockReset().mockResolvedValue({ ok: true, value: LOGIN });
  onVerified.mockReset();
  onPractice.mockReset();
});
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
});

describe('the focus (D6-SPEC-6)', () => {
  it('goes to the code field once a code was sent: the button that had it is gone', async () => {
    const c = await open();
    await pressFocused(button(c, said('otp.send')));
    expect(document.activeElement).toBe(field(c));
  });

  it('comes back to the button when no code was sent, and when a code was refused', async () => {
    const sending = deferred<Sent>();
    otpRequest.mockReturnValueOnce(sending.promise);
    const c = await open();
    await pressFocused(button(c, said('otp.send')));
    focusFixup();
    expect(document.activeElement).toBe(document.body);
    await act(async () => sending.resolve(NO_ANSWER));
    expect(document.activeElement).toBe(button(c, said('otp.send')));

    await pressFocused(button(c, said('otp.send')));
    const checking = deferred<Checked>();
    otpVerify.mockReturnValueOnce(checking.promise);
    await enter(c, '123456');
    focusFixup();
    await act(async () => checking.resolve({ ok: false, code: 'otp_wrong', status: 401 }));
    expect(document.activeElement).toBe(button(c, commonCopy['common.continue'].en));
  });

  it('stays where the candidate has put it meanwhile', async () => {
    const sending = deferred<Sent>();
    otpRequest.mockReturnValueOnce(sending.promise);
    const c = await open();
    await pressFocused(button(c, said('otp.send')));
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    elsewhere.focus();
    await act(async () => sending.resolve(NO_ANSWER));
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });
});

describe('the code', () => {
  it('is digits and nothing else, and six of them: a shorter one is not sent', async () => {
    const c = await open();
    await pressFocused(button(c, said('otp.send')));
    await enter(c, ' 12-3a45');
    expect(field(c).value).toBe('12345');
    expect(otpVerify).not.toHaveBeenCalled();
    expect(alert(c)).toContain(said('otp.needSixDigits'));
    expect(field(c).getAttribute('aria-invalid')).toBe('true');
    await enter(c, '12 34 56');
    expect(otpVerify.mock.calls).toEqual([[LINK_TOKEN, '123456']]);
    expect(onVerified).toHaveBeenCalledWith(LOGIN);
  });

  it('that gives a portal login fits nothing here (M2 R5-19)', async () => {
    otpVerify.mockResolvedValue({
      ok: true,
      value: { portalToken: PORTAL_TOKEN, expiresAt: EXPIRES_AT },
    });
    const c = await open();
    await pressFocused(button(c, said('otp.send')));
    await enter(c, '123456');
    expect(onVerified).not.toHaveBeenCalled();
    expect(alert(c)).toContain('Please try again');
    expect(c.innerHTML).not.toContain(PORTAL_TOKEN);
  });
});

describe('the practice test (D6-SPEC-8)', () => {
  it('is out of reach while a code is asked for, so that its answer finds this screen', async () => {
    const sending = deferred<Sent>();
    otpRequest.mockReturnValueOnce(sending.promise);
    const c = await open();
    const practice = () => practiceIn(c) as HTMLButtonElement;
    expect(practice().disabled).toBe(false);
    await pressFocused(button(c, said('otp.send')));
    expect(practice().disabled).toBe(true);
    await act(async () => sending.resolve(NO_ANSWER));
    expect(practice().disabled).toBe(false);
    await pressFocused(practice());
    expect(onPractice).toHaveBeenCalledTimes(1);
  });

  it('is not offered beside the code field, which it would empty', async () => {
    const c = await open();
    await pressFocused(button(c, said('otp.send')));
    expect(practiceIn(c)).toBeUndefined();
    otpVerify.mockReturnValue(deferred<Checked>().promise);
    await enter(c, '123456');
    expect(practiceIn(c)).toBeUndefined();
  });
});

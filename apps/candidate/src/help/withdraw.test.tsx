// @vitest-environment happy-dom
// AT-M3b-05 (B-27, E17, W3-SEC-1): the withdrawal dialog. Cancel has the focus, "Withdraw" is off until the box is ticked, the focus
// stays inside, and Escape is Cancel. Only the click on "Withdraw" sends, and after it only the tries that this click started,
// which end with the dialog. Every answer has its own words: never that it did not work, nor that it is kept, when nobody knows.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buttonByText, click, deferred } from '../dom.test-helpers';
import { commonCopy } from '../i18n/common';
import type { Language } from '../i18n/define';
import { englishIn, OUTCOME, show, unnamed, type Screen } from '../steps/screens.test-helpers';
import type { WithdrawOutcome } from '../withdraw';
import { helpCopy } from './copy';
import WithdrawDialog from './WithdrawDialog';

const said = (key: keyof typeof helpCopy, language: Language = 'en') => helpCopy[key][language];
/** What no answer may claim (W3-SEC-1). */
const CLAIM =
  /did not work|failed|is kept|is recorded and|try again later|सुरक्षित रख|काम नहीं किया/i;

let screen: Screen | undefined;
let opener: HTMLButtonElement;
const send = vi.fn<() => Promise<WithdrawOutcome>>();
const onClose = vi.fn();
const onNewCode = vi.fn();

const open = async (language: Language = 'en', withLink = true) => {
  opener.focus();
  screen = await show(
    <WithdrawDialog send={send} onClose={onClose} onNewCode={withLink ? onNewCode : null} />,
    language,
  );
  return screen.container.querySelector('dialog') as HTMLDialogElement;
};
const close = async () => {
  await screen?.unmount();
  screen = undefined;
};
const box = (d: Element) => d.querySelector('input') as HTMLInputElement;
const button = (d: Element, key: keyof typeof helpCopy, language: Language = 'en') =>
  buttonByText(d, said(key, language)) as HTMLButtonElement;
/** Ticks the box and withdraws. */
const withdraw = async (d: Element, language: Language = 'en') => {
  await click(box(d));
  await click(button(d, 'withdraw.confirm', language));
};
const press = (key: string, shiftKey = false) =>
  act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }),
    );
  });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  opener = document.createElement('button');
  document.body.append(opener);
  for (const fn of [send, onClose, onNewCode]) fn.mockReset();
  send.mockResolvedValue({ kind: 'done' });
});
afterEach(async () => {
  await close();
  opener.remove();
  vi.useRealTimers();
});

describe.each(['en', 'hi'] as const)('the dialog in %s', (language) => {
  it('is a modal with a name, says what a withdrawal does, and has the focus on Cancel', async () => {
    // Only `showModal` puts the page behind it out of reach.
    const modal = vi.spyOn(HTMLDialogElement.prototype, 'showModal');
    const d = await open(language);
    expect(modal).toHaveBeenCalledTimes(1);
    modal.mockRestore();
    expect(d.open).toBe(true);
    const title = d.querySelector(`#${CSS.escape(d.getAttribute('aria-labelledby') ?? '')}`);
    expect(title?.textContent).toBe(said('withdraw.title', language));
    for (const key of ['withdraw.ends', 'withdraw.stops', 'withdraw.deleted'] as const)
      expect(d.textContent).toContain(said(key, language));
    expect(document.activeElement).toBe(button(d, 'withdraw.cancel', language));
    expect(d.textContent).not.toMatch(OUTCOME);
    expect(unnamed(d)).toEqual([]);
    if (language === 'hi') expect(englishIn(d)).toEqual([]);
  });

  // It opens in the lobby, in the test and after it, and the notice promises the 30 days (F-M3b-4).
  it('says what holds before, in and after the test, and until when everything is deleted', async () => {
    const [ends, deleted] = {
      en: [
        'If your test is still open, it ends now. You cannot come back to it.',
        'Your answers and recordings are deleted within 30 days.',
      ],
      hi: [
        'अगर आपका टेस्ट अभी खुला है, तो वह अभी समाप्त हो जाएगा। आप उसमें वापस नहीं आ सकते।',
        'आपके उत्तर और रिकॉर्डिंग 30 दिनों के भीतर हटा दी जाती हैं।',
      ],
    }[language];
    const lines = [...(await open(language)).querySelectorAll('li')].map((li) => li.textContent);
    expect(lines).toEqual([ends, said('withdraw.stops', language), deleted]);
  });

  // D6-SPEC-7, D6-SEC-2: a click that is on its way cannot be called back, and nobody may think that closing does it.
  it('while the first request is on its way it says that closing stops nothing, and where to look', async () => {
    send.mockReturnValue(deferred<never>().promise);
    const d = await open(language);
    await withdraw(d, language);
    expect(d.querySelector('[role="status"]')?.textContent).toBe(
      said('withdraw.sending', language),
    );
    expect(d.textContent).toContain(
      {
        en: 'Your request is already on its way, and closing this window does not stop it. To see whether your withdrawal is recorded, open your invitation link again.',
        hi: 'आपका अनुरोध भेजा जा चुका है, और यह विंडो बंद करने से वह नहीं रुकता। सहमति की वापसी दर्ज हुई है या नहीं, यह देखने के लिए अपना आमंत्रण लिंक फिर से खोलें।',
      }[language],
    );
    expect(d.textContent).not.toMatch(CLAIM);
    if (language === 'hi') expect(englishIn(d)).toEqual([]);
    expect(buttonByText(d, commonCopy['common.close'][language])).toBeDefined();
  });

  it.each([
    [{ kind: 'unconfirmed' }, 'withdraw.unconfirmed'],
    [{ kind: 'running' }, 'withdraw.running'],
    [{ kind: 'newCode' }, 'withdraw.newCode'],
  ] as const)('%o has its own words', async (outcome, key) => {
    send.mockResolvedValue(outcome);
    const d = await open(language);
    await withdraw(d, language);
    expect(d.querySelector('[role="status"]')?.textContent).toBe(said(key, language));
    expect(d.textContent).not.toMatch(CLAIM);
    expect(d.textContent).not.toMatch(OUTCOME);
    expect(unnamed(d)).toEqual([]);
    if (language === 'hi') expect(englishIn(d)).toEqual([]);
    // The focus did not fall out of the dialog with the button that was pressed.
    expect(d.contains(document.activeElement)).toBe(true);
  });
});

describe('sending', () => {
  it('takes the tick and the click: "Withdraw" is off without the tick', async () => {
    const d = await open();
    expect(box(d).checked).toBe(false);
    expect(button(d, 'withdraw.confirm').disabled).toBe(true);
    await click(button(d, 'withdraw.confirm'));
    expect(send).not.toHaveBeenCalled();
    await click(box(d));
    expect(button(d, 'withdraw.confirm').disabled).toBe(false);
    expect(send).not.toHaveBeenCalled();
    await click(box(d));
    expect(button(d, 'withdraw.confirm').disabled).toBe(true);
    await withdraw(d);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('happens on nothing else: opening, time, Enter elsewhere, a hidden page, Escape, Cancel, unmounting', async () => {
    const d = await open();
    await click(box(d));
    for (const type of ['visibilitychange', 'pagehide', 'beforeunload', 'unload', 'freeze', 'blur'])
      await act(async () => {
        window.dispatchEvent(new Event(type));
        document.dispatchEvent(new Event(type));
      });
    await pass(120_000);
    await press('Enter');
    await press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    await click(button(d, 'withdraw.cancel'));
    expect(onClose).toHaveBeenCalledTimes(2);
    await act(async () => void d.dispatchEvent(new Event('cancel', { cancelable: true })));
    expect(onClose).toHaveBeenCalledTimes(3);
    await close();
    await pass(120_000);
    expect(send).not.toHaveBeenCalled();
  });

  it('a second click sends nothing more, while it is on its way and after it is done', async () => {
    const held = deferred<WithdrawOutcome>();
    send.mockReturnValue(held.promise);
    const d = await open();
    await click(box(d));
    const confirm = button(d, 'withdraw.confirm');
    await act(async () => {
      confirm.click();
      confirm.click();
    });
    expect(d.querySelector('[role="status"]')?.textContent).toBe(said('withdraw.sending'));
    expect(button(d, 'withdraw.confirm')).toBeUndefined();
    await act(async () => held.resolve({ kind: 'done' }));
    await pass(120_000);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('a withdrawal that nobody can confirm yet (E17)', () => {
  const unconfirmed = async () => {
    send.mockResolvedValue({ kind: 'unconfirmed' });
    const d = await open();
    await withdraw(d);
    expect(send).toHaveBeenCalledTimes(1);
    return d;
  };

  it('is asked again while the dialog is open, less and less often, until it is answered', async () => {
    const d = await unconfirmed();
    expect(d.textContent).toContain(
      'We could not confirm it yet. Keep this page open, we are asking again.',
    );
    await pass(60_000);
    const soon = send.mock.calls.length;
    expect(soon).toBeGreaterThanOrEqual(4);
    await pass(60_000);
    expect(send.mock.calls.length - soon).toBe(2);
    send.mockResolvedValue({ kind: 'done' });
    await pass(30_000);
    const all = send.mock.calls.length;
    await pass(300_000);
    expect(send).toHaveBeenCalledTimes(all);
  });

  it('after 3, 6 and 12 seconds, then every 30', async () => {
    await unconfirmed();
    let sent = 1;
    for (const wait of [3_000, 6_000, 12_000, 30_000, 30_000]) {
      await pass(wait - 1);
      expect([wait, send.mock.calls.length]).toEqual([wait, sent]);
      await pass(1);
      sent += 1;
      expect([wait, send.mock.calls.length]).toEqual([wait, sent]);
    }
  });

  it('after a limit that names no time, in 10 seconds', async () => {
    await unconfirmed();
    send.mockResolvedValue({ kind: 'wait', seconds: undefined });
    await pass(3_000);
    expect(send).toHaveBeenCalledTimes(2);
    await pass(9_999);
    expect(send).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it.each(['Escape', 'the button', 'unmounting', 'the browser'])(
    'the tries end with the dialog: %s',
    async (how) => {
      const d = await unconfirmed();
      expect(d.textContent).toContain(said('withdraw.ifClosed'));
      if (how === 'Escape') await press('Escape');
      else if (how === 'the button') await click(buttonByText(d, 'Close') as HTMLElement);
      else if (how === 'the browser')
        await act(async () => d.close()); // "back" on a phone, a second time
      else await close();
      if (how !== 'unmounting') expect(onClose).toHaveBeenCalledTimes(1);
      await pass(300_000);
      expect(send).toHaveBeenCalledTimes(1);
    },
  );

  it('closed while a try is on its way: its answer starts no other', async () => {
    const held = deferred<WithdrawOutcome>();
    send.mockReturnValue(held.promise);
    const d = await open();
    await withdraw(d);
    await press('Escape');
    await act(async () => held.resolve({ kind: 'unconfirmed' }));
    await pass(300_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a limit in between is waited for, and the first request is still in doubt', async () => {
    const d = await unconfirmed();
    send.mockResolvedValue({ kind: 'wait', seconds: 40 });
    await pass(3_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(d.querySelector('[role="status"]')?.textContent).toBe(said('withdraw.unconfirmed'));
    await pass(39_000);
    expect(send).toHaveBeenCalledTimes(2);
    await pass(2_000);
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe('the other answers', () => {
  it('the test is running: nothing was withdrawn, and where to do it; no other try', async () => {
    send.mockResolvedValue({ kind: 'running' });
    const d = await open();
    await withdraw(d);
    expect(d.textContent).toContain(
      'Your test has started. Open the test and withdraw there: Help, at the top.',
    );
    expect(button(d, 'withdraw.confirm')).toBeUndefined();
    await pass(300_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ kind: 'wait', seconds: 5 }, 'Please wait 5 seconds and try again.'],
    [{ kind: 'again' }, 'Please try again.'],
  ] as const)('%o: only another click asks again', async (outcome, words) => {
    send.mockResolvedValueOnce(outcome);
    const d = await open();
    await withdraw(d);
    expect(d.querySelector('[role="alert"]')?.textContent).toContain(words);
    expect(document.activeElement).toBe(button(d, 'withdraw.cancel'));
    await screen?.speak('hi');
    expect(englishIn(d)).toEqual([]);
    await pass(300_000);
    expect(send).toHaveBeenCalledTimes(1);
    await click(button(d, 'withdraw.confirm', 'hi'));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('a login that is over: the way to a new code, or to the link', async () => {
    send.mockResolvedValue({ kind: 'newCode' });
    let d = await open();
    await withdraw(d);
    await click(buttonByText(d, 'Continue') as HTMLElement);
    expect(onNewCode).toHaveBeenCalledTimes(1);
    await close();
    d = await open('en', false);
    await withdraw(d);
    expect(d.textContent).toContain(said('withdraw.newCodeByLink'));
    expect(buttonByText(d, 'Continue')).toBeUndefined();
  });
});

describe('the focus', () => {
  it('stays inside, both ways round', async () => {
    const d = await open();
    await click(box(d));
    const [cancel, confirm] = [button(d, 'withdraw.cancel'), button(d, 'withdraw.confirm')];
    confirm.focus();
    await press('Tab');
    expect(document.activeElement).toBe(box(d));
    await press('Tab', true);
    expect(document.activeElement).toBe(confirm);
    // From outside, where a click on the page behind may have put it.
    opener.focus();
    await press('Tab');
    expect(document.activeElement).toBe(box(d));
    // In the middle the browser moves it.
    cancel.focus();
    await press('Tab');
    expect(document.activeElement).toBe(cancel);
  });

  it('goes back to what opened the dialog', async () => {
    await open();
    expect(document.activeElement).not.toBe(opener);
    await close();
    expect(document.activeElement).toBe(opener);
  });

  it('Escape is for the dialog alone: the help panel below it hears nothing', async () => {
    const below = vi.fn();
    document.addEventListener('keydown', below);
    await open();
    await press('Escape');
    opener.focus();
    await press('Escape');
    document.removeEventListener('keydown', below);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(below).not.toHaveBeenCalled();
  });
});

// @vitest-environment happy-dom
// AT-M3b-34 (Q44, B-8, B-16, B-37): a spoken question from the preparation to its outcome. The countdown runs from the edge's serve
// time, "I'm ready" starts early, zero starts by itself, and the microphone opens only then.
import { act, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buttonByText, click, mount, type Mounted } from '../dom.test-helpers';
import type { Language } from '../i18n/define';
import { LanguageContext } from '../i18n/language';
import { dropConsent, proofFromConsent, type ConsentProof } from '../media/consent';
import { voiceCopy } from './copy';
import { fakeMicrophone, FakeRecorder, type FakeMicrophone } from './fake-recorder.test-helpers';
import { createMemorySink } from './memory-sink';
import { countdown, elapsed, LEAD_IN_MS, prepEndsAt } from './prep';
import { startRecording } from './recorder';
import type { VoiceResult } from './sink';
import { VoiceItem, type RetakeOffer, type VoiceItemProps, type VoiceStatus } from './VoiceItem';

const en = (key: keyof typeof voiceCopy) => voiceCopy[key].en;
/** The page's clock is 40 s behind the edge's. */
const OFFSET = 40_000;
let startsAt = Date.now();
let app: Mounted | undefined;
let mic: FakeMicrophone;
let proof: ConsentProof;
let results: VoiceResult[];
let skipped: number;

const tick = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const edgeNow = () => Date.now() + OFFSET;
const c = () => app?.container as HTMLElement;
const clock = () => c().querySelector('[data-testid="voice-clock"]')?.textContent ?? null;
const spoken = () => c().querySelector('[aria-live="polite"].srOnly, span[aria-live]')?.textContent;
const press = async (key: keyof typeof voiceCopy) => {
  const button = buttonByText(c(), en(key));
  if (button === undefined || button.disabled) throw new Error(`no button "${en(key)}"`);
  await click(button);
  await tick();
};

const record: NonNullable<VoiceItemProps['record']> = (onPhase) => {
  const sink = createMemorySink();
  return startRecording({
    consent: proof,
    take: { item: 3, attempt: 1 },
    sink: { ...sink, finish: async (result) => void results.push(result) },
    limit: () => ({ ms: 90_000, by: 'max' }),
    prepUsedMs: () => edgeNow() - servedAt,
    onPhase,
  });
};
let servedAt = 0;
const hide = async () => {
  await app?.unmount();
  app = undefined;
};
type Over = Partial<VoiceItemProps>;
let give: (over: Over) => void = () => undefined;
/** The question as its parent shows it, between two other fields of the page. */
function Question({ first }: { first: Over }) {
  const [over, setOver] = useState(first);
  useEffect(() => {
    give = (next) => setOver((now) => ({ ...now, ...next }));
  }, []);
  return (
    <>
      <input id="elsewhere" />
      <VoiceItem
        prepSeconds={30}
        maxAnswerSeconds={90}
        servedAtMs={servedAt}
        offsetMs={OFFSET}
        record={record}
        status={{ kind: 'fresh' }}
        onSkip={() => (skipped += 1)}
        disabled={false}
        {...over}
      />
    </>
  );
}
const show = async (over: Over = {}, language: Language = 'en') => {
  await hide();
  app = await mount(
    <LanguageContext value={{ language, choose: () => undefined }}>
      <Question first={over} />
    </LanguageContext>,
  );
  await tick();
};
/** The parent learns something: the question stays the one that is on the screen. */
const change = async (over: Over) => {
  await act(async () => give(over));
  await tick();
};
const box = () => c().querySelector<HTMLElement>('[data-testid="voice-item"]');
const focusOn = (key: keyof typeof voiceCopy) => {
  buttonByText(c(), en(key))?.focus();
  expect(document.activeElement?.textContent).toBe(en(key));
};

/** Every end of the question that is no recording, and its words. */
const outcomes: [VoiceStatus, string][] = [
  [{ kind: 'saving', sent: 0, total: 0 }, 'Saving your answer…'],
  [{ kind: 'saving', sent: 3, total: 5 }, 'Saving your answer… 3 of 5 parts are saved.'],
  [{ kind: 'saved' }, 'Saved'],
  [{ kind: 'lost' }, en('voice.lost')],
  [{ kind: 'failed' }, en('voice.failed')],
  [{ kind: 'cut', last: false }, en('voice.cut')],
  [{ kind: 'cut', last: true }, en('voice.cut.last')],
  [{ kind: 'skipped' }, en('voice.skipped')],
];

beforeEach(() => {
  startsAt += 86_400_000;
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
    now: startsAt,
  });
  mic = fakeMicrophone();
  proof = proofFromConsent({ ok: true }) as ConsentProof;
  servedAt = edgeNow();
  results = [];
  skipped = 0;
});
afterEach(async () => {
  await hide();
  dropConsent();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the time to prepare', () => {
  it('ends the given seconds after the serve, later by what was given back, and never without a lead-in', () => {
    const prep = { servedAtMs: 1_000_000, prepSeconds: 30, givenBackMs: 0, shownAtMs: 1_000_000 };
    expect(prepEndsAt(prep)).toBe(1_030_000);
    expect(prepEndsAt({ ...prep, shownAtMs: 1_010_000 })).toBe(1_030_000);
    expect(prepEndsAt({ ...prep, shownAtMs: 1_100_000 })).toBe(1_100_000 + LEAD_IN_MS);
    expect(prepEndsAt({ ...prep, givenBackMs: 200_000, shownAtMs: 1_210_000 })).toBe(1_230_000);
    expect(prepEndsAt({ ...prep, prepSeconds: 0 })).toBe(1_000_000 + LEAD_IN_MS);
  });

  it('writes times as minutes and seconds', () => {
    expect([countdown(27_000), countdown(26_001), countdown(1), countdown(0)]).toEqual([
      '0:27',
      '0:27',
      '0:01',
      '0:00',
    ]);
    expect([elapsed(41_999), elapsed(90_000), elapsed(-5)]).toEqual(['0:41', '1:30', '0:00']);
  });

  it('counts down on the edge’s clock, also after a reload, and no microphone opens meanwhile', async () => {
    servedAt = edgeNow() - 3_000; // served three seconds ago: this is a reload
    await show();
    expect(clock()).toBe('Get ready: 0:27');
    await tick(20_000);
    expect(clock()).toBe('Get ready: 0:07');
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    expect(c().textContent).toContain('You can speak for up to 1:30.');
  });

  it('at zero the recording starts by itself', async () => {
    await show();
    await tick(29_999);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    await tick(1);
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
    expect(clock()).toBe('Recording, 0:00 of 1:30');
    await press('voice.stop');
    expect(results[0]?.prepUsedMs).toBe(30_000);
  });

  it('"I’m ready" starts it early, once', async () => {
    await show();
    await tick(8_000);
    await press('voice.prep.ready');
    expect(clock()).toBe('Recording, 0:00 of 1:30');
    await tick(41_000); // past the end of the preparation
    expect(clock()).toBe('Recording, 0:41 of 1:30');
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
    await press('voice.stop');
    expect(results[0]).toMatchObject({ prepUsedMs: 8_000, durationMs: 41_000, endedBy: 'stop' });
    expect(mic.tracks[0]?.readyState).toBe('ended');
  });

  it('not while the candidate is asked whether to leave the question; after "Go back" at zero, at once (SPEC-7)', async () => {
    await show();
    await tick(20_000);
    await press('voice.skip');
    await tick(15_000);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    expect(clock()).toBe('Get ready: 0:00');
    expect(c().textContent).toContain(en('voice.skip.title'));
    await press('voice.skip.cancel');
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
    expect(clock()).toBe('Recording, 0:00 of 1:30');
  });

  it('"Go back" before zero: the countdown went on, and the recording starts at its end', async () => {
    await show();
    await press('voice.skip');
    await tick(20_000);
    await press('voice.skip.cancel');
    expect(clock()).toBe('Get ready: 0:10');
    await tick(9_999);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    await tick(1);
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('"Yes, leave it" after zero leaves it: nobody was recorded', async () => {
    await show();
    await press('voice.skip');
    await tick(40_000);
    await press('voice.skip.confirm');
    await change({ status: { kind: 'skipped' } });
    await tick(10_000);
    expect(skipped).toBe(1);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
  });

  it('not behind the withdrawal dialog; after "Cancel" it says first that it is about to start (M3B-REV-3)', async () => {
    await show();
    await tick(20_000);
    await change({ withdrawal: 'open' });
    await tick(60_000);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    await change({ withdrawal: 'none' });
    expect(clock()).toBe('Get ready: 0:05');
    await tick(4_999);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    await tick(1);
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it.each(['en', 'hi'] as const)(
    'nor once a withdrawal was sent, by no button, until it is taken back: it says so in %s (M3B-REV-3, SR-M-1)',
    async (language) => {
      await show({}, language);
      await tick(20_000);
      expect(c().textContent).not.toContain(voiceCopy['voice.prep.held'][language].slice(0, 20));
      await change({ withdrawal: 'open' });
      await change({ withdrawal: 'sending' });
      await tick(60_000);
      expect(mic.getUserMedia).not.toHaveBeenCalled();
      expect(c().textContent).toContain(voiceCopy['voice.prep.held'][language]);
      const button = (key: 'voice.prep.ready' | 'voice.prep.goOn') =>
        buttonByText(c(), voiceCopy[key][language]);
      expect([button('voice.prep.ready'), button('voice.prep.goOn')]).toEqual([
        undefined,
        undefined,
      ]);
      const goesOn = vi.fn();
      await change({ withdrawal: 'sent', onGoOn: goesOn });
      await tick(60_000);
      expect(button('voice.prep.ready')).toBeUndefined();
      await click(button('voice.prep.goOn') as HTMLElement);
      expect(goesOn).toHaveBeenCalledTimes(1);
      expect(mic.getUserMedia).not.toHaveBeenCalled();
      await change({ withdrawal: 'none' });
      await click(button('voice.prep.ready') as HTMLElement);
      await tick();
      expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
    },
  );

  it('a refused microphone too: no "Try again", but the way back (SEC-4)', async () => {
    await show();
    mic.getUserMedia.mockRejectedValueOnce(new DOMException('', 'NotAllowedError'));
    await press('voice.prep.ready');
    await tick();
    expect(buttonByText(c(), en('voice.retry'))).toBeDefined();
    const goesOn = vi.fn();
    await change({ withdrawal: 'sent', onGoOn: goesOn });
    expect(buttonByText(c(), en('voice.retry'))).toBeUndefined();
    expect(c().textContent).toContain(en('voice.prep.held'));
    await click(buttonByText(c(), en('voice.prep.goOn')) as HTMLElement);
    expect(goesOn).toHaveBeenCalledTimes(1);
  });

  it('nothing starts once the test is being submitted', async () => {
    await show({ disabled: true });
    expect(buttonByText(c(), en('voice.prep.ready'))?.disabled).toBe(true);
    await tick(60_000);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
  });
});

describe('the recording', () => {
  it('says its start, the last 15 seconds and its end, politely and no more (B-37, E27)', async () => {
    await show();
    await press('voice.prep.ready');
    const heard = new Set<string | null | undefined>();
    for (let s = 0; s < 74; s += 1) {
      heard.add(spoken());
      await tick(1_000);
    }
    expect([...heard]).toEqual([en('voice.announce.started')]);
    await tick(1_250);
    expect(spoken()).toBe(en('voice.announce.fifteen'));
    await tick(15_000);
    expect(spoken()).toBe(en('voice.announce.stopped'));
    expect(results[0]?.endedBy).toBe('max');
  });

  it('with less than 30 s to speak the last 15 are not announced: that would be right after the start', async () => {
    const short: NonNullable<VoiceItemProps['record']> = (onPhase) =>
      startRecording({
        ...{ consent: proof, take: { item: 3, attempt: 1 }, sink: createMemorySink(), onPhase },
        ...{ limit: () => ({ ms: 29_000, by: 'deadline' }), prepUsedMs: () => 0 },
      });
    await show({ record: short });
    await press('voice.prep.ready');
    const heard = new Set<string | null | undefined>();
    for (let s = 0; s < 28; s += 1) {
      heard.add(spoken());
      await tick(1_000);
    }
    expect([...heard]).toEqual([en('voice.announce.started')]);
  });

  it('ends when "Withdraw" is pressed, not when the dialog opens (M3B-REV-3)', async () => {
    await show();
    await press('voice.prep.ready');
    await tick(10_000);
    await change({ withdrawal: 'open' });
    await tick(5_000);
    expect(clock()).toBe('Recording, 0:15 of 1:30');
    await change({ withdrawal: 'sending' });
    expect(mic.tracks.every((t) => t.readyState === 'ended')).toBe(true);
    expect(results).toMatchObject([{ endedBy: 'stop', durationMs: 15_000 }]);
  });

  it('goes off with the screen, and hands over nothing', async () => {
    await show();
    await press('voice.prep.ready');
    await hide();
    await tick(5_000);
    expect(mic.tracks[0]?.readyState).toBe('ended');
    expect(results).toEqual([]);
  });
});

describe('the keyboard focus (SPEC-4)', () => {
  it('goes from "I’m ready" to "Stop and save", and at the end to what became of the answer', async () => {
    await show();
    focusOn('voice.prep.ready');
    await press('voice.prep.ready');
    expect(document.activeElement?.textContent).toBe(en('voice.stop'));
    await press('voice.stop');
    expect(document.activeElement).toBe(box());
    await change({ status: { kind: 'saved' } });
    expect(document.activeElement).toBe(box());
    expect(box()?.textContent).toContain('Saved');
    expect(box()?.getAttribute('aria-label')).toBe(en('voice.group'));
  });

  it('stays in the question while the browser asks for the microphone, and when it is refused', async () => {
    mic = fakeMicrophone({ hold: true, deny: 'NotAllowedError' });
    await show();
    focusOn('voice.prep.ready');
    await press('voice.prep.ready');
    expect(document.activeElement).toBe(box());
    mic.allow();
    await tick();
    expect(c().textContent).toContain(en('voice.denied.title'));
    expect(document.activeElement).toBe(box());
  });

  it('a recording that starts by itself takes it along from inside the question', async () => {
    await show();
    focusOn('voice.skip');
    await tick(30_000);
    expect(document.activeElement?.textContent).toBe(en('voice.stop'));
    await tick(90_000); // and ends by itself
    expect(document.activeElement).toBe(box());
  });

  it('the question "Leave it?" has it while it is open, and it is not lost afterwards', async () => {
    await show();
    focusOn('voice.skip');
    await press('voice.skip');
    expect(document.activeElement?.textContent).toBe(en('voice.skip.title'));
    focusOn('voice.skip.cancel');
    await press('voice.skip.cancel');
    expect(document.activeElement).toBe(box());
    await press('voice.skip');
    focusOn('voice.skip.confirm');
    await press('voice.skip.confirm');
    await change({ status: { kind: 'skipped' } });
    expect(document.activeElement).toBe(box());
  });

  it('is never taken from elsewhere: not at the start, not at the end, not by an offer', async () => {
    await show();
    const other = c().querySelector<HTMLElement>('#elsewhere');
    other?.focus();
    await tick(30_000);
    expect(clock()).toContain('Recording');
    expect(document.activeElement).toBe(other);
    await tick(90_000);
    expect(document.activeElement).toBe(other);
    await change({
      ...{ status: { kind: 'lost' } },
      retake: { why: 'lost', state: 'offered', ask: () => undefined },
    });
    expect(document.activeElement).toBe(other);
    other?.blur();
    await show();
    await tick(30_000);
    expect(document.activeElement).toBe(document.body); // nobody was in the question
  });
});

describe('without a microphone (E1, B-8)', () => {
  it('denied: says how to allow it, asks again on the button only, and then records', async () => {
    mic = fakeMicrophone({ deny: 'NotAllowedError' });
    await show();
    await press('voice.prep.ready');
    expect(c().querySelector('[role="alert"]')?.textContent).toContain(en('voice.denied.title'));
    expect(c().querySelectorAll('[role="alert"] li')).toHaveLength(3);
    await tick(60_000);
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
    mic = fakeMicrophone();
    await press('voice.retry');
    expect(clock()).toBe('Recording, 0:00 of 1:30');
  });

  it.each([
    ['missing', (): void => void (mic = fakeMicrophone({ deny: 'NotFoundError' }))],
    ['unsupported', (): void => void (mic = fakeMicrophone({ supported: [] }))],
    ['broken', (): void => void (FakeRecorder.starts = false)],
  ] as const)('%s: said in words, with "Try again"', async (why, arrange) => {
    arrange();
    await show();
    await press('voice.prep.ready');
    await tick(5_000);
    expect(c().querySelector('[role="alert"]')?.textContent).toContain(en(`voice.${why}.title`));
    expect(buttonByText(c(), en('voice.retry'))).toBeDefined();
    expect(buttonByText(c(), en('voice.skip'))).toBeDefined();
  });

  it('"I can’t answer by voice" is always there, asks once more, and gives no reason', async () => {
    await show();
    await press('voice.skip');
    expect(skipped).toBe(0);
    await press('voice.skip.cancel');
    await press('voice.skip');
    await press('voice.skip.confirm');
    expect(skipped).toBe(1);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
  });
});

describe('what became of the answer', () => {
  it.each(outcomes)('%o in words, and nothing starts', async (status, text) => {
    await show({ status });
    expect(c().querySelector('[role="status"]')?.textContent).toBe(text);
    await tick(60_000);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    expect(buttonByText(c(), en('voice.prep.ready'))).toBeUndefined();
    expect(buttonByText(c(), en('voice.retake.button'))).toBeUndefined();
  });

  it('asks to keep the page open only while this device has something to send (SPEC-14)', async () => {
    await show({ status: { kind: 'saving', sent: 0, total: 0 } });
    expect(c().textContent).toContain(en('voice.saving.meanwhile'));
    expect(c().textContent).not.toMatch(/keep this page/i);
    await change({ status: { kind: 'saving', sent: 1, total: 2 } });
    expect(c().textContent).toContain(en('voice.saving.goOn'));
  });

  it('claims of a recording that was cut off neither that it is kept nor that it is lost (SPEC-10)', () => {
    for (const key of ['voice.cut', 'voice.cut.last', 'voice.retake.cut'] as const)
      expect(en(key), key).not.toMatch(/saved|kept|lost|could not/i);
    expect(en('voice.cut.last')).not.toMatch(/offered|again|20 seconds/i); // there is none (SPEC-5)
    expect(en('voice.failed')).not.toMatch(/next question/i); // that would give the offer away (SPEC-6)
  });

  const offer = (over: Partial<RetakeOffer>): { retake: RetakeOffer; asked: () => number } => {
    let asked = 0;
    return {
      retake: { why: 'lost', state: 'offered', ask: () => (asked += 1), ...over },
      asked: () => asked,
    };
  };

  it.each([
    ['lost', { kind: 'lost' }],
    ['slow', { kind: 'saving', sent: 0, total: 2 }],
    ['interrupted', { kind: 'saved' }],
    ['cut', { kind: 'cut', last: false }],
  ] as const)(
    'a retake (%s) is asked for by the button and by nothing else',
    async (why, status) => {
      const { retake, asked } = offer({ why });
      await show({ status, retake });
      expect(c().textContent).toContain(en(`voice.retake.${why}`));
      expect(c().textContent).toContain(en('voice.retake.ends'));
      // The newest recording that arrives in full counts (M5-12): said wherever the first one may be kept.
      expect(c().textContent?.includes(en('voice.retake.replaces'))).toBe(why !== 'lost');
      await tick(120_000);
      expect(asked()).toBe(0);
      await press('voice.retake.button');
      expect(asked()).toBe(1);
    },
  );

  it.each([
    ['lost', { kind: 'lost' }],
    ['slow', { kind: 'saving', sent: 0, total: 2 }],
    ['interrupted', { kind: 'saved' }],
    ['cut', { kind: 'cut', last: false }],
  ] as const)(
    'an offer (%s) is announced: when it comes, and when the question comes back with it (SPEC-3)',
    async (why, status) => {
      const region = () => c().querySelector('span[aria-live="polite"]');
      await show({ status: { kind: 'saving', sent: 0, total: 0 } });
      await tick(1_000);
      const before = region();
      expect(before?.textContent).toBe('');
      await change({ status, retake: offer({ why }).retake });
      expect(region()).toBe(before); // a region that was there before, or nothing is read out
      expect(before?.textContent).toBe(en(`voice.announce.retake.${why}`));

      // After a pause the question is a new one on the page: its region is empty first.
      await hide();
      app = await mount(
        <LanguageContext value={{ language: 'en', choose: () => undefined }}>
          <Question first={{ status, retake: offer({ why }).retake }} />
        </LanguageContext>,
      );
      expect(region()?.textContent).toBe('');
      await tick(500);
      expect(region()?.textContent).toBe(en(`voice.announce.retake.${why}`));
    },
  );

  it('that there is no new question is announced too', async () => {
    await show({ status: { kind: 'lost' }, retake: offer({ state: 'asking' }).retake });
    const region = [...c().querySelectorAll('[role="status"]')].find(
      (el) => el.textContent === en('voice.retake.asking'),
    );
    expect(region).toBeDefined();
    await change({ retake: offer({ state: 'none' }).retake });
    expect(region?.isConnected).toBe(true);
    expect(region?.textContent).toBe(en('voice.retake.none'));
  });

  it('a retake that is being fetched, could not be, or does not exist', async () => {
    await show({ status: { kind: 'lost' }, retake: offer({ state: 'asking' }).retake });
    expect(buttonByText(c(), en('voice.retake.button'))?.disabled).toBe(true);
    await show({ status: { kind: 'lost' }, retake: offer({ state: 'offline' }).retake });
    expect(c().querySelector('[role="alert"]')?.textContent).toContain(en('voice.retake.offline'));
    expect(buttonByText(c(), en('voice.retake.button'))?.disabled).toBe(false);
    await show({ status: { kind: 'lost' }, retake: offer({ state: 'none' }).retake });
    expect(c().textContent).toContain(en('voice.retake.none'));
    expect(buttonByText(c(), en('voice.retake.button'))).toBeUndefined();
  });
});

describe('in Hindi (AT-M3b-24)', () => {
  const latin = () => c().textContent?.match(/[A-Za-z]{2,}/g) ?? [];
  it('no English word is left in any state', async () => {
    await show({}, 'hi');
    expect(c().textContent).toContain('तैयार हो जाइए: 0:30');
    expect(latin()).toEqual([]);
    await click(buttonByText(c(), voiceCopy['voice.skip'].hi) as HTMLElement);
    expect(latin()).toEqual([]);
    await click(buttonByText(c(), voiceCopy['voice.prep.ready'].hi) as HTMLElement);
    await tick();
    expect(clock()).toBe('रिकॉर्डिंग चल रही है, 1:30 में से 0:00');
    expect(latin()).toEqual([]);
    for (const [status] of outcomes)
      for (const why of ['slow', 'lost', 'interrupted', 'cut'] as const) {
        await show({ status, retake: offerHi(why) }, 'hi');
        await tick(500);
        expect(latin()).toEqual([]);
        expect(box()?.getAttribute('aria-label')).toBe(voiceCopy['voice.group'].hi);
      }
    mic = fakeMicrophone({ deny: 'NotAllowedError' });
    await show({}, 'hi');
    await click(buttonByText(c(), voiceCopy['voice.prep.ready'].hi) as HTMLElement);
    await tick();
    expect(latin()).toEqual([]);
  });
  const offerHi = (why: RetakeOffer['why']): RetakeOffer => ({
    why,
    state: 'offline',
    ask: () => undefined,
  });
});

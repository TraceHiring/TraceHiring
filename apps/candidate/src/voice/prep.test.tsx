// @vitest-environment happy-dom
// AT-M3b-34 (Q44, B-8, B-16, B-37): a spoken question from the preparation to its outcome. The countdown runs from the edge's serve
// time, "I'm ready" starts early, zero starts by itself, and the microphone opens only then.
import { act, type ReactNode } from 'react';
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
const show = async (over: Partial<VoiceItemProps> = {}, language: Language = 'en') => {
  await hide();
  const element: ReactNode = (
    <LanguageContext value={{ language, choose: () => undefined }}>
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
    </LanguageContext>
  );
  app = await mount(element);
  await tick();
};

/** Every end of the question that is no recording, and its words. */
const outcomes: [VoiceStatus, string][] = [
  [{ kind: 'saving', sent: 0, total: 0 }, 'Saving your answer…'],
  [{ kind: 'saving', sent: 3, total: 5 }, 'Saving your answer… 3 of 5 parts are saved.'],
  [{ kind: 'saved' }, 'Saved'],
  [{ kind: 'lost' }, en('voice.lost')],
  [{ kind: 'cut' }, en('voice.cut')],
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

  it('goes off with the screen, and hands over nothing', async () => {
    await show();
    await press('voice.prep.ready');
    await hide();
    await tick(5_000);
    expect(mic.tracks[0]?.readyState).toBe('ended');
    expect(results).toEqual([]);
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
  ] as const)(
    'a retake (%s) is asked for by the button and by nothing else',
    async (why, status) => {
      const { retake, asked } = offer({ why });
      await show({ status, retake });
      expect(c().textContent).toContain(en(`voice.retake.${why}`));
      expect(c().textContent).toContain(en('voice.retake.ends'));
      await tick(120_000);
      expect(asked()).toBe(0);
      await press('voice.retake.button');
      expect(asked()).toBe(1);
    },
  );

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
    for (const [status] of outcomes) {
      await show({ status, retake: offerHi() }, 'hi');
      expect(latin()).toEqual([]);
    }
    mic = fakeMicrophone({ deny: 'NotAllowedError' });
    await show({}, 'hi');
    await click(buttonByText(c(), voiceCopy['voice.prep.ready'].hi) as HTMLElement);
    await tick();
    expect(latin()).toEqual([]);
  });
  const offerHi = (): RetakeOffer => ({ why: 'slow', state: 'offline', ask: () => undefined });
});

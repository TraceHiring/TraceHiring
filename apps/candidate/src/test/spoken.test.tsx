// @vitest-environment happy-dom
// The spoken question on the test screen (specs/m3b-candidate-experience.md B-8, B-16 to B-21, W1-13, W1-17, W1-19, W1-20; M3a
// A-6): every end of a recording, what the edge is told and in which order, and the retake on the button only.
import type { ClientEventV3, VoiceView } from '@trace/shared/contracts/candidate';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mcqSection,
  NO_FLAGS,
  nonceOf,
  SECTION_ID_3,
  STREAM_ID,
  suspendedViewAt,
  STREAM_ID_2,
  STREAM_ID_3,
  viewV3At,
  voiceItem,
  voiceSection,
  writtenSection,
} from '../fixtures.test-helpers';
import { dropConsent } from '../media/consent';
import { createSessionBuffers } from '../session-buffers';
import { fakeDevice, fakeRecover } from '../session-fakes.test-helpers';
import { fakeMicrophone, type FakeMicrophone } from '../voice/fake-recorder.test-helpers';
import { focusFixup } from '../steps/screens.test-helpers';
import { voiceCopy } from '../voice/copy';
import { HANDS_OVER_MS } from '../voice/fake-voice.test-helpers';
import { testCopy } from './copy';
import { createScreen, fakeClock, refusal, type Screen } from './screen.test-helpers';
import { statusOf } from './useSpoken';

const SEC = 1_000;
const test = (key: keyof typeof testCopy) => testCopy[key].en;
const say = (key: keyof typeof voiceCopy) => voiceCopy[key].en;
const VOICE_EVENTS: ClientEventV3['kind'][] = [
  ...(['voice.start', 'answer.voice', 'voice.fail', 'voice.skip'] as const),
];

let screen: Screen;
let mic: FakeMicrophone;
const attempt = (state: VoiceView['state'], over: Partial<VoiceView> = {}): VoiceView => ({
  ...{ position: 1, attempt: 1, state, retakeOffered: false },
  ...over,
});
/** Two spoken questions, then nothing. */
const only = (over: Parameters<typeof viewV3At>[1] = {}) =>
  viewV3At(Date.now(), { sections: [voiceSection({ position: 1 })], ...over });
const kinds = () => screen.events(...VOICE_EVENTS).map((e) => e.kind);
const clock = () => screen.c.querySelector('[data-testid="voice-clock"]')?.textContent ?? null;
const heading = () => screen.c.querySelector('#question')?.textContent;
const says = (text: string) => screen.c.textContent?.includes(text) ?? false;
const micIsOff = () => mic.tracks.every((t) => t.readyState === 'ended');

/** The first question, and its recording has begun and has one piece. */
const recording = async (over: Parameters<typeof viewV3At>[1] = {}) => {
  await screen.open(only(over));
  await screen.press(say('voice.prep.ready'));
  await screen.tick(5 * SEC);
  mic.recorder().piece('one');
  mic.recorder().rest = 'rest';
};

beforeEach(() => {
  fakeClock();
  mic = fakeMicrophone();
  screen = createScreen();
});
afterEach(async () => {
  await screen.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('one answer', () => {
  it('is prepared, recorded and saved; the edge hears the start at once and the end with its nonce', async () => {
    await screen.open(only());
    expect(heading()).toBe('Question 1 of 2');
    expect(document.activeElement?.id).toBe('question'); // B-37: focus at the serve
    expect(clock()).toBe('Get ready: 0:30');
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    await screen.tick(2_500);
    await screen.press(say('voice.prep.ready'));
    await screen.tick(300);
    expect(screen.events(...VOICE_EVENTS)).toEqual([
      ...[
        { kind: 'voice.start', item: 1, attempt: 1, n: nonceOf(1), mime: 'audio/webm;codecs=opus' },
      ],
    ]);
    await screen.tick(5 * SEC);
    mic.recorder().piece('one');
    await screen.press(say('voice.stop'));
    expect(micIsOff()).toBe(true);
    expect(says('Saving your answer…')).toBe(true);
    await screen.tick(HANDS_OVER_MS);
    expect(says('Saving your answer… 0 of 1 parts are saved.')).toBe(true);
    await screen.tick(2 * SEC);
    expect(screen.events('answer.voice')).toEqual([
      expect.objectContaining({ item: 1, attempt: 1, n: nonceOf(1), endedBy: 'stop', bytes: 1 }),
    ]);
    screen.takes.set('1/1', 'sent', 1, 1);
    await screen.tick();
    expect(says(say('voice.saved'))).toBe(true);
    // The navigation says it too, from the edge's word.
    screen.voice = [attempt('complete')];
    await screen.tick(12 * SEC);
    expect(screen.c.querySelector('nav button')?.getAttribute('data-answered')).toBe('yes');
  });

  it('the section’s deadline ends it, earlier than its own limit, and the next section waits for its end', async () => {
    const deadlineAt = new Date(Date.now() + 20 * SEC).toISOString();
    const later = mcqSection({ position: 2, state: 'not_entered' });
    await recording({ sections: [voiceSection({ position: 1, deadlineAt }), later] });
    expect(clock()).toContain('of 0:20');
    screen.next = viewV3At(Date.now(), {
      streamId: STREAM_ID_2,
      sections: [voiceSection({ position: 1, state: 'closed' }), { ...later, state: 'open' }],
      voice: [attempt('recorded')],
    });
    await screen.tick(16 * SEC);
    expect(screen.events('answer.voice')).toMatchObject([{ endedBy: 'deadline' }]);
    expect(screen.calls.indexOf('attach')).toBeGreaterThan(screen.calls.indexOf('events'));
    expect(micIsOff()).toBe(true);
    expect(screen.lost).toEqual([]);
  });

  it('a submit ends it and goes out after its end', async () => {
    await recording();
    await screen.press(test('test.submit'));
    expect(micIsOff()).toBe(false); // not before the candidate confirms
    await screen.press(test('test.confirm'));
    await screen.tick(2 * SEC);
    expect(micIsOff()).toBe(true);
    expect(screen.events('answer.voice')).toMatchObject([{ endedBy: 'deadline' }]);
    expect(screen.calls.at(-1)).toBe('submit');
    expect(screen.receipts).toHaveLength(1);
  });

  it('time that runs out ends it and submits', async () => {
    await recording({ durationMs: 12 * SEC });
    await screen.tick(10 * SEC);
    expect(screen.events('answer.voice')).toMatchObject([{ endedBy: 'deadline' }]);
    expect(screen.receipts).toHaveLength(1);
  });
});

describe('the edge’s clock and the page’s', () => {
  it('the preparation used is counted from the serve, not from when the page showed the question', async () => {
    screen.items.set(1, voiceItem(1, { servedAt: new Date(Date.now() - 4 * SEC).toISOString() }));
    await screen.open(only()); // a reload, 4 s after the serve
    await screen.tick(2_500);
    await screen.press(say('voice.prep.ready'));
    await screen.tick(1 * SEC);
    mic.recorder().piece('one');
    await screen.press(say('voice.stop'));
    await screen.tick(3 * SEC);
    expect(screen.events('answer.voice')).toMatchObject([{ prepUsedMs: 6_500 }]);
  });

  // M3B-REV-29, accepted: the edge served it, the answer was lost, and the second one names the first serve.
  it('a question that came 25 s late shows what is left to prepare from the start, and the answer has its whole time', async () => {
    const servedAt = new Date(Date.now() - 25 * SEC).toISOString();
    screen.items.set(1, voiceItem(1, { servedAt }));
    await screen.open(only());
    expect(clock()).toBe('Get ready: 0:05');
    await screen.press(say('voice.prep.ready'));
    await screen.tick(1 * SEC);
    expect(clock()).toBe('Recording, 0:01 of 1:30');
  });

  it('the question counts on the edge’s clock from the first moment', async () => {
    const servedAt = new Date(Date.now() + 40 * SEC).toISOString();
    screen.items.set(1, voiceItem(1, { servedAt }));
    screen.aheadMs = 40 * SEC;
    await screen.open(only(), { offsetMs: 40 * SEC });
    expect(clock()).toBe('Get ready: 0:30');
    await screen.tick(5 * SEC);
    expect(clock()).toBe('Get ready: 0:25');
  });

  it('the end of the section ends the recording, also when it comes before the recorder’s own limit', async () => {
    const deadlineAt = new Date(Date.now() + 30 * SEC).toISOString();
    const later = mcqSection({ position: 2, state: 'not_entered' });
    await screen.open(only({ sections: [voiceSection({ position: 1, deadlineAt }), later] }));
    await screen.press(say('voice.prep.ready'));
    mic.recorder().piece('one');
    screen.aheadMs = 12 * SEC; // the next ack tells that this page's clock is late
    screen.next = viewV3At(Date.now(), {
      streamId: STREAM_ID_2,
      sections: [voiceSection({ position: 1, state: 'closed' }), { ...later, state: 'open' }],
      voice: [attempt('recorded')],
    });
    await screen.tick(17 * SEC);
    expect(micIsOff()).toBe(false);
    await screen.tick(2 * SEC);
    expect(micIsOff()).toBe(true);
    expect(screen.events('answer.voice')).toMatchObject([{ endedBy: 'deadline' }]);
  });
});

// Only the edge ends a recording for the time (SPEC-B-1): the page asks it first, and the answer runs on meanwhile.
describe('the time is over on this page while an answer is recorded', () => {
  /** The device's clock is set right, or wrong: no time has passed, and the edge's clock does not change. */
  const setClock = (ms: number) => {
    screen.aheadMs -= ms;
    vi.setSystemTime(Date.now() + ms);
  };
  const goesOn = async () => {
    expect(micIsOff()).toBe(false);
    expect(says(test('test.timeUp'))).toBe(false);
    expect(screen.calls).not.toContain('attach');
    expect(screen.calls).not.toContain('submit');
    await screen.tick(3 * SEC);
    await screen.press(say('voice.stop'));
    await screen.tick(3 * SEC);
    expect(screen.events('answer.voice')).toMatchObject([{ endedBy: 'stop' }]);
  };

  it('the clock of the device jumps by an hour: the recording goes on', async () => {
    await recording();
    setClock(3_600 * SEC);
    await screen.tick(5 * SEC);
    await goesOn();
  });

  it('it jumps beyond the end of the section: the recording goes on, and nothing attaches', async () => {
    const deadlineAt = new Date(Date.now() + 600 * SEC).toISOString();
    const later = mcqSection({ position: 2, state: 'not_entered' });
    await recording({ sections: [voiceSection({ position: 1, deadlineAt }), later] });
    setClock(28 * 60 * SEC);
    await screen.tick(5 * SEC);
    await goesOn();
  });

  // SPEC-B-2, SPEC-B-3. Nothing here waits for an answer of the edge: the line is gone right after the jump.
  it('it jumps beyond the end of the section while an answer travels: nothing closes, and the clock of the recording is right', async () => {
    const deadlineAt = new Date(Date.now() + 600 * SEC).toISOString();
    const later = mcqSection({ position: 2, state: 'not_entered' });
    await recording({ sections: [voiceSection({ position: 1, deadlineAt }), later] });
    setClock(28 * 60 * SEC);
    screen.up = false;
    await screen.tick(3 * SEC);
    expect(clock()).toBe('Recording, 0:08 of 1:30');
    expect(says(test('test.sectionClosed'))).toBe(false);
    screen.up = true;
    await screen.tick(3 * SEC);
    await goesOn();
  });

  it.each([3_600, -3_600])(
    'it jumps by %i s while the candidate prepares: nothing starts by itself',
    async (by) => {
      await screen.open(only());
      await screen.tick(4 * SEC);
      expect(clock()).toBe('Get ready: 0:26');
      setClock(by * SEC);
      screen.up = false;
      await screen.tick(3 * SEC);
      expect(clock()).toBe('Get ready: 0:23');
      expect(mic.getUserMedia).not.toHaveBeenCalled();
    },
  );

  it('a recording that starts right after a jump has its whole time', async () => {
    await screen.open(only({ durationMs: 1_800 * SEC }));
    await screen.tick(4 * SEC);
    setClock((1_800 - 12) * SEC);
    screen.up = false;
    await screen.press(say('voice.prep.ready'));
    await screen.tick(1 * SEC);
    expect(clock()).toBe('Recording, 0:01 of 1:30');
  });

  it.each(['test', 'section'] as const)(
    'the %s is over and nobody confirms it: the recording ends with the edge’s answer',
    async (whose) => {
      const deadlineAt = new Date(Date.now() + 20 * SEC).toISOString();
      const later = mcqSection({ position: 2, state: 'not_entered' });
      const sections = [voiceSection({ position: 1, deadlineAt }), later];
      await recording(whose === 'test' ? { durationMs: 20 * SEC } : { sections });
      screen.next = viewV3At(Date.now(), {
        streamId: STREAM_ID_2,
        sections: [voiceSection({ position: 1, state: 'closed' }), { ...later, state: 'open' }],
        voice: [attempt('recorded')],
      });
      screen.up = false;
      await screen.tick(18 * SEC);
      expect(micIsOff()).toBe(false);
      screen.up = true;
      await screen.tick(8 * SEC);
      expect(micIsOff()).toBe(true);
      expect(screen.events('answer.voice')).toMatchObject([{ endedBy: 'deadline' }]);
      expect(screen.calls).toContain(whose === 'test' ? 'submit' : 'attach');
    },
  );

  // SPEC-N-1: as at the end of the test, nothing can be changed any more; only what is being said goes on.
  describe('the time of a section is over, and the edge’s answer takes a while', () => {
    const later = mcqSection({ position: 2, state: 'not_entered' });
    const inSeconds = (s: number) => new Date(Date.now() + s * SEC).toISOString();
    const locked = () =>
      screen.c.querySelector<HTMLFieldSetElement>('fieldset:has(input[type="radio"])')?.disabled;

    it('the answers are locked at 00:00, and open again if the edge says that time is left', async () => {
      const first = mcqSection({ position: 1, deadlineAt: inSeconds(20) });
      await screen.open(viewV3At(Date.now(), { sections: [first, voiceSection({ position: 2 })] }));
      await screen.tick(15 * SEC);
      screen.slowMs = 4 * SEC;
      await screen.tick(4_900);
      expect(locked()).toBe(false);
      await screen.tick(200);
      expect(locked()).toBe(true);
      screen.aheadMs = -30 * SEC; // this page's clock was early
      await screen.tick(12 * SEC);
      expect(locked()).toBe(false);
      expect(screen.calls).not.toContain('attach');
    });

    it('a recording goes on meanwhile', async () => {
      await recording({
        sections: [voiceSection({ position: 1, deadlineAt: inSeconds(20) }), later],
      });
      await screen.tick(10 * SEC);
      screen.slowMs = 4 * SEC;
      await screen.tick(5_100);
      expect(micIsOff()).toBe(false);
      // Nothing says that the section is closed while the microphone still records in it (LAST-3).
      expect(says(test('test.sectionClosed'))).toBe(false);
      expect(says(test('test.sectionEnding'))).toBe(true);
      screen.next = viewV3At(Date.now(), {
        streamId: STREAM_ID_2,
        sections: [voiceSection({ position: 1, state: 'closed' }), { ...later, state: 'open' }],
        voice: [attempt('recorded')],
      });
      await screen.tick(12 * SEC);
      expect(micIsOff()).toBe(true);
      expect(says(test('test.sectionEnding'))).toBe(false);
    });

    // LAST-3: a field that is switched off loses the focus, and a browser gives it to nobody.
    describe('whoever types there', () => {
      const typing = async () => {
        const sections = [writtenSection({ position: 1, deadlineAt: inSeconds(20) }), later];
        await screen.open(viewV3At(Date.now(), { sections }));
        const field = screen.c.querySelector('textarea') as HTMLTextAreaElement;
        await screen.type('textarea', 'half a word');
        field.focus();
        field.setSelectionRange(4, 4);
        await screen.tick(15 * SEC);
        screen.slowMs = 4 * SEC;
        await screen.tick(5_100);
        expect(field.disabled).toBe(true);
        focusFixup();
        return field;
      };

      it('is at the question meanwhile, and goes on at the same letter if time is left', async () => {
        const field = await typing();
        expect(document.activeElement?.id).toBe('question');
        screen.aheadMs = -30 * SEC;
        await screen.tick(12 * SEC);
        expect(field.isConnected && !field.disabled).toBe(true);
        expect(document.activeElement).toBe(field);
        expect([field.selectionStart, field.selectionEnd]).toEqual([4, 4]);
      });

      it('is at the next question when the section is over', async () => {
        await typing();
        screen.next = viewV3At(Date.now(), {
          streamId: STREAM_ID_2,
          sections: [writtenSection({ position: 1, state: 'closed' }), { ...later, state: 'open' }],
        });
        await screen.tick(15 * SEC);
        expect(heading()).toBe('Question 3 of 4');
        expect(document.activeElement?.id).toBe('question');
      });

      it('a pause that begins meanwhile brings nobody to another place', async () => {
        const field = await typing();
        screen.up = false;
        await screen.tick(130 * SEC);
        expect(field.isConnected).toBe(false);
        screen.next = viewV3At(Date.now(), {
          streamId: STREAM_ID_2,
          creditedSeconds: 130,
          sections: [writtenSection({ position: 1, deadlineAt: inSeconds(300) }), later],
        });
        screen.up = true;
        screen.slowMs = 0;
        await screen.tick(15 * SEC);
        expect(document.activeElement).toBe(screen.c.querySelector('textarea'));
      });
    });
  });

  it('and at the latest half a minute later, before the edge would refuse it as too long', async () => {
    await recording({ durationMs: 20 * SEC });
    screen.up = false;
    await screen.tick(44 * SEC);
    expect(micIsOff()).toBe(false);
    await screen.tick(2 * SEC);
    expect(micIsOff()).toBe(true);
    screen.up = true;
    await screen.tick(12 * SEC);
    const [end] = screen.events('answer.voice') as unknown as { durationMs: number }[];
    expect(end).toMatchObject({ endedBy: 'deadline' });
    expect(end?.durationMs).toBeGreaterThan(48 * SEC);
    expect(end?.durationMs).toBeLessThanOrEqual(50 * SEC);
  });
});

it('the prompt is answered when the section’s time is over: nothing begins, and it does not ask again', async () => {
  mic = fakeMicrophone({ hold: true });
  const deadlineAt = new Date(Date.now() + 10 * SEC).toISOString();
  const later = mcqSection({ position: 2, state: 'not_entered' });
  screen.items.set(1, voiceItem(1, { servedAt: new Date(Date.now() - 60 * SEC).toISOString() }));
  await screen.open(only({ sections: [voiceSection({ position: 1, deadlineAt }), later] }));
  await screen.tick(6 * SEC); // the time to prepare is over: it asks by itself
  expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
  await screen.tick(4 * SEC + 20); // before the page closes the section
  mic.allow();
  for (let k = 0; k < 4; k += 1) await screen.tick(20); // each lets the page draw what the one before changed
  expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
  expect(micIsOff()).toBe(true);
  expect(kinds()).toEqual([]);
});

describe('a question that is locked', () => {
  /** The time is up, and nothing gets through: the answers stay locked. */
  const lockedAt = async (seconds: number) => {
    screen.up = false;
    await screen.tick(seconds * SEC);
    expect(says(test('test.timeUp'))).toBe(true);
  };

  it('starts no recording by itself any more', async () => {
    await screen.open(only({ durationMs: 10 * SEC }));
    await lockedAt(11);
    await screen.tick(40 * SEC);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    expect(screen.button(say('voice.prep.ready'))?.disabled).toBe(true);
  });

  it('offers no retake', async () => {
    const voice = [attempt('incomplete', { retakeOffered: true })];
    await screen.open(only({ durationMs: 10 * SEC, served: [1], voice }));
    expect(screen.button(say('voice.retake.button'))).toBeDefined();
    await lockedAt(11);
    expect(screen.button(say('voice.retake.button'))).toBeUndefined();
  });
});

it('leaving the page is warned of while an answer is being recorded, and only then', async () => {
  const warned = () => {
    const event = new Event('beforeunload', { cancelable: true });
    globalThis.dispatchEvent(event);
    return event.defaultPrevented;
  };
  await screen.open(only());
  expect(warned()).toBe(false);
  await screen.press(say('voice.prep.ready'));
  expect(warned()).toBe(true);
  mic.recorder().piece('one');
  await screen.press(say('voice.stop'));
  await screen.tick(1 * SEC);
  expect(warned()).toBe(false);
});

describe('leaving a question while it is being recorded (§4.4)', () => {
  it('asks first; "Keep recording" changes nothing', async () => {
    await recording();
    await screen.press(test('test.next'));
    expect(says(test('test.recording.title'))).toBe(true);
    expect(heading()).toBe('Question 1 of 2');
    await screen.press(test('test.recording.stay'));
    expect(micIsOff()).toBe(false);
    expect(says(test('test.recording.title'))).toBe(false);
  });

  it('"Stop and go on" ends it, and the next question is asked for only after its end was sent', async () => {
    await recording();
    await screen.press(test('test.next'));
    await screen.press(test('test.recording.leave'));
    await screen.tick(2 * SEC);
    expect(screen.events('answer.voice')).toMatchObject([{ item: 1, endedBy: 'stop' }]);
    expect(heading()).toBe('Question 2 of 2');
    expect(clock()).toContain('Get ready');
  });

  it('a prompt that is still open is given up without a word', async () => {
    mic = fakeMicrophone({ hold: true });
    await screen.open(only());
    await screen.press(say('voice.prep.ready'));
    expect(says(say('voice.opening'))).toBe(true);
    await screen.press(test('test.next'));
    expect(heading()).toBe('Question 2 of 2');
    mic.allow();
    await screen.tick(2 * SEC);
    expect(micIsOff()).toBe(true);
    expect(kinds()).toEqual([]);
  });

  it('finishing the section ends it first: its end goes before `section.finish`', async () => {
    const later = mcqSection({ position: 2, state: 'not_entered' });
    await recording({ sections: [voiceSection({ position: 1 }), later] });
    await screen.press(test('test.finishSection'));
    await screen.press(test('test.finishConfirm'));
    await screen.tick(2 * SEC);
    const order = screen.events('answer.voice', 'section.finish').map((e) => e.kind);
    expect(order).toEqual(['answer.voice', 'section.finish']);
  });
});

describe('an outage (A-6, B-17 d, W1-13)', () => {
  /** Offline from the first piece on, until the test pauses. */
  const pausedWhileRecording = async () => {
    await screen.open(only());
    screen.items.set(
      1,
      voiceItem(1, { maxAnswerSeconds: 300, servedAt: new Date().toISOString() }),
    );
    await screen.close();
    screen = Object.assign(createScreen(), { items: screen.items });
    await screen.open(only());
    await screen.press(say('voice.prep.ready'));
    await screen.tick(3 * SEC);
    mic.recorder().piece('one');
    screen.up = false;
  };

  it('the two minutes begin with the last piece that the edge took, up to 10 s after the last event', async () => {
    await pausedWhileRecording();
    screen.takes.heard.at = performance.now();
    await screen.tick(119 * SEC);
    expect(micIsOff()).toBe(false);
    await screen.tick(2 * SEC);
    expect(micIsOff()).toBe(true);
    expect(screen.takes.told).toContain('finish 1/1 pause');
  });

  it('up to two minutes: the recording goes on', async () => {
    await pausedWhileRecording();
    await screen.tick(110 * SEC);
    expect(micIsOff()).toBe(false);
    expect(clock()).toContain('Recording, 1:5');
  });

  it('says that the answers are on this device only while the recording is there too (M3B-REV-20)', async () => {
    await pausedWhileRecording();
    const { takes } = screen;
    const lines = (): string[] => {
      const all = [
        'test.offline',
        'test.offlineNotSaving',
        'test.savedHere',
        'test.keepOpen',
      ] as const;
      return all.filter((key) => says(test(key)));
    };
    await screen.tick(30 * SEC);
    expect(lines()).toEqual(['test.offline']);
    takes.keep(false);
    await screen.tick();
    expect(lines()).toEqual(['test.offlineNotSaving', 'test.keepOpen']);
    await screen.tick(100 * SEC); // the pause
    expect(lines()).toEqual(['test.keepOpen']);
    takes.keep(true);
    await screen.tick();
    expect(lines()).toEqual(['test.savedHere']);
  });

  it('with the line there, a piece that waits a moment for its place asks for nothing', async () => {
    await recording();
    screen.takes.keep(false);
    await screen.tick();
    expect(says(test('test.keepOpen'))).toBe(false);
  });

  it('the pause takes the question away and ends the recording; its end is carried, and the offer waits for the button', async () => {
    await pausedWhileRecording();
    await screen.tick(130 * SEC);
    expect(micIsOff()).toBe(true);
    expect(screen.c.querySelector('[data-testid="voice-item"]')).toBeNull();
    expect(screen.takes.told).toContain('finish 1/1 pause');
    screen.next = only({
      streamId: STREAM_ID_2,
      served: [1],
      creditedSeconds: 130,
      voice: [attempt('recorded', { retakeOffered: true })],
    });
    screen.takes.set('1/1', 'sent', 1, 1);
    screen.up = true;
    await screen.tick(15 * SEC);
    expect(screen.events('answer.voice')).toMatchObject([{ endedBy: 'pause' }]);
    // All of it arrived, and the offer stays: the pause took the time to speak.
    expect(says(say('voice.retake.interrupted'))).toBe(true);
    await screen.tick(60 * SEC);
    expect(screen.calls.filter((call) => call.startsWith('retake'))).toEqual([]);
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('an outage that retires the stream in the middle of a recording: its end is waited for, and carried with the rest', async () => {
    await recording();
    screen.retired = STREAM_ID;
    screen.next = only({ streamId: STREAM_ID_2, served: [1], voice: [attempt('recorded')] });
    await screen.tick(12 * SEC);
    expect(micIsOff()).toBe(true);
    expect(screen.carried.map((e) => e.kind)).toContain('answer.voice');
    expect(screen.events('answer.voice')).toMatchObject([{ endedBy: 'pause' }]);
    expect(screen.lost).toEqual([]);
  });

  describe('the acks of a carry', () => {
    const heartbeat = { seq: 1, t: 1, kind: 'heartbeat' } as const;
    /** Recovery that carries one batch of the stream `from`, and finds the session on hold. */
    const carrying = async (
      from: string,
      events: ClientEventV3[],
      refuses: ClientEventV3['kind'] = 'answer.voice',
    ) => {
      await screen.close();
      await screen.open(only({ served: [1], voice: [attempt('open')] }), {
        async recover({ api, sessionToken }) {
          await api.events(sessionToken, {
            ...{ streamId: STREAM_ID_2, origin: { streamId: from } },
            events,
          });
          return { kind: 'suspended', view: suspendedViewAt(Date.now()), refused: 0 };
        },
      });
      screen.takes.told.length = 0;
      screen.retired = STREAM_ID;
      screen.voice = [attempt('recorded')];
      screen.refuses = [refuses];
      await screen.tick(3 * SEC);
    };
    const manifest: ClientEventV3 = {
      ...{ seq: 1, t: 1, kind: 'answer.voice', item: 1, attempt: 1, n: nonceOf(1) },
      ...{ mime: 'audio/mp4', bytes: 1, chunkSha256: ['c'.repeat(64)], durationMs: 1_000 },
      ...{ endedBy: 'pause', prepUsedMs: 0, ttfsMs: null, onsetMethod: 'energy-v1' },
    };

    it('of this page’s own stream: what they say of the recordings counts', async () => {
      await carrying(STREAM_ID, [heartbeat]);
      expect(screen.takes.told).toContain('known recorded');
      expect(screen.takes.told).not.toContain('refused 1/1');
    });
    it('a manifest of this page that is refused there is told', async () => {
      await carrying(STREAM_ID, [manifest]);
      expect(screen.takes.told).toContain('refused 1/1');
    });
    it('of another page’s stream: they say nothing about this page’s recordings', async () => {
      await carrying(STREAM_ID_3, [manifest]);
      expect(screen.takes.told).toEqual([]);
    });
    it('a start that is refused there is told before the list that names its place (RE7-1; rule 8)', async () => {
      const start: ClientEventV3 = {
        ...{ seq: 1, t: 1, kind: 'voice.start', item: 1, attempt: 1, n: nonceOf(1) },
        mime: 'audio/mp4',
      };
      await carrying(STREAM_ID, [start], 'voice.start');
      expect(screen.takes.told.slice(0, 2)).toEqual(['not begun 1/1', 'known recorded']);
      await carrying(STREAM_ID, [start]); // one that is taken is not told
      expect(screen.takes.told).not.toContain('not begun 1/1');
    });
    it('a start that the edge never took is told to the recordings (SEC-3)', async () => {
      await screen.open(only({ served: [1], voice: [attempt('open')] }), {
        async recover({ onRefusedStart }) {
          onRefusedStart?.(1, 1);
          return { kind: 'suspended', view: suspendedViewAt(Date.now()), refused: 0 };
        },
      });
      screen.retired = STREAM_ID;
      await screen.tick(3 * SEC);
      expect(screen.takes.told).toContain('not begun 1/1');
    });
  });

  it('a pause that is due, though its timer is late: "I’m ready" opens no microphone', async () => {
    await screen.open(only());
    await screen.tick(3 * SEC);
    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now + 130 * SEC); // awake again, and no timer has run yet
    await screen.press(say('voice.prep.ready'));
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    expect(says(test('test.paused'))).toBe(true);
  });

  // SPEC-N-2: at the wake-up the time to prepare is over, but nobody has seen it go.
  it('the device sleeps through the end of the preparation: the recording says first that it is about to start', async () => {
    screen.items.set(1, voiceItem(1, { servedAt: new Date().toISOString() }));
    await screen.open(only());
    await screen.tick(3 * SEC);
    expect(clock()).toBe('Get ready: 0:27');
    vi.setSystemTime(Date.now() + 60 * SEC); // short of a pause: no new stream, and no time back
    await screen.tick(1 * SEC); // the edge has told its time by now
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    expect(clock()).toMatch(/^Get ready: 0:0[45]$/);
    await screen.tick(3 * SEC);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    await screen.tick(2 * SEC);
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
  });

  // M3B-REV-4: where the page's clock goes on during the sleep, no gap between the clocks tells of it. Only the timer is late.
  it('the same where both clocks went on while it slept: the timer that is overdue starts nothing', async () => {
    const timers = vi.spyOn(globalThis, 'setTimeout');
    screen.items.set(1, voiceItem(1, { servedAt: new Date().toISOString() }));
    await screen.open(only());
    await screen.tick(3 * SEC);
    expect(clock()).toBe('Get ready: 0:27');
    const run = timers.mock.calls
      .filter(([, ms]) => ms !== undefined && ms > 25 * SEC && ms <= 30 * SEC)
      .at(-1)?.[0];
    timers.mockRestore();
    const page = performance.now.bind(performance);
    vi.spyOn(performance, 'now').mockImplementation(() => page() + 60 * SEC);
    vi.setSystemTime(Date.now() + 60 * SEC);
    // The wake-up: what is overdue runs first.
    await act(async () => (run as () => void)());
    await screen.tick(250);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    expect(clock()).toBe('Get ready: 0:05');
    await screen.tick(4_500);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    await screen.tick(500);
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('the device sleeps during the preparation: nothing starts at the wake-up, and that time is given back', async () => {
    screen.items.set(1, voiceItem(1, { prepSeconds: 120, servedAt: new Date().toISOString() }));
    await screen.open(only());
    await screen.tick(3 * SEC);
    expect(clock()).toBe('Get ready: 1:57');
    vi.setSystemTime(Date.now() + 600 * SEC); // the wall clock went on, and no timer ran
    screen.retired = STREAM_ID;
    screen.next = only({ streamId: STREAM_ID_2, served: [1], creditedSeconds: 600 });
    await screen.tick(11 * SEC);
    expect(clock()).toBe('Get ready: 1:46');
    expect(mic.getUserMedia).not.toHaveBeenCalled();
  });
});

describe('the end of the session for this page (B-20, B-22)', () => {
  it('another window has it: the microphone goes off, and nothing more is said', async () => {
    await recording();
    const before = kinds();
    dropConsent(); // what the app does at every end
    await screen.close();
    await screen.tick(10 * SEC);
    expect(micIsOff()).toBe(true);
    expect(kinds()).toEqual(before);
    expect(screen.takes.told.filter((l) => l.startsWith('finish'))).toEqual([]);
  });

  it.each([
    ['superseded', 401],
    ['withdrawn', 409],
    ['token_invalid', 401],
  ] as const)('the edge ends it (%s) in the middle of a recording', async (code, status) => {
    const ended = vi.fn(() => dropConsent()); // the app's part (`mediaEnds`)
    await screen.open(only(), { onEnd: ended });
    await screen.press(say('voice.prep.ready'));
    await screen.tick(3 * SEC);
    mic.recorder().piece('one');
    const before = kinds();
    screen.over = refusal(code, status);
    await screen.tick(12 * SEC);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(micIsOff()).toBe(true);
    expect(kinds()).toEqual(before);
    expect(screen.takes.told.filter((l) => l.startsWith('finish'))).toEqual([]);
  });

  it('on hold: the pause has ended it, its end is carried, and no retake is offered or asked for', async () => {
    const held = vi.fn(() => dropConsent());
    screen.items.set(
      1,
      voiceItem(1, { maxAnswerSeconds: 300, servedAt: new Date().toISOString() }),
    );
    await screen.open(only(), { onSuspended: held });
    await screen.press(say('voice.prep.ready'));
    await screen.tick(3 * SEC);
    mic.recorder().piece('one');
    screen.up = false;
    await screen.tick(130 * SEC);
    expect(micIsOff()).toBe(true);
    screen.next = suspendedViewAt(Date.now());
    screen.up = true;
    await screen.tick(20 * SEC);
    expect(held).toHaveBeenCalledTimes(1);
    expect(screen.events('answer.voice')).toMatchObject([{ endedBy: 'pause' }]);
    expect(screen.calls.some((call) => call.startsWith('retake'))).toBe(false);
  });

  it('the screen goes while a recording hands over its end: no event comes after it', async () => {
    const device = fakeDevice();
    const buffers = createSessionBuffers(device.openBuffer, {
      bufferKey: async () => refusal('network', 0),
    } as unknown as Parameters<typeof createSessionBuffers>[1]);
    await screen.open(only(), { buffers });
    await screen.press(say('voice.prep.ready'));
    await screen.tick(3 * SEC);
    mic.recorder().piece('one');
    await screen.press(say('voice.stop'));
    const before = kinds();
    await screen.close();
    await screen.tick(10 * SEC);
    expect(screen.takes.told).toContain('finish 1/1 stop');
    expect(kinds()).toEqual(before);
    expect(device.events(only().sessionId).map((e) => e.kind)).not.toContain('answer.voice');
  });

  it('without a proof no microphone is asked for: the question says how to go on', async () => {
    await screen.open(only(), { consent: null });
    await screen.press(say('voice.prep.ready'));
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    expect(says(say('voice.denied.title'))).toBe(true);
  });
});

describe('the retake (B-17, W1-19)', () => {
  const offered = async (state: VoiceView['state'] = 'incomplete') => {
    await screen.open(only({ served: [1], voice: [attempt(state, { retakeOffered: true })] }));
  };

  it('is offered as soon as an ack says so, and asked for only by the button', async () => {
    await recording();
    await screen.press(say('voice.stop'));
    screen.takes.set('1/1', 'lost');
    screen.voice = [attempt('incomplete', { retakeOffered: true })];
    await screen.tick(3 * SEC);
    expect(says(say('voice.retake.lost'))).toBe(true);
    await screen.tick(60 * SEC);
    expect(screen.calls.some((call) => call.startsWith('retake'))).toBe(false);
    screen.retake = voiceItem(1, {
      ...{ attempt: 2, prompt: 'Another question', nonce: nonceOf(9), sectionId: SECTION_ID_3 },
      servedAt: new Date().toISOString(),
    });
    await screen.press(say('voice.retake.button'));
    expect(screen.calls.filter((call) => call.startsWith('retake'))).toEqual(['retake 1']);
    expect(says('Another question')).toBe(true);
    expect(clock()).toBe('Get ready: 0:30');
    expect(screen.takes.told).toContain('retaken 1');
    // The second recording carries its own number and nonce.
    await screen.press(say('voice.prep.ready'));
    await screen.tick(1 * SEC);
    expect(screen.events('voice.start').at(-1)).toMatchObject({ attempt: 2, n: nonceOf(9) });
  });

  it('is not shown while the candidate is speaking', async () => {
    await recording();
    screen.voice = [attempt('open', { retakeOffered: true })];
    await screen.tick(12 * SEC);
    expect(says(say('voice.retake.button'))).toBe(false);
    expect(micIsOff()).toBe(false);
  });

  it('no other question left (E11): said, and not asked again', async () => {
    await offered();
    screen.retake = refusal('retake_unavailable', 409);
    await screen.press(say('voice.retake.button'));
    expect(says(say('voice.retake.none'))).toBe(true);
    expect(screen.button(say('voice.retake.button'))).toBeUndefined();
  });

  it('offline: said, and the button stays', async () => {
    await offered();
    screen.up = false;
    await screen.press(say('voice.retake.button'));
    expect(says(say('voice.retake.offline'))).toBe(true);
    screen.up = true;
    screen.retake = voiceItem(1, { attempt: 2, servedAt: new Date().toISOString() });
    await screen.press(say('voice.retake.button'));
    expect(clock()).toContain('Get ready');
  });

  const second = () => voiceItem(1, { attempt: 2, servedAt: new Date().toISOString() });

  it('its answer is lost on the way: the offer stays although the edge has ended it, and works again (SPEC-1)', async () => {
    screen.voice = [attempt('incomplete', { retakeOffered: true })];
    await offered();
    screen.retake = second();
    screen.losesRetake = true;
    await screen.press(say('voice.retake.button'));
    expect(says(say('voice.retake.offline'))).toBe(true);
    await screen.tick(12 * SEC);
    expect(screen.voice).toMatchObject([{ retakeOffered: false }]);
    expect(says(say('voice.retake.offline'))).toBe(true);
    await screen.press(say('voice.retake.button'));
    expect(clock()).toContain('Get ready');
    expect(screen.calls.filter((call) => call.startsWith('retake'))).toHaveLength(2);
  });

  it('an ack that ends the offer while its question is on the way does not take it off the screen', async () => {
    await offered();
    screen.retake = second();
    let arrive: () => void = () => undefined;
    screen.retakeWaits = new Promise((resolve) => (arrive = resolve));
    await screen.press(say('voice.retake.button'));
    screen.voice = [attempt('incomplete')];
    await screen.tick(12 * SEC);
    expect(says(say('voice.retake.asking'))).toBe(true);
    arrive();
    await screen.tick();
    expect(clock()).toContain('Get ready');
  });

  describe('while the end of the first recording waits to be sent (SPEC-8, W1-20)', () => {
    const waiting = async () => {
      await recording();
      screen.voice = [attempt('open', { retakeOffered: true })];
      await screen.tick(12 * SEC);
      await screen.press(say('voice.stop'));
      await screen.tick(HANDS_OVER_MS);
      expect(screen.events('answer.voice')).toEqual([]);
      screen.retake = second();
    };

    it('it goes first, then the question is asked for', async () => {
      await waiting();
      let had: number | null = null;
      screen.retakeWaits = {
        then(resolve: () => void) {
          had = screen.events('answer.voice').length;
          resolve();
        },
      } as unknown as Promise<void>;
      await screen.press(say('voice.retake.button'));
      await screen.tick(1 * SEC);
      expect(had).toBe(1);
      expect(clock()).toContain('Get ready');
    });

    it('offline it cannot: the question is not asked for, and the button stays', async () => {
      await waiting();
      screen.up = false;
      await screen.press(say('voice.retake.button'));
      await screen.tick(1 * SEC);
      expect(screen.calls.some((call) => call.startsWith('retake'))).toBe(false);
      expect(says(say('voice.retake.offline'))).toBe(true);
      expect(screen.button(say('voice.retake.button'))?.disabled).toBe(false);
    });
  });

  it('a section that closed meanwhile moves the test on', async () => {
    await offered();
    screen.retake = refusal('section_closed', 410);
    await screen.press(say('voice.retake.button'));
    await screen.tick(3 * SEC);
    expect(screen.calls).toContain('attach');
  });
});

describe('after a reload (E7)', () => {
  it('an open recording of the page before: said, nothing starts, and the offer appears when the edge makes it', async () => {
    await screen.open(only({ served: [1], voice: [attempt('open')] }));
    expect(says(say('voice.cut'))).toBe(true);
    await screen.tick(60 * SEC);
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    screen.voice = [attempt('open', { retakeOffered: true })];
    await screen.tick(12 * SEC);
    // Cut off with the page before: neither lost nor saved, as far as anybody here knows (SPEC-10).
    expect(says(say('voice.retake.cut'))).toBe(true);
    expect(says(say('voice.retake.lost'))).toBe(false);
  });

  it('the view goes to the recordings before anything else can', async () => {
    await screen.open(only({ served: [1], voice: [attempt('recorded')] }));
    expect(screen.takes.told[0]).toBe('known recorded');
  });
});

describe('without a voice (B-8, W0-19)', () => {
  const skip = async () => {
    await screen.press(say('voice.skip'));
    await screen.press(say('voice.skip.confirm'));
    await screen.tick(3 * SEC);
  };

  it.each([
    ['mic_unavailable', undefined],
    ['accommodation', { ...NO_FLAGS, applied: true, micMonitoringOff: true }],
    // Another accommodation is no reason not to speak.
    ['mic_unavailable', { ...NO_FLAGS, applied: true, cameraOff: true }],
  ] as const)(
    'the question is left without an answer (%s), and no recording starts',
    async (reason, flags) => {
      await screen.open({
        ...only(),
        ...(flags === undefined ? {} : { accommodationFlags: flags }),
      });
      await skip();
      expect(screen.events('voice.skip')).toEqual([
        { kind: 'voice.skip', item: 1, n: nonceOf(1), reason },
      ]);
      expect(says(say('voice.skipped'))).toBe(true);
      screen.voice = []; // an ack made before the edge had it
      await screen.tick(60 * SEC);
      expect(says(say('voice.skipped'))).toBe(true);
      expect(mic.getUserMedia).not.toHaveBeenCalled();
      // The screen does not say which accommodation it was.
      expect(screen.c.textContent).not.toMatch(/accommodation/i);
    },
  );

  it('a refused microphone is told once and is no answer', async () => {
    mic = fakeMicrophone({ deny: 'NotAllowedError' });
    await screen.open(only());
    await screen.press(say('voice.prep.ready'));
    await screen.tick(3 * SEC);
    expect(screen.events(...VOICE_EVENTS)).toEqual([
      { kind: 'voice.fail', item: 1, attempt: 1, reason: 'mic_denied' },
    ]);
  });
});

describe('what the edge does not take', () => {
  it('a manifest it refuses counts as a lost change, and the question says so (W2-16)', async () => {
    await recording();
    screen.refuses = ['answer.voice'];
    await screen.press(say('voice.stop'));
    await screen.tick(3 * SEC);
    expect(screen.takes.told).toContain('refused 1/1');
    expect(says(say('voice.lost'))).toBe(true);
    expect(says(test('test.notRestored'))).toBe(true);
  });

  // SEC-N-3, rule 8: the recordings hear it when they are open at last.
  it('a refused start that is learned while the recordings are not open is kept for them', async () => {
    const kept: string[] = [];
    const quiet = { upload: () => ({ kind: 'none' }) as const, subscribe: () => () => undefined };
    await screen.open(only(), {
      voices: {
        ...{
          ...quiet,
          open: async () => null,
          openAtLast: async () => null,
          known: () => undefined,
        },
        startRefused: (id, ...place) => void kept.push(`${id} ${place.join('/')}`),
        ...{ wipe: async () => undefined, close: () => undefined },
      },
      // What an outage makes of it: recovery carries an earlier page's stream, and the edge does not take that start.
      recover: async (deps) => {
        deps.onRefusedStart?.(1, 1);
        return fakeRecover(deps);
      },
    });
    screen.retired = STREAM_ID;
    screen.next = only({ streamId: STREAM_ID_2 });
    await screen.tick(3 * SEC);
    expect(kept).toEqual([`${only().sessionId} 1/1`]);
  });

  it('the code of the recorder cannot be loaded: said, and tried again', async () => {
    const { takes } = screen.takes;
    let there = false;
    const quiet = { upload: () => ({ kind: 'none' }) as const, subscribe: () => () => undefined };
    const voice = {
      ...{ sessionId: 'x', takes, upload: quiet.upload, onUpload: quiet.subscribe },
      ...{ wipe: async () => undefined, close: () => undefined },
    };
    await screen.open(only(), {
      voices: {
        ...quiet,
        ...{ open: async () => (there ? voice : null), openAtLast: async () => null },
        ...{ known: () => undefined, startRefused: () => undefined },
        ...{ wipe: async () => undefined, close: () => undefined },
      },
    });
    expect(says(say('voice.notReady'))).toBe(true);
    there = true;
    await screen.press(test('test.retry'));
    expect(clock()).toContain('Get ready');
  });
});

it('says in the section how it is answered, and the question keeps its own language', async () => {
  await screen.open({ ...only(), language: 'hi' });
  expect(says(test('test.voiceSection'))).toBe(true);
  const prompt = [...screen.c.querySelectorAll('p')].find((p) =>
    /Synthetic voice/.test(p.textContent),
  );
  expect(prompt?.lang).toBe('hi');
});

describe('statusOf', () => {
  const take = (state: 'none' | 'sending' | 'sent' | 'lost') => ({ state, sent: 1, total: 2 });
  it.each([
    [undefined, 'none', false, 'fresh'],
    [undefined, 'sending', false, 'fresh'], // an earlier page's, whose start never arrived: record again
    [undefined, 'sending', true, 'saving'],
    [undefined, 'lost', true, 'lost'],
    ['open', 'sent', true, 'saved'],
    ['open', 'sending', false, 'cut'],
    ['recorded', 'sending', false, 'saving'],
    ['recorded', 'none', false, 'saving'],
    ['complete', 'lost', true, 'saved'],
    ['incomplete', 'sent', true, 'lost'],
    ['incomplete', 'lost', true, 'lost'],
    ['skipped', 'none', false, 'skipped'],
  ] as const)('%s at the edge, %s here, made here: %s -> %s', (server, state, madeHere, kind) => {
    for (const attempt of [1, 2] as const)
      expect(statusOf(server, take(state), madeHere, attempt).kind).toBe(kind);
  });

  // SPEC-6: while the edge may still offer a new recording, the first one is not given up. The second has no other.
  it.each([
    ['open', true],
    ['recorded', true],
    ['recorded', false],
  ] as const)('%s at the edge, broken here (made here: %s)', (server, madeHere) => {
    expect(statusOf(server, take('lost'), madeHere, 1)).toEqual({ kind: 'failed' });
    expect(statusOf(server, take('lost'), madeHere, 2)).toEqual({ kind: 'lost' });
  });

  it('cut off by a reload: the second recording is the last (SPEC-5)', () => {
    expect(statusOf('open', take('none'), false, 1)).toEqual({ kind: 'cut', last: false });
    expect(statusOf('open', take('none'), false, 2)).toEqual({ kind: 'cut', last: true });
  });
});

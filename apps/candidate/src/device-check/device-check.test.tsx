// @vitest-environment happy-dom
// AT-M3b-11 (B-6, B-36, §3.2, E1, E28): the device check never blocks. Whatever a probe answers, or if it never does, "Continue"
// works; only the summary leaves the component; and no camera or microphone is on when it does. Synthetic pictures and sound.
import { DeviceCheckSummary } from '@trace/shared/contracts/m3b';
import { DEVICE_TIER_POLICY_V1 } from '@trace/shared/device-policy';
import { act, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buttonByText, click, h1Text, mount, type Mounted } from '../dom.test-helpers';
import { commonCopy } from '../i18n/common';
import type { Language } from '../i18n/define';
import { LanguageContext } from '../i18n/language';
import { dropConsent, proofFromConsent, type ConsentProof } from '../media/consent';
import { voiceCopy } from '../voice/copy';
import { FakeRecorder, FakeTrack } from '../voice/fake-recorder.test-helpers';
import { deviceCheckCopy } from './copy';
import DeviceCheck, { type DeviceCheckProps } from './DeviceCheck';
import {
  browserFit,
  browserOf,
  inputMethodOf,
  isDark,
  NETWORK_LIMIT_MS,
  networkSpeed,
  probeNetwork,
} from './probes';

type Key = keyof typeof deviceCheckCopy;
const en = (key: Key) => deviceCheckCopy[key].en;
const ALL = { camera: true, microphone: true, voice: true };

/** The benchmark's worker: a test says how long its runs took, or that it never answers. */
class FakeWorker {
  static runs: number[] | null = [30, 25, 40];
  static made: FakeWorker[] = [];
  onmessage: ((e: { data: { ms: number } }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();
  constructor() {
    FakeWorker.made.push(this);
    queueMicrotask(() => {
      for (const ms of FakeWorker.runs ?? []) this.onmessage?.({ data: { ms } });
    });
  }
}

interface Media {
  camera: FakeTrack[];
  microphone: FakeTrack[];
  asked: string[];
  /** Answers the prompts that are held. */
  answer(): void;
}
/** The browser's camera and microphone. `deny`: the error of each. `hold`: the prompts stay open. */
const fakeMedia = ({
  deny = {},
  hold = false,
}: { deny?: { camera?: string; microphone?: string }; hold?: boolean } = {}): Media => {
  const held: (() => void)[] = [];
  const media: Media = {
    camera: [],
    microphone: [],
    asked: [],
    answer: () => {
      for (const go of held.splice(0)) go();
    },
  };
  const getUserMedia = async (constraints: MediaStreamConstraints) => {
    const kind = constraints.audio === false ? 'camera' : 'microphone';
    media.asked.push(kind);
    if (hold) await new Promise<void>((resolve) => held.push(resolve));
    const error = deny[kind];
    if (error !== undefined) throw new DOMException('', error);
    const track = new FakeTrack();
    media[kind].push(track);
    return {
      getTracks: () => [track],
      getAudioTracks: () => (kind === 'camera' ? [] : [track]),
      getVideoTracks: () => (kind === 'camera' ? [track] : []),
      removeTrack: () => undefined,
    } as unknown as MediaStream;
  };
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  return media;
};

let app: Mounted | undefined;
let media: Media;
let proof: ConsentProof;
let done: DeviceCheckSummary[];
/** Whether a track was on at the moment the summary was handed over. */
let liveAtDone: boolean;
let brightness: number;
let canvasCalls: string[];
let startsAt = Date.now();
const c = () => app?.container as HTMLElement;
const tick = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const says = (key: Key) => c().textContent?.includes(en(key)) ?? false;
const live = () => [...media.camera, ...media.microphone].filter((t) => t.readyState === 'live');
const press = async (label: string) => {
  const button = buttonByText(c(), label);
  if (button === undefined || button.disabled) throw new Error(`no enabled button "${label}"`);
  await click(button);
  await tick();
};
const start = () => press(en('device.start'));
const goOn = () => press(commonCopy['common.continue'].en);

const show = async (over: Partial<DeviceCheckProps> = {}, language: Language = 'en') => {
  app = await mount(
    <StrictMode>
      <LanguageContext value={{ language, choose: () => undefined }}>
        <DeviceCheck
          uses={ALL}
          consent={proof}
          netcheck={async () => 900}
          onDone={(summary) => {
            liveAtDone = live().length > 0;
            done.push(summary);
          }}
          {...over}
        />
      </LanguageContext>
    </StrictMode>,
  );
  await tick();
};

beforeEach(() => {
  startsAt += 86_400_000;
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
    now: startsAt,
  });
  FakeWorker.runs = [30, 25, 40];
  FakeWorker.made = [];
  vi.stubGlobal('Worker', FakeWorker);
  Object.assign(FakeRecorder, {
    ...{ supported: ['audio/webm;codecs=opus'], starts: true, stops: true, breaks: false },
    ...{ named: null, made: [] },
  });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  brightness = 200;
  canvasCalls = [];
  const context = {
    drawImage: () => void canvasCalls.push('draw'),
    clearRect: (x: number, y: number, w: number, h: number) =>
      void canvasCalls.push(`clear ${x},${y} ${w}x${h}`),
    getImageData(_x: number, _y: number, w: number, h: number) {
      canvasCalls.push(`read ${w}x${h}`);
      return { data: new Uint8ClampedArray(w * h * 4).fill(brightness) };
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => context as unknown as null,
  );
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
    configurable: true,
    get: () => null,
    set: () => undefined,
  });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', {
    configurable: true,
    get: () => 320,
  });
  media = fakeMedia();
  proof = proofFromConsent({ ok: true }) as ConsentProof;
  done = [];
  liveAtDone = false;
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  dropConsent();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('"Continue" is always there', () => {
  it('at once: nothing was asked for, and what nobody looked at is unknown', async () => {
    FakeWorker.runs = null;
    await show();
    expect(h1Text(c())).toBe('Check your device');
    await goOn();
    expect(media.asked).toEqual([]);
    expect(done).toEqual([
      {
        policyId: DEVICE_TIER_POLICY_V1.id,
        tier: 'unknown',
        inputMethod: 'unknown',
        browser: { family: 'other', major: null },
        cameraAvailable: null,
        micAvailable: null,
        network: 'unknown',
      },
    ]);
  });

  it('the focus goes on to the results when the start button leaves (§4.6)', async () => {
    await show();
    expect(document.activeElement?.tagName).not.toBe('BUTTON');
    buttonByText(c(), en('device.start'))?.focus();
    await start();
    const results = document.activeElement;
    expect(results).not.toBe(document.body);
    expect(results?.getAttribute('role')).toBe('group');
    expect(results?.getAttribute('aria-label')).toBe(en('device.results'));
    expect(results?.textContent).toContain(en('device.camera'));
  });

  it('while both prompts are open: they open nothing when they are answered later', async () => {
    media = fakeMedia({ hold: true });
    await show({ netcheck: () => new Promise(() => undefined) });
    await start();
    expect(says('device.checking')).toBe(true);
    await goOn();
    expect(done[0]).toMatchObject({
      cameraAvailable: null,
      micAvailable: null,
      network: 'unknown',
    });
    media.answer();
    await tick(10_000);
    expect(media.asked).toEqual(['camera']); // the microphone is not asked for any more
    expect(live()).toEqual([]);
  });

  it('with everything refused, missing or silent', async () => {
    media = fakeMedia({ deny: { camera: 'NotAllowedError', microphone: 'NotFoundError' } });
    FakeWorker.runs = null;
    await show({ netcheck: async () => null });
    await start();
    await tick(DEVICE_TIER_POLICY_V1.benchmarkMaxMs);
    for (const key of [
      ...(['device.camera.denied', 'device.microphone.missing'] as const),
      ...(['device.network.unknown', 'device.speed.unknown'] as const),
    ])
      expect(says(key), key).toBe(true);
    await goOn();
    expect(done[0]).toMatchObject({
      ...{ tier: 'unknown', cameraAvailable: false, micAvailable: false, network: 'unknown' },
    });
  });
});

describe('a whole check', () => {
  it('one press: each result in words, a summary that fits its contract, and every track off before it', async () => {
    await show();
    await start();
    expect(media.asked).toEqual(['camera', 'microphone']);
    expect(says('device.camera.on')).toBe(true);
    expect(c().querySelector('video')?.muted).toBe(true);
    expect(says('device.microphone.recording')).toBe(true);
    expect(says('device.network.ok')).toBe(true);
    expect(says('device.speed.3')).toBe(true);
    FakeRecorder.made.at(-1)?.piece('sound');
    await tick(5_000);
    expect(media.microphone[0]?.readyState).toBe('ended'); // five seconds, no more
    expect(says('device.microphone.quiet')).toBe(true); // nothing here can decode it: the candidate listens
    expect(media.camera[0]?.readyState).toBe('live');
    await goOn();
    expect(liveAtDone).toBe(false);
    expect(DeviceCheckSummary.parse(done[0])).toEqual({
      ...{ policyId: 'dev-v1', tier: 3, inputMethod: 'unknown' },
      browser: { family: 'other', major: null },
      ...{ cameraAvailable: true, micAvailable: true, network: 'ok' },
    });
  });

  it('"Continue" in the middle of a recording turns the microphone off first', async () => {
    await show();
    await start();
    expect(live()).toHaveLength(2);
    await goOn();
    expect(liveAtDone).toBe(false);
    expect(live()).toEqual([]);
  });

  it('a screen that goes away turns everything off', async () => {
    await show();
    await start();
    await app?.unmount();
    app = undefined;
    expect(live()).toEqual([]);
    expect(done).toEqual([]);
  });
});

describe('one microphone at a time (SEC-1, SPEC-2)', () => {
  const tryButton = () => buttonByText(c(), en('device.voice.try'));
  const allTracksEnded = () =>
    [...media.camera, ...media.microphone].every((t) => t.readyState === 'ended');

  it('the practice answer is locked from "Start" until the sound check has ended', async () => {
    media = fakeMedia({ hold: true });
    await show();
    expect(tryButton()?.disabled).toBe(false);
    await start();
    expect(tryButton()?.disabled).toBe(true); // the camera's prompt is open
    media.answer();
    await tick();
    expect(media.asked).toEqual(['camera', 'microphone']);
    expect(tryButton()?.disabled).toBe(true); // the microphone's prompt is open
    media.answer();
    await tick();
    expect(says('device.microphone.recording')).toBe(true);
    expect(tryButton()?.disabled).toBe(true);
    await tick(5_000);
    expect(tryButton()?.disabled).toBe(false);
  });

  it('a camera prompt that is answered late starts one recording, and "Continue" ends it (A)', async () => {
    media = fakeMedia({ hold: true });
    await show();
    await start();
    await click(tryButton() as HTMLElement);
    await tick(8_000);
    media.answer();
    await tick();
    media.answer();
    await tick(2_500);
    expect(media.asked).toEqual(['camera', 'microphone']);
    expect(live()).toHaveLength(2); // the camera and one microphone
    await goOn();
    expect(liveAtDone).toBe(false);
    expect(allTracksEnded()).toBe(true);
  });

  it('a microphone prompt that is answered after "Continue" records nothing (B)', async () => {
    media = fakeMedia({ hold: true });
    await show();
    await start();
    media.answer();
    await tick();
    await goOn();
    media.answer();
    await tick(10_000);
    expect(allTracksEnded()).toBe(true);
    expect(FakeRecorder.made).toHaveLength(0);
  });

  it('"Start" during a practice answer leaves the microphone to it; afterwards it can be checked (C)', async () => {
    await show();
    await press(en('device.voice.try'));
    await press(voiceCopy['voice.prep.ready'].en);
    await start();
    expect(media.asked).toEqual(['microphone', 'camera']);
    expect(says('device.network.ok')).toBe(true);
    await tick(6_000);
    expect(media.asked).toHaveLength(2);
    expect(c().textContent).toContain('Recording, 0:06 of 0:30'); // nobody took it away
    FakeRecorder.made.at(-1)?.piece('my practice answer');
    await press(voiceCopy['voice.stop'].en);
    await tick(10);
    expect(says('device.voice.done')).toBe(true);
    await press(en('device.again')); // the camera is on, so this is the microphone's
    expect(media.asked).toEqual(['microphone', 'camera', 'microphone']);
    expect(says('device.microphone.recording')).toBe(true);
    await goOn();
    expect(liveAtDone).toBe(false);
    expect(allTracksEnded()).toBe(true);
  });

  it('"Continue" during the preparation of a practice answer: it does not begin any more', async () => {
    await show({ uses: { camera: false, microphone: true, voice: true } });
    await press(en('device.voice.try'));
    await goOn();
    await tick(30_000); // the app may still show the screen
    expect(media.asked).toEqual([]);
  });

  it('the focus goes on to the button when the practice answer closes', async () => {
    await show({ uses: { camera: false, microphone: true, voice: true } });
    await press(en('device.voice.try'));
    await press(voiceCopy['voice.prep.ready'].en);
    buttonByText(c(), voiceCopy['voice.stop'].en)?.focus();
    await press(voiceCopy['voice.stop'].en);
    await tick(10);
    expect(document.activeElement).toBe(tryButton());
  });
});

describe('only what the test uses is asked for (B-6, E12)', () => {
  it.each([
    [{ camera: false, microphone: true, voice: true }, ['microphone'], 'device.camera'],
    [{ camera: true, microphone: false, voice: false }, ['camera'], 'device.microphone'],
    [{ camera: false, microphone: false, voice: false }, [], 'device.camera'],
  ] as const)('%o', async (uses, asked, absent) => {
    await show({ uses });
    await start();
    await tick(6_000);
    expect(media.asked).toEqual(asked);
    const titles = [...c().querySelectorAll('h2')].map((h) => h.textContent);
    expect(titles).not.toContain(en(absent));
    await goOn();
    expect(done[0]?.cameraAvailable).toBe(uses.camera ? true : null);
    expect(done[0]?.micAvailable).toBe(uses.microphone ? true : null);
  });

  it('the practice answer does not start by itself behind the withdrawal dialog (M3B-REV-3)', async () => {
    const uses = { camera: false, microphone: true, voice: true };
    await show({ uses, withdrawal: 'open' });
    await press(en('device.voice.try'));
    await tick(120_000);
    expect(media.asked).toEqual([]);
    await app?.unmount();
    await show({ uses });
    await press(en('device.voice.try'));
    await tick(120_000);
    expect(media.asked).toEqual(['microphone']);
  });

  it('a test that listens but has no spoken answers offers no practice answer', async () => {
    await show({ uses: { camera: false, microphone: true, voice: false } });
    expect(buttonByText(c(), en('device.voice.try'))).toBeUndefined();
  });
});

describe('the camera', () => {
  it('in the dark: advice, which is not in the summary (W0-26)', async () => {
    brightness = 20;
    await show();
    await start();
    await tick(1_000);
    expect(says('device.camera.dark')).toBe(true);
    await goOn();
    expect(JSON.stringify(done[0])).not.toMatch(/dark|light/i);
  });

  it('a picture is measured and wiped at once', async () => {
    await show();
    await start();
    canvasCalls.length = 0;
    await tick(1_000);
    expect(canvasCalls).toEqual(['draw', 'read 32x24', 'clear 0,0 32x24']);
  });

  it('missing also means that another app is using it (SPEC-13)', async () => {
    media = fakeMedia({ deny: { camera: 'NotReadableError', microphone: 'NotReadableError' } });
    await show();
    await start();
    for (const key of ['device.camera.missing', 'device.microphone.missing'] as const) {
      expect(says(key)).toBe(true);
      expect(en(key)).toMatch(/another app/);
    }
  });

  it('can be turned off, and checked again after a refusal', async () => {
    media = fakeMedia({ deny: { camera: 'NotAllowedError' } });
    await show({ uses: { camera: true, microphone: false, voice: false } });
    await start();
    expect(says('device.camera.denied')).toBe(true);
    media = fakeMedia();
    await press(en('device.again'));
    expect(says('device.camera.on')).toBe(true);
    await press(en('device.camera.turnOff'));
    expect(live()).toEqual([]);
    await goOn();
    expect(done[0]?.cameraAvailable).toBe(true);
  });
});

describe('the microphone', () => {
  it.each([
    ['unsupported', (): void => void (FakeRecorder.supported = [])],
    ['broken', (): void => void (FakeRecorder.starts = false)],
  ] as const)('%s: said in words, and the check goes on', async (why, arrange) => {
    arrange();
    await show();
    await start();
    await tick(5_000);
    expect(says(`device.microphone.${why}`)).toBe(true);
    await goOn();
    expect(done[0]?.micAvailable).toBe(false);
  });

  it('a practice answer runs as in the test, stays here, and can be played back', async () => {
    const started = vi.fn();
    const closed = vi.fn(async () => undefined);
    let ended: () => void = () => undefined;
    vi.stubGlobal(
      'AudioContext',
      class {
        destination = {};
        close = closed;
        decodeAudioData = async (bytes: ArrayBuffer) => ({ bytes: bytes.byteLength });
        createBufferSource = () => ({
          connect: () => undefined,
          start: started,
          set onended(end: () => void) {
            ended = end;
          },
        });
      },
    );
    await show({ uses: { camera: false, microphone: true, voice: true } });
    await press(en('device.voice.try'));
    expect(says('device.voice.question')).toBe(true);
    expect(media.asked).toEqual([]); // not before the recording
    await tick(10_000); // the preparation ends by itself
    expect(media.asked).toEqual(['microphone']);
    FakeRecorder.made.at(-1)?.piece('my practice answer');
    await press(voiceCopy['voice.stop'].en);
    await tick(10);
    expect(live()).toEqual([]);
    expect(says('device.voice.done')).toBe(true);
    await press(en('device.play'));
    await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(1));
    expect(buttonByText(c(), en('device.play.stop'))).toBeDefined();
    await act(async () => ended());
    expect(closed).toHaveBeenCalledTimes(1);
    expect(buttonByText(c(), en('device.play'))).toBeDefined();
    await goOn();
    expect(JSON.stringify(done[0])).not.toContain('practice');
  });

  it('"We heard a sound" where the recording has one', async () => {
    const rate = 16_000;
    // Half a second of a quiet room, then a loud tone.
    const samples = Float32Array.from({ length: 2 * rate }, (_, i) =>
      i < rate / 2 ? 0 : 0.3 * Math.sin(i * 0.17),
    );
    vi.stubGlobal(
      'OfflineAudioContext',
      class {
        decodeAudioData = async () => ({ sampleRate: rate, getChannelData: () => samples });
      },
    );
    await show({ uses: { camera: false, microphone: true, voice: false } });
    await start();
    FakeRecorder.made.at(-1)?.piece('sound');
    await tick(5_000);
    await vi.waitFor(async () => {
      await tick();
      expect(says('device.microphone.heard')).toBe(true);
    });
    expect(says('device.microphone.quiet')).toBe(false);
  });

  it('a playback stops when the screen goes', async () => {
    const closed = vi.fn(async () => undefined);
    const started = vi.fn();
    vi.stubGlobal(
      'AudioContext',
      class {
        destination = {};
        close = closed;
        decodeAudioData = async () => ({});
        createBufferSource = () => ({ connect: () => undefined, start: started });
      },
    );
    await show({ uses: { camera: false, microphone: true, voice: false } });
    await start();
    FakeRecorder.made.at(-1)?.piece('sound');
    await tick(5_000);
    await press(en('device.play'));
    await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(1));
    expect(closed).not.toHaveBeenCalled();
    await app?.unmount();
    app = undefined;
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('"Continue" during a practice answer turns its microphone off first', async () => {
    await show({ uses: { camera: false, microphone: true, voice: true } });
    await press(en('device.voice.try'));
    await press(voiceCopy['voice.prep.ready'].en);
    expect(live()).toHaveLength(1);
    await goOn();
    expect(liveAtDone).toBe(false);
  });

  it('a browser that cannot play it back says so', async () => {
    await show({ uses: { camera: false, microphone: true, voice: false } });
    await start();
    FakeRecorder.made.at(-1)?.piece('sound');
    await tick(5_000);
    await press(en('device.play')); // there is no AudioContext here
    expect(says('device.play.none')).toBe(true);
  });
});

describe('the probes', () => {
  it('the speed: the best run counts (E28), and a worker that never answers is stopped after its limit', async () => {
    FakeWorker.runs = [900, 150, 700];
    await show();
    expect(says('device.speed.2')).toBe(true);
    await app?.unmount();
    FakeWorker.runs = [150]; // and then a throttled tab says nothing more
    await show();
    expect(says('device.speed.2')).toBe(false);
    await tick(DEVICE_TIER_POLICY_V1.benchmarkMaxMs);
    expect(says('device.speed.2')).toBe(true);
    expect(FakeWorker.made.every((w) => w.terminate.mock.calls.length > 0)).toBe(true);
  });

  it('the connection: by the time of the round trip, and 10 s are enough', async () => {
    expect([100, 500, 501, 2_000, 2_001, null].map(networkSpeed)).toEqual([
      ...(['fast', 'fast', 'ok', 'ok', 'slow', 'unknown'] as const),
    ]);
    const never = probeNetwork(() => new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(NETWORK_LIMIT_MS);
    expect(await never).toBe('slow');
    expect(await probeNetwork(() => Promise.reject(new Error('x')))).toBe('unknown');
  });

  it('the browser: its family and number, never its whole name', () => {
    const chrome = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)';
    const cases: [string, string, number | null, string][] = [
      [`${chrome} Chrome/143.0.0.0 Mobile Safari/537.36`, 'chrome', 143, 'ok'],
      [`${chrome} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`, 'edge', 143, 'ok'],
      [`${chrome} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`, 'samsung', 29, 'ok'],
      [`${chrome} Chrome/140.0.0.0 Safari/537.36 OPR/125.0.0.0`, 'opera', 125, 'ok'],
      [
        'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0',
        'firefox',
        146,
        'ok',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
        ...(['safari', 18, 'best_effort'] as const),
      ],
      ['Something/1.0', 'other', null, 'other'],
    ];
    for (const [agent, family, major, fit] of cases) {
      expect(browserOf(agent), agent).toEqual({ family, major });
      expect(browserFit(browserOf(agent)), agent).toBe(fit);
    }
  });

  it('the line about a known browser promises no more than that the test runs in it, for any version', () => {
    expect(en('device.browser.ok')).toBe('This browser can run the test.');
    expect(browserFit({ family: 'chrome', major: 60 })).toBe('ok');
  });

  it('typing: how, not what', async () => {
    expect(inputMethodOf('key', false)).toBe('keyboard');
    expect(inputMethodOf('composition', false)).toBe('ime');
    expect(inputMethodOf('composition', true)).toBe('touch');
    await show();
    const field = c().querySelector('#device-typing') as HTMLInputElement;
    field.value = 'secretword';
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    expect(says('device.typing.works')).toBe(false); // only passing by
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }));
    });
    expect(says('device.typing.works')).toBe(true);
    await goOn();
    expect(done[0]?.inputMethod).toBe('keyboard');
    expect(JSON.stringify(done[0])).not.toContain('secretword');
  });

  it('light: the mean of a frame', () => {
    expect(isDark(new Uint8ClampedArray(400).fill(20))).toBe(true);
    expect(isDark(new Uint8ClampedArray(400).fill(120))).toBe(false);
    expect(isDark(new Uint8ClampedArray(0))).toBe(false);
  });
});

it('in Hindi no English word is left but the names of browsers (AT-M3b-24)', async () => {
  const latin = () =>
    (c().textContent ?? '').replace(/Chrome|Edge|Firefox/g, '').match(/[A-Za-z]{2,}/g) ?? [];
  await show({}, 'hi');
  expect(latin()).toEqual([]);
  await press(deviceCheckCopy['device.start'].hi);
  FakeRecorder.made.at(-1)?.piece('sound');
  expect(latin()).toEqual([]);
  await tick(5_000);
  expect(latin()).toEqual([]);
  await press(deviceCheckCopy['device.voice.try'].hi);
  expect(latin()).toEqual([]);
});

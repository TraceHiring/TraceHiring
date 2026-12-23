// @vitest-environment happy-dom
// The start photo in both languages (specs/m3b-candidate-experience.md B-5, B-9, B-22, E1): no camera before the button, every screen of
// the step without an English word on a Hindi page, and a problem that follows the language of the page. What leaves the device
// and when the tracks stop is in candidate-guards.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiFailure, CandidateApi } from '../api';
import { act } from 'react';
import { click, fakeCamera, fakeCanvasAndVideo, h1Text, waitFor } from '../dom.test-helpers';
import { LOBBY_TOKEN, lobbyContext, SHA } from '../fixtures.test-helpers';
import { lobbyCopy } from '../lobby/copy';
import { dropConsent, proofFromConsent, type ConsentProof } from '../media/consent';
import { refusalOf, type Problem } from '../refusal';
import { scheduled } from '../schedule/fixtures.test-helpers';
import { startWindowText } from '../schedule/time';
import { englishIn, OUTCOME, show, unnamed, type Screen } from '../steps/screens.test-helpers';
import PhotoStep from './PhotoStep';

const hi = (key: keyof typeof lobbyCopy) => lobbyCopy[key].hi;
let screen: Screen | undefined;
const photo = vi.fn<CandidateApi['photo']>();
const onStart = vi.fn<() => Promise<Problem | null>>();

const open = async () => {
  screen = await show(
    <PhotoStep
      api={{ photo } as unknown as CandidateApi}
      lobbyToken={LOBBY_TOKEN}
      consent={proofFromConsent({ ok: true }) as ConsentProof}
      lobby={lobbyContext()}
      schedule={scheduled('lobby_open')}
      onStart={onStart}
      refuse={(f) => {
        const out = refusalOf(f);
        return 'problem' in out ? out.problem : null;
      }}
    />,
    'hi',
  );
  return screen.container;
};
const button = (c: Element, label: string) =>
  waitFor(
    () => [...c.querySelectorAll('button')].find((b) => b.textContent === label && !b.disabled),
    label,
  );
const press = async (c: Element, key: keyof typeof lobbyCopy | 'retry') =>
  click(await button(c, key === 'retry' ? 'फिर से कोशिश करें' : hi(key)));
const checked = (c: Element) => {
  expect(englishIn(c)).toEqual([]);
  expect(c.textContent).not.toMatch(OUTCOME);
  expect(unnamed(c)).toEqual([]);
};
const alert = (c: Element) => c.querySelector('[role="alert"]')?.textContent ?? '';

beforeEach(() => {
  fakeCanvasAndVideo();
  photo.mockReset().mockResolvedValue({ ok: true, value: { sha256: SHA, bytes: 1 } });
  onStart.mockReset().mockResolvedValue(null);
});
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
  dropConsent();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the start photo on a Hindi page', () => {
  it('asks for no camera before the button, and says every step in Hindi', async () => {
    const camera = fakeCamera();
    const c = await open();
    checked(c);
    expect(camera.getUserMedia).not.toHaveBeenCalled();
    await press(c, 'photo.start');
    await button(c, hi('photo.take'));
    expect(camera.getUserMedia).toHaveBeenCalledTimes(1);
    expect(c.querySelector('canvas')?.getAttribute('aria-label')).toBe(hi('photo.live'));
    checked(c);
    await press(c, 'photo.take');
    await button(c, hi('photo.use'));
    expect(c.querySelector('[role="status"]')?.textContent).toBe(hi('photo.shotTaken'));
    expect(c.querySelector('canvas')?.getAttribute('aria-label')).toBe(hi('photo.preview'));
    checked(c);
    await press(c, 'photo.use');
    await waitFor(() => h1Text(c) === hi('start.title'), 'the start');
    expect(c.textContent).toContain(startWindowText(scheduled('lobby_open'), 'hi'));
    checked(c);
    // The timer starts with this button and never with the photo.
    expect(onStart).not.toHaveBeenCalled();
    await press(c, 'start.button');
    expect(onStart).toHaveBeenCalledWith({ sha256: SHA });
  });

  it.each([
    ['NotAllowedError', 'photo.deniedTitle', 'photo.denied', 'camera_denied'],
    ['NotFoundError', 'photo.noneTitle', 'photo.none', 'no_camera'],
  ] as const)(
    '%s: says so, offers another try, and goes on without a photo (E1)',
    async (name, title, text, reason) => {
      const camera = fakeCamera(name);
      const c = await open();
      await press(c, 'photo.start');
      await waitFor(() => h1Text(c) === hi(title), title);
      expect(c.textContent).toContain(hi(text));
      checked(c);
      await press(c, 'retry');
      await waitFor(() => h1Text(c) === hi(title), title);
      expect(camera.getUserMedia).toHaveBeenCalledTimes(2);
      await press(c, 'photo.skip');
      await press(c, 'start.button');
      expect(onStart).toHaveBeenCalledWith({ skippedReason: reason });
    },
  );

  it.each([
    [{ ok: false, code: 'bad_media', status: 415 }, 'photo.problem.unusable'],
    [{ ok: false, code: 'rate_limited', status: 429 }, 'photo.problem.limit'],
    [{ ok: false, code: 'network', status: 0 }, 'photo.problem.failed'],
  ] as const)('a photo that was not saved: %o', async (answer, key) => {
    photo.mockResolvedValue(answer as ApiFailure);
    fakeCamera();
    const c = await open();
    await press(c, 'photo.start');
    await press(c, 'photo.take');
    await press(c, 'photo.use');
    await waitFor(() => alert(c).includes(hi(key)), key);
    checked(c);
    await screen?.speak('en');
    expect(alert(c)).toContain(lobbyCopy[key].en);
  });

  it('two presses of "Start test" start once, and a problem follows the language', async () => {
    onStart.mockResolvedValue({ why: 'outsideWindow' });
    fakeCamera();
    const c = await open();
    await press(c, 'photo.skip');
    const start = await button(c, hi('start.button'));
    await act(async () => {
      start.click();
      start.click();
    });
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(alert(c)).toContain('यह टेस्ट अभी शुरू नहीं हो सकता');
    await screen?.speak('en');
    expect(alert(c)).toContain('This test cannot start right now');
  });
});

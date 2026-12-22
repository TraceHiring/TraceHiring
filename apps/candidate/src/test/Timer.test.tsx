// @vitest-environment happy-dom
// The end of the time as the test screen hears it (specs/d1-demo-slice.md §4.7, m3a W2-18).
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Timer } from './Timer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The start of each test. The page's clock (clock.ts) keeps its last reading between tests, so it only moves on. */
let start = Date.now();

beforeEach(() => {
  start += 60_000;
  vi.useFakeTimers({ now: start });
});
afterEach(() => {
  vi.useRealTimers();
});

/** The timer of a test that ends `endsIn` ms after the start of this one. */
const at = (endsIn: number, offsetMs: number, onExpire: () => void, stands = false) => (
  <Timer
    deadlineAtMs={start + endsIn}
    offsetMs={offsetMs}
    standsAtMs={stands ? start : null}
    onExpire={onExpire}
  />
);

it('says once that the time is over while nothing about the time changes', async () => {
  const over = vi.fn();
  const root = createRoot(document.createElement('div'));
  await act(() => root.render(at(1_000, 0, over)));
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(over).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(3_000));
  expect(over).toHaveBeenCalledTimes(1);
  await act(() => root.render(at(1_000, 0, over)));
  expect(over).toHaveBeenCalledTimes(1);
  await act(() => root.unmount());
});

// W2-18: an answer of the edge moved the clock back, the page went back to work, and the new end passed before the page
// was drawn again. It has to hear of that end too, or it would stand at 00:00.
it.each([
  ['the clock', 1_000, -500],
  ['the deadline', 1_500, 0],
])('says it again when %s changed and the time is over again', async (_what, endsIn, offset) => {
  const over = vi.fn();
  const root = createRoot(document.createElement('div'));
  await act(() => root.render(at(1_000, 0, over)));
  await act(() => vi.advanceTimersByTimeAsync(3_000));
  await act(() => root.render(at(endsIn, offset, over)));
  expect(over).toHaveBeenCalledTimes(2);
  await act(() => root.unmount());
});

it('says nothing while the time stands', async () => {
  const over = vi.fn();
  const root = createRoot(document.createElement('div'));
  await act(() => root.render(at(-1_000, 0, over, true)));
  await act(() => root.render(at(-2_000, 5, over, true)));
  expect(over).not.toHaveBeenCalled();
  await act(() => root.unmount());
});

// @vitest-environment happy-dom
// An error is seen, not only heard: when it appears it comes into view (CI run 51501996298: a photo that was not saved was said
// above the part of the page that a candidate saw).
import { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { show, type Screen } from './steps/screens.test-helpers';
import { ErrorSummary } from './ui';

let screen: Screen | undefined;
const seen = vi.fn<(el: Element, options: unknown) => void>();
beforeEach(() => {
  seen.mockReset();
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element, o) {
    seen(this, o);
  });
});
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
  vi.restoreAllMocks();
});

it('an error that appears comes into view, and only as far as it must', async () => {
  screen = await show(<ErrorSummary message="Synthetic problem" />);
  const error = screen.container.querySelector('[role="alert"]');
  expect(error?.textContent).toContain('Synthetic problem');
  expect(seen.mock.calls).toEqual([[error, { block: 'nearest' }]]);
});

it('without an error nothing moves', async () => {
  screen = await show(<ErrorSummary message={null} />);
  expect(seen).not.toHaveBeenCalled();
});

it('whoever is writing stays where they are', async () => {
  const page = (message: string | null) => (
    <>
      <ErrorSummary message={message} />
      <textarea aria-label="Synthetic field" />
    </>
  );
  let say: (message: string) => void = () => undefined;
  const Page = () => {
    const [message, setMessage] = useState<string | null>(null);
    say = setMessage;
    return page(message);
  };
  screen = await show(<Page />);
  const field = screen.container.querySelector('textarea') as HTMLTextAreaElement;
  field.focus();
  await act(async () => say('Synthetic problem'));
  expect(screen.container.querySelector('[role="alert"]')).not.toBeNull();
  expect(seen).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(field);
});

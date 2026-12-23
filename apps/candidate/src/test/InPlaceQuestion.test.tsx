// @vitest-environment happy-dom
// A question that takes the place of the button that asks it (specs/m3b-candidate-experience.md §4.6, AT-M3b-07): the focus goes
// along, and back again.
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buttonByText, click, mount, type Mounted } from '../dom.test-helpers';
import { InPlaceQuestion } from './InPlaceQuestion';

const WORDS = { ask: 'Submit', title: 'Submit?', body: 'It is final.', yes: 'Yes', no: 'No' };
const onYes = vi.fn();
let app: Mounted | undefined;
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  onYes.mockReset();
});

function Page({ locks = false }: { locks?: boolean }) {
  const [asking, setAsking] = useState(false);
  const [locked, setLocked] = useState(false);
  return (
    <InPlaceQuestion
      words={WORDS}
      asking={asking}
      disabled={locked}
      onAsk={() => setAsking(true)}
      onYes={() => {
        onYes();
        setLocked(locks);
        setAsking(false);
      }}
      onNo={() => setAsking(false)}
    />
  );
}
const press = async (label: string) => {
  const button = buttonByText(app?.container as HTMLElement, label);
  if (button === undefined) throw new Error(`no button ${label}`);
  button.focus();
  await click(button);
};
const focused = () => document.activeElement?.textContent;

describe('a question in place of its button', () => {
  it('takes the focus to its title, and "no" brings it back to the button', async () => {
    app = await mount(<Page />);
    expect(document.activeElement).toBe(document.body); // nothing is taken by itself
    await press('Submit');
    expect(focused()).toBe('Submit?');
    await press('No');
    expect(focused()).toBe('Submit');
    expect(onYes).not.toHaveBeenCalled();
  });

  it('keeps the focus in its place when the button cannot take it', async () => {
    app = await mount(<Page locks />);
    await press('Submit');
    await press('Yes');
    expect(onYes).toHaveBeenCalledOnce();
    expect(buttonByText(app.container, 'Submit')?.disabled).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    expect(app.container.contains(document.activeElement)).toBe(true);
  });

  it('takes no focus from somewhere else', async () => {
    app = await mount(
      <>
        <input id="answer" />
        <Page />
      </>,
    );
    const answer = document.getElementById('answer') as HTMLInputElement;
    answer.focus();
    await click(buttonByText(app.container, 'Submit') as HTMLElement);
    expect(document.activeElement).toBe(answer);
  });
});

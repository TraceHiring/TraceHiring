// @vitest-environment happy-dom
// AT-M3b-32, the app's half (B-23, Q49): notes as splices, up to 10,000 characters, from the view after a reload, never called
// graded.
import { SCRATCH_MAX_CHARS } from '@trace/shared/contracts/m3b';
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STREAM_ID, STREAM_ID_2, viewAt } from '../fixtures.test-helpers';
import { testCopy } from './copy';
import { NOTES_MAX_CHARS } from './Scratchpad';
import { createScreen, fakeClock, type Screen } from './screen.test-helpers';
import { applySplice } from './splice';

const en = (key: keyof typeof testCopy) => testCopy[key].en;
const NOTES = '[data-testid="notes"]';
let screen: Screen;
const box = () => screen.c.querySelector<HTMLTextAreaElement>(NOTES);
const opened = async (view = viewAt(Date.now())) => {
  await screen.open(view);
  await screen.press(en('test.notes.open'));
};
/** The notes as the edge puts them together. */
const atTheEdge = (from = '') =>
  screen.sent
    .filter((e): e is Extract<ClientEventV3, { kind: 'scratch.text' }> => e.kind === 'scratch.text')
    .reduce((text, e) => applySplice(text, e) ?? 'does not fit', from);

beforeEach(() => {
  fakeClock();
  screen = createScreen();
});
afterEach(async () => {
  await screen.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the notes', () => {
  it('come into view as a whole when they get the focus (§4.6)', async () => {
    await opened();
    const field = box();
    const seen = vi.fn();
    if (field !== null) field.scrollIntoView = seen;
    field?.focus();
    expect(seen).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('are closed at first, open with a button that says so, and take text', async () => {
    await screen.open(viewAt(Date.now()));
    expect(box()).toBeNull();
    expect(screen.button(en('test.notes.open'))?.getAttribute('aria-expanded')).toBe('false');
    await screen.press(en('test.notes.open'));
    expect(screen.button(en('test.notes.close'))?.getAttribute('aria-expanded')).toBe('true');
    expect(box()?.getAttribute('spellcheck')).toBe('false');
    await screen.type(NOTES, '12 x 7');
    await screen.type(NOTES, '12 x 7 = 84');
    await screen.tick(2_000);
    expect(screen.events('scratch.text')).toEqual([
      { kind: 'scratch.text', p: 0, d: 0, i: '12 x 7' },
      { kind: 'scratch.text', p: 6, d: 0, i: ' = 84' },
    ]);
    // They are no answer of the question beside them.
    expect(screen.events('answer.text', 'answer.choice')).toEqual([]);
  });

  it('go on from the text of the view after a reload', async () => {
    await opened({ ...viewAt(Date.now()), scratch: 'first part' });
    expect(box()?.value).toBe('first part');
    await screen.type(NOTES, 'first part, second');
    await screen.tick(2_000);
    expect(atTheEdge('first part')).toBe('first part, second');
  });

  it('hold 10,000 characters, as the edge does, and no more', async () => {
    expect(NOTES_MAX_CHARS).toBe(SCRATCH_MAX_CHARS);
    const full = 'x'.repeat(NOTES_MAX_CHARS);
    await opened({ ...viewAt(Date.now()), scratch: full });
    expect(box()?.maxLength).toBe(NOTES_MAX_CHARS);
    await screen.type(NOTES, `${full}y`);
    expect(box()?.value).toBe(full);
    await screen.tick(2_000);
    expect(screen.events('scratch.text')).toEqual([]);
  });

  it('are locked while the test is paused, and show what the edge has when it goes on', async () => {
    await opened();
    await screen.type(NOTES, 'kept');
    await screen.tick(3_000);
    screen.up = false;
    await screen.type(NOTES, 'kept, offline');
    await screen.tick(130_000);
    expect(box()?.disabled).toBe(true);
    await screen.type(NOTES, 'typed in the pause');
    expect(box()?.value).toBe('kept, offline');
    screen.next = { ...viewAt(Date.now(), { streamId: STREAM_ID_2 }), scratch: 'kept, offline' };
    screen.retired = STREAM_ID;
    screen.up = true;
    await screen.tick(15_000);
    expect(box()?.disabled).toBe(false);
    expect(atTheEdge()).toBe('kept, offline');
    await screen.type(NOTES, 'kept, offline and on');
    await screen.tick(3_000);
    expect(atTheEdge()).toBe('kept, offline and on');
  });

  it('show the edge’s text after an outage, also where it did not take an edit', async () => {
    await opened();
    await screen.type(NOTES, 'mine');
    await screen.tick(3_000);
    screen.retired = STREAM_ID;
    screen.next = {
      ...viewAt(Date.now(), { streamId: STREAM_ID_2 }),
      scratch: 'from the other page',
    };
    await screen.tick(15_000);
    expect(box()?.value).toBe('from the other page');
  });

  it('are never called graded, and say what they are', async () => {
    await opened();
    expect(screen.c.textContent).toContain(en('test.notes.about'));
    expect(en('test.notes.about')).toContain('nobody marks them');
    for (const [key, { en: text }] of Object.entries(testCopy))
      if (key.startsWith('test.notes')) expect(text, key).not.toMatch(/grade|score|assess/i);
  });
});

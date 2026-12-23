// @vitest-environment happy-dom
// The diary and the help window of the test screen (B-24, B-25): one tap, three kinds, no text; and the edge knows when help is
// open.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { viewAt } from '../fixtures.test-helpers';
import { testCopy } from './copy';
import { createScreen, fakeClock, type Screen } from './screen.test-helpers';

const en = (key: keyof typeof testCopy) => testCopy[key].en;
let screen: Screen;
beforeEach(() => {
  fakeClock();
  screen = createScreen();
});
afterEach(async () => {
  await screen.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('"Something happened?"', () => {
  it.each(['someone_entered', 'power_or_network', 'stepped_away'] as const)(
    'one tap notes %s, says so, and closes the menu',
    async (entry) => {
      await screen.open(viewAt(Date.now()));
      const opener = screen.button(en('test.diary.open'));
      expect(opener?.getAttribute('aria-expanded')).toBe('false');
      await screen.press(en('test.diary.open'));
      const choice = screen.button(en(`test.diary.${entry}`));
      choice?.focus();
      await screen.press(en(`test.diary.${entry}`));
      expect(screen.button(en(`test.diary.${entry}`))).toBeUndefined();
      expect(screen.c.textContent).toContain(`Noted: ${en(`test.diary.${entry}`)}`);
      expect(document.activeElement).toBe(screen.button(en('test.diary.open')));
      await screen.tick(2_000);
      expect(screen.events('diary.entry')).toEqual([{ kind: 'diary.entry', entry }]);
    },
  );

  it('has no field for text', async () => {
    await screen.open(viewAt(Date.now()));
    await screen.press(en('test.diary.open'));
    expect(screen.c.querySelectorAll('textarea, input[type="text"]')).toHaveLength(0);
  });

  it('works while the test is paused, and the entry arrives with the rest', async () => {
    await screen.open(viewAt(Date.now()));
    await screen.tick(3_000);
    screen.up = false;
    await screen.tick(130_000);
    await screen.press(en('test.diary.open'));
    await screen.press(en('test.diary.power_or_network'));
    screen.next = viewAt(Date.now(), { streamId: '33333333-3333-4333-8333-333333333333' });
    screen.up = true;
    await screen.tick(20_000);
    expect(screen.events('diary.entry')).toEqual([
      { kind: 'diary.entry', entry: 'power_or_network' },
    ]);
  });
});

describe('help in the test (B-25)', () => {
  it('a page that attaches closes it, then every opening and closing is told', async () => {
    await screen.open(viewAt(Date.now()));
    await screen.change({ helpOpen: true });
    await screen.change({ helpOpen: false });
    await screen.tick(2_000);
    const told = screen.events('help.open', 'help.close').map((e) => e.kind);
    // React runs the first effect twice in development; a second `help.close` changes nothing at the edge.
    expect(told.slice(-3)).toEqual(['help.close', 'help.open', 'help.close']);
    expect(told[0]).toBe('help.close');
    expect(told.filter((kind) => kind === 'help.open')).toHaveLength(1);
  });
});

// AT-M3b-19, edge half (specs/m3b-candidate-experience.md B-26, W0-10, W0-25; I-M3b-7): at most three full-screen reminders, in
// order, each corrected once; none at all where the test stores no full-screen exits. Synthetic data only.
import { SessionMirrorMessage } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import {
  corrected,
  evidenceLines,
  notePage,
  shown,
  storedKinds,
} from './session-notes.test-helpers.js';
import {
  AUTH,
  liveView,
  makePackageV2,
  makePackageV3,
  suspendAlarm,
} from './session.test-helpers.js';

const iso = (ms: number) => new Date(ms).toISOString();
/** What the open-book preset stores: no full-screen exit. */
const openBook = () => {
  const captureSignals = ['paste', 'drop', 'untrusted_input', 'tab_hidden'] as const;
  return [
    makePackageV2({}, { captureSignals: [...captureSignals] }),
    makePackageV3({}, { captureSignals: [...captureSignals] }),
  ];
};
const nudgesOf = (sent: unknown) => SessionMirrorMessage.parse(sent).nudges;

describe('nudges (B-26)', () => {
  it('takes 1, 2, 3 in order and no fourth; each end is noted once', async () => {
    const page = await notePage();
    const { h } = page;
    const t0 = h.clock.ms;
    const n = () => page.next();
    await page.must(shown(n(), 2), shown(n(), 1), shown(n(), 1), corrected(n(), 2));
    h.clock.ms += 5_000;
    await page.must(corrected(n(), 1), corrected(n(), 1), shown(n(), 2), shown(n(), 3));
    const ack = await page.must(shown(n(), 3), shown(n(), 3));
    expect(ack.ackSeq).toBe(10);
    expect(ack.refusedSeqs).toBeUndefined();
    expect(storedKinds(h)).toEqual([
      'nudge.shown',
      'nudge.corrected',
      'nudge.shown',
      'nudge.shown',
    ]);
    expect(liveView(await h.core.attach(AUTH)).nudgesShown).toBe(3);

    page.stream = liveView(await h.core.attach(AUTH)).streamId;
    page.seq = 0;
    await page.submit();
    expect(nudgesOf(h.queue.sent[0])).toEqual([
      { nudgeNo: 1, key: 'fullscreen_exit', shownAt: iso(t0), endedAt: iso(t0 + 5_000) },
      { nudgeNo: 2, key: 'fullscreen_exit', shownAt: iso(t0 + 5_000), endedAt: null },
      { nudgeNo: 3, key: 'fullscreen_exit', shownAt: iso(t0 + 5_000), endedAt: null },
    ]);
    expect(evidenceLines(h).map((l) => l.nudgeNo)).toEqual([1, 1, 2, 3]);
  });

  it('a test on hold says the same as a running one: the number, or nothing where none are stored (W0-25)', async () => {
    const packages = [undefined, makePackageV2(), ...openBook()];
    const numbers = [];
    for (const pkg of packages) {
      const { h } = await notePage(pkg);
      h.clock.ms = suspendAlarm(h.clock.ms) + 1;
      const hold = await h.core.attach(AUTH);
      if (!hold.ok || hold.kind !== 'suspended') throw new Error('not on hold');
      numbers.push(hold.view.nudgesShown);
    }
    expect(numbers).toEqual([0, 0, undefined, undefined]);
  });

  it('every package version names the language of its questions (B-41)', async () => {
    for (const pkg of [undefined, makePackageV2(), makePackageV3()]) {
      const { h } = await notePage(pkg);
      expect(liveView(await h.core.attach(AUTH)).language).toBe('en');
    }
  });

  it('a test that stores no full-screen exits stores none, and says nothing of them (W0-25)', async () => {
    for (const pkg of openBook()) {
      const page = await notePage(pkg);
      const { h } = page;
      const ack = await page.must(shown(page.next(), 1), corrected(page.next(), 1));
      expect(ack).toMatchObject({ ackSeq: 2 });
      expect(ack.refusedSeqs).toBeUndefined();
      expect(storedKinds(h)).toEqual([]);
      // Without a number the page shows no reminder at all: it cannot know the package (W3-SPEC-11).
      expect(liveView(await h.core.attach(AUTH)).nudgesShown).toBeUndefined();
      await h.core.submit(AUTH, {
        streamId: liveView(await h.core.attach(AUTH)).streamId,
        finalSeq: 0,
      });
      expect(nudgesOf(h.queue.sent[0])).toEqual([]);
      expect(evidenceLines(h)).toEqual([]);
    }
  });
});

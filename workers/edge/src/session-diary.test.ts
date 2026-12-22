// AT-M3b-17, edge half (specs/m3b-candidate-experience.md B-24): a diary entry is one tap of three, stored at the object's time,
// chained, a line of events.ndjson and a row of the last message; at most 50. Synthetic data only.
import { SessionMirrorMessage, SessionWithdrawnMessage } from '@trace/shared/contracts/candidate';
import { verifyEventLines } from '@trace/shared/session-chain';
import { describe, expect, it } from 'vitest';
import {
  chainLines,
  diary,
  evidenceLines,
  notePage,
  storedKinds,
} from './session-notes.test-helpers.js';
import { AUTH, makePackageV2 } from './session.test-helpers.js';

const iso = (ms: number) => new Date(ms).toISOString();

describe('the diary (B-24)', () => {
  it('keeps each entry with the object’s time, in order, on every package version', async () => {
    for (const pkg of [undefined, makePackageV2()]) {
      const page = await notePage(pkg);
      const { h } = page;
      const t0 = h.clock.ms;
      await page.must(diary(page.next(), 'someone_entered', 7));
      h.clock.ms += 30_000;
      // A made-up page clock changes nothing about when it happened.
      await page.must(diary(page.next(), 'power_or_network', 9_999_999));
      await page.submit();
      const { diary: rows } = SessionMirrorMessage.parse(h.queue.sent[0]);
      expect(rows).toEqual([
        { seq: 1, kind: 'someone_entered', occurredAt: iso(t0) },
        { seq: 2, kind: 'power_or_network', occurredAt: iso(t0 + 30_000) },
      ]);
      expect(evidenceLines(h)).toMatchObject([
        { kind: 'diary.entry', entry: 'someone_entered', t: 7, gseq: 1, tServer: iso(t0) },
        { kind: 'diary.entry', entry: 'power_or_network', gseq: 2 },
      ]);
      const lines = evidenceLines(h).map((l) => JSON.stringify(l));
      expect(verifyEventLines(chainLines(h), lines)).toBe(true);
    }
  });

  it('takes 50; the next is acknowledged and not stored', async () => {
    const page = await notePage();
    await page.must(...Array.from({ length: 60 }, () => diary(page.next(), 'stepped_away')));
    expect(storedKinds(page.h)).toHaveLength(50);
    await page.h.core.withdraw(AUTH);
    const last = SessionWithdrawnMessage.parse(page.h.queue.sent[0]);
    expect(last.diary).toHaveLength(50);
    expect(last.lastEventSeq).toBe(50);
  });

  it('a resent batch adds nothing', async () => {
    const page = await notePage();
    const entry = diary(1);
    await page.must(entry);
    await page.must(entry);
    expect(storedKinds(page.h)).toEqual(['diary.entry']);
  });
});

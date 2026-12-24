// AT-M3b-33, edge half (specs/m3b-candidate-experience.md B-25, B-39, W1-10): the help panel's open and close are stored with the
// page's own clock in `t` and the session's order in `gseq`, which is what the jobs pair a help window by. Synthetic data only.
import { verifyEventLines } from '@trace/shared/session-chain';
import { describe, expect, it } from 'vitest';
import { chainLines, evidenceLines, help, notePage } from './session-notes.test-helpers.js';
import { tabHidden } from './session.test-helpers.js';

describe('the help panel (B-25)', () => {
  it('is a pair of lines around what happened meanwhile, in the page’s clock and the session’s order', async () => {
    const page = await notePage();
    const { h } = page;
    page.seq = 4;
    // One batch, delivered late: the order and the page's times still tell what lay inside the window.
    h.clock.ms += 90_000;
    await page.must(
      help(1, 'open', 10_000),
      tabHidden(2, null, 4_000, 15_000),
      help(3, 'close', 20_000),
      tabHidden(4, null, 2_000, 30_000),
    );
    await page.submit();
    const lines = evidenceLines(h);
    expect(lines.map((l) => [l.gseq, l.kind, l.t])).toEqual([
      [1, 'help.open', 10_000],
      [2, 'signal', 15_000],
      [3, 'help.close', 20_000],
      [4, 'signal', 30_000],
    ]);
    expect(Object.keys(lines[0] ?? {}).sort()).toEqual([
      'gseq',
      'kind',
      'streamId',
      't',
      'tServer',
    ]);
    expect(
      verifyEventLines(
        chainLines(h),
        lines.map((l) => JSON.stringify(l)),
      ),
    ).toBe(true);
  });

  it('a page clock that went back is acknowledged and not stored, like a signal (A-13)', async () => {
    const page = await notePage();
    const ack = await page.must(help(1, 'open', 5_000), help(2, 'close', 4_000));
    expect(ack.ackSeq).toBe(2);
    page.seq = 2;
    await page.submit();
    expect(evidenceLines(page.h).map((l) => l.kind)).toEqual(['help.open']);
  });
});

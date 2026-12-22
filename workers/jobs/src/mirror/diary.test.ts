// AT-M3b-17, jobs half (specs/m3b-candidate-experience.md B-24, B-26, §3.4): the final mirror stores each diary entry and each
// nudge once. Neither starts, changes or feeds a result (I-M3b-9): the stages after the mirror are the same without them.
import { MockLlmGrader } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { processBatch } from '../queue/consumer.js';
import { fakeBatch, fakeMessage } from '../queue/test-fixtures.js';
import { createLogger } from '@trace/shared/log';
import { inTx, mirrorHandlers, table } from './fake-db.test-helpers.js';
import { runMirror } from './handler.js';
import { createStages } from './pipeline.js';
import { ALL_HANDLERS } from './world.test-helpers.js';
import { V3, atV3, sessionWorldV3, type SessionWorldV3 } from './world-v3.test-helpers.js';

const final = (w: SessionWorldV3, m = w.message) =>
  inTx(w.db, m.orgId, mirrorHandlers, (tx) => runMirror(m, { tx, evidence: w.evidence }));

const NOTES = {
  diary: [
    { seq: 3, kind: 'someone_entered' as const, occurredAt: atV3(200_000) },
    { seq: 9, kind: 'power_or_network' as const, occurredAt: atV3(700_000) },
  ],
  nudges: [
    {
      nudgeNo: 1,
      key: 'fullscreen_exit' as const,
      shownAt: atV3(100_000),
      endedAt: atV3(110_000),
    },
    { nudgeNo: 2, key: 'fullscreen_exit' as const, shownAt: atV3(400_000), endedAt: null },
  ],
};

describe('diary entries and nudges (AT-M3b-17)', () => {
  it('each becomes one row with the server time, and a second delivery adds none', async () => {
    const w = await sessionWorldV3({ patch: NOTES });
    await final(w);
    const rows = () => ({
      diary: table(w.db, 'diary_entries'),
      nudges: table(w.db, 'nudges'),
    });
    expect(rows().diary).toEqual([
      expect.objectContaining({
        ...{ session_id: V3.session, seq: 3, kind: 'someone_entered' },
        occurred_at: atV3(200_000),
      }),
      expect.objectContaining({ seq: 9, kind: 'power_or_network' }),
    ]);
    expect(rows().nudges).toEqual([
      expect.objectContaining({
        ...{ nudge_no: 1, signal_key: 'fullscreen_exit' },
        ...{ shown_at: atV3(100_000), corrected_at: atV3(110_000) },
      }),
      expect.objectContaining({ nudge_no: 2, corrected_at: null }),
    ]);
    await final(w);
    // Also when the first delivery's key was lost: the rows are there and stay as they are.
    table(w.db, 'idempotency_keys').length = 0;
    expect(rows().diary).toHaveLength(2);
    expect(rows().nudges).toHaveLength(2);
  });

  it('a nudge that ends before it was shown is a malformed message, refused before any write', async () => {
    const w = await sessionWorldV3({
      patch: { nudges: [{ ...NOTES.nudges[0]!, endedAt: atV3(90_000) }] },
    });
    await expect(final(w)).rejects.toThrow(/^mirror_bad_message$/);
    expect(table(w.db, 'sessions')).toHaveLength(0);
  });

  it('the band and its input are the same with and without them', async () => {
    const run = async (patch: Partial<SessionWorldV3['message']>) => {
      const w = await sessionWorldV3({ patch });
      const msg = fakeMessage(w.message, 'f');
      await processBatch(fakeBatch([msg]), {
        stages: createStages({
          db: { run: (_s, org, fn) => inTx(w.db, org, ALL_HANDLERS, fn) },
          evidence: w.evidence,
          grader: new MockLlmGrader(),
        }),
        log: createLogger({ service: 'jobs', version: 'dev', sink: () => undefined }),
      });
      expect(msg.acked()).toBe(1);
      return table(w.db, 'results').map((r) => [r['band'], r['input_hash']]);
    };
    const withNotes = await run(NOTES);
    expect(withNotes).toHaveLength(1);
    expect(withNotes).toEqual(await run({}));
  });
});

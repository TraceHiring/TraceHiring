// AT-M3b-32 (specs/m3b-candidate-experience.md B-23, Q49): the scratchpad never reaches the grader input. What the grader gets
// is the rubric, the item and the stored answer, nothing else; the stage reads no table or file that could hold a scratchpad.
// The whole pipeline with a scratchpad.json in the bucket: ../mirror/scratch-ignored.test.ts (rule 1 keeps it out of here).
import { MockLlmGrader, type LlmGrader } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { inTx, qualityHandlers, table } from './fake-db.test-helpers.js';
import { runQuality } from './handler.js';
import { SQL } from './store.js';
import { Q2, WRITTEN_TEXT_Q, qualityWorldV2 } from './world-v2.test-helpers.js';

const SCRATCH = 'synthetic scratch note 7 x 8 = 56';

describe('the grader input (AT-M3b-32)', () => {
  it('is the rubric, the item and the answer, whatever else is stored for the session', async () => {
    const w = qualityWorldV2({ written: true });
    for (const name of ['sessions', 'session_items', 'responses', 'reports']) {
      for (const row of table(w.db, name)) row['scratchpad'] = SCRATCH;
    }
    const mock = new MockLlmGrader();
    const inputs: Parameters<LlmGrader['grade']>[0][] = [];
    const grader: LlmGrader = {
      grade: (input) => {
        inputs.push(input);
        return mock.grade(input);
      },
    };
    await inTx(w.db, w.message.orgId, qualityHandlers, (tx) =>
      runQuality(w.message, { tx, grader }),
    );
    expect(inputs).toHaveLength(1);
    expect(Object.keys(inputs[0]!).sort()).toEqual(['answer', 'item', 'rubric']);
    expect(Object.keys(inputs[0]!.item).sort()).toEqual(['id', 'promptText']);
    expect(inputs[0]).toMatchObject({ answer: WRITTEN_TEXT_Q, item: { id: Q2.w1 } });
    expect(JSON.stringify(inputs)).not.toContain('scratch');
  });

  it('no statement of the stage names a scratchpad, a diary, a nudge or a recording', () => {
    for (const text of Object.values(SQL)) {
      expect(text).not.toMatch(/scratch|diary|nudge|media_objects/i);
    }
  });
});

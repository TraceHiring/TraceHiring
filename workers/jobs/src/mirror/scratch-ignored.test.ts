// AT-M3b-32, jobs half over the whole pipeline (specs/m3b-candidate-experience.md B-23, Q49; the grader's input alone is in
// ../quality/scratch-ignored.test.ts, which may import quality code only): the scratchpad is kept as part of the candidate's data and
// never graded. The session object writes it to `scratchpad.json` next to the answers. Here a whole session runs through
// mirror, quality and integrity with that file in the bucket: nothing asks for it, and no byte of it reaches the grader, the
// database, a log line or an error report.
import type { EvidenceReader } from '@trace/shared/jobs';
import { createLogger } from '@trace/shared/log';
import { MockLlmGrader, type LlmGrader } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { inTx, table } from './fake-db.test-helpers.js';
import { createStages } from './pipeline.js';
import { V2, sessionWorldV2 } from './world-v2.test-helpers.js';
import { ALL_HANDLERS } from './world.test-helpers.js';
import { processBatch } from '../queue/consumer.js';
import { fakeBatch, fakeMessage } from '../queue/test-fixtures.js';

const SCRATCH = 'synthetic scratch note 7 x 8 = 56, ask about the queue';
const KEY = `sessions/${V2.org}/${V2.session}/scratchpad.json`;

describe('the scratchpad is never graded (AT-M3b-32)', () => {
  it('a written answer is graded without it, and nothing ever reads it', async () => {
    const w = await sessionWorldV2({ writtenEntered: true });
    w.evidence.put(KEY, JSON.stringify({ v: 1, text: SCRATCH }));
    const read: string[] = [];
    const evidence: EvidenceReader = {
      get: (key) => {
        read.push(key);
        return w.evidence.get(key);
      },
      head: (key) => {
        read.push(key);
        return w.evidence.head(key);
      },
    };
    const mock = new MockLlmGrader();
    const graded: unknown[] = [];
    const grader: LlmGrader = {
      grade: (request) => {
        graded.push(request);
        return mock.grade(request);
      },
    };
    const lines: string[] = [];
    const msg = fakeMessage(w.message, 'm');
    await processBatch(fakeBatch([msg]), {
      stages: createStages({
        db: { run: (_stage, org, fn) => inTx(w.db, org, ALL_HANDLERS, fn) },
        evidence,
        grader,
      }),
      log: createLogger({ service: 'jobs', version: 'dev', sink: (l) => lines.push(l) }),
    });
    expect(msg.acked()).toBe(1);
    expect(table(w.db, 'quality_cards')).toHaveLength(1);
    expect(graded).toHaveLength(1);
    expect(read.length).toBeGreaterThan(0);
    expect(read).not.toContain(KEY);
    for (const place of [graded, w.db.tables, lines]) {
      expect(JSON.stringify(place)).not.toContain('scratch note');
    }
  });
});

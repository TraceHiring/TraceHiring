// What session_items_retake_guard (m3b_runtime §6, W0-16) says to the mirror, in the fake database as in the real one: a retake
// asks a question the session did not draw, served or not, in any version. The edge never sends another one (W1-21). The real
// guard: db-test/m3b-mirror.db.test.ts and pgTAP. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { inTx, mirrorHandlers, table } from './fake-db.test-helpers.js';
import { runMirror } from './handler.js';
import { runProgress } from './progress.js';
import { runWithdrawn } from './withdrawn.js';
import {
  progressV3,
  sessionWorldV3,
  V3,
  withdrawnV3,
  type SessionWorldV3,
} from './world-v3.test-helpers.js';

const QUESTION = 'b7e1c4a9-2d6f-4b3e-8a57-1f9d3c00aa01';
/** The world of world-v3.test-helpers.ts, in which these item versions are versions of one question. */
const oneQuestion = async (...versions: string[]): Promise<SessionWorldV3> => {
  const w = await sessionWorldV3();
  for (const row of table(w.db, 'item_versions')) {
    if (versions.includes(String(row['id']))) row['item_id'] = QUESTION;
  }
  return w;
};
const deliver = {
  final: (w: SessionWorldV3) =>
    inTx(w.db, V3.org, mirrorHandlers, (tx) => runMirror(w.message, { tx, evidence: w.evidence })),
  withdrawn: (w: SessionWorldV3) =>
    inTx(w.db, V3.org, mirrorHandlers, (tx) => runWithdrawn(withdrawnV3(w), { tx })),
  suspend: (w: SessionWorldV3) =>
    inTx(w.db, V3.org, mirrorHandlers, (tx) =>
      runProgress(progressV3(w, 'suspend', { mirrorSeq: 2 }), { tx }),
    ),
};
const KINDS = ['final', 'withdrawn', 'suspend'] as const;

describe('a retake asks a new question', () => {
  it.each(KINDS)(
    '%s: a retake with another version of a drawn one is refused whole',
    async (kind) => {
      // v3 is the retake; v2 the question it replaces, v1 the other one of the draw.
      for (const drawn of [V3.v1, V3.v2]) {
        const w = await oneQuestion(V3.v3, drawn);
        const refusal = { code: '42501', message: 'TRACE_GUARD: a retake asks a new question' };
        await expect(deliver[kind](w)).rejects.toMatchObject(refusal);
        expect(table(w.db, 'sessions')).toHaveLength(0);
        expect(table(w.db, 'session_items')).toHaveLength(0);
      }
    },
  );

  it.each(KINDS)(
    '%s: another version of one the session did not draw is none of them',
    async (kind) => {
      const w = await oneQuestion(V3.v3, V3.v4);
      await deliver[kind](w);
      const rows = table(w.db, 'session_items').filter((r) => r['section_id'] === V3.sV);
      expect(rows.map((r) => r['item_version_id'])).toEqual([V3.v2, V3.v1, V3.v3]);
    },
  );
});

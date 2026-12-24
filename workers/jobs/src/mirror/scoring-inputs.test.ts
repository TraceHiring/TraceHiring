// What the mirror stores for M5's scoring (specs/m4-capture-integrity.md §12.2; docs/progress/m4-prep/bridge.md §3.2, §4): whether an
// item could be answered, how long somebody worked on it, whether the last question got an answer. The edge of before M4 sends
// none of the three, and then the columns stay empty. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { inTx, mirrorHandlers, table } from './fake-db.test-helpers.js';
import { runMirror } from './handler.js';
import { sessionWorldV3, V3, type SessionWorldV3 } from './world-v3.test-helpers.js';
import { sessionWorldV2, V2 } from './world-v2.test-helpers.js';

const run = (w: Pick<SessionWorldV3, 'db' | 'evidence' | 'message'>) =>
  inTx(w.db, w.message.orgId, mirrorHandlers, (tx) =>
    runMirror(w.message, { tx, evidence: w.evidence }),
  );

describe('the inputs of scoring', () => {
  it('assessable: stored for a drawn item and for a retake, and never said for the others', async () => {
    const w = await sessionWorldV3();
    const [first, retake] = [V3.v2, V3.v3];
    for (const row of w.message.served) {
      if (row.itemVersionId === first) row.assessable = false;
      if (row.itemVersionId === retake) row.assessable = true;
    }
    await run(w);
    const stored = new Map(
      table(w.db, 'session_items').map((r) => [r['item_version_id'], r['assessable'] ?? null]),
    );
    expect(stored.size).toBeGreaterThan(2);
    expect([stored.get(first), stored.get(retake)]).toEqual([false, true]);
    expect([...stored].filter(([item]) => item !== first && item !== retake)).toEqual(
      [...stored.keys()].filter((i) => i !== first && i !== retake).map((i) => [i, null]),
    );
  });

  it('activeMs: stored with the answer of its item; 0 is a time, and a missing one is none', async () => {
    const w = await sessionWorldV2();
    const [a, b] = w.message.served;
    if (a === undefined || b === undefined) throw new Error('the world serves items');
    a.activeMs = 0;
    b.activeMs = 41_000;
    await run(w);
    const itemOf = new Map(
      table(w.db, 'session_items').map((r) => [r['id'], r['item_version_id']]),
    );
    const times = new Map(
      table(w.db, 'responses').map((r) => [
        itemOf.get(String(r['session_item_id'])),
        r['active_ms'] ?? null,
      ]),
    );
    for (const served of w.message.served) {
      if (!times.has(served.itemVersionId)) continue; // served and not answered
      expect(times.get(served.itemVersionId)).toBe(served.activeMs ?? null);
    }
    expect([...times.values()]).toContain(0);
  });

  it('probeAnswered: stored with a new row and with one that a progress message made', async () => {
    const w = await sessionWorldV2();
    const answered = () => table(w.db, 'sessions').map((r) => r['probe_answered']);
    await run({ ...w, message: { ...w.message, probeAnswered: false } });
    expect(answered()).toEqual([false]);
    const later = await sessionWorldV2();
    await run(later);
    expect(table(later.db, 'sessions').map((r) => r['probe_answered'])).toEqual([null]);
    // The row as a progress message leaves it, then the final one.
    const row = table(later.db, 'sessions')[0]!;
    Object.assign(row, { state: 'in_progress', submitted_at: null, submit_kind: null });
    row['mirror_seq'] = 0;
    for (const t of ['idempotency_keys', 'session_items', 'responses'])
      table(later.db, t).length = 0;
    await run({ ...later, message: { ...later.message, probeAnswered: true } });
    expect(table(later.db, 'sessions').map((r) => r['probe_answered'])).toEqual([true]);
  });

  it('a message of the edge of before M4 leaves all three empty', async () => {
    const w = await sessionWorldV2();
    await run(w);
    const said = (name: string, column: string) =>
      table(w.db, name).filter((r) => r['org_id'] === V2.org && r[column] != null).length;
    expect([
      said('session_items', 'assessable'),
      said('responses', 'active_ms'),
      said('sessions', 'probe_answered'),
    ]).toEqual([0, 0, 0]);
  });
});

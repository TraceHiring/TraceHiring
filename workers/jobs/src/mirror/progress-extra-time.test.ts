// AT-M3b-41, first half (specs/m3b-candidate-experience.md §3.4, SR2-2, DB-17): every message brings the extra time, whether
// an accommodation applied and the device summary. The extra time is fixed from the row's first message on, so the start
// progress must already carry it. The real guard: db-test/m3b-mirror.db.test.ts.
import { describe, expect, it } from 'vitest';
import { inTx, mirrorHandlers, table, type Row } from './fake-db.test-helpers.js';
import { runMirror } from './handler.js';
import { runProgress } from './progress.js';
import {
  DEVICE,
  START,
  V3,
  atV3,
  progressV3,
  sessionWorldV3,
  type SessionWorldV3,
} from './world-v3.test-helpers.js';

const progress = (w: SessionWorldV3, m: ReturnType<typeof progressV3>) =>
  inTx(w.db, m.orgId, mirrorHandlers, (tx) => runProgress(m, { tx }));
const final = (w: SessionWorldV3, m = w.message) =>
  inTx(w.db, m.orgId, mirrorHandlers, (tx) => runMirror(m, { tx, evidence: w.evidence }));
const session = (w: SessionWorldV3): Row | undefined => table(w.db, 'sessions')[0];

/** A 60-minute test with 100 percent extra time: the deadline is two hours after the start. */
const DOUBLE = { extraTimeSeconds: 3600, deadlineAt: atV3(7_200_000) };

describe('progress and final mirrors with extra time (AT-M3b-41)', () => {
  it('a start and then the final of a 60-minute test at 100 percent are both accepted', async () => {
    const w = await sessionWorldV3({ grantedPct: 100, patch: DOUBLE });
    expect(await progress(w, progressV3(w, 'start', DOUBLE))).toBe('inserted');
    expect(session(w)).toMatchObject({
      state: 'in_progress',
      started_at: START,
      extra_time_seconds: 3600,
    });
    await final(w);
    expect(session(w)).toMatchObject({
      state: 'submitted',
      extra_time_seconds: 3600,
      server_deadline_at: atV3(7_200_000),
    });
  });

  it('a later message with another extra time is refused by a constant code and changes nothing', async () => {
    const w = await sessionWorldV3({ grantedPct: 100, patch: DOUBLE });
    await progress(w, progressV3(w, 'start', { extraTimeSeconds: 1800 }));
    const before = structuredClone(w.db.tables);
    await expect(final(w)).rejects.toThrow(/^mirror_session_mismatch$/);
    await expect(
      progress(w, progressV3(w, 'section', { ...DOUBLE, mirrorSeq: 2 })),
    ).rejects.toThrow(/^progress_session_mismatch$/);
    expect(w.db.tables).toEqual(before);
  });

  it('extra time past the decided grant is refused by the database', async () => {
    const w = await sessionWorldV3({ grantedPct: 25 });
    await expect(progress(w, progressV3(w, 'start', DOUBLE))).rejects.toMatchObject({
      message: 'progress_failed',
      code: '42501',
    });
  });

  it('a message of an edge that does not send the fields yet reads as no extra time and no device', async () => {
    const w = await sessionWorldV3();
    const { extraTimeSeconds, accommodationApplied, device, ...old } = progressV3(w, 'start');
    void [extraTimeSeconds, accommodationApplied, device];
    expect(await progress(w, old)).toBe('inserted');
    expect(session(w)).toMatchObject({
      extra_time_seconds: 0,
      accommodation_applied: false,
      device_policy: null,
      device_tier: null,
      input_method: null,
      monitoring_level: null,
    });
    // The final of the same session then brings the summary: the columns are filled once.
    await final(w);
    expect(session(w)).toMatchObject({ device_policy: 'dev-v1', device_tier: 2 });
  });
});

describe('the device summary and the accommodation flag (B-36, B-7)', () => {
  it('a later message fills every one of them when the first had none (D3-DB-3)', async () => {
    const w = await sessionWorldV3();
    const { accommodationApplied, device, ...bare } = progressV3(w, 'start');
    void [accommodationApplied, device];
    await progress(w, bare);
    await progress(w, progressV3(w, 'section', { mirrorSeq: 2, accommodationApplied: true }));
    expect(session(w)).toMatchObject({
      ...{ accommodation_applied: true, device_policy: 'dev-v1', device_tier: 2 },
      ...{ input_method: 'keyboard', monitoring_level: 'standard' },
    });
  });

  it('stores the policy, the tier, the input method and the level the tier sets', async () => {
    const w = await sessionWorldV3();
    await progress(w, progressV3(w, 'start', { accommodationApplied: true }));
    expect(session(w)).toMatchObject({
      accommodation_applied: true,
      device_policy: 'dev-v1',
      device_tier: 2,
      input_method: 'keyboard',
      monitoring_level: 'standard',
    });
  });

  it('an unknown tier has no number and the lowest level (E28)', async () => {
    const w = await sessionWorldV3();
    await progress(w, progressV3(w, 'start', { device: { ...DEVICE, tier: 'unknown' } }));
    expect(session(w)).toMatchObject({ device_tier: null, monitoring_level: 'low' });
  });

  it('a later message without them never clears what the first one set', async () => {
    const w = await sessionWorldV3();
    await progress(w, progressV3(w, 'start', { accommodationApplied: true }));
    const { accommodationApplied, device, ...later } = progressV3(w, 'section', { mirrorSeq: 2 });
    void [accommodationApplied, device];
    expect(await progress(w, later)).toBe('updated');
    expect(session(w)).toMatchObject({ accommodation_applied: true, device_tier: 2 });
  });

  it('nothing else of the summary is stored: no browser, camera, microphone or network', async () => {
    const w = await sessionWorldV3();
    await progress(w, progressV3(w, 'start'));
    const stored = JSON.stringify(w.db.tables['sessions']);
    for (const word of ['chrome', 'browser', 'cameraAvailable', 'micAvailable', 'network']) {
      expect(stored).not.toContain(word);
    }
    expect(session(w)?.['id']).toBe(V3.session);
  });
});

// AT-M3b-18 (specs/m3b-candidate-experience.md B-39, Q49; pre-flight W1-3; rule 3): what M3b's events may do to a band.
// `nudge.*`, `diary.entry` and `voice.*` never reach the input; a full-screen exit the candidate corrected after our reminder
// and up to 10 minutes of a hidden tab while the help panel is open count as nothing. That is input builder d1-input-v2,
// recorded with each result; a result made by d1-input-v1 is still computed as it was. The seeded rules of both kinds are not
// validated yet and could not move a band, so these tests validate them.
import type { EvidenceEventLineV3 } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { inTx, integrityHandlers, table } from './fake-db.test-helpers.js';
import { runIntegrity } from './handler.js';
import { INPUT_VERSION, MAX_HELP_HIDDEN_MS, notCounted } from './input-version.js';
import { loadSignals } from './load.js';
import { SQL } from './store.js';
import {
  D1_RULES,
  IDS,
  addQualityCard,
  at,
  fullscreenExit,
  heartbeat,
  integrityWorld,
  tabHidden,
  type IntegrityWorld,
  type IntegrityWorldOptions,
} from './world.test-helpers.js';

const MIN = 60_000;
const line = (
  gseq: number,
  offsetMs: number,
  body: Record<string, unknown>,
  streamId: string = IDS.streamA,
): EvidenceEventLineV3 =>
  ({ gseq, streamId, t: offsetMs, tServer: at(offsetMs), ...body }) as EvidenceEventLineV3;
const helpOpen = (gseq: number, offsetMs: number) => line(gseq, offsetMs, { kind: 'help.open' });
const helpClose = (gseq: number, offsetMs: number) => line(gseq, offsetMs, { kind: 'help.close' });
const shown = (gseq: number, offsetMs: number, nudgeNo = 1) =>
  line(gseq, offsetMs, { kind: 'nudge.shown', nudgeNo, key: 'fullscreen_exit' });
const corrected = (gseq: number, offsetMs: number, nudgeNo = 1) =>
  line(gseq, offsetMs, { kind: 'nudge.corrected', nudgeNo });

/** Both context-only rules validated and strong enough to raise a band alone. */
const world = async (
  lines: readonly EvidenceEventLineV3[],
  opts: IntegrityWorldOptions = {},
): Promise<IntegrityWorld> => {
  const w = await integrityWorld({ ...opts, lines });
  table(w.db, 'band_rule_versions')[0]!['rules'] = D1_RULES.rules.map((r) =>
    r.family === 'focus' ? { ...r, validated: true, severity: 'medium' } : r,
  );
  return w;
};
const run = (w: IntegrityWorld) =>
  inTx(w.db, w.message.orgId, integrityHandlers, (tx) =>
    runIntegrity(w.message, { tx, evidence: w.evidence }),
  );
const outcome = async (lines: readonly EvidenceEventLineV3[]) => {
  // One last sequence number for every case, so that two inputs differ by their events alone.
  const w = await world(lines, { lastEventSeq: 500 });
  await run(w);
  const r = table(w.db, 'results')[0];
  return {
    band: r?.['band'],
    hash: r?.['input_hash'],
    flags: table(w.db, 'flags').map((f) => [f['rule_id'], f['signal_seqs']]),
    timeline: table(w.db, 'timeline').length,
  };
};
const seqs = async (lines: readonly EvidenceEventLineV3[]) => {
  const w = await world(lines);
  return (await loadSignals(w.evidence, w.message)).map((s) => s.seq);
};

const BEATS = [heartbeat(1, 1_000), heartbeat(200, 1_700_000)];

describe('events that are never an input (AT-M3b-18)', () => {
  it('a session full of them has the band, input and timeline of one with none', async () => {
    const nSha256 = 'a'.repeat(64);
    const full: EvidenceEventLineV3[] = [
      ...BEATS,
      line(2, 2_000, { kind: 'voice.start', nSha256, item: 3, attempt: 1, mime: 'audio/mp4' }),
      line(3, 3_000, { kind: 'voice.fail', item: 3, attempt: 1, reason: 'track_ended' }),
      line(4, 4_000, { kind: 'voice.skip', nSha256, item: 4 }),
      ...Array.from({ length: 50 }, (_, i) =>
        line(10 + i, 5_000 + i, { kind: 'diary.entry', entry: 'someone_entered' }),
      ),
      helpOpen(70, 6_000),
      helpClose(71, 7_000),
      ...[1, 2, 3].flatMap((n) => [
        shown(80 + 2 * n, 8_000 + n, n),
        corrected(81 + 2 * n, 9_000 + n, n),
      ]),
    ];
    const none = await outcome(BEATS);
    expect(none).toMatchObject({ band: 'clear', flags: [], timeline: 0 });
    expect(await outcome(full)).toEqual(none);
  });

  it('the same exit or hidden tab without a nudge or an open panel raises the band', async () => {
    expect(await outcome([...BEATS, fullscreenExit(5, 10_000)])).toMatchObject({
      band: 'review',
      flags: [['D1-FULLSCREEN-EXIT', [5]]],
    });
    expect(await outcome([...BEATS, tabHidden(5, 100_000, MIN)])).toMatchObject({
      band: 'review',
      flags: [['D1-TAB-HIDDEN', [5]]],
    });
  });
});

describe('a corrected nudge is never a flag (B-26, B-39)', () => {
  it('an exit that the candidate corrected counts as no exit at all', async () => {
    const lines = [...BEATS, fullscreenExit(5, 10_000), shown(6, 10_100), corrected(7, 15_000)];
    expect(await outcome(lines)).toEqual(await outcome(BEATS));
  });

  it('each corrected nudge clears the one exit it answers, whatever else happened', async () => {
    const lines = [
      ...BEATS,
      ...[fullscreenExit(5, 10_000), shown(6, 10_100, 1), corrected(7, 15_000, 1)],
      ...[fullscreenExit(8, 20_000), shown(9, 20_100, 2)],
      ...[fullscreenExit(10, 30_000), shown(11, 30_100, 3), corrected(12, 31_000, 3)],
      fullscreenExit(13, 40_000), // the fourth exit has no nudge (at most three)
    ];
    expect(await seqs(lines)).toEqual([8, 13]);
  });

  it('a correction without its nudge, before the exit or sent twice clears nothing', async () => {
    expect(await seqs([...BEATS, fullscreenExit(5, 10_000), corrected(6, 11_000)])).toEqual([5]);
    expect(
      await seqs([...BEATS, shown(4, 9_000), corrected(5, 9_500), fullscreenExit(6, 10_000)]),
    ).toEqual([6]);
    const twice = [
      ...BEATS,
      ...[fullscreenExit(5, 10_000), fullscreenExit(6, 11_000), shown(7, 11_100)],
      ...[corrected(8, 12_000), corrected(9, 12_500)],
    ];
    expect(await seqs(twice)).toEqual([5]);
  });

  it('a nudge number counts once, so at most three exits are ever cleared (D3-SEC-2)', async () => {
    const round = (seq: number, no: number) => [
      fullscreenExit(seq, seq * 1_000),
      shown(seq + 1, seq * 1_000 + 100, no),
      corrected(seq + 2, seq * 1_000 + 200, no),
    ];
    const same = [...BEATS, ...round(10, 1), ...round(20, 1), ...round(30, 1)];
    expect(await seqs(same)).toEqual([20, 30]);
    const all = [1, 2, 3, 1, 2, 3].flatMap((no, i) => round(10 * (i + 1), no));
    expect(await seqs([...BEATS, ...all])).toEqual([40, 50, 60]);
  });

  it('three is the cap whatever numbers the events carry', () => {
    const events = [1, 2, 3, 4, 5].flatMap((no) => {
      const at = { streamId: IDS.streamA, t: no };
      return [
        { ...at, seq: no * 10, kind: 'fullscreen_exit' as const },
        { ...at, seq: no * 10 + 1, kind: 'nudge.shown' as const, nudgeNo: no },
        { ...at, seq: no * 10 + 2, kind: 'nudge.corrected' as const, nudgeNo: no },
      ];
    });
    expect([...notCounted(events)]).toEqual([10, 20, 30]);
  });

  it('the order is the sequence number, not the order in the file', async () => {
    const lines = [corrected(7, 15_000), fullscreenExit(5, 10_000), shown(6, 10_100), ...BEATS];
    expect(await seqs(lines)).toEqual([]);
  });
});

describe('a hidden tab while the help panel is open (B-39)', () => {
  it('counts as nothing up to 10 minutes in a session', async () => {
    const lines = [
      ...BEATS,
      ...[helpOpen(5, 10_000), tabHidden(6, 5 * MIN, 4 * MIN), helpClose(7, 5 * MIN + 1)],
      ...[helpOpen(8, 10 * MIN), tabHidden(9, 17 * MIN, 6 * MIN), helpClose(10, 17 * MIN + 1)],
    ];
    expect(4 * MIN + 6 * MIN).toBe(MAX_HELP_HIDDEN_MS);
    expect(await outcome(lines)).toEqual(await outcome(BEATS));
  });

  it('what goes past the 10 minutes is a normal signal', async () => {
    const lines = [
      ...BEATS,
      ...[helpOpen(5, 10_000), tabHidden(6, 8 * MIN, 7 * MIN), helpClose(7, 8 * MIN + 1)],
      ...[helpOpen(8, 10 * MIN), tabHidden(9, 15 * MIN, 4 * MIN), helpClose(10, 15 * MIN + 1)],
    ];
    expect(await seqs(lines)).toEqual([9]);
    expect(await seqs([...BEATS, helpOpen(5, 0), tabHidden(6, 12 * MIN, 11 * MIN)])).toEqual([6]);
  });

  it('only while the panel is open: hidden before it opened, or after it closed, is a normal signal', async () => {
    expect(await seqs([...BEATS, helpOpen(5, 60_000), tabHidden(6, 90_000, 40_000)])).toEqual([6]);
    expect(
      await seqs([...BEATS, helpOpen(5, 10_000), helpClose(6, 20_000), tabHidden(7, 90_000)]),
    ).toEqual([7]);
  });

  it.each([
    ['a reload, whose clock starts again', 1_000],
    ['a new connection, whose clock goes on', 70_000],
  ])('another stream closes the panel: %s (D3-SPEC-4)', async (_label, firstAt) => {
    const hidden = tabHidden(7, 200_000, 100_000);
    const open = [...BEATS, helpOpen(5, 60_000)];
    expect(await seqs([...open, hidden])).toEqual([]);
    expect(await seqs([...open, { ...hidden, streamId: IDS.streamB }])).toEqual([7]);
    // Also for a late event of the first stream: the window does not open again by itself.
    expect(await seqs([...open, heartbeat(6, firstAt, IDS.streamB), hidden])).toEqual([7]);
  });

  it('nothing but a hidden tab is excused there', async () => {
    const lines = [...BEATS, helpOpen(5, 10_000), fullscreenExit(6, 20_000), helpClose(7, 30_000)];
    expect(await seqs(lines)).toEqual([6]);
  });
});

describe('the builder is versioned (rule 3, W1-3)', () => {
  const EXIT = [...BEATS, fullscreenExit(5, 10_000), shown(6, 10_100), corrected(7, 15_000)];

  it('a new result records d1-input-v2', async () => {
    const w = await world(EXIT);
    await run(w);
    expect(INPUT_VERSION).toBe('d1-input-v2');
    expect(table(w.db, 'results')[0]?.['input_version']).toBe('d1-input-v2');
  });

  it('a stored d1-input-v1 result is finished with the builder that made it: the same band', async () => {
    const w = await world(EXIT, { meetsCutoff: null });
    await run(w); // no quality card yet: result and awaiting card
    const v1 = await loadSignals(w.evidence, w.message, 'd1-input-v1');
    expect(v1.map((s) => s.seq)).toEqual([5]);
    // The row as d1-input-v1 would have stored it: with the exit in its input, so another hash and band.
    const old = await world([...BEATS, fullscreenExit(5, 10_000)], {
      meetsCutoff: null,
      lastEventSeq: 200,
    });
    await run(old);
    const [stored, before] = [table(w.db, 'results')[0]!, table(old.db, 'results')[0]!];
    expect(stored['input_hash']).not.toBe(before['input_hash']);
    Object.assign(stored, {
      ...{ input_hash: before['input_hash'], band: before['band'] },
      input_version: 'd1-input-v1',
    });
    table(w.db, 'integrity_cards')[0]!['band'] = before['band'];
    addQualityCard(w.db, true);
    await run(w);
    expect(table(w.db, 'integrity_cards')[0]).toMatchObject({
      review_state: 'reviewed',
      band: 'review',
    });
    expect(table(w.db, 'results')).toHaveLength(1);
    expect(table(w.db, 'results')[0]?.['input_version']).toBe('d1-input-v1');
  });

  it('a result of a builder this code does not know is never recomputed', async () => {
    const w = await world(EXIT, { meetsCutoff: null });
    await run(w);
    table(w.db, 'results')[0]!['input_version'] = 'd1-input-v9';
    addQualityCard(w.db, true);
    await expect(run(w)).rejects.toThrow(/^integrity_unknown_input_version$/);
  });
});

describe('a candidate who withdrew is not banded (W0-24)', () => {
  it('an answer other than yes or no stops the stage', async () => {
    const w = await world(BEATS);
    const handlers = { ...integrityHandlers, [SQL.withdrawn]: () => [] };
    await expect(
      inTx(w.db, w.message.orgId, handlers, (tx) =>
        runIntegrity(w.message, { tx, evidence: w.evidence }),
      ),
    ).rejects.toThrow(/^integrity_bad_withdrawal$/);
    expect(table(w.db, 'results')).toHaveLength(0);
  });

  it('the stage ends before it reads the events and writes nothing', async () => {
    const w = await world([...BEATS, fullscreenExit(5, 10_000)]);
    table(w.db, 'sessions')[0]!['invitation_id'] = IDS.invitation;
    table(w.db, 'withdrawal_requests').push({ org_id: IDS.org, invitation_id: IDS.invitation });
    const gets = w.evidence.gets;
    await run(w);
    expect(w.evidence.gets).toBe(gets);
    for (const t of ['signals', 'results', 'flags', 'integrity_cards', 'idempotency_keys']) {
      expect([t, table(w.db, t).length]).toEqual([t, 0]);
    }
  });

  it('nor is a card that waited for its quality card finished after the withdrawal', async () => {
    const w = await world([...BEATS, fullscreenExit(5, 10_000)], { meetsCutoff: null });
    table(w.db, 'sessions')[0]!['invitation_id'] = IDS.invitation;
    await run(w);
    addQualityCard(w.db, true);
    table(w.db, 'withdrawal_requests').push({ org_id: IDS.org, invitation_id: IDS.invitation });
    await run(w);
    expect(table(w.db, 'integrity_cards')[0]?.['review_state']).toBe('awaiting_quality');
    expect(table(w.db, 'flags')).toHaveLength(0);
  });
});

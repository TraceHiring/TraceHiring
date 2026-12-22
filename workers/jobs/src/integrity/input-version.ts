// The integrity input builder's versions, and what d1-input-v2 leaves out (specs/m3b-candidate-experience.md B-39, Q49;
// rule 3). Pure. A stored result keeps the version it was computed with (integrity.results.input_version) and is only ever
// computed again with that one, so a change here is a new version, never an edit.
//   d1-input-v1: every signal counts (D1 to M3a).
//   d1-input-v2: a signal counts as nothing when it is
//     - a full-screen exit that the candidate corrected after our reminder: the first `nudge.corrected` of each nudge number,
//       if that nudge was shown, clears the last exit before it, at most three in a session (B-26);
//     - a hidden tab inside a help window: from `help.open` to `help.close`, or to the first event of another stream (a
//       reload, or a new connection), hidden no earlier than the panel opened. At most 10 minutes of it in a session; one
//       that would go past them counts in full.
// The help and nudge events themselves, diary entries and voice events are never signals, under either version. All of these
// are client-reported (B-40), so they may only take away a client-reported signal of the same kind, within these bounds.
export const INPUT_VERSIONS = ['d1-input-v1', 'd1-input-v2'] as const;
export type InputVersion = (typeof INPUT_VERSIONS)[number];
/** The builder of every new result. */
export const INPUT_VERSION: InputVersion = 'd1-input-v2';
export const isInputVersion = (value: unknown): value is InputVersion =>
  (INPUT_VERSIONS as readonly unknown[]).includes(value);

/** How much hidden time inside help windows a session may leave out. */
export const MAX_HELP_HIDDEN_MS = 10 * 60_000;
/** How many corrected exits a session may leave out: one per nudge (B-26). */
export const MAX_CORRECTED_EXITS = 3;

/** An event that decides what counts. `t` is the clock of its stream in ms. */
export type ContextEvent = { seq: number; streamId: string; t: number } & (
  | { kind: 'help.open' | 'help.close' | 'fullscreen_exit' }
  | { kind: 'nudge.shown' | 'nudge.corrected'; nudgeNo: number }
  | { kind: 'tab_hidden'; ms: number }
  /** The first event of a stream, whatever its kind. */
  | { kind: 'stream' }
);

/** The sequence numbers of the signals that d1-input-v2 leaves out. */
export const notCounted = (events: readonly ContextEvent[]): Set<number> => {
  const out = new Set<number>();
  const exits: number[] = [];
  const shown = new Set<number>();
  const corrected = new Set<number>();
  let help: { streamId: string; since: number } | null = null;
  let excused = 0;
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    if (help !== null && e.streamId !== help.streamId) help = null;
    switch (e.kind) {
      case 'stream':
        break;
      case 'help.open':
        help ??= { streamId: e.streamId, since: e.t };
        break;
      case 'help.close':
        help = null;
        break;
      case 'fullscreen_exit':
        exits.push(e.seq);
        break;
      case 'nudge.shown':
        shown.add(e.nudgeNo);
        break;
      case 'nudge.corrected': {
        if (!shown.has(e.nudgeNo) || corrected.has(e.nudgeNo)) break;
        if (corrected.size >= MAX_CORRECTED_EXITS) break;
        corrected.add(e.nudgeNo);
        const exit = exits.pop();
        if (exit !== undefined) out.add(exit);
        break;
      }
      case 'tab_hidden':
        if (help !== null && e.t - e.ms >= help.since && excused + e.ms <= MAX_HELP_HIDDEN_MS) {
          excused += e.ms;
          out.add(e.seq);
        }
        break;
    }
  }
  return out;
};

// The integrity input builder's versions, and what d1-input-v2 leaves out (specs/m3b-candidate-experience.md B-39, Q49;
// rule 3). Pure. A stored result keeps the version it was computed with (integrity.results.input_version) and is only ever
// computed again with that one, so a change here is a new version, never an edit.
//   d1-input-v1: every signal counts (D1 to M3a).
//   d1-input-v2: a signal counts as nothing when it is
//     - a full-screen exit that the candidate corrected after our reminder: each `nudge.corrected`, for a nudge that was
//       shown, clears the last exit before it (at most three: the session object numbers the nudges 1 to 3);
//     - a hidden tab inside a help window: from `help.open` to `help.close`, hidden no earlier than the panel opened. At
//       most 10 minutes of it in a session; one that would go past them counts in full.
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

/** An event that decides what counts. `t` is the page's own clock in ms: it goes on over a reconnect, not over a reload. */
export type ContextEvent = { seq: number; t: number } & (
  | { kind: 'help.open' | 'help.close' | 'fullscreen_exit' }
  | { kind: 'nudge.shown' | 'nudge.corrected'; nudgeNo: number }
  | { kind: 'tab_hidden'; ms: number }
  /** The first event of a stream: a new page's clock starts again. */
  | { kind: 'stream' }
);

/** The sequence numbers of the signals that d1-input-v2 leaves out. */
export const notCounted = (events: readonly ContextEvent[]): Set<number> => {
  const out = new Set<number>();
  const exits: number[] = [];
  const shown = new Set<number>();
  let helpSince: number | null = null;
  let excused = 0;
  // A stream's first event comes before that event itself.
  const ordered = [...events].sort(
    (a, b) => a.seq - b.seq || Number(b.kind === 'stream') - Number(a.kind === 'stream'),
  );
  for (const e of ordered) {
    switch (e.kind) {
      case 'stream':
        if (helpSince !== null && e.t < helpSince) helpSince = null;
        break;
      case 'help.open':
        helpSince ??= e.t;
        break;
      case 'help.close':
        helpSince = null;
        break;
      case 'fullscreen_exit':
        exits.push(e.seq);
        break;
      case 'nudge.shown':
        shown.add(e.nudgeNo);
        break;
      case 'nudge.corrected': {
        const exit = shown.delete(e.nudgeNo) ? exits.pop() : undefined;
        if (exit !== undefined) out.add(exit);
        break;
      }
      case 'tab_hidden':
        if (helpSince !== null && e.t - e.ms >= helpSince && excused + e.ms <= MAX_HELP_HIDDEN_MS) {
          excused += e.ms;
          out.add(e.seq);
        }
        break;
    }
  }
  return out;
};

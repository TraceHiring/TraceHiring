// The scratchpad, the diary, the help panel and the nudges of a session (specs/m3b-candidate-experience.md B-23 to B-26, W0-25,
// §3.4 limits). None of it is graded, none is a flag, and none of it can cost an answer: an event that does not fit is
// acknowledged and not stored. The scratchpad's text leaves the object once, as `scratchpad.json` at the end of the test.
import { isStorableText } from '@trace/shared/contracts/candidate';
import { SCRATCH_MAX_CHARS } from '@trace/shared/contracts/m3b';
import type { DiaryKind } from '@trace/shared/contracts/m3b';
import type { SessionKv } from './session-core.js';
import { applySplice, iso, type EventBody } from './session-evidence.js';

export const DIARY_MAX = 50;
export const NUDGES_MAX = 3;

type NoteEvent = Extract<
  EventBody,
  {
    kind:
      | 'scratch.text'
      | 'diary.entry'
      | 'help.open'
      | 'help.close'
      | 'nudge.shown'
      | 'nudge.corrected';
  }
>;
const KINDS: ReadonlySet<EventBody['kind']> = new Set<NoteEvent['kind']>([
  ...(['scratch.text', 'diary.entry', 'help.open', 'help.close'] as const),
  ...(['nudge.shown', 'nudge.corrected'] as const),
]);
export const isNoteEvent = (body: EventBody): body is NoteEvent => KINDS.has(body.kind);

interface Pad {
  text: string;
  /** The stream that changed it last, and when. */
  streamId: string;
  at: number;
}
interface Marks {
  diary: { entry: DiaryKind; at: number }[];
  nudges: { key: 'fullscreen_exit'; shownAt: number; endedAt: number | null }[];
}

const K = { pad: 'scratch', marks: 'notes' } as const;
const marksOf = (kv: SessionKv): Marks => kv.get<Marks>(K.marks) ?? { diary: [], nudges: [] };

/** The scratchpad's text, or null when it was never used. */
export const scratchText = (kv: SessionKv): string | null => kv.get<Pad>(K.pad)?.text ?? null;
export const nudgesShown = (kv: SessionKv): number => marksOf(kv).nudges.length;
/**
 * What the page shows of them after a reload: the reminders so far and the text its next edit goes into. A finished session's
 * view has no text of the candidate (SEC-C1b-5), its own notes included.
 */
export const notesView = (
  kv: SessionKv,
  finished: boolean,
  captured?: readonly string[],
): { nudgesShown?: number; scratch?: string } => {
  const scratch = finished ? null : scratchText(kv);
  return { ...nudgesView(kv, captured), ...(scratch === null ? {} : { scratch }) };
};
/** The reminders so far, or nothing where the test stores no full-screen exits (W0-25). `captured` absent: a D1 test. */
export const nudgesView = (kv: SessionKv, captured?: readonly string[]) =>
  captured === undefined || captured.includes('fullscreen_exit')
    ? { nudgesShown: nudgesShown(kv) }
    : {};
/** `diary[]` and `nudges[]` of a last message, at the object's times. */
export const notesMirror = (kv: SessionKv) => {
  const { diary, nudges } = marksOf(kv);
  return {
    diary: diary.map((d, i) => ({ seq: i + 1, kind: d.entry, occurredAt: iso(d.at) })),
    nudges: nudges.map((n, i) => ({
      nudgeNo: i + 1,
      key: n.key,
      shownAt: iso(n.shownAt),
      endedAt: n.endedAt === null ? null : iso(n.endedAt),
    })),
  };
};

export interface NoteContext {
  now: number;
  streamId: string;
  /** When the event's stream was opened, if it is carried from an older one. */
  carriedFrom: number | null;
  /** The test stores this signal (M1 R5-59 c). */
  captures: (signal: 'fullscreen_exit') => boolean;
}

/** One batch's notes: kept here until the batch is accepted whole. */
export class Notes {
  readonly #kv: SessionKv;
  #pad: Pad | undefined;
  #marks: Marks;
  #changed = { pad: false, marks: false };

  constructor(kv: SessionKv) {
    this.#kv = kv;
    this.#pad = kv.get<Pad>(K.pad);
    this.#marks = marksOf(kv);
  }

  /** Whether the event is stored. */
  take(body: NoteEvent, ctx: NoteContext): boolean {
    switch (body.kind) {
      case 'help.open':
      case 'help.close':
        return true;
      case 'scratch.text':
        return this.#splice(body, ctx);
      case 'diary.entry': {
        const { diary } = this.#marks;
        if (diary.length >= DIARY_MAX) return false;
        return this.#mark({ diary: [...diary, { entry: body.entry, at: ctx.now }] });
      }
      case 'nudge.shown': {
        // A test that stores no full-screen exits stores no reminder of one either (W0-25).
        const { nudges } = this.#marks;
        if (!ctx.captures(body.key) || body.nudgeNo !== nudges.length + 1) return false;
        if (nudges.length >= NUDGES_MAX) return false;
        const shown = { key: body.key, shownAt: ctx.now, endedAt: null };
        return this.#mark({ nudges: [...nudges, shown] });
      }
      case 'nudge.corrected': {
        const nudge = this.#marks.nudges[body.nudgeNo - 1];
        if (nudge === undefined || nudge.endedAt !== null) return false;
        const ended = { ...nudge, endedAt: Math.max(ctx.now, nudge.shownAt) };
        const nudges = this.#marks.nudges.map((n) => (n === nudge ? ended : n));
        return this.#mark({ nudges });
      }
    }
  }

  #mark(change: Partial<Marks>): true {
    this.#marks = { ...this.#marks, ...change };
    this.#changed.marks = true;
    return true;
  }

  #splice(body: Extract<NoteEvent, { kind: 'scratch.text' }>, ctx: NoteContext): boolean {
    const pad = this.#pad;
    // As for an answer (M3a W2-15): a carried edit was made on a text another page has changed since.
    const outdated =
      ctx.carriedFrom !== null &&
      pad !== undefined &&
      pad.streamId !== ctx.streamId &&
      pad.at > ctx.carriedFrom;
    const text = outdated ? null : applySplice(pad?.text ?? '', body.p, body.d, body.i);
    if (text === null || text.length > SCRATCH_MAX_CHARS || !isStorableText(text)) return false;
    this.#pad = { text, streamId: ctx.streamId, at: ctx.now };
    this.#changed.pad = true;
    return true;
  }

  store(): void {
    if (this.#changed.pad) this.#kv.put(K.pad, this.#pad);
    if (this.#changed.marks) this.#kv.put(K.marks, this.#marks);
  }
}

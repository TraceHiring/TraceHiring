// How the jobs account for every leaf of a session's chain (specs/m4-capture-integrity.md M4-7 a, DC-M4-5, ruling A4-1), exported as
// "@trace/shared/evidence-check". Pure: no storage, no clock.
// Every event the session object stored has one leaf in `chain.ndjson`. This file says how each leaf is accounted for:
//   - `events.ndjson` line: the leaf is the hash of the line (verifyEventLines);
//   - an answer edit or choice: opened here from its `edits.ndjson` line, which carries that one event's own salt;
//   - every other kind without a line: a closed line with the finished leaf, its number and its kind. Its content is NOT
//     checked again, only that the leaf is the one the chain holds.
// A salt opens one event whose text stands next to it. It must never leave this file: strip it (`withoutSalt`) before a line goes
// anywhere else (a deriver, a replay, an export, a log), and delete `edits.ndjson` in the same step as answers, mirror and chain.
import { z } from 'zod';
import { canonicalJson } from './canonical-json.js';
import { InputClass } from './contracts-m4.js';
import type { ChainLeaves } from './session-chain.js';
import { sha256HexSync } from './sha256-sync.js';

const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const Position = z.int().min(1);
const Count = z.int().min(0);
const Head = {
  gseq: Position,
  streamId: z.uuid(),
  seq: Position,
  t: Count,
  tServer: z.iso.datetime(),
  item: Position,
  nSha256: Sha256Hex,
  refused: z.literal(true).optional(),
  /** This event's own salt. */
  salt: Sha256Hex,
};
/** `kind` is the event's own name, so the leaf's text is the line's own canonical JSON. */
const TextLine = z.strictObject({
  ...Head,
  kind: z.literal('answer.text'),
  p: Count,
  d: Count,
  i: z.string(),
  len: Count.optional(),
  c: InputClass.optional(),
});
const ChoiceLine = z.strictObject({
  ...Head,
  kind: z.literal('answer.choice'),
  option: z.string().nullable(),
});
/**
 * The kinds that are stored, have a leaf and no line. A new kind without a line is a change here. `of` is the session object's
 * word and is NOT attested: a closed line only proves that the leaf exists. So the replay of the opened edits against
 * `final.json` always runs after this check, and S2's test compares kinds and counts with the stored events.
 */
export const CLOSED_KINDS = [
  'section.finish',
  'scratch.text',
  'answer.voice',
  'probe.text',
  'probe.skip',
] as const;
const ClosedLine = z.strictObject({
  gseq: Position,
  kind: z.literal('closed'),
  of: z.enum(CLOSED_KINDS),
  leaf: Sha256Hex,
});
export const EditLineV1 = z.discriminatedUnion('kind', [TextLine, ChoiceLine, ClosedLine]);
export type EditLineV1 = z.infer<typeof EditLineV1>;
export type OpenEditLine = Exclude<EditLineV1, { kind: 'closed' }>;

/** The leaf of an opened answer event: what eventLeaf(stored, leafKey) gives, without the key. */
export const answerLeafOf = (line: OpenEditLine): string => sha256HexSync(canonicalJson(line));

export type SaltlessEdit =
  | Omit<Extract<OpenEditLine, { kind: 'answer.text' }>, 'salt'>
  | Omit<Extract<OpenEditLine, { kind: 'answer.choice' }>, 'salt'>;
/** What everybody but this check gets. */
export const withoutSalt = (line: OpenEditLine): SaltlessEdit => {
  const { salt, ...rest } = line;
  void salt;
  return rest;
};

export type EvidenceCheck =
  | { ok: true; edits: SaltlessEdit[]; opened: number; closed: number }
  | {
      ok: false;
      reason: 'malformed' | 'order' | 'gap' | 'missing' | 'twice' | 'unknown' | 'leaf';
      gseq: number;
    };

/**
 * Whether every event number from 1 to `lastEventSeq` (sessions.last_event_seq) has a leaf in the (verified) chain and is accounted for
 * exactly once. `leaves`: `chainLeaves` of the verified chain, null there is damage too; `eventNumbers`: the gseq of the `events.ndjson` lines, already
 * checked by verifyEventLines. For sessions of bundle `b2` only: they start after M3a, so no event of theirs stands before the
 * chain, and a line or number outside it is damage like any other. A failure means that Trace's evidence is damaged: alert, no
 * band, never a flag on the candidate.
 */
export const checkEditLines = (
  leaves: ChainLeaves,
  lastEventSeq: number,
  eventNumbers: ReadonlySet<number>,
  lines: readonly string[],
): EvidenceCheck => {
  for (let gseq = 1; gseq <= lastEventSeq; gseq += 1) {
    if (!leaves.has(gseq)) return { ok: false, reason: 'gap', gseq };
  }
  if (leaves.size !== lastEventSeq) return { ok: false, reason: 'gap', gseq: lastEventSeq + 1 };
  const seen = new Set<number>();
  const edits: SaltlessEdit[] = [];
  let [last, closed] = [0, 0];
  for (const text of lines) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, reason: 'malformed', gseq: last };
    }
    const parsed = EditLineV1.safeParse(json);
    if (!parsed.success || canonicalJson(parsed.data) !== text) {
      return { ok: false, reason: 'malformed', gseq: last };
    }
    const line = parsed.data;
    const { gseq } = line;
    if (gseq <= last) return { ok: false, reason: 'order', gseq };
    last = gseq;
    if (eventNumbers.has(gseq)) return { ok: false, reason: 'twice', gseq };
    const leaf = leaves.get(gseq);
    if (leaf === undefined) return { ok: false, reason: 'unknown', gseq };
    if ((line.kind === 'closed' ? line.leaf : answerLeafOf(line)) !== leaf) {
      return { ok: false, reason: 'leaf', gseq };
    }
    if (line.kind === 'closed') closed += 1;
    else edits.push(withoutSalt(line));
    seen.add(gseq);
  }
  for (const gseq of leaves.keys()) {
    if (!seen.has(gseq) && !eventNumbers.has(gseq)) return { ok: false, reason: 'missing', gseq };
  }
  return { ok: true, edits, opened: edits.length, closed };
};

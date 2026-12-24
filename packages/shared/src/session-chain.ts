// The per-session hash chain (specs/m3a-session-authority.md A-10, §3.5): one entry per acknowledged batch that stored
// an event and per server transition. Nothing in an entry is content: a batch holds hashes of its events, and a
// transition's `data` holds ids, counts, positions and DO times only (SEC-11, rules 7 and 8). The hash of an event
// without an `events.ndjson` line is salted with a key only the session's object holds, so the chain does not confirm a
// guess of its content either (FX-5).
import { z } from 'zod';
import { canonicalJson } from './canonical-json.js';
import { SessionState } from './contracts-candidate.js';
import { RetakeReason } from './contracts-m3b.js';
import {
  ClientEventV4,
  EvidenceEventLineV4,
  PauseEnd,
  PauseReason,
  TicketKind,
} from './contracts-m4.js';
import { sha256HexSync } from './sha256-sync.js';

const Uuid = z.uuid();
const Time = z.iso.datetime();
const Position = z.int().min(1);
const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * The names a transition's `data` may use: ids, counts, positions and DO times. An allow-list, because no list of refused
 * names covers every way to spell an address or a device. Stored chains are verified against it, so a name is only ever
 * added here, never renamed or removed.
 */
const DATA_KEYS: ReadonlySet<string> = new Set([
  // The session's counters and times (SessionAuthorityMirror)
  ...[
    'policyId',
    'creditedSeconds',
    'creditedResumes',
    'reloginCount',
    'amnestyRelogins',
    'streamCount',
  ],
  ...[
    'outageCount',
    'outageSecondsSum',
    'outagesNearThreshold',
    'pausedEditRefusals',
    'nonceMismatches',
  ],
  ...[
    'clockRegressions',
    'chainHead',
    'chainLength',
    'lastEventSeq',
    'suspendedAt',
    'tailWindowEnd',
  ],
  // One outage, one section's credit, one tail
  ...[
    'from',
    'to',
    'seconds',
    'credited',
    'endedBy',
    'servedBefore',
    'sectionId',
    'sectionCreditSeconds',
  ],
  ...['streamId', 'events', 'delaySeconds'],
  // The session's ids and state
  ...[
    'mirrorSeq',
    'kind',
    'sessionId',
    'orgId',
    'invitationId',
    'testVersionId',
    'rulesetVersionId',
    'consentId',
  ],
  ...['receiptRef', 'state', 'startedAt', 'deadlineAt'],
  'amnesty', // SR2-5: the `relogin` transition's
  // M3a BUILD 2 (C1): the streams an outage or a suspension retires, the active stream (null once suspended, SR2-1)
  // and whether a re-login consumed a credited resume (A-5)
  ...['retiredStreamIds', 'activeStreamId', 'resumeConsumed'],
  // M3b (§3.4): a recording completed, a retake, and what the settle window left
  ...['position', 'attempt', 'chunks', 'bytes', 'failure', 'complete', 'incomplete'],
  // M4 (§4.2, A4-9): which ticket, and how long a Strict pause was
  ...['ticketNo', 'pausedSeconds'],
]);
const DataKey = z.string().refine((key) => DATA_KEYS.has(key), { message: 'unknown_key' });
/** The only strings are ids, times and fixed words, so no text, nonce, key, hash or address fits. */
const DataValue = z.union([
  z.int(),
  z.boolean(),
  z.null(),
  Uuid,
  Time,
  z.string().regex(/^conn-v[0-9]{1,4}$/),
  SessionState,
  z.enum(['contact', 'suspend']),
  RetakeReason,
  TicketKind,
  PauseReason,
  PauseEnd,
  z.array(Position).max(100),
  z.array(Uuid).max(50),
]);

export const ChainTransitionData = z
  .record(DataKey, DataValue)
  .refine((data) => Object.keys(data).length <= 20, { message: 'too_many_keys' });
export type ChainTransitionData = z.infer<typeof ChainTransitionData>;

const ChainBatch = z
  .strictObject({
    n: Position,
    kind: z.literal('batch'),
    at: Time,
    streamId: Uuid,
    /** True for an origin carry (A-13). */
    origin: z.boolean(),
    fromGseq: Position,
    toGseq: Position,
    leaves: z.array(Sha256Hex).min(1).max(100),
  })
  // The DO numbers every stored event of a batch in one block, so there is one leaf per gseq.
  .refine((entry) => entry.leaves.length === entry.toGseq - entry.fromGseq + 1, {
    message: 'one leaf per stored event',
  });
const ChainTransition = z.strictObject({
  n: Position,
  kind: z.enum([
    'start',
    'relogin',
    'outage',
    'suspend',
    'tail_close',
    'finalise',
    // M3b (§3.4)
    'voice_complete',
    'retake',
    'withdraw',
    'withdraw_after_end',
    'settle',
    // M4 (§4.2). `accommodation` has no data: nobody may read here that, or which, help was asked for.
    'ticket',
    'strict_pause',
    'probe',
    'accommodation',
  ]),
  at: Time,
  data: ChainTransitionData,
});
const saysNothing = (entry: { kind: string; data?: object }): boolean =>
  entry.kind !== 'accommodation' || Object.keys(entry.data ?? {}).length === 0;
const SAYS_NOTHING = { message: 'an accommodation entry has no data' };

/** Entry `n` of a session's chain (from 1). */
export const ChainEntry = z
  .discriminatedUnion('kind', [ChainBatch, ChainTransition])
  .refine(saysNothing, SAYS_NOTHING);
export type ChainEntry = z.infer<typeof ChainEntry>;

const ChainLine = z
  .discriminatedUnion('kind', [
    ChainBatch.safeExtend({ prev: Sha256Hex, hash: Sha256Hex }),
    ChainTransition.extend({ prev: Sha256Hex, hash: Sha256Hex }),
  ])
  .refine(saysNothing, SAYS_NOTHING);

// ---- Hashing (§3.5). All synchronous: the DO links an entry inside the transaction that stores it. ---------------

const TAG = 'trace.chain.v1\n';

/** h0 of a session's chain. */
export const chainGenesis = (sessionId: string): string => sha256HexSync(TAG + sessionId);

/** h(n) from h(n-1) and entry n. Throws on an entry the contract refuses (a fraction, a network field, a text). */
export const chainLink = (prev: string, entry: ChainEntry): string =>
  sha256HexSync(`${TAG}${Sha256Hex.parse(prev)}\n${canonicalJson(ChainEntry.parse(entry))}`);

/** Entry n's line in `chain.ndjson` (no newline): its canonical JSON with `prev` and `hash`. */
export const chainLine = (prev: string, entry: ChainEntry): string =>
  canonicalJson({ ...ChainEntry.parse(entry), prev, hash: chainLink(prev, entry) });

/** A client event without its stream envelope. */
type ClientEventBody<E> = E extends unknown ? Omit<E, 'seq' | 't'> : never;

/** One event as the DO stores it (workers/edge/src/session-evidence.ts `StoredEvent`). */
export interface StoredSessionEvent {
  /** The session's own counter. */
  gseq: number;
  streamId: string;
  /** The stream's own counter. */
  seq: number;
  /** The client's offset, ms. */
  t: number;
  /** When the DO accepted the event, epoch ms. */
  tServer: number;
  body: ClientEventBody<ClientEventV4>;
  /** An answer acknowledged but never applied (M1 R5-20). */
  refused?: true;
}

const StoredEnvelope = z.strictObject({
  gseq: Position,
  streamId: Uuid,
  seq: Position,
  t: z.int().min(0),
  tServer: z.int().min(0).max(8.64e15),
  // `seq` and `t` are the envelope's. The other keys are ClientEventV4's to check.
  body: z.looseObject({ seq: z.undefined().optional(), t: z.undefined().optional() }),
  refused: z.literal(true).optional(),
});

/**
 * The leaf text's fields: every field of the stored event, flat, with `tServer` as ISO time and without `seq` on a
 * signal or heartbeat (they have an `events.ndjson` line, which does not carry it). Throws on a field the contract
 * does not know, which would otherwise be stored and attested by nothing.
 */
const leafFields = (stored: StoredSessionEvent) => {
  const { gseq, streamId, seq, t, tServer, body, refused } = StoredEnvelope.parse(stored);
  const event = ClientEventV4.parse({ ...body, seq, t });
  // M4-29: the object takes it as a change of its rules and gives it no number, so no file and no leaf can hold it.
  if (event.kind === 'accommodation.declare') throw new TypeError('eventLeaf: never stored');
  const at = { gseq, streamId, tServer: new Date(tServer).toISOString() };
  const answer =
    event.kind === 'answer.text' || event.kind === 'answer.choice' || event.kind === 'answer.voice';
  if (refused !== undefined && !answer) throw new TypeError('eventLeaf: only an answer is refused');
  if (event.kind === 'signal' || event.kind === 'heartbeat') {
    return { line: EvidenceEventLineV4.parse({ ...body, ...at, t }) };
  }
  if (
    event.kind === 'section.finish' ||
    event.kind === 'scratch.text' ||
    event.kind === 'probe.text' ||
    event.kind === 'probe.skip'
  ) {
    return { line: null, fields: { ...at, ...event } };
  }
  if (!answer) {
    // M3b's other kinds have a line; the serve nonce of a voice start or skip stands there as its hash.
    // A skip's reason has no place there (W0-19).
    // Nor has the page's own name for a recording (W3-LOW-1).
    const { n, ...rest } = body as { n?: string; reason?: string; recording?: string };
    if (event.kind === 'voice.skip') delete rest.reason;
    delete rest.recording;
    const serve = n === undefined ? {} : { nSha256: sha256HexSync(n) };
    return { line: EvidenceEventLineV4.parse({ ...rest, ...serve, ...at, t }) };
  }
  const { n, ...fields } = event;
  return {
    line: null,
    fields: {
      ...at,
      ...fields,
      nSha256: sha256HexSync(n),
      ...(refused === undefined ? {} : { refused }),
    },
  };
};

/**
 * The salt of the leaf at `gseq` (FX-5). One per event, so an event can be opened with its own salt while the key, and
 * with it every other event, stays closed.
 */
export const leafSalt = (leafKey: string, gseq: number): string =>
  sha256HexSync(`${Sha256Hex.parse(leafKey)}\n${gseq}`);

/** The event's line in `events.ndjson`, or null for the kinds that have none: an answer or a finish (L-21). */
export const evidenceLineOf = (stored: StoredSessionEvent): EvidenceEventLineV4 | null =>
  leafFields(stored).line;

const lineLeaf = (line: EvidenceEventLineV4): string => sha256HexSync(canonicalJson(line));

/**
 * The leaf of a stored event, the one way to make it (C1 writes it, M4 checks it).
 *
 * - A signal or heartbeat: the hash of its `events.ndjson` line's canonical JSON, so the file alone recomputes it.
 *   That line has no `seq`, so the leaf does not attest it; `gseq` keeps the order. `leafKey` plays no part.
 * - An answer or a finish, which has no line: all of it, with `seq` and, on a refused answer, `refused: true`. The
 *   serve nonce `n` is named by `nSha256` only (SEC-11). An answer without one throws: no batch carries one (W2-4), and
 *   the answers a session stored before M3a are not attested (W1-18). Its fields have few likely values and the rest is
 *   in the files, so it also hashes `salt = SHA256(leafKey + "\n" + gseq)` (FX-5).
 *
 * `leafKey` is the session's own: 32 random bytes as lower-case hex, kept in its object's storage and nowhere else.
 */
export const eventLeaf = (stored: StoredSessionEvent, leafKey: string): string => {
  const { line, fields } = leafFields(stored);
  if (line !== null) return lineLeaf(line);
  return sha256HexSync(canonicalJson({ ...fields, salt: leafSalt(leafKey, stored.gseq) }));
};

// ---- Verification ------------------------------------------------------------------------------------------------

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * A chain line, or null unless its text is exactly the canonical JSON of what was parsed. Compared with the parsed
 * copy, which is what gets hashed, and not with the raw JSON: zod drops an own `__proto__` key without a word.
 */
const readChainLine = (text: string): z.infer<typeof ChainLine> | null => {
  const parsed = ChainLine.safeParse(parseJson(text));
  return parsed.success && canonicalJson(parsed.data) === text ? parsed.data : null;
};

/** An `events.ndjson` line, or null unless its text is JSON as the DO writes it: no space, no repeated key. */
const readEventLine = (text: string): EvidenceEventLineV4 | null => {
  const json = parseJson(text);
  const parsed = EvidenceEventLineV4.safeParse(json);
  return parsed.success && JSON.stringify(json) === text ? parsed.data : null;
};

export type ChainCheck =
  | { ok: true; head: string; length: number }
  | {
      ok: false;
      /** The first bad line, from 1; 0 when there is none. */
      line: number;
      reason: 'empty' | 'malformed' | 'number' | 'prev' | 'hash' | 'head';
    };

/**
 * Recomputes every link of `chain.ndjson`. An edited, reordered or inserted line, and a dropped one before the last,
 * fail by themselves. The chain holds no secret, so a cut-off end or a chain recomputed as a whole shows only against
 * the head and length the mirror stored at the time: pass them as `expected` whenever they are known.
 */
export const verifyChain = (
  sessionId: string,
  lines: readonly string[],
  expected?: { head: string; length: number },
): ChainCheck => {
  if (lines.length === 0) return { ok: false, line: 0, reason: 'empty' };
  let head = chainGenesis(sessionId);
  for (const [i, text] of lines.entries()) {
    const line = i + 1;
    const read = readChainLine(text);
    if (read === null) return { ok: false, line, reason: 'malformed' };
    const { prev, hash, ...entry } = read;
    if (entry.n !== line) return { ok: false, line, reason: 'number' };
    if (prev !== head) return { ok: false, line, reason: 'prev' };
    if (hash !== chainLink(prev, entry)) return { ok: false, line, reason: 'hash' };
    head = hash;
  }
  const { length } = lines;
  if (expected !== undefined && (expected.head !== head || expected.length !== length)) {
    return { ok: false, line: length, reason: 'head' };
  }
  return { ok: true, head, length };
};

declare const FROM_CHAIN: unique symbol;
/** Which leaf the chain holds for each event number. Only `chainLeaves` makes one. */
export type ChainLeaves = ReadonlyMap<number, string> & { readonly [FROM_CHAIN]: true };
/**
 * The leaves of a (verified) chain by event number, or null when a line is no chain line or a number stands twice. A map would hide
 * the second one, and the links of the chain hold all the same, so this is the only way to get it (W0-SEC-8). A number that is
 * missing is for the caller: the events of a session from before M3a stand before its chain.
 */
export const chainLeaves = (chainLines: readonly string[]): ChainLeaves | null => {
  const leaves = new Map<number, string>();
  let last = 0;
  for (const text of chainLines) {
    const line = readChainLine(text);
    if (line === null) return null;
    if (line.kind !== 'batch') continue;
    const { fromGseq, toGseq } = line;
    // The object numbers events upwards, so a batch that does not go on above the last one repeats a number.
    if (fromGseq <= last) return null;
    last = toGseq;
    line.leaves.forEach((leaf, i) => leaves.set(fromGseq + i, leaf));
  }
  return leaves as unknown as ChainLeaves;
};

/**
 * Whether every line of `events.ndjson` is the event whose leaf a batch of this (verified) chain holds at its gseq,
 * in gseq order. The file skips answer events (L-21), so a dropped line is not visible here: the mirror's
 * `evidence.eventsSha256` covers the whole file.
 */
export const verifyEventLines = (
  chainLines: readonly string[],
  eventLines: readonly string[],
): boolean => {
  const leaves = chainLeaves(chainLines);
  if (leaves === null) return false;
  let last = 0;
  for (const text of eventLines) {
    const event = readEventLine(text);
    if (event === null || event.gseq <= last) return false;
    last = event.gseq;
    if (leaves.get(last) !== lineLeaf(event)) return false;
  }
  return true;
};

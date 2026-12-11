// The per-session hash chain (specs/m3a-session-authority.md A-10, §3.5): one entry per acknowledged batch that stored
// an event and per server transition. Nothing in an entry is content: a batch holds hashes of its events, and a
// transition's `data` holds ids, counts, positions and DO times only (SEC-11, rules 7 and 8).
import { z } from 'zod';
import { canonicalJson } from './canonical-json.js';
import { EvidenceEventLine, SessionState } from './contracts-candidate.js';
import { sha256HexSync } from './sha256-sync.js';

const Uuid = z.uuid();
const Time = z.iso.datetime();
const Position = z.int().min(1);
const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

/** Network and device identity never enters the chain, under any spelling (`IP`, `clientIp`, `userAgent`, `cfRay`). */
const isNetworkKey = (key: string): boolean => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return (
    words.split(' ').some((word) => ['ip', 'ua', 'cf', 'asn'].includes(word)) ||
    ['ip', 'ua', 'cf', 'asn'].includes(key.toLowerCase()) ||
    key.toLowerCase().includes('useragent')
  );
};

const DataKey = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]{0,39}$/)
  .refine((key) => !isNetworkKey(key), { message: 'network_key' });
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
  kind: z.enum(['start', 'relogin', 'outage', 'suspend', 'tail_close', 'finalise']),
  at: Time,
  data: ChainTransitionData,
});

/** Entry `n` of a session's chain (from 1). */
export const ChainEntry = z.discriminatedUnion('kind', [ChainBatch, ChainTransition]);
export type ChainEntry = z.infer<typeof ChainEntry>;

const ChainLine = z.discriminatedUnion('kind', [
  ChainBatch.safeExtend({ prev: Sha256Hex, hash: Sha256Hex }),
  ChainTransition.extend({ prev: Sha256Hex, hash: Sha256Hex }),
]);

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

/**
 * One stored event, flat: its envelope (`gseq`, `streamId`, `t`, `tServer`, ...) and its content in one object. For a
 * signal or heartbeat that is exactly its `events.ndjson` line, so `verifyEventLines` can recompute the leaf.
 */
export type LeafEvent = Readonly<Record<string, string | number | boolean | null>>;

/**
 * The leaf of a stored event. The serve nonce `n` is replaced by `nSha256`, so M4 can check an answer's leaf without
 * the raw nonce (SEC-11). Throws on anything but flat text, integers, booleans and nulls: a nested body would hide
 * its nonce from the replacement.
 */
export const eventLeaf = (event: LeafEvent): string => {
  const masked: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(event)) {
    if (key === 'nSha256') throw new TypeError('eventLeaf: nSha256 is computed here');
    if (key === 'n') {
      if (typeof value !== 'string') throw new TypeError('eventLeaf: n is not a nonce');
      masked.nSha256 = sha256HexSync(value);
      continue;
    }
    const scalar = value === null || ['string', 'boolean'].includes(typeof value);
    if (!scalar && !Number.isSafeInteger(value)) {
      throw new TypeError('eventLeaf: a field is not text, an integer, a boolean or null');
    }
    masked[key] = value;
  }
  return sha256HexSync(canonicalJson(masked));
};

// ---- Verification ------------------------------------------------------------------------------------------------

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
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
    const json = parseJson(text);
    const parsed = ChainLine.safeParse(json);
    // Only the canonical bytes count: a re-spaced line or a repeated key is an edit.
    if (!parsed.success || canonicalJson(json) !== text) {
      return { ok: false, line, reason: 'malformed' };
    }
    const { prev, hash, ...entry } = parsed.data;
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

/**
 * Whether every line of `events.ndjson` is the event whose leaf a batch of this (verified) chain holds at its gseq,
 * in gseq order. The file skips answer events (L-21), so a dropped line is not visible here: the mirror's
 * `evidence.eventsSha256` covers the whole file.
 */
export const verifyEventLines = (
  chainLines: readonly string[],
  eventLines: readonly string[],
): boolean => {
  const leaves = new Map<number, string>();
  for (const text of chainLines) {
    const line = ChainLine.safeParse(parseJson(text));
    if (!line.success) return false;
    if (line.data.kind !== 'batch') continue;
    const { fromGseq } = line.data;
    line.data.leaves.forEach((leaf, i) => leaves.set(fromGseq + i, leaf));
  }
  let last = 0;
  for (const text of eventLines) {
    const event = EvidenceEventLine.safeParse(parseJson(text));
    if (!event.success || event.data.gseq <= last) return false;
    last = event.data.gseq;
    if (leaves.get(last) !== eventLeaf(event.data)) return false;
  }
  return true;
};

// The SessionDO's side of the hash chain (specs/m3a-session-authority.md A-10, §3.5): one link per stored batch and
// per server transition, computed with the synchronous SHA-256 inside the transaction that stores the batch or the
// transition, kept as `chain:<n>` with the head and length in meta, and written out as `chain.ndjson`. Entries carry
// ids, counts, positions, DO times and event hashes only: never a text, a nonce, a key, an address or a device field.
// The hashing, the entry contract and the leaf form live in `@trace/shared/session-chain` (the one way to make them).
import { canonicalJson } from '@trace/shared/canonical-json';
import {
  chainGenesis,
  chainLink,
  eventLeaf,
  type ChainEntry,
  type ChainTransitionData,
} from '@trace/shared/session-chain';
import type { SessionKv } from './session-core.js';
import { iso, type StoredEvent } from './session-evidence.js';

/** The head and length of a session's chain, kept in meta. */
export interface ChainHead {
  head: string;
  length: number;
}

export type TransitionKind = 'start' | 'relogin' | 'outage' | 'suspend' | 'tail_close' | 'finalise';

const CHAIN_PREFIX = 'chain:';
const chainKey = (n: number): string => `${CHAIN_PREFIX}${String(n).padStart(10, '0')}`;

/** An empty chain: h0 only. */
export const chainStart = (sessionId: string): ChainHead => ({
  head: chainGenesis(sessionId),
  length: 0,
});

/** Links entry n+1 and stores its `chain.ndjson` line. Throws on an entry the contract refuses (nothing stored). */
const append = (kv: SessionKv, chain: ChainHead, entry: ChainEntry): ChainHead => {
  const hash = chainLink(chain.head, entry);
  kv.put(chainKey(entry.n), canonicalJson({ ...entry, prev: chain.head, hash }));
  return { head: hash, length: entry.n };
};

/** A server transition (start, relogin, outage, suspend, tail_close, finalise) at DO time `at`. */
export const linkTransition = (
  kv: SessionKv,
  chain: ChainHead,
  kind: TransitionKind,
  at: number,
  data: ChainTransitionData,
): ChainHead => append(kv, chain, { n: chain.length + 1, kind, at: iso(at), data });

/**
 * The leaves of a batch's stored events, one per gseq, salted with the session's leaf key (FX-5). Throws (TypeError or a zod error) on an event the contract does
 * not know or a refused event that is not an answer, so nothing is ever stored unattested; the caller refuses the
 * batch before storing anything.
 */
export const leavesOf = (events: readonly StoredEvent[], leafKey: string): string[] =>
  events.map((event) => eventLeaf(event, leafKey));

/** One acknowledged batch that stored events (`origin`: an origin carry, A-13), with its precomputed leaves. */
export const linkBatch = (
  kv: SessionKv,
  chain: ChainHead,
  batch: {
    at: number;
    streamId: string;
    origin: boolean;
    events: readonly StoredEvent[];
    leaves: string[];
  },
): ChainHead => {
  const first = batch.events[0];
  const last = batch.events[batch.events.length - 1];
  if (first === undefined || last === undefined) return chain;
  return append(kv, chain, {
    n: chain.length + 1,
    kind: 'batch',
    at: iso(batch.at),
    streamId: batch.streamId,
    origin: batch.origin,
    fromGseq: first.gseq,
    toGseq: last.gseq,
    leaves: batch.leaves,
  });
};

/** `chain.ndjson`: the stored lines in order, each ending with a newline: every one, or the first `length`. */
export const chainNdjson = (kv: SessionKv, length = Number.POSITIVE_INFINITY): string => {
  let out = '';
  let n = 0;
  for (const [, line] of kv.list<string>({ prefix: CHAIN_PREFIX })) {
    if (n >= length) break;
    out += `${line}\n`;
    n += 1;
  }
  return out;
};

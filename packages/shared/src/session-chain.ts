// The per-session hash chain (specs/m3a-session-authority.md A-10, §3.5): one entry per acknowledged batch that stored
// an event and per server transition. Nothing in an entry is content: a batch holds hashes of its events, and a
// transition's `data` holds ids, counts, positions and DO times only (SEC-11, rules 7 and 8).
import { z } from 'zod';
import { SessionState } from './contracts-candidate.js';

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

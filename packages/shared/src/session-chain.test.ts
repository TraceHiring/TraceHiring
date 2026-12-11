// The session hash chain (specs/m3a-session-authority.md A-10, §3.5; AT-M3a-08). Synthetic values only.
import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from './canonical-json.js';
import {
  ChainEntry,
  ChainTransitionData,
  chainGenesis,
  chainLine,
  chainLink,
  eventLeaf,
  verifyChain,
  verifyEventLines,
} from './session-chain.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T0 = '2026-10-14T10:00:00.000Z';
const HEX = 'a'.repeat(64);
const okData = (value: unknown) => ChainTransitionData.safeParse(value).success;
const okEntry = (value: unknown) => ChainEntry.safeParse(value).success;

describe('ChainTransitionData: ids, counts, positions and DO times only (SEC-11)', () => {
  it('accepts them', () => {
    const data = {
      amnesty: true,
      credited: false,
      policyId: 'conn-v1',
      streamId: id(1),
      streamIds: [id(1), id(2)],
      reloginCount: 2,
      seconds: 900,
      from: T0,
      suspendedAt: null,
      endedBy: 'contact',
      state: 'auto_submitted',
      servedBefore: [1, 2, 3],
      nonceMismatches: 1,
    };
    expect(ChainTransitionData.parse(data)).toEqual(data);
    expect(okData({})).toBe(true);
  });
  it.each([
    'ip',
    'IP',
    'Ip',
    'iP',
    'ua',
    'UA',
    'Ua',
    'uA',
    'userAgent',
    'useragent',
    'USERAGENT',
    'UserAgent',
    'user_agent',
    'user-agent',
    'cf',
    'CF',
    'Cf',
    'cF',
    'clientIp',
    'ipHash',
    'cfRay',
    'browserUserAgent',
    'asn',
  ])('refuses the key %s whatever its value', (key) => {
    for (const value of [1, true, null, id(1), T0, [1]]) {
      expect(okData({ [key]: value }), JSON.stringify(value)).toBe(false);
      expect(okData({ seconds: 1, [key]: value })).toBe(false);
    }
  });
  it.each([
    ['free text', 'the candidate left'],
    ['an empty string', ''],
    ['a nonce', 'n'.repeat(22)],
    ['a buffer key', 'K'.repeat(43)],
    ['a hash', HEX],
    ['an IPv4 address', ['192', '0', '2', '1'].join('.')],
    ['a token', ['hdr', 'body', 'sig'].join('.')],
    ['a fraction', 1.5],
    ['an unsafe integer', 2 ** 60],
    ['an object', { a: 1 }],
    ['a list of texts', ['x']],
    ['a list of objects', [{}]],
    ['101 positions', Array.from({ length: 101 }, (_v, i) => i + 1)],
  ])('refuses %s as a value', (_label, value) => {
    expect(okData({ value })).toBe(false);
  });
  it('is an object of at most 20 keys', () => {
    const keys = (n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_v, i) => [`k${i}`, i]));
    expect(okData(keys(20))).toBe(true);
    expect(okData(keys(21))).toBe(false);
    expect(okData([])).toBe(false);
    expect(okData('x')).toBe(false);
  });
});

describe('ChainEntry (§3.5)', () => {
  const batch = {
    n: 2,
    kind: 'batch',
    at: T0,
    streamId: id(1),
    origin: false,
    fromGseq: 4,
    toGseq: 5,
    leaves: [HEX, 'b'.repeat(64)],
  };
  it('accepts a batch and every transition kind', () => {
    expect(ChainEntry.parse(batch)).toEqual(batch);
    for (const kind of ['start', 'relogin', 'outage', 'suspend', 'tail_close', 'finalise']) {
      const entry = { n: 1, kind, at: T0, data: {} };
      expect(ChainEntry.parse(entry)).toEqual(entry);
    }
  });
  it.each([
    ['n 0', { n: 0 }],
    ['a fractional n', { n: 1.5 }],
    ['no leaf', { leaves: [] }],
    ['a leaf that is not a hash', { leaves: ['x', HEX] }],
    ['fewer leaves than events', { leaves: [HEX] }],
    ['more leaves than events', { leaves: [HEX, HEX, HEX] }],
    ['a range that runs backwards', { fromGseq: 6 }],
    ['data on a batch', { data: {} }],
    ['an extra key', { ip: 'x' }],
    ['an unknown kind', { kind: 'pause' }],
  ])('refuses a batch with %s', (_label, patch) => {
    expect(okEntry({ ...batch, ...patch })).toBe(false);
  });
  it('a transition is strict and its data is checked', () => {
    const start = { n: 1, kind: 'start', at: T0, data: { policyId: 'conn-v1' } };
    expect(okEntry(start)).toBe(true);
    expect(okEntry({ ...start, data: undefined })).toBe(false);
    expect(okEntry({ ...start, data: { ip: 1 } })).toBe(false);
    expect(okEntry({ ...start, userAgent: 'x' })).toBe(false);
    expect(okEntry({ ...start, at: 'yesterday' })).toBe(false);
  });
});

// ---- Hashing and verification ----------------------------------------------------------------------------------------

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const SESSION = id(60);
const put = <T>(list: readonly T[], at: number, value: T): T[] =>
  list.map((item, i) => (i === at ? value : item));
const splice = <T>(list: readonly T[], at: number, drop: number, ...add: T[]): T[] => [
  ...list.slice(0, at),
  ...add,
  ...list.slice(at + drop),
];

describe('genesis, link and leaf (§3.5), against an independent reconstruction', () => {
  const start: ChainEntry = { n: 1, kind: 'start', at: T0, data: { policyId: 'conn-v1' } };
  it('genesis is SHA256("trace.chain.v1\\n" + sessionId)', () => {
    expect(chainGenesis(SESSION)).toBe(sha(`trace.chain.v1\n${SESSION}`));
    expect(chainGenesis(SESSION)).not.toBe(chainGenesis(id(61)));
  });
  it('a link is SHA256("trace.chain.v1\\n" + previous + "\\n" + canonical entry)', () => {
    const canonical = `{"at":"${T0}","data":{"policyId":"conn-v1"},"kind":"start","n":1}`;
    const prev = chainGenesis(SESSION);
    expect(chainLink(prev, start)).toBe(sha(`trace.chain.v1\n${prev}\n${canonical}`));
  });
  it('the vectors are pinned: a change here breaks every stored chain', () => {
    const genesis = chainGenesis(SESSION);
    expect(genesis).toBe('381856d35cb75f35d4ef93399152c7b414c4ebc1801cd8716d5318a2ec245c8d');
    expect(chainLink(genesis, start)).toBe(
      '961f58791ad067f548b93eb691f5a680aa917a4478abe2430b5ab91fdf9f0589',
    );
  });
  it('a link refuses a bad previous hash, a bad entry and a fraction', () => {
    const prev = chainGenesis(SESSION);
    expect(() => chainLink('x', start)).toThrow();
    expect(() => chainLink(prev.toUpperCase(), start)).toThrow();
    expect(() => chainLink(prev, { ...start, n: 1.5 })).toThrow();
    expect(() => chainLink(prev, { ...start, data: { seconds: 0.5 } })).toThrow();
    expect(() => chainLink(prev, { ...start, data: { ip: 1 } })).toThrow();
  });
  const answer = {
    gseq: 4,
    streamId: id(1),
    seq: 4,
    t: 900,
    tServer: T0,
    kind: 'answer.text',
    item: 2,
    p: 0,
    d: 0,
    i: '[synthetic] hello',
  };
  it('a leaf is the hash of the canonical event', () => {
    expect(eventLeaf({ b: 1, a: 'x', c: null, d: true })).toBe(
      sha('{"a":"x","b":1,"c":null,"d":true}'),
    );
  });
  it('a leaf names the nonce by its hash only (SEC-11): n becomes nSha256', () => {
    const n = 'n'.repeat(22);
    const masked = { ...answer, nSha256: sha(n) };
    expect(eventLeaf({ ...answer, n })).toBe(sha(canonicalJson(masked)));
    expect(eventLeaf({ ...answer, n })).not.toBe(eventLeaf(answer));
    expect(eventLeaf({ ...answer, n })).not.toBe(sha(canonicalJson({ ...answer, n })));
  });
  it.each([
    ['a fraction', { ...answer, t: 1.5 }],
    ['an unsafe integer', { ...answer, t: 2 ** 60 }],
    ['NaN', { ...answer, t: Number.NaN }],
    ['a nested body, whose nonce would not be masked', { gseq: 1, body: { n: 'n'.repeat(22) } }],
    ['a list', { ...answer, d: [1] }],
    ['an undefined field', { ...answer, len: undefined }],
    ['an event that already says nSha256', { ...answer, nSha256: HEX }],
    ['a nonce that is not text', { ...answer, n: 5 }],
  ])('a leaf refuses %s', (_label, event) => {
    expect(() => eventLeaf(event as Record<string, string | number | boolean | null>)).toThrow();
  });
});

/** A chain built as the DO builds it: its lines and its head. */
const build = (sessionId: string, entries: readonly ChainEntry[]) => {
  let head = chainGenesis(sessionId);
  const lines = entries.map((entry) => {
    const line = chainLine(head, entry);
    head = chainLink(head, entry);
    return line;
  });
  return { lines, head, length: lines.length };
};

type Step = { batch: string[] | null; origin: boolean; seconds: number; amnesty: boolean };
const steps = fc.array(
  fc.record({
    batch: fc.option(
      fc.array(
        fc.nat().map((n) => sha(String(n))),
        { minLength: 1, maxLength: 5 },
      ),
    ),
    origin: fc.boolean(),
    seconds: fc.nat({ max: 1800 }),
    amnesty: fc.boolean(),
  }),
  { minLength: 2, maxLength: 12 },
);
const entriesOf = (list: readonly Step[]): ChainEntry[] => {
  let gseq = 0;
  return list.map(({ batch, origin, seconds, amnesty }, i): ChainEntry => {
    const n = i + 1;
    if (batch === null) return { n, kind: 'relogin', at: T0, data: { seconds, amnesty } };
    const fromGseq = gseq + 1;
    gseq += batch.length;
    return {
      n,
      kind: 'batch',
      at: T0,
      streamId: id(1),
      origin,
      fromGseq,
      toGseq: gseq,
      leaves: batch,
    };
  });
};
const chains = steps.map((list) => build(SESSION, entriesOf(list)));

describe('verifyChain (AT-M3a-08)', () => {
  const some = build(
    SESSION,
    entriesOf([
      { batch: null, origin: false, seconds: 1, amnesty: false },
      { batch: [HEX], origin: false, seconds: 0, amnesty: false },
      { batch: null, origin: false, seconds: 2, amnesty: true },
    ]),
  );
  it('a whole chain verifies and gives its head and length', () => {
    fc.assert(
      fc.property(chains, ({ lines, head, length }) => {
        expect(verifyChain(SESSION, lines)).toEqual({ ok: true, head, length });
        expect(verifyChain(SESSION, lines, { head, length })).toEqual({ ok: true, head, length });
      }),
    );
  });
  it('a line is canonical JSON: the entry with prev and hash', () => {
    const [first = ''] = some.lines;
    const parsed = JSON.parse(first) as Record<string, unknown>;
    expect(canonicalJson(parsed)).toBe(first);
    expect(parsed).toMatchObject({ n: 1, prev: chainGenesis(SESSION) });
    expect(Object.keys(parsed).sort()).toEqual(['at', 'data', 'hash', 'kind', 'n', 'prev']);
  });
  it('any edit of one character fails', () => {
    fc.assert(
      fc.property(chains, fc.nat(), fc.nat(), fc.constantFrom(...'0af9 "}x'), (c, i, j, ch) => {
        const at = i % c.length;
        const line = c.lines[at] ?? '';
        const pos = j % line.length;
        fc.pre(line[pos] !== ch);
        const edited = put(c.lines, at, line.slice(0, pos) + ch + line.slice(pos + 1));
        expect(verifyChain(SESSION, edited).ok).toBe(false);
      }),
    );
  });
  it('any dropped line fails: the last one against the head the mirror holds', () => {
    fc.assert(
      fc.property(chains, fc.nat(), (c, i) => {
        const at = i % c.length;
        const cut = splice(c.lines, at, 1);
        const expected = { head: c.head, length: c.length };
        expect(verifyChain(SESSION, cut, expected).ok).toBe(false);
        if (at < c.length - 1) expect(verifyChain(SESSION, cut).ok).toBe(false);
      }),
    );
  });
  it('any reordering fails', () => {
    fc.assert(
      fc.property(chains, fc.nat(), fc.nat(), (c, i, j) => {
        const a = i % c.length;
        const b = j % c.length;
        fc.pre(a !== b);
        const swapped = put(put(c.lines, a, c.lines[b] ?? ''), b, c.lines[a] ?? '');
        expect(verifyChain(SESSION, swapped).ok).toBe(false);
      }),
    );
  });
  it('any inserted line fails: a copy anywhere, or a well-linked one at the end', () => {
    fc.assert(
      fc.property(chains, fc.nat(), fc.nat(), (c, i, j) => {
        const copy = splice(c.lines, j % (c.length + 1), 0, c.lines[i % c.length] ?? '');
        expect(verifyChain(SESSION, copy).ok).toBe(false);
        const forged: ChainEntry = { n: c.length + 1, kind: 'finalise', at: T0, data: {} };
        const longer = [...c.lines, chainLine(c.head, forged)];
        const expected = { head: c.head, length: c.length };
        expect(verifyChain(SESSION, longer, expected).ok).toBe(false);
      }),
    );
  });
  it('a chain recomputed after an edit fails against the head the mirror holds', () => {
    fc.assert(
      fc.property(steps, fc.nat(), (list, i) => {
        const real = build(SESSION, entriesOf(list));
        const at = i % list.length;
        const changed = put(entriesOf(list), at, { n: at + 1, kind: 'outage', at: T0, data: {} });
        const forged = build(SESSION, changed);
        const expected = { head: real.head, length: real.length };
        expect(verifyChain(SESSION, forged.lines).ok).toBe(true); // the chain holds no secret
        expect(verifyChain(SESSION, forged.lines, expected).ok).toBe(false);
      }),
    );
  });
  it.each([
    ['another session', () => verifyChain(id(61), some.lines), { line: 1, reason: 'prev' }],
    ['no line', () => verifyChain(SESSION, []), { line: 0, reason: 'empty' }],
    [
      'a line that is not JSON',
      () => verifyChain(SESSION, put(some.lines, 1, 'x')),
      { line: 2, reason: 'malformed' },
    ],
    [
      'a re-spaced line',
      () => verifyChain(SESSION, put(some.lines, 0, ` ${some.lines[0] ?? ''}`)),
      { line: 1, reason: 'malformed' },
    ],
    ['a gap', () => verifyChain(SESSION, splice(some.lines, 1, 1)), { line: 2, reason: 'number' }],
    [
      'another head',
      () => verifyChain(SESSION, some.lines, { head: HEX, length: some.length }),
      { line: 3, reason: 'head' },
    ],
    [
      'another length',
      () => verifyChain(SESSION, some.lines, { head: some.head, length: 4 }),
      { line: 3, reason: 'head' },
    ],
  ])('says where and why: %s', (_label, run, problem) => {
    expect(run()).toEqual({ ok: false, ...problem });
  });
  it('a changed hash or a smuggled field is named too', () => {
    const line = JSON.parse(some.lines[1] ?? '') as Record<string, unknown>;
    const patched = (patch: object) =>
      verifyChain(SESSION, put(some.lines, 1, canonicalJson({ ...line, ...patch })));
    expect(patched({ hash: HEX })).toEqual({ ok: false, line: 2, reason: 'hash' });
    expect(patched({ origin: true })).toEqual({ ok: false, line: 2, reason: 'hash' });
    expect(patched({ ip: 'x' })).toEqual({ ok: false, line: 2, reason: 'malformed' });
  });
});

describe('verifyEventLines: events.ndjson against its leaves (§3.5)', () => {
  const event = (gseq: number) => ({
    gseq,
    streamId: id(1),
    t: gseq * 100,
    tServer: T0,
    kind: 'heartbeat',
  });
  // gseq 2 is an answer: it has a leaf, and no line in events.ndjson (L-21).
  const answer = { ...event(2), kind: 'answer.choice', item: 1, option: 'a', n: 'n'.repeat(22) };
  const batch = (n: number, fromGseq: number, leaves: string[]): ChainEntry => ({
    n,
    kind: 'batch',
    at: T0,
    streamId: id(1),
    origin: false,
    fromGseq,
    toGseq: fromGseq + leaves.length - 1,
    leaves,
  });
  const { lines: chain } = build(SESSION, [
    { n: 1, kind: 'start', at: T0, data: {} },
    batch(2, 1, [eventLeaf(event(1)), eventLeaf(answer)]),
    batch(3, 3, [eventLeaf(event(3)), eventLeaf(event(4))]),
  ]);
  const lines = [1, 3, 4].map((n) => JSON.stringify(event(n)));
  it('every line matches its leaf', () => {
    expect(verifyEventLines(chain, lines)).toBe(true);
    expect(verifyEventLines(chain, [])).toBe(true);
  });
  it.each([
    ['an edited line', put(lines, 1, JSON.stringify({ ...event(3), t: 301 }))],
    ['a reordered line', [lines[1] ?? '', lines[0] ?? '', lines[2] ?? '']],
    ['a repeated line', [...lines, lines[2] ?? '']],
    ['an inserted line', [...lines, JSON.stringify(event(5))]],
    ['a line in the place of an answer', splice(lines, 1, 0, JSON.stringify(event(2)))],
    ['a line with another key', put(lines, 0, JSON.stringify({ ...event(1), ip: 'x' }))],
    ['a line without gseq', put(lines, 0, JSON.stringify({ kind: 'heartbeat' }))],
    ['a line that is not JSON', put(lines, 0, 'x')],
    ['a line that is not an object', put(lines, 0, 'null')],
  ])('refuses %s', (_label, changed) => {
    expect(verifyEventLines(chain, changed)).toBe(false);
  });
});

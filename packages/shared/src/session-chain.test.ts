// The session hash chain (specs/m3a-session-authority.md A-10, §3.5; AT-M3a-08). Synthetic values only.
import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from './canonical-json.js';
import { SessionAuthorityMirror, SessionProgressMessage } from './contracts-candidate.js';
import {
  ChainEntry,
  ChainTransitionData,
  chainGenesis,
  chainLeaves,
  chainLine,
  chainLink,
  evidenceLineOf,
  eventLeaf,
  verifyChain,
  verifyEventLines,
  type StoredSessionEvent,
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
    'ipv4',
    'ipAddr',
    'ipaddr',
    'clientip',
    'remoteAddr',
    'remote',
    'cfray',
    'uastring',
    'agent',
    'device',
    'constructor',
    'prototype',
    'text',
    'answer',
    'nonce',
    'key',
    'reason',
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
    expect(okData({ seconds: value })).toBe(false);
    expect(okData({ servedBefore: value })).toBe(false);
  });
  // Stored chains are verified against this list: a name may be added, never renamed or removed.
  const ALLOWED = [
    'policyId creditedSeconds creditedResumes reloginCount amnestyRelogins streamCount outageCount outageSecondsSum',
    'outagesNearThreshold pausedEditRefusals nonceMismatches clockRegressions chainHead chainLength lastEventSeq',
    'suspendedAt tailWindowEnd from to seconds credited endedBy servedBefore sectionId sectionCreditSeconds streamId',
    'events delaySeconds mirrorSeq kind sessionId orgId invitationId testVersionId rulesetVersionId consentId',
    'receiptRef state startedAt deadlineAt amnesty',
    // M3a BUILD 2 (C1): the streams an outage or a suspension retires, the active stream, and whether a re-login
    // consumed a credited resume (A-5, A-7, SR2-1)
    'retiredStreamIds activeStreamId resumeConsumed',
  ]
    .join(' ')
    .split(' ');
  it.each(ALLOWED)('allows the name %s', (key) => {
    expect(okData({ [key]: 1 })).toBe(true);
  });
  it('takes the C1 names with their values: stream ids, a nullable stream id and a boolean', () => {
    expect(
      okData({ retiredStreamIds: [id(1), id(2)], activeStreamId: id(3), resumeConsumed: true }),
    ).toBe(true);
    expect(okData({ retiredStreamIds: [], activeStreamId: null, resumeConsumed: false })).toBe(
      true,
    );
    expect(okData({ retiredStreamIds: ['not-a-uuid'] })).toBe(false);
    expect(okData({ activeStreamId: 'x' })).toBe(false);
  });
  it('allows no other name of the mirror messages', () => {
    const names = [
      ...Object.keys(SessionAuthorityMirror.shape),
      ...Object.keys(SessionAuthorityMirror.shape.outages.element.shape),
      ...Object.keys(SessionAuthorityMirror.shape.tails.element.shape),
      ...Object.keys(SessionProgressMessage.shape),
    ];
    expect([...new Set(names)].filter((key) => !okData({ [key]: 1 })).sort()).toEqual([
      // M3b's names are refused too: a transition never says what a mirror says about the candidate's setup.
      'accommodationApplied',
      'authority',
      'device',
      'draws',
      'extraTimeSeconds',
      'jobKind',
      'labMode', // M4
      'media', // M4: the stored pictures
      'outages',
      'photo',
      'poolSectionIds',
      'served',
      'strictPauseSeconds', // M4
      'tails',
      'v',
      'voice',
    ]);
  });
  it('is an object of at most 20 keys', () => {
    const names = [
      'policyId creditedSeconds creditedResumes reloginCount amnestyRelogins streamCount outageCount',
      'outageSecondsSum outagesNearThreshold pausedEditRefusals nonceMismatches clockRegressions',
      'chainLength lastEventSeq suspendedAt from to seconds credited endedBy servedBefore',
    ]
      .join(' ')
      .split(' ');
    const keys = (n: number) => Object.fromEntries(names.slice(0, n).map((name) => [name, 1]));
    expect(names).toHaveLength(21);
    expect(okData(keys(20))).toBe(true);
    expect(okData(keys(21))).toBe(false);
    expect(okData([])).toBe(false);
    expect(okData('x')).toBe(false);
  });
});

describe('M4 in the chain (specs/m4-capture-integrity.md §4.2, A4-9)', () => {
  const entry = (kind: string, data: object) => ({ n: 2, kind, at: T0, data });
  it('a ticket, a pause and the last question have entries of their own', () => {
    expect(okEntry(entry('ticket', { ticketNo: 3, kind: 'snapshot_still' }))).toBe(true);
    const pause = { pausedSeconds: 40, kind: 'camera', state: 'continued' };
    expect(okEntry(entry('strict_pause', pause))).toBe(true);
    expect(okEntry(entry('probe', {}))).toBe(true);
  });
  it('an accommodation says that it was, and nothing else', () => {
    expect(okEntry(entry('accommodation', {}))).toBe(true);
    for (const data of [{ kind: 'camera' }, { position: 3 }, { state: 'resolved' }]) {
      expect(okEntry(entry('accommodation', data))).toBe(false);
    }
  });
  it('the declaration itself has no leaf: the object never numbers it', () => {
    const stored = {
      ...{ gseq: 1, streamId: '10000000-0000-4000-8000-000000000001', seq: 1, t: 1 },
      ...{ tServer: Date.parse(T0), body: { kind: 'accommodation.declare', cameraOff: true } },
    } as StoredSessionEvent;
    expect(() => eventLeaf(stored, 'ab'.repeat(32))).toThrow('never stored');
    expect(() => evidenceLineOf(stored)).toThrow('never stored');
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
/** A synthetic leaf key (64 hex characters); the real one is random and never leaves the session's object. */
const LEAF_KEY = '0f'.repeat(32);
/** FX-5: the salt of the event at `gseq`, by hand. */
const saltOf = (gseq: number, key = LEAF_KEY): string => sha(`${key}\n${gseq}`);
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
});

// One function from the DO's stored event (workers/edge/src/session-evidence.ts) to its leaf, so C1 and M4 agree.
describe('eventLeaf and evidenceLineOf: a stored event and its leaf (§3.5)', () => {
  const n = 'n'.repeat(22);
  const stored = (
    body: StoredSessionEvent['body'],
    extra: Partial<StoredSessionEvent> = {},
  ): StoredSessionEvent => ({
    gseq: 4,
    streamId: id(1),
    seq: 7,
    t: 900,
    tServer: Date.parse(T0),
    body,
    ...extra,
  });
  const edit = { kind: 'answer.text', item: 2, p: 0, d: 0, i: '[synthetic] hello', n } as const;
  const accepted = stored(edit);
  const refused = stored(edit, { refused: true });
  const paste = stored({ kind: 'signal', sig: 'paste', item: 2, len: 120 });
  // The text each leaf hashes, spelled out: a change here breaks every stored chain.
  const editText = (more: string) =>
    `{"d":0,"gseq":4,"i":"[synthetic] hello","item":2,"kind":"answer.text","nSha256":"${sha(n)}","p":0,` +
    `${more}"salt":"${saltOf(4)}","seq":7,"streamId":"${id(1)}","t":900,"tServer":"${T0}"}`;
  const pasteText = `{"gseq":4,"item":2,"kind":"signal","len":120,"sig":"paste","streamId":"${id(1)}","t":900,"tServer":"${T0}"}`;

  it('vector: an accepted answer is salted, and names its seq, and its nonce by hash only (SEC-11, FX-5)', () => {
    expect(eventLeaf(accepted, LEAF_KEY)).toBe(sha(editText('')));
    expect(eventLeaf(accepted, LEAF_KEY)).toBe(
      '83daeb2e7399133c2c5b222faa14c86ce3f08477427b188aea4e7a6fd7185e3e',
    );
  });
  it('vector: a refused answer says so, so the chain attests the refusal', () => {
    expect(eventLeaf(refused, LEAF_KEY)).toBe(sha(editText('"refused":true,')));
    expect(eventLeaf(refused, LEAF_KEY)).toBe(
      'bfb45383325262597ecbdc77681d7fcceba943dc1c3227f6116a88e4cfe8a85b',
    );
  });
  it('vector: a signal is the canonical JSON of its events.ndjson line, which has no seq', () => {
    expect(eventLeaf(paste, LEAF_KEY)).toBe(sha(pasteText));
    expect(eventLeaf(paste, LEAF_KEY)).toBe(
      'f734e54cde0ca0512b432a75360ce0660d8937c9719e63f257146c4b09ce89b0',
    );
    expect(evidenceLineOf(paste)).toEqual(JSON.parse(pasteText));
    expect(eventLeaf({ ...paste, seq: 8 }, LEAF_KEY)).toBe(eventLeaf(paste, LEAF_KEY));
  });
  it('a heartbeat and a section.finish have leaves; only the heartbeat has a line', () => {
    const heartbeat = stored({ kind: 'heartbeat' });
    expect(eventLeaf(heartbeat, LEAF_KEY)).toBe(sha(canonicalJson(evidenceLineOf(heartbeat))));
    const finish = stored({ kind: 'section.finish', sectionId: id(2) });
    expect(evidenceLineOf(finish)).toBeNull();
    expect(eventLeaf(finish, LEAF_KEY)).toBe(
      sha(
        `{"gseq":4,"kind":"section.finish","salt":"${saltOf(4)}","sectionId":"${id(2)}","seq":7,"streamId":"${id(1)}","t":900,"tServer":"${T0}"}`,
      ),
    );
    expect(evidenceLineOf(accepted)).toBeNull();
  });
  it('a choice, set or cleared; an answer without its serve nonce has no leaf (W2-4)', () => {
    const choice = (option: string | null) => stored({ kind: 'answer.choice', item: 1, option, n });
    expect(eventLeaf(choice('a'), LEAF_KEY)).not.toBe(eventLeaf(choice(null), LEAF_KEY));
    const old = { kind: 'answer.choice', item: 1, option: 'a' };
    const bare = stored(old as StoredSessionEvent['body']);
    expect(() => eventLeaf(bare, LEAF_KEY)).toThrow();
  });
  it('every field of an answer is in its leaf', () => {
    const leaf = eventLeaf(accepted, LEAF_KEY);
    const others: StoredSessionEvent[] = [
      { ...accepted, gseq: 5 },
      { ...accepted, streamId: id(2) },
      { ...accepted, seq: 8 },
      { ...accepted, t: 901 },
      { ...accepted, tServer: accepted.tServer + 1 },
      { ...accepted, body: { ...edit, item: 3 } },
      { ...accepted, body: { ...edit, p: 1 } },
      { ...accepted, body: { ...edit, d: 1 } },
      { ...accepted, body: { ...edit, i: 'x' } },
      { ...accepted, body: { ...edit, len: 1 } },
      { ...accepted, body: { ...edit, n: 'm'.repeat(22) } },
    ];
    for (const other of others) expect(eventLeaf(other, LEAF_KEY)).not.toBe(leaf);
  });
  it('an answer or finish leaf depends on the key and is the same for the same key; a line leaf has no key (FX-5)', () => {
    const other = 'f0'.repeat(32);
    const finish = stored({ kind: 'section.finish', sectionId: id(2) });
    for (const event of [accepted, refused, finish]) {
      expect(eventLeaf(event, LEAF_KEY)).toBe(eventLeaf(event, LEAF_KEY));
      expect(eventLeaf(event, other)).not.toBe(eventLeaf(event, LEAF_KEY));
    }
    for (const event of [paste, stored({ kind: 'heartbeat' })]) {
      expect(eventLeaf(event, other)).toBe(eventLeaf(event, LEAF_KEY));
      expect(eventLeaf(event, other)).toBe(sha(canonicalJson(evidenceLineOf(event))));
    }
  });
  it.each(['', 'x', LEAF_KEY.toUpperCase(), LEAF_KEY.slice(2), `${LEAF_KEY}0`, undefined])(
    'refuses a leaf key that is not 32 bytes of lower-case hex (%s)',
    (key) => {
      expect(() => eventLeaf(accepted, key as string)).toThrow();
    },
  );
  // FX-5: everything else in an answer leaf is in the files beside the chain, or has few values.
  it('a guess of short typed text matches no leaf of the chain file, whatever else is known', () => {
    const edits = [...'cat'].map((i, k) => ({ p: k, d: 0, i })).concat([{ p: 0, d: 3, i: '' }]);
    const at = (k: number) => 137 + k * 211;
    const leaves = edits.map((change, k) => {
      const body = { kind: 'answer.text', item: 1, ...change, n } as const;
      return eventLeaf(stored(body, { gseq: 11 + k, seq: 12 + k, t: at(k) }), LEAF_KEY);
    });
    const printable = Array.from({ length: 95 }, (_, c) => String.fromCharCode(32 + c));
    const found = leaves.filter((leaf, k) => {
      const guesses = [...printable.map((i) => ({ p: k, d: 0, i })), { p: 0, d: k, i: '' }];
      const known = { kind: 'answer.text', item: 1, gseq: 11 + k, streamId: id(1), seq: 12 + k };
      return guesses.some((guess) =>
        Array.from({ length: 11 }, (_, dt) => at(k) - 5 + dt).some((t) => {
          const fields = { ...known, ...guess, t, tServer: T0, nSha256: sha(n) };
          return [{}, { salt: sha(`\n${11 + k}`) }, { salt: sha(`${SESSION}\n${11 + k}`) }].some(
            (salt) => sha(canonicalJson({ ...fields, ...salt })) === leaf,
          );
        }),
      );
    });
    expect(found).toEqual([]);
  });
  it.each([
    ['a fraction', { ...accepted, t: 1.5 }],
    ['a fractional server time', { ...accepted, tServer: 1.5 }],
    ['NaN', { ...accepted, t: Number.NaN }],
    ['an unknown field, which would otherwise go unattested', { ...accepted, ip: 'x' }],
    ['an unknown content field', { ...accepted, body: { ...edit, ip: 'x' } }],
    ['a nonce that is not one', { ...accepted, body: { ...edit, n: 'x' } }],
    ['a content that already says nSha256', { ...accepted, body: { ...edit, nSha256: HEX } }],
    ['a refused signal', { ...paste, refused: true }],
    ['refused: false', { ...accepted, refused: false }],
    ['a flat event', { gseq: 1, seq: 1, t: 0, tServer: 0, streamId: id(1), kind: 'heartbeat' }],
  ])('refuses %s', (_label, event) => {
    expect(() => eventLeaf(event as unknown as StoredSessionEvent, LEAF_KEY)).toThrow();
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

// CT-SR-1: zod drops an own `__proto__` key without a word, and a hash over the parsed copy would then still match.
describe('verifyChain hashes exactly what it read', () => {
  const entries: ChainEntry[] = [
    { n: 1, kind: 'start', at: T0, data: { policyId: 'conn-v1' } },
    ...entriesOf([
      { batch: null, origin: false, seconds: 1, amnesty: false },
      { batch: [HEX], origin: false, seconds: 1, amnesty: false },
    ]).slice(1),
  ];
  const chain = build(SESSION, entries);
  const expected = { head: chain.head, length: chain.length };
  const edited = (at: number, from: string, to: string): string[] => {
    const line = chain.lines[at] ?? '';
    expect(line).toContain(from);
    return put(chain.lines, at, line.replace(from, to));
  };
  it.each([
    [
      'a __proto__ key at the start of data',
      0,
      '"data":{',
      '"data":{"__proto__":{"ip":"203.0.113.9"},',
    ],
    ['a __proto__ key with a plain value', 0, '"data":{', '"data":{"__proto__":1,'],
    ['an escaped __proto__ key', 0, '"data":{', '"data":{"\\u005f_proto__":{"ip":"x"},'],
    ['a __proto__ key on a transition', 0, '{', '{"__proto__":{"ip":"203.0.113.9"},'],
    ['a __proto__ key on a batch', 1, '{', '{"__proto__":{"ip":"203.0.113.9"},'],
    ['a constructor key', 0, '"data":{', '"data":{"constructor":{"ip":"203.0.113.9"},'],
    ['a constructor key with an allowed value', 0, '"data":{', '"data":{"constructor":1,'],
    ['a prototype key', 0, '"policyId":"conn-v1"', '"policyId":"conn-v1","prototype":1'],
    ['a repeated key in data', 0, '"data":{', '"data":{"policyId":"conn-v2",'],
    ['a repeated key on the line', 0, '"n":1', '"n":9,"n":1'],
    ['a repeated key on a batch', 1, '"origin":false', '"origin":true,"origin":false'],
  ])('refuses %s', (_label, at, from, to) => {
    const lines = edited(at, from, to);
    expect(verifyChain(SESSION, lines)).toEqual({ ok: false, line: at + 1, reason: 'malformed' });
    expect(verifyChain(SESSION, lines, expected).ok).toBe(false);
  });
  it('the unedited chain verifies', () => {
    expect(verifyChain(SESSION, chain.lines, expected)).toEqual({ ok: true, ...expected });
  });
});

describe('chainLeaves (W0-SEC-8)', () => {
  const batches = (ranges: readonly (readonly [number, number])[]): string[] => {
    let prev = chainGenesis(id(1));
    return ranges.map(([fromGseq, toGseq], i) => {
      const leaves = Array.from({ length: toGseq - fromGseq + 1 }, (_, k) =>
        createHash('sha256').update(`${i} ${k}`).digest('hex'),
      );
      const entry = ChainEntry.parse({
        ...{ n: i + 1, kind: 'batch', at: T0, origin: false, fromGseq, toGseq, leaves },
        streamId: '10000000-0000-4000-8000-000000000001',
      });
      const line = chainLine(prev, entry);
      prev = chainLink(prev, entry);
      return line;
    });
  };
  it('a number that stands twice is damage, although every link of the chain holds', () => {
    const good = batches([
      [1, 2],
      [3, 5],
    ]);
    expect([...(chainLeaves(good) ?? new Map<number, string>()).keys()]).toEqual([1, 2, 3, 4, 5]);
    for (const ranges of [
      [
        [1, 2],
        [2, 3],
      ] as const,
      [
        [1, 3],
        [1, 3],
      ] as const,
      [
        [4, 5],
        [1, 2],
      ] as const,
    ]) {
      const twice = batches(ranges);
      expect(verifyChain(id(1), twice).ok).toBe(true);
      expect(chainLeaves(twice)).toBeNull();
      expect(verifyEventLines(twice, [])).toBe(false);
    }
  });
  it('a chain that begins later is read: a session from before M3a', () => {
    expect(chainLeaves(batches([[7, 8]]))?.size).toBe(2);
    expect(chainLeaves(['{}'])).toBeNull();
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
  const stored = (
    gseq: number,
    body: StoredSessionEvent['body'] = { kind: 'heartbeat' },
  ): StoredSessionEvent => ({
    gseq,
    streamId: id(1),
    seq: gseq + 10, // a stream's own number is not the session's
    t: gseq * 100,
    tServer: Date.parse(T0),
    body,
  });
  // gseq 2 is an answer: it has a leaf, and no line in events.ndjson (L-21).
  const answer = stored(2, { kind: 'answer.choice', item: 1, option: 'a', n: 'n'.repeat(22) });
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
    batch(2, 1, [eventLeaf(stored(1), LEAF_KEY), eventLeaf(answer, LEAF_KEY)]),
    batch(3, 3, [eventLeaf(stored(3), LEAF_KEY), eventLeaf(stored(4), LEAF_KEY)]),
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
    // JSON.parse keeps the last of a repeated key, so the parsed event alone would still match its leaf.
    ['a repeated key', put(lines, 0, (lines[0] ?? '').replace('"t":100', '"t":999,"t":100'))],
    ['a re-spaced line', put(lines, 0, ` ${lines[0] ?? ''}`)],
    ['a __proto__ key', put(lines, 0, (lines[0] ?? '').replace('{', '{"__proto__":{"ip":"x"},'))],
  ])('refuses %s', (_label, changed) => {
    expect(verifyEventLines(chain, changed)).toBe(false);
  });
});

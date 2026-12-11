// The session hash chain (specs/m3a-session-authority.md A-10, §3.5; AT-M3a-08). Synthetic values only.
import { describe, expect, it } from 'vitest';
import { ChainEntry, ChainTransitionData } from './session-chain.js';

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

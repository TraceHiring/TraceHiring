import { describe, expect, it } from 'vitest';
import { AppVersionFile, HealthResponse, KID_RE, LogLine, Version } from './contracts.js';
import { healthBody } from './health.js';
import { resolveVersion } from './version.js';

describe('Version', () => {
  it.each(['dev', 'abcdef0', 'a'.repeat(40)])('accepts %s', (v) => {
    expect(Version.parse(v)).toBe(v);
  });
  it.each(['', 'ABCDEF0', 'abc', 'a'.repeat(41), 'v1.0.0'])('rejects "%s"', (v) => {
    expect(Version.safeParse(v).success).toBe(false);
  });
  it('resolves a missing or invalid build version to dev', () => {
    expect(resolveVersion(undefined)).toBe('dev');
    expect(resolveVersion('not a sha')).toBe('dev');
    expect(resolveVersion('abcdef0')).toBe('abcdef0');
  });
});

describe('HealthResponse', () => {
  it('validates the producer output', () => {
    const body = healthBody('edge', 'abcdef0', new Date('2026-10-11T00:00:00.000Z'));
    expect(HealthResponse.parse(body)).toEqual({
      status: 'ok',
      service: 'edge',
      version: 'abcdef0',
      time: '2026-10-11T00:00:00.000Z',
    });
  });
  it('rejects unknown keys and unknown services', () => {
    const ok = { status: 'ok', service: 'api', version: 'dev', time: '2026-10-11T00:00:00Z' };
    expect(HealthResponse.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(HealthResponse.safeParse({ ...ok, service: 'web' }).success).toBe(false);
  });
  // M3a R3 SEC2-3: candidate-key-probe compares the key ids the edge and the api report. Ids only, never key material.
  it('may list the public candidate-token key ids, and the signing one (api)', () => {
    const now = new Date('2026-12-11T00:00:00.000Z');
    const keyIds = { kids: ['d1-2026-12', 'd1-2026-12-b'], signingKid: 'd1-2026-12' };
    const body = healthBody('api', 'dev', now, keyIds);
    expect(body).toMatchObject(keyIds);
    expect(HealthResponse.parse(body)).toEqual(body);
    expect(healthBody('edge', 'dev', now, { kids: ['d1-2026-12'] }).signingKid).toBeUndefined();
    const plain = healthBody('edge', 'dev', now);
    expect(Object.keys(plain).sort()).toEqual(['service', 'status', 'time', 'version']);
  });
  it.each([
    ['a JWK', { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', kid: 'd1-2026-12' }],
    ['a JWK as text', JSON.stringify({ kid: 'd1-2026-12' })],
    ['a coordinate', 'K'.repeat(43)],
    ['an empty string', ''],
    ['month 13', 'd1-2026-13'],
    ['a two-letter suffix', 'd1-2026-12-ab'],
    ['an upper-case suffix', 'd1-2026-12-B'],
    ['a trailing newline', 'd1-2026-12\n'],
    ['a leading space', ' d1-2026-12'],
    ['null', null],
    ['a number', 1],
  ])('refuses %s as a key id', (_label, kid) => {
    const ok = { status: 'ok', service: 'api', version: 'dev', time: '2026-10-11T00:00:00Z' };
    const accepts = (patch: object) => HealthResponse.safeParse({ ...ok, ...patch }).success;
    expect(accepts({ signingKid: kid })).toBe(false);
    expect(accepts({ kids: [kid] })).toBe(false);
    expect(accepts({ kids: ['d1-2026-12', kid] })).toBe(false);
  });
  it('lists one or two ids, as an array', () => {
    const ok = { status: 'ok', service: 'api', version: 'dev', time: '2026-10-11T00:00:00Z' };
    const accepts = (kids: unknown) => HealthResponse.safeParse({ ...ok, kids }).success;
    expect(accepts(['d1-2026-11', 'd1-2026-12'])).toBe(true);
    expect(accepts([])).toBe(false);
    expect(accepts(['d1-2026-10', 'd1-2026-11', 'd1-2026-12'])).toBe(false);
    expect(accepts('d1-2026-12')).toBe(false);
  });
  it('exports the kid pattern (A-20)', () => {
    expect(KID_RE.source).toBe(String.raw`^d1-\d{4}-(0[1-9]|1[0-2])(-[a-z])?$`);
    expect(KID_RE.flags).toBe('');
  });
});

describe('AppVersionFile and LogLine', () => {
  it('are strict', () => {
    expect(AppVersionFile.safeParse({ app: 'candidate', version: 'dev' }).success).toBe(true);
    expect(AppVersionFile.safeParse({ app: 'candidate', version: 'dev', x: 1 }).success).toBe(
      false,
    );
    const line = { ts: '2026-10-11T00:00:00Z', level: 'info', service: 's', version: 'dev' };
    expect(LogLine.safeParse({ ...line, event: 'a.b_c' }).success).toBe(true);
    expect(LogLine.safeParse({ ...line, event: 'A b' }).success).toBe(false);
    expect(LogLine.safeParse({ ...line, event: 'a', extra: 1 }).success).toBe(false);
  });
});

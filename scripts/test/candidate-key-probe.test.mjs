// scripts/ops/candidate-key-probe.mjs (specs/m3a-session-authority.md §1.7 SEC2-3, A-20, AT-M3a-32): the live check of
// the candidate-token kids. The fetch is injected; nothing here reaches a network. Every kid is synthetic.
import { describe, expect, it } from 'vitest';
import { API_STAGING_ORIGIN } from '../check-deploy-vars.mjs';
import { STAGING_ORIGINS, kidMismatches, main, readLiveKids } from '../ops/candidate-key-probe.mjs';

const OLD = 'd1-2026-10';
const NEW = 'd1-2026-10-b';

const body = (service, over = {}) => ({
  status: 'ok',
  service,
  version: 'abcdef1',
  time: '2026-12-11T06:00:00.000Z',
  kids: [OLD],
  ...(service === 'api' ? { signingKid: OLD } : {}),
  ...over,
});

function harness({ edge = body('edge'), api = body('api'), status = 200, stdin = '' } = {}) {
  const out = [];
  const err = [];
  const calls = [];
  const deps = {
    stdout: { write: (s) => out.push(String(s)) },
    stderr: { write: (s) => err.push(String(s)) },
    readStdin: async () => stdin,
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      const answer = String(url).includes('trace-edge') ? edge : api;
      if (answer instanceof Error) throw answer;
      const text = typeof answer === 'string' ? answer : JSON.stringify(answer);
      return { status, text: async () => text };
    },
  };
  return { deps, calls, out: () => out.join(''), err: () => err.join('') };
}
const ARGS = ['--env', 'staging'];

describe('the pinned origins', () => {
  it('are the two staging Workers, the api one as the deploy check pins it', () => {
    expect(STAGING_ORIGINS).toEqual({
      edge: 'https://trace-edge-staging.abhayraj.workers.dev',
      api: API_STAGING_ORIGIN,
    });
    expect(Object.isFrozen(STAGING_ORIGINS)).toBe(true);
  });
});

describe('kidMismatches', () => {
  const live = (edgeKids, apiKids, signingKid) => ({ edgeKids, apiKids, signingKid });

  it('passes one key, and two keys during a rotation in any order', () => {
    expect(kidMismatches(live([OLD], [OLD], OLD))).toEqual([]);
    expect(kidMismatches(live([OLD, NEW], [NEW, OLD], OLD))).toEqual([]);
    expect(kidMismatches(live([OLD, NEW], [OLD, NEW], NEW))).toEqual([]);
  });

  // SEC2-3: a dashboard rollback of one Worker after [new] went live.
  it('fails an edge rolled back to a list without the kid the api signs with', () => {
    const v = kidMismatches(live([OLD], [NEW], NEW)).join('\n');
    expect(v).toMatch(/edge and api report different kids/);
    expect(v).toMatch(/the edge does not accept the kid the api signs with/);
  });

  it('fails an api rolled back to an older list', () => {
    expect(kidMismatches(live([NEW], [OLD], NEW)).join('\n')).toMatch(
      /the api does not accept the kid it signs with/,
    );
  });

  it('fails a new private key put before the lists that carry it are live', () => {
    const v = kidMismatches(live([OLD], [OLD], NEW));
    expect(v).toHaveLength(2);
    expect(v.join('\n')).not.toMatch(/different kids/);
  });
});

describe('readLiveKids', () => {
  it('reads both /health routes: no credential, no redirect, a timeout', async () => {
    const h = harness();
    expect(await readLiveKids(h.deps)).toEqual({
      ok: true,
      edgeKids: [OLD],
      apiKids: [OLD],
      signingKid: OLD,
    });
    expect(h.calls.map((c) => c.url)).toEqual([
      `${STAGING_ORIGINS.edge}/health`,
      `${STAGING_ORIGINS.api}/health`,
    ]);
    for (const c of h.calls) {
      expect(c.init.method ?? 'GET').toBe('GET');
      expect(c.init.redirect).toBe('error');
      expect(c.init.signal).toBeInstanceOf(AbortSignal);
      expect(c.init).not.toHaveProperty('body');
      expect(JSON.stringify(c.init.headers ?? {})).not.toMatch(/authorization|cookie/i);
    }
  });

  it.each([
    ['a network error', new Error('boom-marker')],
    ['not JSON', 'html-marker'],
    ['a JSON null', 'null'],
    ['another service', body('jobs')],
    ['no kids', body('edge', { kids: undefined })],
    ['an empty list', body('edge', { kids: [] })],
    ['three kids', body('edge', { kids: [OLD, NEW, 'd1-2026-11'] })],
    ['a repeated kid', body('edge', { kids: [OLD, OLD] })],
    ['a kid that is not a kid', body('edge', { kids: ['evil-marker'] })],
    ['kids that are not a list', body('edge', { kids: OLD })],
    ['an oversized body', JSON.stringify(body('edge', { pad: 'x'.repeat(20_000) }))],
  ])('fails closed on %s from the edge, without echoing it', async (_label, edge) => {
    const r = await readLiveKids(harness({ edge }).deps);
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toMatch(/^edge: /);
    expect(r.problems.join('\n')).not.toMatch(/marker/);
  });

  it('fails closed on an HTTP error', async () => {
    const r = await readLiveKids(harness({ status: 503 }).deps);
    expect(r).toEqual({ ok: false, problems: ['edge: HTTP 503', 'api: HTTP 503'] });
  });

  it.each([
    ['missing', undefined],
    ['malformed', 'kid-marker'],
    ['not a string', 7],
  ])('fails closed when the api signing kid is %s', async (_label, signingKid) => {
    const r = await readLiveKids(harness({ api: body('api', { signingKid }) }).deps);
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual(['api: reports no signing kid']);
  });
});

describe('main', () => {
  it('exits 0 and prints the kids when both Workers agree', async () => {
    const h = harness({
      edge: body('edge', { kids: [OLD, NEW] }),
      api: body('api', { kids: [OLD, NEW], signingKid: NEW }),
    });
    expect(await main({ argv: ARGS, deps: h.deps })).toBe(0);
    expect(h.out()).toMatch(/OK/);
    expect(h.out()).toContain(NEW);
    expect(h.err()).toBe('');
  });

  it('exits 1 on a mismatch, naming each problem on stderr', async () => {
    const h = harness({ edge: body('edge', { kids: [NEW] }) });
    expect(await main({ argv: ARGS, deps: h.deps })).toBe(1);
    expect(h.err()).toMatch(/different kids/);
    expect(h.err()).toMatch(/docs\/infra\/candidate-token-keys\.md/);
    expect(h.out()).not.toMatch(/OK/);
  });

  it('exits 1 when a Worker cannot be read', async () => {
    const h = harness({ api: new Error('x') });
    expect(await main({ argv: ARGS, deps: h.deps })).toBe(1);
    expect(h.err()).toMatch(/api: /);
  });

  // An exposed key must not come back (docs/infra/candidate-token-keys.md, Emergency).
  describe('--retired', () => {
    const run = async (over, kid = OLD) => {
      const h = harness(over);
      return { code: await main({ argv: [...ARGS, '--retired', kid], deps: h.deps }), h };
    };
    const only = (kid) => ({
      edge: body('edge', { kids: [kid] }),
      api: body('api', { kids: [kid], signingKid: kid }),
    });

    it('passes when neither Worker knows the kid', async () => {
      expect((await run(only(NEW))).code).toBe(0);
    });

    it('fails while either accepts it, naming where', async () => {
      const both = {
        edge: body('edge', { kids: [NEW, OLD] }),
        api: body('api', { kids: [NEW, OLD], signingKid: NEW }),
      };
      const { code, h } = await run(both);
      expect(code).toBe(1);
      expect(h.err()).toMatch(/retired .*d1-2026-10 .*edge, api/);
      expect(h.out()).not.toMatch(/OK/);
      const edgeOnly = { ...only(NEW), edge: body('edge', { kids: [NEW, OLD] }) };
      expect((await run(edgeOnly)).code).toBe(1);
    });

    it('fails while the api signs with it, even if no list holds it', async () => {
      const r = await run({ ...only(NEW), api: body('api', { kids: [NEW], signingKid: OLD }) });
      expect(r.code).toBe(1);
      expect(r.h.err()).toMatch(/retired .*signs/);
    });
  });

  describe('--expect-signing', () => {
    const lists = { edge: body('edge', { kids: [OLD, NEW] }) };
    const run = async (signingKid) => {
      const h = harness({ ...lists, api: body('api', { kids: [OLD, NEW], signingKid }) });
      return { code: await main({ argv: [...ARGS, '--expect-signing', NEW], deps: h.deps }), h };
    };

    it('passes when the api signs with that kid, and fails when it signs with another', async () => {
      expect((await run(NEW)).code).toBe(0);
      const { code, h } = await run(OLD);
      expect(code).toBe(1);
      expect(h.err()).toMatch(/signs with d1-2026-10, not d1-2026-10-b/);
    });
  });

  // SEC2-3: the deploy check compares two GitHub variables; only this compares them with what is live.
  describe('--ships', () => {
    const list = (...kids) => JSON.stringify(kids.map((kid) => ({ kty: 'EC', kid })));
    const run = async (value, over = {}) => {
      const h = harness(over);
      return { code: await main({ argv: [...ARGS, '--ships', value], deps: h.deps }), h };
    };

    it('passes a list that holds the kid the api signs with now', async () => {
      for (const value of [list(OLD), list(OLD, NEW), list(NEW, OLD)]) {
        const { code, h } = await run(value);
        expect(code, value).toBe(0);
        expect(h.out()).toMatch(/OK/);
      }
    });

    it('fails a list without it', async () => {
      const { code, h } = await run(list(NEW));
      expect(code).toBe(1);
      expect(h.err()).toMatch(/signs with d1-2026-10, which is not in the list about to ship/);
    });

    it('reads the list from stdin for `-`, so no shell has to quote it', async () => {
      expect((await run('-', { stdin: `\ufeff${list(OLD)}\r\n` })).code).toBe(0);
      expect((await run('-', { stdin: list(NEW) })).code).toBe(1);
      expect((await run('-', { stdin: '' })).code).toBe(2);
    });

    it('judges the list alone: a deploy that repairs a mismatch may go on', async () => {
      const { code } = await run(list(OLD, NEW), { edge: body('edge', { kids: [NEW] }) });
      expect(code).toBe(0);
    });

    it('fails when a Worker cannot be read', async () => {
      expect((await run(list(OLD), { api: new Error('x') })).code).toBe(1);
    });

    it.each([
      ['not JSON', 'marker'],
      ['not a list', '{"kid":"d1-2026-10"}'],
      ['empty', '[]'],
      ['three keys', list(OLD, NEW, 'd1-2026-11')],
      ['a repeated kid', list(OLD, OLD)],
      ['a wrong kid', list('marker')],
      ['a JSON null in it', '[null]'],
      ['a private member', JSON.stringify([{ kid: OLD, d: 'marker' }])],
    ])('refuses %s with exit 2, without echoing it', async (_label, value) => {
      const { code, h } = await run(value);
      expect(code).toBe(2);
      expect(h.calls).toEqual([]);
      expect(h.out() + h.err()).not.toMatch(/marker/);
    });
  });

  it.each([
    [[...ARGS, '--retired', 'marker']],
    [[...ARGS, '--expect-signing', 'marker']],
    [[]],
    [['--env', 'production']],
    [['--env', 'staging', 'x']],
    [['--url', 'https://x.test']],
  ])('refuses the arguments %j with exit 2 and calls nothing', async (argv) => {
    const h = harness();
    expect(await main({ argv, deps: h.deps })).toBe(2);
    expect(h.calls).toEqual([]);
  });
});

// scripts/ops/candidate-key-new.mjs (specs/m3a-session-authority.md A-20, SEC2-3, AT-M3a-32): the rotation key goes
// from memory to `wrangler secret put` on stdin and nowhere else. Real WebCrypto; the spawn, the fetch and the prompt
// are injected, so nothing here runs wrangler or reaches a network, and no key is written in this file.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ALLOW_LIST } from '../check-staging-secrets.mjs';
import { main } from '../ops/candidate-key-new.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OLD = 'd1-2026-12';
const NEW = 'd1-2026-12-b';
const ARGS = ['--env', 'staging', '--kid', NEW];
const NOW = Date.UTC(2026, 11, 11, 6, 0, 0);
const { subtle } = globalThis.crypto;

/**
 * `live` is the list both Workers report, or a function of how often both were read (1 = the first read); `answers`
 * are what the operator types (null = end of input).
 */
function harness({
  live = (reads) => (reads === 1 ? [OLD] : [OLD, NEW]),
  answers = [NEW],
  tty = true,
  platform = 'linux',
  list = { status: 0, stdout: '[{"name":"CANDIDATE_TOKEN_PRIVATE_JWK"}]', stderr: '' },
  put = { status: 0, stdout: '', stderr: '' },
  env = {},
} = {}) {
  const out = [];
  const err = [];
  const calls = [];
  const events = [];
  const prompts = [];
  let fetches = 0;
  const queue = [...answers];
  const deps = {
    env: { PATH: '/usr/bin', ...env },
    platform,
    repoRoot: ROOT,
    isTty: tty,
    now: () => NOW,
    stdout: { write: (s) => out.push(String(s)) },
    stderr: { write: (s) => err.push(String(s)) },
    ask: async (q) => {
      prompts.push(q);
      events.push('ask');
      return queue.length > 0 ? queue.shift() : null;
    },
    fetch: async (url) => {
      fetches += 1;
      events.push('fetch');
      const reads = Math.ceil(fetches / 2);
      const kids = typeof live === 'function' ? live(reads) : live;
      const service = String(url).includes('trace-edge') ? 'edge' : 'api';
      const text = JSON.stringify({
        status: 'ok',
        service,
        version: 'abcdef1',
        time: '2026-12-11T06:00:00.000Z',
        kids: Array.isArray(kids) ? kids : kids[service],
        ...(service === 'api' ? { signingKid: OLD } : {}),
      });
      return { status: 200, text: async () => text };
    },
    spawnSync: (cmd, args, opts) => {
      const line = [cmd, ...args].join(' ');
      calls.push({ cmd, args, opts, line });
      const kind = /secret (list|put)/.exec(line)?.[1] ?? 'other';
      events.push(kind);
      const r = { list, put }[kind] ?? { status: 127, stdout: '', stderr: '' };
      if (r instanceof Error) throw r;
      return r;
    },
  };
  return {
    deps,
    calls,
    events,
    prompts,
    puts: () => calls.filter((c) => c.line.includes('secret put')),
    out: () => out.join(''),
    err: () => err.join(''),
  };
}

const publicOf = (text) => JSON.parse(text.split('\n').find((l) => l.startsWith('{"kty"')));

describe('the happy path', () => {
  it('checks, generates, waits for the operator, confirms both Workers accept the kid, then puts the key', async () => {
    const h = harness();
    expect(await main({ argv: ARGS, deps: h.deps })).toBe(0);
    expect(h.events).toEqual(['list', 'fetch', 'fetch', 'ask', 'fetch', 'fetch', 'put']);
    const [p] = h.puts();
    expect(p.cmd).toBe('pnpm');
    expect(p.args).toEqual([
      'exec',
      'wrangler',
      'secret',
      'put',
      'CANDIDATE_TOKEN_PRIVATE_JWK',
      '--env',
      'staging',
    ]);
    expect(p.opts.cwd).toBe(join(ROOT, 'services', 'api'));
    expect(p.opts.shell).toBe(false);
    expect(ALLOW_LIST.api).toContain('CANDIDATE_TOKEN_PRIVATE_JWK');
  });

  it('puts the private half of the public JWK it printed, in the shape the api parses', async () => {
    const h = harness();
    await main({ argv: ARGS, deps: h.deps });
    const priv = JSON.parse(h.puts()[0].opts.input);
    const pub = publicOf(h.out());
    expect(Object.keys(priv).sort()).toEqual(['alg', 'crv', 'd', 'kid', 'kty', 'use', 'x', 'y']);
    expect(Object.keys(pub).sort()).toEqual(['alg', 'crv', 'kid', 'kty', 'use', 'x', 'y']);
    const { d, ...rest } = priv;
    expect(d).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(rest).toEqual(pub);
    expect(pub.kid).toBe(NEW);
    const P256 = { name: 'ECDSA', namedCurve: 'P-256' };
    const ES256 = { name: 'ECDSA', hash: 'SHA-256' };
    const msg = new TextEncoder().encode('test');
    const sk = await subtle.importKey('jwk', priv, P256, false, ['sign']);
    const vk = await subtle.importKey('jwk', pub, P256, false, ['verify']);
    expect(await subtle.verify(ES256, vk, await subtle.sign(ES256, sk, msg), msg)).toBe(true);
  });

  it('prints the [current, new] step before the prompt and the 10,860 s wait after the put', async () => {
    const h = harness();
    await main({ argv: ARGS, deps: h.deps });
    const text = h.out();
    expect(text).toMatch(/CANDIDATE_TOKEN_PUBLIC_JWK/);
    expect(text).toContain('10,860 s');
    // 06:00:00 plus 3 h 1 min.
    expect(text).toContain('2026-12-11T09:01:00.000Z');
    expect(text).toContain('docs/infra/candidate-token-keys.md');
  });

  it('makes a new pair every run', async () => {
    const [a, b] = [harness(), harness()];
    await main({ argv: ARGS, deps: a.deps });
    await main({ argv: ARGS, deps: b.deps });
    expect(a.puts()[0].opts.input).not.toBe(b.puts()[0].opts.input);
  });
});

describe('the private key goes to stdin only', () => {
  it.each(['linux', 'win32'])(
    'is in no output, prompt, argv, command line or child env (%s)',
    async (platform) => {
      const h = harness({
        platform,
        env: { WRANGLER_LOG: 'debug', TRACE_OPERATOR_DB_URL: 'operator-marker' },
      });
      expect(await main({ argv: ARGS, deps: h.deps })).toBe(0);
      const [p] = h.puts();
      const { d } = JSON.parse(p.opts.input);
      for (const text of [h.out(), h.err(), h.prompts.join('\n')]) {
        expect(text).not.toContain(d);
        expect(text).not.toContain('"d"');
      }
      for (const c of h.calls) {
        expect(c.line).not.toContain(d);
        expect(JSON.stringify(c.args)).not.toContain(d);
        expect(JSON.stringify(c.opts.env)).not.toContain(d);
        // wrangler's own debug log records request bodies, so it is off (staging-worker-secrets.mjs).
        expect(c.opts.env.WRANGLER_WRITE_LOGS).toBe('false');
        expect(c.opts.env.WRANGLER_LOG_SANITIZE).toBe('true');
        expect(c.opts.env).not.toHaveProperty('WRANGLER_LOG');
        expect(c.opts.env).not.toHaveProperty('TRACE_OPERATOR_DB_URL');
        expect(c.opts.stdio).toBeUndefined();
      }
      if (platform === 'win32') {
        expect(p.opts.shell).toBe(true);
        expect(p.args).toEqual([]);
        expect(p.cmd).toBe(
          'pnpm exec wrangler secret put CANDIDATE_TOKEN_PRIVATE_JWK --env staging',
        );
      }
    },
  );

  it('stays out of every message when wrangler echoes it back on a failure', async () => {
    const h = harness();
    const inner = h.deps.spawnSync;
    let d = '';
    h.deps.spawnSync = (cmd, args, opts) => {
      const r = inner(cmd, args, opts);
      if (![cmd, ...args].join(' ').includes('secret put')) return r;
      ({ d } = JSON.parse(opts.input));
      return { status: 1, stdout: `echo ${opts.input}`, stderr: `echo ${d}` };
    };
    expect(await main({ argv: ARGS, deps: h.deps })).toBe(1);
    expect(d).not.toBe('');
    expect(h.out() + h.err()).not.toContain(d);
  });

  it('the script never touches the file system or the console', () => {
    const src = readFileSync(join(ROOT, 'scripts', 'ops', 'candidate-key-new.mjs'), 'utf8');
    expect(src).toContain('secret');
    expect(src).not.toMatch(/node:fs|writeFile|createWriteStream|console\./);
  });
});

describe('it changes nothing unless both Workers already accept the new kid', () => {
  it('asks again while a Worker does not list the new kid, and puts once both do', async () => {
    const lists = [
      [OLD],
      { edge: [OLD, NEW], api: [OLD] },
      { edge: [OLD], api: [OLD, NEW] },
      [OLD, NEW],
    ];
    const h = harness({ live: (n) => lists[n - 1], answers: [NEW, NEW, NEW] });
    expect(await main({ argv: ARGS, deps: h.deps })).toBe(0);
    expect(h.prompts).toHaveLength(3);
    expect(h.puts()).toHaveLength(1);
    expect(h.err()).toMatch(/api does not accept d1-2026-12-b yet/);
    expect(h.err()).toMatch(/edge does not accept d1-2026-12-b yet/);
  });

  it('asks again on any other answer', async () => {
    const h = harness({ answers: ['y', '', 'yes', NEW] });
    expect(await main({ argv: ARGS, deps: h.deps })).toBe(0);
    expect(h.prompts).toHaveLength(4);
    expect(h.puts()).toHaveLength(1);
  });

  it.each([
    ['quit', ['quit']],
    ['end of input', [null]],
    ['quit after a refusal', [NEW, 'quit']],
  ])('drops the key and exits 1 on %s', async (_label, answers) => {
    const h = harness({ live: [OLD], answers });
    expect(await main({ argv: ARGS, deps: h.deps })).toBe(1);
    expect(h.puts()).toEqual([]);
    expect(h.err()).toMatch(/nothing was changed/);
  });

  it('refuses a kid that is already live (exit 2), before any key exists', async () => {
    const h = harness({ live: [OLD, NEW] });
    expect(await main({ argv: ARGS, deps: h.deps })).toBe(2);
    expect(h.prompts).toEqual([]);
    expect(h.out()).not.toContain('"kty"');
    expect(h.err()).toMatch(/already live/);
  });

  it('refuses when two keys are already live: finish that rotation first (exit 2)', async () => {
    const h = harness({ live: [OLD, 'd1-2026-11'] });
    expect(await main({ argv: ARGS, deps: h.deps })).toBe(2);
    expect(h.err()).toMatch(/two keys are already live/);
  });

  it('refuses when a Worker cannot be read (exit 2)', async () => {
    const h = harness({ live: [] });
    expect(await main({ argv: ARGS, deps: h.deps })).toBe(2);
    expect(h.puts()).toEqual([]);
  });

  it('refuses when the api Worker cannot be listed: a put would create a draft Worker (exit 2)', async () => {
    for (const list of [
      { status: 1, stdout: '', stderr: 'not found' },
      { status: 0, stdout: 'x', stderr: '' },
      new Error('spawn'),
    ]) {
      const h = harness({ list });
      expect(await main({ argv: ARGS, deps: h.deps })).toBe(2);
      expect(h.events).toEqual(['list']);
    }
  });

  it('refuses without a terminal (exit 2): the confirmation cannot be piped', async () => {
    const h = harness({ tty: false });
    expect(await main({ argv: ARGS, deps: h.deps })).toBe(2);
    expect(h.events).toEqual([]);
  });

  it.each([
    [[]],
    [['--kid', NEW]],
    [['--env', 'staging']],
    [['--env', 'production', '--kid', NEW]],
    [['--env', 'staging', '--kid', 'bad-marker']],
    [['--env', 'staging', '--kid', NEW, '--out-dir', 'x']],
    [['--env', 'staging', '--kid', NEW, 'x']],
  ])('refuses the arguments %j (exit 2), without echoing a value', async (argv) => {
    const h = harness();
    expect(await main({ argv, deps: h.deps })).toBe(2);
    expect(h.events).toEqual([]);
    expect(h.err()).not.toMatch(/bad-marker/);
  });

  it('a failed put exits 1, says what is true, and shows no wrangler output', async () => {
    const h = harness({
      put: { status: 1, stdout: 'wrangler-marker', stderr: 'wrangler-marker' },
    });
    expect(await main({ argv: ARGS, deps: h.deps })).toBe(1);
    expect(h.err()).toMatch(/setting CANDIDATE_TOKEN_PRIVATE_JWK .* failed/);
    expect(h.err()).toMatch(/candidate-key-probe/);
    expect(h.out() + h.err()).not.toMatch(/wrangler-marker/);
  });
});

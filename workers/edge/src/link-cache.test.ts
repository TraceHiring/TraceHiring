// AT-M3a-25 (edge half; specs/m3a-session-authority.md A-21 b, §6.3, E24): the negative link cache. Only api's
// `invalid_link` answer for `invite/resolve` is cached, 300 s, under the token's SHA-256; the lookup comes before
// `LINK_LIMITER`; valid answers, other errors and the OTP routes are never cached; a cache error falls through; the
// token never appears in the cache key, the cached body or the logs. The Cache API is a fake injected into the routes.
import { createHttpApp } from '@trace/workers-http';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from './encoding.js';
import { createHarness, LINK, type Harness } from './edge.test-helpers.js';
import { candidateCors, noStore } from './http.js';
import { LINK_CACHE_HOST, LINK_CACHE_TTL_SECONDS, type LinkCacheStore } from './link-cache.js';
import { mountInviteRoutes } from './routes-invite.js';

interface Stored {
  url: string;
  cacheControl: string | null;
  body: string;
}

/** A Map-backed `caches.default`; `fail` makes match and put throw or reject. */
const fakeCaches = () => {
  const entries = new Map<string, Stored>();
  const log: string[] = [];
  const state: { fail: 'none' | 'throw' | 'reject' } = { fail: 'none' };
  const cache = {
    // Not async: in 'throw' mode these throw synchronously, before any promise exists.
    match(request: Request): Promise<Response | undefined> {
      log.push(`match:${request.url}`);
      if (state.fail === 'throw') throw new Error('cache down');
      if (state.fail === 'reject') return Promise.reject(new Error('cache down'));
      const found = entries.get(request.url);
      return Promise.resolve(found === undefined ? undefined : new Response(found.body));
    },
    put(request: Request, response: Response): Promise<void> {
      log.push(`put:${request.url}`);
      if (state.fail === 'throw') throw new Error('cache down');
      if (state.fail === 'reject') return Promise.reject(new Error('cache down'));
      return response.text().then((body) => {
        entries.set(request.url, {
          url: request.url,
          cacheControl: response.headers.get('cache-control'),
          body,
        });
      });
    },
  };
  return { cache, entries, log, state };
};

/** The harness (fake api, limiter, clock) behind an app that mounts only the invite routes with `store`. */
const setup = async (
  overrides: Parameters<typeof createHarness>[0] = {},
  pick: (cache: LinkCacheStore) => LinkCacheStore | undefined = (cache) => cache,
) => {
  const fake = fakeCaches();
  const h = await createHarness(overrides);
  const app = createHttpApp<{ Bindings: Env }>('edge', { sink: (line) => h.lines.push(line) });
  app.use('/v1/*', noStore, candidateCors());
  const deps = { now: () => new Date(h.clock.ms), sink: (line: string) => h.lines.push(line) };
  mountInviteRoutes(app, deps, { linkCacheStore: () => pick(fake.cache) });
  const request: Harness['request'] = (method, path, init = {}) =>
    Promise.resolve(
      app.request(
        `https://edge.test${path}`,
        {
          method,
          headers: { 'content-type': 'application/json' },
          ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
        },
        h.env,
      ),
    );
  return { h: { ...h, request }, fake };
};

const invalid = {
  inviteResolve: async () => {
    throw new Error('invalid_link');
  },
};

const resolve = (h: Harness, token = LINK()) =>
  h.request('POST', '/v1/invite/resolve', { json: { token } });

describe('link cache (AT-M3a-25 edge half)', () => {
  it('caches only an invalid_link answer: 300 s, keyed by the token hash', async () => {
    const { h, fake } = await setup(invalid);
    const first = await resolve(h);
    expect(first.status).toBe(404);
    expect(await first.json()).toEqual({ error: 'invalid_link' });
    const key = `${LINK_CACHE_HOST}${await sha256Hex(LINK())}`;
    expect([...fake.entries.keys()]).toEqual([key]);
    expect(fake.entries.get(key)?.cacheControl).toBe(`max-age=${LINK_CACHE_TTL_SECONDS}`);
    expect(LINK_CACHE_TTL_SECONDS).toBe(300);
    expect(key.startsWith('https://link-cache.invalid/')).toBe(true);
  });

  it('a hit answers exactly what api answers today, without api or limiter calls', async () => {
    const { h } = await setup(invalid);
    const miss = await resolve(h);
    const missBody = await miss.text();
    expect(h.calls).toHaveLength(1);
    expect(h.limiter.calls).toHaveLength(1);
    const hit = await resolve(h);
    expect(hit.status).toBe(miss.status);
    expect(await hit.text()).toBe(missBody);
    expect(hit.headers.get('cache-control')).toBe(miss.headers.get('cache-control'));
    expect(h.calls).toHaveLength(1);
    expect(h.limiter.calls).toHaveLength(1);
  });

  it('looks the cache up before the limiter: a spent limiter does not stop a cached answer', async () => {
    const { h, fake } = await setup(invalid);
    await resolve(h);
    h.limiter.state.mode = 'deny';
    const hit = await resolve(h);
    expect(hit.status).toBe(404);
    expect(h.limiter.calls).toHaveLength(1);
    // An uncached token still meets the limiter, after one cache lookup.
    const other = await resolve(h, `${'M'.repeat(21)}${'n'.repeat(22)}`);
    expect(other.status).toBe(429);
    expect(h.limiter.calls).toHaveLength(2);
    expect(fake.log.filter((l) => l.startsWith('match:'))).toHaveLength(3);
  });

  it('a different token is a miss and is answered by api', async () => {
    const { h } = await setup(invalid);
    await resolve(h);
    await resolve(h, `${'M'.repeat(21)}${'n'.repeat(22)}`);
    expect(h.calls).toHaveLength(2);
  });

  it('never caches a valid answer', async () => {
    const { h, fake } = await setup();
    expect((await resolve(h)).status).toBe(200);
    expect((await resolve(h)).status).toBe(200);
    expect(fake.entries.size).toBe(0);
    expect(fake.log.filter((l) => l.startsWith('put:'))).toEqual([]);
    expect(h.calls).toHaveLength(2);
  });

  it.each(['link_expired', 'link_revoked', 'unavailable', 'rate_limited'])(
    'never caches api %s',
    async (code) => {
      const { h, fake } = await setup({
        inviteResolve: async () => {
          throw new Error(code);
        },
      });
      await resolve(h);
      expect(fake.entries.size).toBe(0);
    },
  );

  it('never caches a limiter refusal or a bad body', async () => {
    const { h, fake } = await setup();
    h.limiter.state.mode = 'deny';
    expect((await resolve(h)).status).toBe(429);
    h.limiter.state.mode = 'throw';
    expect((await resolve(h)).status).toBe(503);
    expect((await h.request('POST', '/v1/invite/resolve', { json: { nope: 1 } })).status).toBe(400);
    expect(fake.entries.size).toBe(0);
  });

  it('does not use the cache on the OTP routes', async () => {
    const { h, fake } = await setup(invalid);
    expect((await h.request('POST', '/v1/otp/request', { json: { token: LINK() } })).status).toBe(
      404,
    );
    expect(
      (await h.request('POST', '/v1/otp/verify', { json: { token: LINK(), code: '123456' } }))
        .status,
    ).toBe(404);
    expect(fake.log).toEqual([]);
    expect(h.calls).toHaveLength(2);
  });

  it.each(['throw', 'reject'] as const)(
    'a cache that %ss falls through to the normal path',
    async (mode) => {
      const { h, fake } = await setup(invalid);
      fake.state.fail = mode;
      const res = await resolve(h);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'invalid_link' });
      expect(h.calls).toHaveLength(1);
      expect(h.limiter.calls).toHaveLength(1);
      // A valid link still resolves while the cache is down.
      const ok = await setup();
      ok.fake.state.fail = mode;
      expect((await resolve(ok.h)).status).toBe(200);
    },
  );

  it('a missing Cache API falls through', async () => {
    const { h } = await setup(invalid, () => undefined);
    expect((await resolve(h)).status).toBe(404);
    expect(h.calls).toHaveLength(1);
  });

  it('the token never appears in the cache key, the cached body or the logs', async () => {
    const { h, fake } = await setup(invalid);
    h.limiter.state.mode = 'deny';
    await resolve(h, `${'Q'.repeat(21)}${'r'.repeat(22)}`);
    h.limiter.state.mode = 'allow';
    await resolve(h);
    await resolve(h);
    const stored = JSON.stringify([...fake.entries.values()]);
    const everything = `${stored}${fake.log.join('\n')}${h.lines.join('\n')}`;
    expect(everything).not.toContain(LINK());
    expect(everything).not.toContain('Q'.repeat(21));
    expect(h.lines.join('\n')).not.toContain(await sha256Hex(LINK()));
    expect([...fake.entries.values()].map((e) => e.body)).toEqual(['{"error":"invalid_link"}']);
  });
});

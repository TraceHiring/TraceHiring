// Negative cache for `POST /v1/invite/resolve` (specs/m3a-session-authority.md A-21 b, §6.3, E24). A token's hash is
// stored before the token is ever sent (M2 R2-4), so a token api answered `invalid_link` for never becomes valid later.
// The edge remembers that answer for 300 s in the Cache API, keyed by the token's SHA-256 under a fixed `.invalid`
// host (never the token itself), and looks it up BEFORE `LINK_LIMITER`, so a flood of random tokens is answered
// without a limiter call or an api call. Only `invalid_link` is ever stored; the stored body is a constant. Any cache
// error (a throw or a rejection, on match or put) falls through to the normal path. Nothing here logs. The Cache API
// may be a no-op on `*.workers.dev` (DC-M3a-6), which is accepted.
import { sha256Hex } from './encoding.js';

/** The slice of the Cache API this module uses; tests inject a fake. */
export interface LinkCacheStore {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export const LINK_CACHE_TTL_SECONDS = 300;
export const LINK_CACHE_HOST = 'https://link-cache.invalid/';
/** The constant stored body: it carries nothing from the request. */
const STORED_BODY = '{"error":"invalid_link"}';

/** The default store, read when used (the Cache API does not exist outside workerd). */
const defaultStore = (): LinkCacheStore | undefined => {
  const cache = (globalThis as { caches?: { default?: LinkCacheStore } }).caches?.default;
  return cache;
};

export interface LinkCache {
  /** True when this token is remembered as `invalid_link`. A cache error is a miss. */
  hit(token: string): Promise<boolean>;
  /** Remembers this token as `invalid_link` for 300 s. A cache error is ignored. */
  storeInvalid(token: string): Promise<void>;
}

const keyOf = async (token: string): Promise<Request> =>
  new Request(`${LINK_CACHE_HOST}${await sha256Hex(token)}`);

export const createLinkCache = (
  store: () => LinkCacheStore | undefined = defaultStore,
): LinkCache => ({
  async hit(token) {
    try {
      const cache = store();
      if (cache === undefined) return false;
      return (await cache.match(await keyOf(token))) !== undefined;
    } catch {
      return false;
    }
  },
  async storeInvalid(token) {
    try {
      const cache = store();
      if (cache === undefined) return;
      await cache.put(
        await keyOf(token),
        new Response(STORED_BODY, {
          headers: {
            'content-type': 'application/json',
            'cache-control': `max-age=${LINK_CACHE_TTL_SECONDS}`,
          },
        }),
      );
    } catch {
      // a cache that cannot store is a cache that misses
    }
  },
});

// Edge Worker app (spec §2, §9.3; specs/d1-demo-slice.md §4.2). GET /health plus the candidate routes under /v1.
// The edge Worker holds no secret, no database credential (spec §3 D6) and no error reporter
// (spec §9.2, Q17): it logs failures through the redacting logger and nothing else. It must never
// log request headers, IPs or bodies. The error and 404 handling is shared with the other Workers in
// @trace/workers-http and is given no reporter here.
import { resolveVersion } from '@trace/shared';
import { healthBody } from '@trace/shared/health';
import { createHttpApp, NO_STORE } from '@trace/workers-http';
import type { Hono } from 'hono';
import { candidateCors, noStore } from './http.js';
import type { LinkCacheStore } from './link-cache.js';
import type { RouteDeps } from './route-support.js';
import { mountInviteRoutes } from './routes-invite.js';
import { mountLobbyRoutes } from './routes-lobby.js';
import { mountPhotoRoute } from './routes-photo.js';
import { mountPortalRoutes } from './routes-portal.js';
import { mountSessionRoutes } from './routes-session.js';
import { mountVoiceRoute } from './routes-voice.js';
import { verifyKeysFor } from './token.js';

const SERVICE = 'edge';

export interface AppDeps {
  /** The clock behind the health body's `time` and the token checks. Tests inject their own. */
  now?: () => Date;
  /** Where log lines go. Defaults to the logger's own sink (console). Tests inject their own. */
  sink?: (line: string) => void;
  /** The invite negative cache's store (M3a A-21 b). Defaults to `caches.default`; tests give each app its own. */
  linkCacheStore?: () => LinkCacheStore | undefined;
}

export const createApp = (deps: AppDeps = {}): Hono<{ Bindings: Env }> => {
  const now = deps.now ?? (() => new Date());
  // Only the sink is handed on, never the whole deps object, so nothing else (a reporter passed
  // through a cast) can reach the shared error path. The getter reads the sink at error time.
  const app = createHttpApp<{ Bindings: Env }>(SERVICE, {
    get sink() {
      return deps.sink;
    },
  });

  // The ids of the keys candidate tokens verify with here, for scripts/ops/candidate-key-probe.mjs (M3a SEC2-3): left
  // out when the verifier has no usable list, so /health never fails on a key.
  app.get('/health', async (c) => {
    const keys = await verifyKeysFor(c.env).catch(() => null);
    const kids = keys === null ? {} : { kids: [...keys.keys()] };
    return c.json(healthBody(SERVICE, resolveVersion(c.env.VERSION), now(), kids), 200, NO_STORE);
  });

  // Every candidate answer is never cached and is CORS-limited to the candidate app (§4.2).
  app.use('/v1/*', noStore, candidateCors());
  const routeDeps: RouteDeps = {
    now,
    get sink() {
      return deps.sink;
    },
  };
  mountInviteRoutes(
    app,
    routeDeps,
    deps.linkCacheStore === undefined ? {} : { linkCacheStore: deps.linkCacheStore },
  );
  mountLobbyRoutes(app, routeDeps);
  mountPhotoRoute(app, routeDeps);
  mountSessionRoutes(app, routeDeps);
  mountVoiceRoute(app, routeDeps);
  // M2 (R5-24): the portal routes, under /v1/* so noStore and candidateCors() apply.
  mountPortalRoutes(app, routeDeps);

  return app;
};

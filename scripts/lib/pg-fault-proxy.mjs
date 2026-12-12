// The local Postgres fault proxy of the M3a chaos job (specs/m3a-session-authority.md A-25, AT-M3a-13, DC-M3a-5).
// `scripts/e2e-local.mjs --pg-fault-proxy` puts it between the local api and jobs Workers and the local stack's
// Postgres, so a chaos spec can take the database away from them for 30 real minutes and give it back, while the
// operator scripts and Playwright's own reads keep the direct URL. In-house, node built-ins only; no Worker and no
// deployed code imports it.
//
// Two modes, switched at run time:
//   pass  forward bytes both ways (plain TCP; the local stack uses no TLS);
//   fail  reset every live connection and every new one, so the Workers see a database that is gone.
// In fail mode the listener stays open and resets what it accepts, instead of closing: a closed ephemeral port could
// be taken by another process during the outage and `pass` could then not open it again.
//
// What a Worker sees is NOT one stable error code. Measured on Windows (wrangler 4.149, postgres.js over the capped
// transport of packages/workers-http; Linux is to be re-measured in DC-M3a-5):
//   new connection in fail mode            Error "Network connection lost.", no code (3 of 3)
//   a port that is really closed           Error "proxy request failed, cannot connect to the specified address",
//                                          no code, after about 2 s (2 of 2)
//   live connection cut during startup     db_connect_refused
// So the Wave 1 classifier must treat as "Postgres unavailable" any error of the connection or the transaction itself
// (not of a stage's own code) that is not a PostgresError with a SQLSTATE, and also SQLSTATE 57P01; matching db_connect_refused alone would miss most of an outage.
//
// The control URL is a tiny loopback HTTP server (Playwright has no raw TCP client): GET /state, POST /fail and
// POST /pass, each answering the state as JSON. It refuses a request with an Origin header (a web page) or with a
// Host other than its own address (DNS rebinding).
//
// Loopback only: any other target or listen address is refused, and no message carries an address or a URL.
import { createServer as createHttpServer } from 'node:http';
import net from 'node:net';

const LISTEN_HOST = '127.0.0.1';

/** The literal loopback address for a host name, or null. `localhost` is never looked up. */
const loopback = (host) => {
  if (host === '127.0.0.1' || host === 'localhost') return '127.0.0.1';
  if (host === '::1' || host === '[::1]') return '::1';
  return null;
};

const isPort = (port) => Number.isInteger(port) && port >= 1 && port <= 65_535;

const listen = (server, port, host) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port, host, exclusive: true }, () => {
      server.off('error', reject);
      // A later accept error must not end the run; the spec sees the failed connection itself.
      server.on('error', () => {});
      resolve();
    });
  });

const close = (server) =>
  new Promise((resolve) => {
    if (!server.listening) resolve();
    else server.close(() => resolve());
  });

/**
 * Starts the proxy in pass mode.
 * @param {{ targetHost: string, targetPort: number, listenHost?: string, listenPort?: number, controlPort?: number }} options
 *   the local Postgres, and where to listen (0: any free port).
 * @returns {Promise<{ host: string, port: number, controlUrl: string, fail(): void, pass(): void,
 *   state(): { mode: 'pass' | 'fail', live: number, accepted: number, refused: number, dropped: number },
 *   stop(): Promise<void>, killNow(): void }>} `accepted` counts the connections forwarded, `refused` those reset in
 *   fail mode, `dropped` the live ones a switch to fail ended.
 */
export async function startPgFaultProxy({
  targetHost,
  targetPort,
  listenHost = LISTEN_HOST,
  listenPort = 0,
  controlPort = 0,
}) {
  const target = loopback(targetHost);
  if (target === null) throw new Error('pg-fault-proxy: the target host must be loopback');
  if (!isPort(targetPort)) throw new Error('pg-fault-proxy: the target port must be 1 to 65535');
  const host = loopback(listenHost);
  if (host === null) throw new Error('pg-fault-proxy: the listen host must be loopback');

  let mode = 'pass';
  let accepted = 0;
  let refused = 0;
  let dropped = 0;
  /** The live pairs: one client (a Worker) and its upstream (Postgres) socket each. */
  const pairs = new Set();

  const dropAll = () => {
    const n = pairs.size;
    for (const { client, upstream } of pairs) {
      client.resetAndDestroy();
      upstream.destroy();
    }
    pairs.clear();
    return n;
  };

  const onClient = (client) => {
    client.on('error', () => {});
    if (mode === 'fail') {
      refused += 1;
      client.resetAndDestroy();
      return;
    }
    accepted += 1;
    const upstream = net.connect({
      host: target,
      port: targetPort,
      noDelay: true,
      allowHalfOpen: true,
    });
    const pair = { client, upstream };
    pairs.add(pair);
    // An error on either side ends both. An orderly end is passed on by pipe(), after the bytes before it.
    upstream.on('error', () => client.destroy());
    upstream.on('close', (hadError) => {
      if (hadError) client.destroy();
      else client.end();
    });
    client.on('close', () => {
      pairs.delete(pair);
      upstream.destroy();
    });
    client.pipe(upstream);
    upstream.pipe(client);
  };

  const server = net.createServer({ noDelay: true, allowHalfOpen: true }, onClient);
  await listen(server, listenPort, host);
  const { port } = server.address();

  const state = () => ({ mode, live: pairs.size, accepted, refused, dropped });
  const fail = () => {
    mode = 'fail';
    dropped += dropAll();
  };
  const pass = () => {
    mode = 'pass';
  };

  /** path → [method, action]. */
  const routes = new Map([
    ['/state', ['GET', () => {}]],
    ['/fail', ['POST', fail]],
    ['/pass', ['POST', pass]],
  ]);
  let controlHost = '';
  const controlServer = createHttpServer((req, res) => {
    req.resume();
    const answer = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    if (req.headers.origin !== undefined || req.headers.host !== controlHost) return answer(403);
    const route = routes.get(req.url);
    if (route === undefined) return answer(404);
    const [method, action] = route;
    if (req.method !== method) return answer(405);
    action();
    return answer(200, state());
  });
  try {
    await listen(controlServer, controlPort, LISTEN_HOST);
  } catch (e) {
    await close(server);
    throw e;
  }
  controlHost = `${LISTEN_HOST}:${controlServer.address().port}`;

  /** Ends every connection and starts closing both servers; stop() waits for that, killNow() does not. */
  const shut = () => {
    mode = 'fail';
    dropAll();
    const closing = [close(server), close(controlServer)];
    controlServer.closeAllConnections();
    return Promise.all(closing);
  };

  return {
    host,
    port,
    controlUrl: `http://${controlHost}`,
    state,
    fail,
    pass,
    stop: async () => {
      await shut();
    },
    killNow: () => {
      void shut();
    },
  };
}

/**
 * A local database URL pointed at the proxy: the same user, password and database, the proxy's host and port. Throws,
 * naming no value, when the URL is not a loopback one.
 */
export function proxiedDbUrl(dbUrl, { host, port }) {
  const u = new URL(dbUrl);
  if (loopback(u.hostname) === null) {
    throw new Error('pg-fault-proxy: the database URL must be loopback');
  }
  u.hostname = host;
  u.port = String(port);
  return u.toString();
}

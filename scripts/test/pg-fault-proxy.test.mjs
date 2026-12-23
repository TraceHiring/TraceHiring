// scripts/lib/pg-fault-proxy.mjs (specs/m3a-session-authority.md A-25, AT-M3a-13, DC-M3a-5): the loopback proxy the
// chaos job puts between the local api/jobs Workers and the local Postgres, switched between pass and fail at run
// time. A local echo server stands in for Postgres; no database, no Worker, no browser.
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { proxiedDbUrl, startPgFaultProxy } from '../lib/pg-fault-proxy.mjs';

const cleanups = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

/** A loopback server that echoes every byte; `sockets` are its live connections, `close()` ends it early. */
async function echoServer({ greeting = '' } = {}) {
  const sockets = new Set();
  const server = net.createServer((s) => {
    sockets.add(s);
    s.on('error', () => {});
    s.on('close', () => sockets.delete(s));
    if (greeting !== '') s.write(greeting);
    s.pipe(s);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const close = async () => {
    for (const s of sockets) s.destroy();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  };
  cleanups.push(close);
  return { port, sockets, close };
}

/** A started proxy in front of `port`, stopped after the test. */
async function proxyFor(port, over = {}) {
  const proxy = await startPgFaultProxy({ targetHost: '127.0.0.1', targetPort: port, ...over });
  cleanups.push(() => proxy.stop());
  return proxy;
}

/** A client connection; `closed` resolves once the socket is gone, `error()` is its error code. */
function dial(port) {
  const socket = net.connect({ port, host: '127.0.0.1' });
  let received = '';
  let code = null;
  cleanups.push(() => socket.destroy());
  socket.on('data', (d) => (received += d));
  socket.on('error', (e) => (code = e.code));
  const closed = new Promise((resolve) => socket.on('close', () => resolve()));
  return { socket, closed, received: () => received, error: () => code };
}

const until = async (check, what) => {
  const end = Date.now() + 5_000;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/** Writes `text` and waits for it to come back. */
const echo = async (conn, text) => {
  const want = conn.received() + text;
  conn.socket.write(text);
  await until(() => conn.received() === want, `the echo of ${text}`);
};

/** One control call; `headers` go on top of node's own. */
const control = (url, method = 'GET', headers = {}) =>
  new Promise((resolve, reject) => {
    const req = request(url, { method, headers, agent: false }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d));
      res.on('end', () =>
        resolve({ status: res.statusCode, body: text === '' ? null : JSON.parse(text) }),
      );
    });
    req.on('error', reject);
    req.end();
  });

describe('startPgFaultProxy: pass', () => {
  it('listens on loopback and forwards both ways', async () => {
    const up = await echoServer({ greeting: 'hello ' });
    const proxy = await proxyFor(up.port);
    expect(proxy.host).toBe('127.0.0.1');
    expect(proxy.port).toBeGreaterThan(0);
    expect(proxy.port).not.toBe(up.port);
    expect(proxy.state()).toMatchObject({ mode: 'pass', live: 0 });
    const c = dial(proxy.port);
    await until(() => c.received() === 'hello ', 'the greeting');
    await echo(c, 'one');
    await echo(c, 'two');
    expect(proxy.state()).toMatchObject({ mode: 'pass', live: 1, accepted: 1 });
  });

  it('carries a large payload intact, and the end of the client side', async () => {
    const up = await echoServer();
    const proxy = await proxyFor(up.port);
    const c = dial(proxy.port);
    const big = 'x'.repeat(2_000_000);
    c.socket.end(big);
    await c.closed;
    expect(c.received().length).toBe(big.length);
    expect(c.error()).toBeNull();
    await until(() => proxy.state().live === 0, 'no live connection');
  });

  it('drops the client when the database side goes away', async () => {
    const up = await echoServer();
    const proxy = await proxyFor(up.port);
    const c = dial(proxy.port);
    await echo(c, 'x');
    for (const s of up.sockets) s.destroy();
    await c.closed;
    await until(() => proxy.state().live === 0, 'no live connection');
  });

  it('drops the client, and stays up, when the database refuses the connection', async () => {
    const up = await echoServer();
    const proxy = await proxyFor(up.port);
    await up.close();
    const c = dial(proxy.port);
    await c.closed;
    await until(() => proxy.state().live === 0, 'no live connection');
    expect(proxy.state().mode).toBe('pass');
  });
});

describe('startPgFaultProxy: fail and back', () => {
  it('fail destroys every live connection on both sides', async () => {
    const up = await echoServer();
    const proxy = await proxyFor(up.port);
    const a = dial(proxy.port);
    const b = dial(proxy.port);
    await echo(a, 'a');
    await echo(b, 'b');
    proxy.fail();
    await Promise.all([a.closed, b.closed]);
    await until(() => up.sockets.size === 0, 'the database side closing');
    expect(proxy.state()).toMatchObject({ mode: 'fail', live: 0, dropped: 2 });
  });

  it('fail refuses every new connection without reaching the database', async () => {
    const up = await echoServer({ greeting: 'hello' });
    const proxy = await proxyFor(up.port);
    proxy.fail();
    for (let i = 0; i < 3; i += 1) {
      const c = dial(proxy.port);
      c.socket.write('startup');
      await c.closed;
      expect(c.received()).toBe('');
    }
    expect(up.sockets.size).toBe(0);
    expect(proxy.state()).toEqual({ mode: 'fail', live: 0, accepted: 0, refused: 3, dropped: 0 });
  });

  it('pass opens it again on the same port, and the two can alternate', async () => {
    const up = await echoServer();
    const proxy = await proxyFor(up.port);
    const { port } = proxy;
    for (let i = 0; i < 3; i += 1) {
      const c = dial(port);
      await echo(c, `round ${i}`);
      proxy.fail();
      await c.closed;
      const refused = dial(port);
      await refused.closed;
      expect(refused.received()).toBe('');
      proxy.pass();
      expect(proxy.port).toBe(port);
    }
    const last = dial(port);
    await echo(last, 'recovered');
    expect(proxy.state()).toMatchObject({ mode: 'pass', live: 1, refused: 3, dropped: 3 });
  });

  it('fail twice and pass twice change nothing more', async () => {
    const up = await echoServer();
    const proxy = await proxyFor(up.port);
    proxy.fail();
    proxy.fail();
    expect(proxy.state()).toMatchObject({ mode: 'fail', dropped: 0 });
    proxy.pass();
    proxy.pass();
    const c = dial(proxy.port);
    await echo(c, 'x');
  });
});

describe('startPgFaultProxy: the control URL', () => {
  it('switches the mode and reports the counters', async () => {
    const up = await echoServer();
    const proxy = await proxyFor(up.port);
    const url = new URL(proxy.controlUrl);
    expect(url.protocol).toBe('http:');
    expect(url.hostname).toBe('127.0.0.1');
    const at = (p) => `${proxy.controlUrl}${p}`;
    const c = dial(proxy.port);
    await echo(c, 'x');
    expect(await control(at('/state'))).toEqual({
      status: 200,
      body: { mode: 'pass', live: 1, accepted: 1, refused: 0, dropped: 0 },
    });
    expect(await control(at('/fail'), 'POST')).toMatchObject({
      status: 200,
      body: { mode: 'fail', live: 0, dropped: 1 },
    });
    await c.closed;
    expect(await control(at('/pass'), 'POST')).toMatchObject({
      status: 200,
      body: { mode: 'pass' },
    });
    await echo(dial(proxy.port), 'again');
  });

  it('answers nothing else: 404 for another path, 405 for another method, the mode unchanged', async () => {
    const up = await echoServer();
    const proxy = await proxyFor(up.port);
    const at = (p) => `${proxy.controlUrl}${p}`;
    for (const p of ['/', '/stop', '/fail/now', '/FAIL']) {
      expect((await control(at(p), 'POST')).status, p).toBe(404);
    }
    for (const [p, m] of [
      ['/fail', 'GET'],
      ['/pass', 'PUT'],
      ['/state', 'POST'],
    ]) {
      expect((await control(at(p), m)).status, `${m} ${p}`).toBe(405);
    }
    expect(proxy.state().mode).toBe('pass');
  });

  it('refuses a call from a web page (an Origin header) and a Host that is not the control address', async () => {
    const up = await echoServer();
    const proxy = await proxyFor(up.port);
    const url = `${proxy.controlUrl}/fail`;
    expect((await control(url, 'POST', { origin: 'https://example.test' })).status).toBe(403);
    expect((await control(url, 'POST', { host: 'rebound.example.test' })).status).toBe(403);
    expect(proxy.state().mode).toBe('pass');
  });
});

describe('startPgFaultProxy: loopback only', () => {
  it.each([
    '0.0.0.0',
    '::',
    '10.0.0.5',
    '192.168.1.10',
    'db.example.test',
    '',
    '127.0.0.1.example.test',
    undefined,
  ])('refuses the target host %j', async (targetHost) => {
    await expect(startPgFaultProxy({ targetHost, targetPort: 54322 })).rejects.toThrow(
      /target host must be loopback/,
    );
  });

  it.each(['0.0.0.0', '::', '10.0.0.5', 'db.example.test', ''])(
    'refuses to listen on %j',
    async (listenHost) => {
      await expect(
        startPgFaultProxy({ targetHost: '127.0.0.1', targetPort: 54322, listenHost }),
      ).rejects.toThrow(/listen host must be loopback/);
    },
  );

  it('never puts the refused host in the message', async () => {
    const e = await startPgFaultProxy({ targetHost: 'db.example.test', targetPort: 1 }).catch(
      (x) => x,
    );
    expect(e).toBeInstanceOf(Error);
    expect(String(e)).not.toContain('example');
  });

  it.each([0, -1, 65_536, 1.5, '54322', undefined])(
    'refuses the target port %j',
    async (targetPort) => {
      await expect(startPgFaultProxy({ targetHost: '127.0.0.1', targetPort })).rejects.toThrow(
        /target port/,
      );
    },
  );

  it('takes localhost as 127.0.0.1, never through a name lookup', async () => {
    const up = await echoServer();
    const proxy = await proxyFor(up.port, { targetHost: 'localhost', listenHost: 'localhost' });
    expect(proxy.host).toBe('127.0.0.1');
    await echo(dial(proxy.port), 'x');
  });
});

describe('startPgFaultProxy: shutdown', () => {
  /** The error code of a fresh connection to `port`. */
  const refused = async (port) => {
    const c = dial(port);
    await c.closed;
    return c.error();
  };

  it('stop closes the listener, the control server and every connection; a second stop is a no-op', async () => {
    const up = await echoServer();
    const proxy = await proxyFor(up.port);
    const controlPort = Number(new URL(proxy.controlUrl).port);
    const c = dial(proxy.port);
    await echo(c, 'x');
    await proxy.stop();
    await c.closed;
    await until(() => up.sockets.size === 0, 'the database side closing');
    expect(await refused(proxy.port)).toBe('ECONNREFUSED');
    expect(await refused(controlPort)).toBe('ECONNREFUSED');
    await proxy.stop();
  });

  it('stop ends a kept-alive control connection too', async () => {
    const up = await echoServer();
    const proxy = await proxyFor(up.port);
    const port = Number(new URL(proxy.controlUrl).port);
    const c = dial(port);
    c.socket.write(`GET /state HTTP/1.1\r\nhost: 127.0.0.1:${port}\r\n\r\n`);
    await until(() => c.received().includes('"mode"'), 'the control answer');
    await proxy.stop();
    await c.closed;
  });

  it('stop and fail also end a client that stays half open after the database side ended', async () => {
    const up = await echoServer();
    for (const end of ['stop', 'fail']) {
      const proxy = await proxyFor(up.port);
      const socket = net.connect({ port: proxy.port, host: '127.0.0.1', allowHalfOpen: true });
      cleanups.push(() => socket.destroy());
      socket.on('error', () => {});
      const ended = new Promise((resolve) => socket.on('end', resolve));
      socket.resume();
      socket.write('x');
      await until(() => up.sockets.size === 1, 'the database side');
      for (const s of up.sockets) s.end();
      await ended;
      expect(proxy.state().live).toBe(1);
      await proxy[end]();
      // The client sees nothing more (it has read the end); the proxy must not wait for it.
      await until(() => proxy.state().live === 0, 'no live connection');
      socket.destroy();
      await until(() => up.sockets.size === 0, 'the database side closing');
    }
  });

  it('killNow drops everything without waiting (for a signal handler)', async () => {
    const up = await echoServer();
    const proxy = await proxyFor(up.port);
    const c = dial(proxy.port);
    await echo(c, 'x');
    proxy.killNow();
    await c.closed;
    expect(await refused(proxy.port)).toBe('ECONNREFUSED');
    await proxy.stop();
  });

  it('rejects when the control port cannot be opened', async () => {
    const up = await echoServer();
    await expect(
      startPgFaultProxy({ targetHost: '127.0.0.1', targetPort: up.port, controlPort: up.port }),
    ).rejects.toMatchObject({ code: 'EADDRINUSE' });
  });
});

describe('proxiedDbUrl', () => {
  // Built from parts, so nothing credential-shaped is committed.
  const url = (host) => {
    const u = new URL(`${['postgres', 'ql'].join('')}://${host}:54322/postgres`);
    u.username = 'postgres';
    u.password = 'x';
    return u.toString();
  };

  it('moves the host and port to the proxy and keeps the user, password and database', () => {
    const out = new URL(proxiedDbUrl(url('localhost'), { host: '127.0.0.1', port: 41234 }));
    expect(out.hostname).toBe('127.0.0.1');
    expect(out.port).toBe('41234');
    expect(out.username).toBe('postgres');
    expect(out.password).toBe('x');
    expect(out.pathname).toBe('/postgres');
  });

  it('refuses a database URL that is not loopback, without printing it', () => {
    const fail = () => proxiedDbUrl(url('db.example.test'), { host: '127.0.0.1', port: 1 });
    expect(fail).toThrow(/loopback/);
    expect(fail).not.toThrow(/example/);
  });
});

describe('the module', () => {
  it('imports node built-ins only (in-house, A-25)', () => {
    const text = readFileSync(
      fileURLToPath(new URL('../lib/pg-fault-proxy.mjs', import.meta.url)),
      'utf8',
    );
    const imports = [...text.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
    expect(imports.sort()).toEqual(['node:http', 'node:net']);
  });
});

// The patch of wrangler's proxy for `wrangler dev` (pnpm-workspace.yaml, patchedDependencies; CI run 51501996298): a browser's
// preflight that meets a connection which is just closing is sent once more, like a GET. A request that may change something is
// still sent once only. The installed file itself runs here, with a `fetch` that loses the first request.
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const WORKER = 'http://127.0.0.1:9999';
const wrangler = path.dirname(createRequire(import.meta.url).resolve('wrangler/package.json'));
const file = pathToFileURL(path.join(wrangler, 'wrangler-dist', 'ProxyWorker.js')).href;

// The Workers runtime has this one, Node has not.
beforeEach(() => {
  Headers.prototype.getAll = () => [];
});
afterEach(() => {
  delete Headers.prototype.getAll;
  vi.unstubAllGlobals();
});

/** The proxy with a Worker behind it; the first request to that Worker finds its connection closed. */
const proxy = async () => {
  const { ProxyWorker } = await import(/* @vite-ignore */ file);
  const sent = vi.fn(async () => new Response(null, { status: 204 }));
  sent.mockRejectedValueOnce(new Error('Network connection lost.'));
  vi.stubGlobal('fetch', sent);
  const told = vi.fn(async () => new Response(null));
  const worker = new ProxyWorker({}, { PROXY_CONTROLLER: { fetch: told } });
  const { hostname, port, protocol } = new URL(WORKER);
  worker.proxyData = { userWorkerUrl: { hostname, port, protocol }, headers: {} };
  return { worker, sent };
};
const ask = (method) => new Request('http://127.0.0.1:8787/v1/lobby/photo', { method });

describe('the proxy of wrangler dev, patched', () => {
  it.each(['OPTIONS', 'GET'])('%s: sent again when the connection was closing', async (method) => {
    const { worker, sent } = await proxy();
    const answer = await worker.fetch(ask(method));
    expect(answer.status).toBe(204);
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it.each(['PUT', 'POST'])('%s: sent once, and its loss is told', async (method) => {
    const { worker, sent } = await proxy();
    await expect(worker.fetch(ask(method))).rejects.toThrow('Network connection lost.');
    expect(sent).toHaveBeenCalledTimes(1);
  });
});

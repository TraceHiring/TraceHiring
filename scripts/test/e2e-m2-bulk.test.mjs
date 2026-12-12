// AT-M2-01 harness helpers (e2e/support/m2-bulk.ts; specs/m2-scheduling-invites.md AT-M2-01, R2-6, R4-7, R5-28,
// DC-M2-3; M2 BUILD 4 fix round 1 after the lead's two local runs). Fakes only: a fake api request context, a fake
// upload page and one throwaway loopback HTTP server for the cron tick; no browser, no database, no stack. Synthetic
// values only.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OPEN_BOOK_SETTINGS,
  POOL_ITEMS,
  claimsPerTick,
  clockOffset,
  finishUpload,
  publishPoolTest,
  runMeasurement,
  tick,
} from '../../e2e/support/m2-bulk.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// The bank seeding has its own coverage (the M1 specs); here it only has to hand back POOL_ITEMS item versions.
vi.mock('../../e2e/support/m1-api.ts', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    seedBank: async () =>
      new Map([[real.bankKey('mcq', 'verbal'), Array.from({ length: 12 }, (_, i) => uuid(i + 1))]]),
  };
});

/** A Playwright-like response. */
const answer = (status, body) => ({
  status: () => status,
  ok: () => status >= 200 && status < 300,
  json: async () => body,
});

/** A fake api client: records every call as `<METHOD> <path after /v1/orgs/<org>>` with its body. */
const fakeApi = ({ integrityStatus = 200 } = {}) => {
  const calls = [];
  const route = (method, url, data) => {
    const p = new URL(url).pathname.replace(/^\/v1\/orgs\/[^/]+/, '');
    calls.push({ call: `${method} ${p}`, data });
    if (method === 'POST' && p === '/pools') return answer(201, { id: uuid(100) });
    if (method === 'POST' && p === `/pools/${uuid(100)}/items`)
      return answer(200, { id: uuid(100), approvedCount: POOL_ITEMS });
    if (method === 'POST' && p === '/tests')
      return answer(201, { test: { id: uuid(200) }, version: { id: uuid(201) } });
    if (method === 'PUT' && p === `/tests/${uuid(200)}/draft`) return answer(200, {});
    if (method === 'PUT' && p === `/tests/${uuid(200)}/integrity`)
      return answer(
        integrityStatus,
        integrityStatus === 200 ? { presetKey: 'open_book' } : { error: { code: 'conflict' } },
      );
    if (method === 'POST' && p === `/tests/${uuid(200)}/publish`) return answer(200, {});
    return answer(404, { error: { code: 'not_found' } });
  };
  return {
    calls,
    api: {
      api: 'http://127.0.0.1:8788',
      orgId: uuid(1),
      supabaseUrl: 'http://127.0.0.1:54321',
      publishableKey: 'sb_publishable_synthetic',
      jwt: async () => 'synthetic-jwt',
      request: {
        post: async (url, opts) => route('POST', url, opts?.data),
        put: async (url, opts) => route('PUT', url, opts?.data),
      },
    },
  };
};

describe('publishPoolTest (run 1: publish answered 422 draft_incomplete, no integrity settings)', () => {
  it('saves the Open book preset after the draft and before the publish', async () => {
    const { api, calls } = fakeApi();
    const out = await publishPoolTest(api, {}, 'ab12cd34');
    expect(out).toEqual({ testId: uuid(200), versionId: uuid(201), poolId: uuid(100) });
    expect(calls.map((c) => c.call)).toEqual([
      'POST /pools',
      `POST /pools/${uuid(100)}/items`,
      'POST /tests',
      `PUT /tests/${uuid(200)}/draft`,
      `PUT /tests/${uuid(200)}/integrity`,
      `POST /tests/${uuid(200)}/publish`,
    ]);
    expect(calls[4].data).toEqual({ presetKey: 'open_book', values: OPEN_BOOK_SETTINGS });
  });

  it('stops before the publish when the settings are refused', async () => {
    const { api, calls } = fakeApi({ integrityStatus: 409 });
    await expect(publishPoolTest(api, {}, 'ab12cd34')).rejects.toThrow(
      /saving the integrity settings: expected HTTP 200, got 409 \(conflict\)/,
    );
    expect(calls.map((c) => c.call)).not.toContain(`POST /tests/${uuid(200)}/publish`);
  });

  // e2e imports nothing from @trace/shared and packages/shared exports no preset table, so the values are pinned to
  // the seed the api checks them against (sameValues; a drift would be a 400 bad_request at run time).
  it('the values are the seeded integrity_presets open_book row', () => {
    const migration = readFileSync(
      path.join(REPO, 'supabase', 'migrations', '20261023020000_m1_tests.sql'),
      'utf8',
    );
    const m = /\(v_lib, 'open_book', 1, 'm1-settings-v1', '(\{[^']*\})'\)/.exec(migration);
    expect(m).not.toBeNull();
    expect(OPEN_BOOK_SETTINGS).toEqual(JSON.parse(m[1]));
  });
});

describe('tick (SPEC-H-1: a tick is ok only when the scheduled handler reports ok)', () => {
  let server = null;
  afterEach(async () => {
    if (server !== null) await new Promise((resolve) => server.close(resolve));
    server = null;
  });

  /** A loopback server answering every POST with `status` and `body`; returns its URL and the bodies it got. */
  const serve = async (status, body) => {
    const got = [];
    server = createServer((req, res) => {
      let text = '';
      req.on('data', (chunk) => {
        text += chunk;
      });
      req.on('end', () => {
        got.push(text);
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(typeof body === 'string' ? body : JSON.stringify(body));
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { url: `http://127.0.0.1:${server.address().port}/scheduled`, got };
  };
  /** The part of Playwright's APIRequestContext that tick uses, over fetch. */
  const request = {
    post: async (url, { data }) => {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(data),
      });
      const text = await r.text();
      return { ok: () => r.ok, status: () => r.status, json: async () => JSON.parse(text) };
    },
  };

  it('200 with outcome exception is not ok', async () => {
    const { url, got } = await serve(200, { success: true, result: { outcome: 'exception' } });
    const t = await tick(request, url);
    expect(t).toMatchObject({ ok: false, status: 200, outcome: 'exception' });
    expect(JSON.parse(got[0])).toEqual({ cron: '* * * * *' });
  });

  it('200 with outcome ok is ok', async () => {
    const { url } = await serve(200, { success: true, result: { outcome: 'ok' } });
    expect(await tick(request, url)).toMatchObject({ ok: true, status: 200, outcome: 'ok' });
  });

  it('200 without an outcome, or not JSON, is not ok', async () => {
    const { url } = await serve(200, { success: true });
    expect(await tick(request, url)).toMatchObject({ ok: false, outcome: null });
    await new Promise((resolve) => server.close(resolve));
    const plain = await serve(200, 'fine');
    expect(await tick(request, plain.url)).toMatchObject({ ok: false, outcome: null });
  });

  it('a non-2xx answer is not ok even when it reports ok', async () => {
    const { url } = await serve(500, { result: { outcome: 'ok' } });
    expect(await tick(request, url)).toMatchObject({ ok: false, status: 500, outcome: 'ok' });
  });
});

describe('finishUpload (run 2: with no held rows the screen completes by itself)', () => {
  /** A fake upload page: three locators whose visibility follows `state`; `onClick` runs on a Finish click. */
  const fakePage = (state, onClick = () => {}) => {
    const loc = (visible, click = async () => {}) => {
      const self = {
        isVisible: async () => visible(),
        or: (other) => loc(() => visible() || other.__visible(), click),
        first: () => self,
        click,
        waitFor: async ({ timeout }) => {
          const until = Date.now() + timeout;
          while (!visible()) {
            if (Date.now() > until) throw new Error('Timeout waiting for the locator');
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
        },
        __visible: visible,
      };
      return self;
    };
    const done = loc(() => state.done);
    const finish = loc(
      () => state.finish,
      async () => {
        state.clicks += 1;
        onClick(state);
      },
    );
    const failure = loc(() => state.failure);
    return {
      getByText: (text, opts) => {
        if (text === 'Upload finished.' && opts?.exact === true) return done;
        throw new Error(`unexpected text locator ${text}`);
      },
      getByRole: (role, opts) => {
        if (role === 'button' && opts?.name === 'Finish upload' && opts.exact === true)
          return finish;
        if (role === 'alert') return failure;
        throw new Error(`unexpected role locator ${role}`);
      },
    };
  };
  const later = (ms, fn) => setTimeout(fn, ms);

  it('waits for "Upload finished." and clicks nothing when no row is held', async () => {
    const state = { done: false, finish: false, failure: false, clicks: 0 };
    later(30, () => {
      state.done = true;
    });
    expect(await finishUpload(fakePage(state), 2_000)).toEqual({ clickedFinish: false });
    expect(state.clicks).toBe(0);
  });

  it('clicks "Finish upload" only when it appears (held rows), then requires "Upload finished."', async () => {
    const state = { done: false, finish: false, failure: false, clicks: 0 };
    later(20, () => {
      state.finish = true;
    });
    const page = fakePage(state, (s) => {
      s.finish = false;
      later(20, () => {
        s.done = true;
      });
    });
    expect(await finishUpload(page, 2_000)).toEqual({ clickedFinish: true });
    expect(state.clicks).toBe(1);
  });

  it('fails on the screen alert', async () => {
    const state = { done: false, finish: false, failure: true, clicks: 0 };
    await expect(finishUpload(fakePage(state), 2_000)).rejects.toThrow(
      /upload screen shows a failure/,
    );
  });

  it('fails when the click does not finish the upload', async () => {
    const state = { done: false, finish: true, failure: false, clicks: 0 };
    await expect(
      finishUpload(
        fakePage(state, (s) => (s.finish = false)),
        200,
      ),
    ).rejects.toThrow();
    expect(state.clicks).toBe(1);
  });
});

describe('the database clock (DB-H-4, SPEC-H-5: diagnostics on one clock)', () => {
  it('clockOffset is the database time minus the midpoint of the host reads around it', () => {
    expect(clockOffset(10_000, 13_100, 10_200)).toBe(3_000);
    expect(clockOffset(10_000, 9_100, 10_200)).toBe(-1_000);
  });

  it('claimsPerTick moves each database claim time onto the host clock before giving it to a tick', () => {
    const ticks = [{ atMs: 60_000 }, { atMs: 120_000 }, { atMs: 180_000 }];
    // Claims made 1 s after ticks 1 and 2, stamped by a database clock 70 s ahead of the host.
    const claims = [
      { atMs: 61_000 + 70_000, count: 500 },
      { atMs: 121_000 + 70_000, count: 500 },
    ];
    // Unadjusted, each claim lands one tick late.
    expect(claimsPerTick(ticks, claims)).toEqual([0, 500, 500]);
    expect(claimsPerTick(ticks, claims, 70_000)).toEqual([500, 500, 0]);
  });
});

/** RunFacts of a finished run, the database times (claims, sends) on a clock `offset` ms ahead of the host. */
const factsAt = (t0, offset) => ({
  delivered: 2000,
  lastDeliveredMs: t0 + 400_000, // host clock (the load-sim event's own time)
  firstClaimMs: t0 + 61_000 + offset,
  lastSentMs: t0 + 399_000 + offset,
  claimed: 2000,
  unaudited: 0,
  reclaimCount: 0,
  duplicateDeliveryEvents: 0,
  unmatchedEvents: 0,
  attempts: 2040,
  retries: 40,
  claimTransactions: [1, 2, 3, 4].map((k) => ({
    atMs: t0 + k * 60_000 + 1_000 + offset,
    count: 500,
  })),
});
const TICKS = (t0) =>
  [1, 2, 3, 4, 5].map((k) => ({ atMs: t0 + k * 60_000, ok: true, status: 200, outcome: 'ok' }));
const baseInput = (over = {}) => {
  const t0 = 1_700_000_000_000;
  return {
    rows: 2000,
    limitMs: 600_000,
    t0,
    uploadMs: 30_000,
    observedMs: 405_000,
    nowMs: t0 + 410_000,
    progress: { invitations: 2000, invites: 2000, delivered: 2000, lost: 0 },
    facts: factsAt(t0, 0),
    ticks: TICKS(t0),
    dbClock: { offsetMs: 0, driftMs: 0, read: true },
    end: {
      stillQueued: 0,
      stillQueuedAfterFailure: 0,
      stillQueuedPastLease: 0,
      stillQueuedCodes: '',
    },
    finished: true,
    ...over,
  };
};

describe('runMeasurement (the m2-at01.json record)', () => {
  it('SPEC-H-6: elapsed_ms is -1 when the first rows POST was never seen', () => {
    const m = runMeasurement(baseInput({ t0: 0, finished: false }));
    expect(m.elapsed_ms).toBe(-1);
    expect(m.first_claim_ms).toBe(-1);
    expect(m.last_sent_ms).toBe(-1);
  });

  it('the gate figure stays host against host; the database times move onto the host clock', () => {
    const plain = baseInput();
    const shifted = baseInput({
      facts: factsAt(plain.t0, 70_000),
      dbClock: { offsetMs: 70_000, driftMs: 12, read: true },
    });
    const a = runMeasurement(plain);
    const b = runMeasurement(shifted);
    expect(b.elapsed_ms).toBe(400_000);
    expect(b.first_claim_ms).toBe(61_000);
    expect(b.last_sent_ms).toBe(399_000);
    expect(b.claims_per_tick).toBe('500,500,500,500,0');
    expect(b.delivered_per_s).toBe(a.delivered_per_s);
    expect(b.delivered_per_s).toBe(Math.round((2000 / 339_000) * 100_000) / 100);
    expect(b).toMatchObject({
      db_clock_offset_ms: 70_000,
      db_clock_drift_ms: 12,
      db_clock_read: true,
    });
  });

  it('SPEC-H-3: queue_ops_expected (the spec estimate) replaces queue_ops_plan, with the lower-bound note', () => {
    const m = runMeasurement(baseInput());
    expect(m).not.toHaveProperty('queue_ops_plan');
    expect(m.queue_ops_expected).toBe(6000);
    expect(m.queue_reads).toBe(2040);
    expect(m.queue_ops_note).toMatch(/lower bound/);
    expect(m.queue_ops_note).toMatch(/db_error/);
    expect(m.queue_ops_note).toMatch(/in-flight/);
    expect(m.queue_ops_note).toMatch(/rate deferral/);
  });

  it('DB-H-5: reclaim_count carries a note that a reclaim needs 15 minutes', () => {
    const m = runMeasurement(baseInput());
    expect(m.reclaim_count).toBe(0);
    expect(m.reclaim_count_note).toMatch(/15 min/);
  });

  it('records what is still queued at the end and that max_concurrency is not enforced locally (DB-H-3)', () => {
    const m = runMeasurement(
      baseInput({
        end: {
          stillQueued: 2,
          stillQueuedAfterFailure: 2,
          stillQueuedPastLease: 2,
          stillQueuedCodes: 'provider_unavailable:2',
        },
      }),
    );
    expect(m).toMatchObject({
      still_queued: 2,
      still_queued_after_failure: 2,
      still_queued_past_lease: 2,
      still_queued_codes: 'provider_unavailable:2',
      local_max_concurrency_enforced: false,
    });
    expect(m.local_max_concurrency_note).toMatch(/miniflare/);
    expect(runMeasurement(baseInput({ end: null })).still_queued).toBe(-1);
  });

  it('counts a tick whose handler did not report ok as a tick error', () => {
    const ticks = TICKS(baseInput().t0);
    ticks[2] = { ...ticks[2], ok: false, outcome: 'exception' };
    const m = runMeasurement(baseInput({ ticks }));
    expect(m.tick_errors).toBe(1);
    expect(m.tick_outcomes).toBe('ok,ok,exception,ok,ok');
  });

  it('only numbers, strings and booleans (recordMeasurement)', () => {
    for (const value of Object.values(runMeasurement(baseInput()))) {
      expect(['number', 'string', 'boolean']).toContain(typeof value);
    }
  });
});

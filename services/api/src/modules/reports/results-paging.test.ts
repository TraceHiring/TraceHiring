// AT-M2-29 (api part; specs/m2-scheduling-invites.md R5-31, R5-44, R5-64 g, R5-65 b; lead-part reviews DB-9,
// SEC-W2L-2): the results list pages through public.results_page in D1's score-first order (identical to D1's in-memory
// sort on a 500-row fixture distinct at the millisecond; 2,001 rows each returned once, no 503; quality only, rule 1),
// and the reviewer queue pages by (submitted_at desc, report_id asc) over the assigned tests (2,001 rows, ties across a
// page boundary). Every page answers `nextCursor` (null on the last). Bad cursors are 400 before anything is read; a
// member of two orgs asking for org B's test under org A's path is 404 before results_page is called. The fake
// results_page mirrors the migration's SQL (reports.test-helpers.ts). Synthetic data only.
import { ResultsListResponse, ReviewQueueResponse } from '@trace/shared/contracts/d1';
import { describe, expect, it } from 'vitest';
import { RestError, type OrgDeps } from '../tests/org-context.js';
import {
  baseTables,
  callerOf,
  candidateRows,
  ENV,
  fakeDeps,
  fakeRest,
  MEMBERSHIP,
  merge,
  ORG,
  ORG_B,
  sessionId,
  TEST,
  TEST_2,
  uuidOf,
  type Tables,
} from './reports.test-helpers.js';
import { encodeCursor, QUEUE_PAGE, RESULTS_PAGE } from './results.js';
import { createReportsRoutes } from './routes.js';

const BASE = Date.UTC(2026, 9, 17, 8);
const resultsUrl = (cursor?: string, org = ORG, test = TEST) =>
  `http://api.test/v1/orgs/${org}/tests/${test}/results${cursor === undefined ? '' : `?cursor=${cursor}`}`;
const queueUrl = (cursor?: string) =>
  `http://api.test/v1/orgs/${ORG}/review/reports${cursor === undefined ? '' : `?cursor=${cursor}`}`;

/** `count` submitted candidates from `from`, a millisecond apart unless `at` says otherwise; scores tie often. */
const many = (
  from: number,
  count: number,
  opts: { test?: string; at?: (n: number) => number; score?: (n: number) => number | null } = {},
): Tables[] =>
  Array.from({ length: count }, (_, i) => {
    const n = from + i;
    return candidateRows({
      n,
      score:
        opts.score === undefined ? ((n * 7) % 13 === 0 ? null : (n * 37) % 101) : opts.score(n),
      test: opts.test ?? TEST,
      submittedAt: new Date(opts.at === undefined ? BASE + n : opts.at(n)).toISOString(),
    });
  });

const assignedBoth = (t: Tables): Tables => {
  t.assignments = [
    ...(t.assignments ?? []),
    {
      id: uuidOf('9', 2),
      org_id: ORG,
      membership_id: MEMBERSHIP,
      test_id: TEST_2,
      as_role: 'reviewer',
    },
  ];
  return t;
};

const fetchJson = async (deps: OrgDeps, url: string) => {
  const res = await createReportsRoutes(deps).request(url, {}, ENV);
  return { status: res.status, body: (await res.json()) as unknown };
};

/** Walks every page; fails on a non-200 or a missing `nextCursor` key. */
const walk = async <T>(
  deps: OrgDeps,
  url: (cursor?: string) => string,
  rowsOf: (body: unknown) => { rows: T[]; next: string | null | undefined },
  limit = 100,
): Promise<{ pages: T[][]; nexts: (string | null | undefined)[] }> => {
  const pages: T[][] = [];
  const nexts: (string | null | undefined)[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < limit; i += 1) {
    const { status, body } = await fetchJson(deps, url(cursor));
    expect(status).toBe(200);
    expect(body).toHaveProperty('nextCursor');
    const { rows, next } = rowsOf(body);
    pages.push(rows);
    nexts.push(next);
    if (next === null || next === undefined) return { pages, nexts };
    cursor = next;
  }
  throw new Error('too many pages');
};

const results = (body: unknown) => {
  const parsed = ResultsListResponse.parse(body);
  return { rows: parsed.rows, next: parsed.nextCursor };
};
const queue = (body: unknown) => {
  const parsed = ReviewQueueResponse.parse(body);
  return { rows: parsed.reports, next: parsed.nextCursor };
};

type Row = ReturnType<typeof results>['rows'][number];
/** D1's in-memory order (services/api results.ts before M2): score desc, pending last, newest submit, report id. */
const d1Order = (a: Row, b: Row): number => {
  const sa = a.quality.state === 'ready' ? a.quality.score : -1;
  const sb = b.quality.state === 'ready' ? b.quality.score : -1;
  return (
    sb - sa ||
    Date.parse(b.submittedAt) - Date.parse(a.submittedAt) ||
    (a.reportId < b.reportId ? -1 : 1)
  );
};

describe('results list pages (results_page, score-first; R5-44, R5-65 b)', () => {
  it('a 500-row fixture distinct at the millisecond pages in exactly D1’s order', async () => {
    const t = merge(baseTables(), ...many(1, 500));
    const { deps } = fakeDeps(t);
    const { pages, nexts } = await walk(deps, resultsUrl, results);
    const all = pages.flat();
    expect(all).toHaveLength(500);
    expect(all.map((r) => r.reportId)).toEqual([...all].sort(d1Order).map((r) => r.reportId));
    expect(pages.every((p) => p.length <= RESULTS_PAGE)).toBe(true);
    expect(nexts.at(-1)).toBeNull();
    expect(nexts.slice(0, -1).every((n) => typeof n === 'string')).toBe(true);
  });

  it('2,001 rows: every row once across pages, never a 503; the args are quality only', async () => {
    const t = merge(baseTables(), ...many(1, 2001));
    const { deps, rpcs } = fakeDeps(t);
    const { pages } = await walk(deps, resultsUrl, results);
    const ids = pages.flat().map((r) => r.reportId);
    expect(ids).toHaveLength(2001);
    expect(new Set(ids).size).toBe(2001);
    for (const call of rpcs) {
      expect(call.fn).toBe('results_page');
      expect(Object.keys(call.args).sort()).toEqual(['p_after', 'p_limit', 'p_test']);
      expect(call.args.p_test).toBe(TEST);
      expect(call.args.p_limit).toBe(RESULTS_PAGE + 1);
    }
    expect(JSON.stringify(pages)).not.toMatch(/integrity|band|flag|@example/);
  });

  it('a short list is one page with nextCursor null (DB-9: always set)', async () => {
    const { deps } = fakeDeps(merge(baseTables(), ...many(1, 3)));
    const { body } = await fetchJson(deps, resultsUrl());
    expect(ResultsListResponse.parse(body).nextCursor).toBeNull();
  });

  it('a malformed cursor or an unknown query key is 400 before results_page is called', async () => {
    const t = merge(baseTables(), ...many(1, 3));
    const b64 = (v: unknown) =>
      btoa(JSON.stringify(v)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const report = uuidOf('a', 1);
    for (const url of [
      resultsUrl('not_a_cursor'),
      resultsUrl(b64({ score: 5 })),
      resultsUrl(b64({ score: 5, submittedAt: '2026-10-17T08:00:00', reportId: report })),
      resultsUrl(b64({ score: 101, submittedAt: '2026-10-17T08:00:00Z', reportId: report })),
      resultsUrl(b64({ score: 5, submittedAt: '2026-10-17T08:00:00Z', reportId: 'x' })),
      resultsUrl(b64({ score: 5, submittedAt: '2026-10-17T08:00:00Z', reportId: report, x: 1 })),
      `${resultsUrl()}?sort=score`,
      `${resultsUrl()}?cursor=a%2Bb`,
    ]) {
      const { deps, rpcs } = fakeDeps(t);
      const { status, body } = await fetchJson(deps, url);
      expect(status).toBe(400);
      expect(body).toStrictEqual({ error: { code: 'bad_request' } });
      expect(rpcs).toEqual([]);
    }
  });

  it('a cursor the database refuses (22P02 TRACE_BAD_INPUT) is 400', async () => {
    const t = merge(baseTables(), ...many(1, 3));
    const { rest } = fakeRest(t);
    rest.rpc = () => Promise.reject(new RestError(400, '22P02'));
    const deps: OrgDeps = { context: () => Promise.resolve({ caller: callerOf(), rest }) };
    const cursor = encodeCursor({
      score: 5,
      submittedAt: '2026-02-28T08:00:00Z',
      reportId: uuidOf('a', 1),
    });
    const { status, body } = await fetchJson(deps, resultsUrl(cursor));
    expect(status).toBe(400);
    expect(body).toStrictEqual({ error: { code: 'bad_request' } });
  });

  it('SEC-W2L-2: a member of two orgs asking for org B’s test under org A’s path is 404, results_page uncalled', async () => {
    const t = merge(baseTables(), ...many(1, 3, { test: TEST_2 }));
    t.tests = [
      ...(t.tests ?? []).filter((x) => x.id !== TEST_2),
      { id: TEST_2, org_id: ORG_B, workspace_id: uuidOf('3', 9), name: 'Org B test' },
    ];
    t.test_versions = [
      ...(t.test_versions ?? []),
      {
        id: uuidOf('5', 2),
        org_id: ORG_B,
        test_id: TEST_2,
        version_no: 1,
        status: 'published',
        quality_cutoff: 40,
      },
    ];
    for (const row of [...(t.reports ?? []), ...(t.sessions ?? []), ...(t.invitations ?? [])]) {
      if (row.test_id === TEST_2) row.org_id = ORG_B;
    }
    const { deps, rpcs } = fakeDeps(t);
    const { status, body } = await fetchJson(deps, resultsUrl(undefined, ORG, TEST_2));
    expect(status).toBe(404);
    expect(body).toStrictEqual({ error: { code: 'not_found' } });
    expect(rpcs).toEqual([]);
    // The same caller under org B's own path reads it.
    const own = await fetchJson(fakeDeps(t).deps, resultsUrl(undefined, ORG_B, TEST_2));
    expect(own.status).toBe(200);
  });
});

describe('reviewer queue pages (submitted_at desc, report_id asc; R5-64 g)', () => {
  it('2,001 rows over two assigned tests with millisecond ties: every row once, in order, never a 503', async () => {
    // Groups of three share a millisecond, alternating tests, so ties cross tests and page boundaries.
    const at = (n: number) => BASE + Math.floor(n / 3);
    const t = assignedBoth(
      merge(baseTables(), ...many(1, 1000, { at }), ...many(1001, 1001, { at, test: TEST_2 })),
    );
    const { deps } = fakeDeps(t);
    const { pages, nexts } = await walk(deps, queueUrl, queue, 200);
    const all = pages.flat();
    expect(all).toHaveLength(2001);
    expect(new Set(all.map((r) => r.reportId)).size).toBe(2001);
    const expected = [...all].sort(
      (a, b) =>
        Date.parse(b.submittedAt) - Date.parse(a.submittedAt) || (a.reportId < b.reportId ? -1 : 1),
    );
    expect(all.map((r) => r.reportId)).toEqual(expected.map((r) => r.reportId));
    expect(pages.every((p) => p.length <= QUEUE_PAGE)).toBe(true);
    expect(nexts.at(-1)).toBeNull();
    expect(new Set(all.map((r) => r.testName))).toEqual(new Set(['Sample test', 'Second test']));
  });

  it('150 submits in one millisecond split across pages by report id, none lost or repeated', async () => {
    const t = merge(baseTables(), ...many(1, 150, { at: () => BASE }));
    const { deps } = fakeDeps(t);
    const { pages } = await walk(deps, queueUrl, queue);
    const ids = pages.flat().map((r) => r.reportId);
    expect(ids).toHaveLength(150);
    expect(ids).toEqual([...ids].sort());
    expect(pages[0]).toHaveLength(QUEUE_PAGE);
  });

  it('sessions with no report visible to the caller never shorten a page or end the queue early (DB-B2-6)', async () => {
    // The 200 newest sessions have no visible report (a reports-vs-sessions RLS difference), then every other one.
    const t = merge(baseTables(), ...many(1, 600));
    const hidden = (n: number) => n > 400 || (n > 100 && n % 2 === 0);
    const hiddenSessions = new Set(
      Array.from({ length: 600 }, (_, i) => i + 1)
        .filter(hidden)
        .map(sessionId),
    );
    t.reports = (t.reports ?? []).filter((r) => !hiddenSessions.has(String(r.session_id)));
    const visible = t.reports.length;
    expect(visible).toBe(250);
    const { deps } = fakeDeps(t);
    const { pages, nexts } = await walk(deps, queueUrl, queue);
    const all = pages.flat();
    expect(all).toHaveLength(visible);
    expect(new Set(all.map((r) => r.reportId)).size).toBe(visible);
    const expected = [...all].sort(
      (a, b) =>
        Date.parse(b.submittedAt) - Date.parse(a.submittedAt) || (a.reportId < b.reportId ? -1 : 1),
    );
    expect(all.map((r) => r.reportId)).toEqual(expected.map((r) => r.reportId));
    expect(pages.slice(0, -1).every((p) => p.length === QUEUE_PAGE)).toBe(true);
    expect(nexts.at(-1)).toBeNull();

    // No visible report at all: an empty last page, not a 503 and not a dangling cursor.
    const none = merge(baseTables(), ...many(1, 300));
    none.reports = [];
    const empty = await walk(fakeDeps(none).deps, queueUrl, queue);
    expect(empty.pages).toEqual([[]]);
    expect(empty.nexts).toEqual([null]);
  });

  it('a malformed queue cursor is 400', async () => {
    const { deps } = fakeDeps(merge(baseTables(), ...many(1, 3)));
    const { status } = await fetchJson(deps, queueUrl('e30'));
    expect(status).toBe(400);
  });
});

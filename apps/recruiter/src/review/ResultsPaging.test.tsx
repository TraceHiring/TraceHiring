// @vitest-environment happy-dom
// Paging the results list and the reviewer queue (specs/m2-scheduling-invites.md R5-31, R5-44, R5-64 g, AT-M2-29 UI
// half): each page is asked for with the cursor the page before returned, rows stay in the server's order, the cutoff
// stays on every page, and a failure is fixed text. A fake fetch stands in for the api. Synthetic data only.
import type { ResultsListResponse, ReviewQueueResponse } from '@trace/shared/contracts/d1';
import { useNavigate } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient, type FetchLike } from '../api/client';
import { ORG_ID, failure, fakeApi, info } from '../bank/testing/api.test-helpers';
import { mountScreen, pick, type Mounted } from '../bank/testing/dom.test-helpers';
import { cursorFor, uid } from '../drives/testing/fixtures.test-helpers';
import { ResultsRoute } from './ResultsPage';
import { ReviewQueueRoute } from './ReviewQueuePage';

let mounted: Mounted | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const TEST_ID = uid(3);
const row = (n: number, quality: ResultsListResponse['rows'][number]['quality']) => ({
  reportId: uid(500 + n),
  label: `Candidate ${n}`,
  submittedAt: '2026-10-19T10:00:00.000Z',
  withdrawnAt: null,
  quality,
});
const ready = (score: number) => ({ state: 'ready' as const, score, belowCutoff: score < 40 });

// Page one is deliberately not score-sorted, to show that the screen does not re-sort it.
const RESULTS_ONE: ResultsListResponse = {
  cutoff: 40,
  rows: [row(1, ready(35)), row(2, { state: 'pending' }), row(3, ready(90))],
  nextCursor: cursorFor(1),
};
const RESULTS_TWO: ResultsListResponse = {
  cutoff: 40,
  rows: [row(4, ready(20)), row(5, ready(10))],
  nextCursor: null,
};

function resultsApi() {
  return fakeApi((call) => {
    if (call.method !== 'GET' || call.path !== `/tests/${TEST_ID}/results`) return undefined;
    return { body: call.query['cursor'] === cursorFor(1) ? RESULTS_TWO : RESULTS_ONE };
  });
}
const mountResults = (api: ReturnType<typeof resultsApi>['api'] | null, testId = TEST_ID) =>
  mountScreen(<ResultsRoute />, {
    api,
    info: info('recruiter'),
    at: `/tests/${testId}/results`,
    path: '/tests/:testId/results',
  });

describe('the results list in pages', () => {
  it('asks for the first page without a cursor and renders it in the order received', async () => {
    const { api, calls } = resultsApi();
    mounted = await mountResults(api);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.query).toEqual({});
    const t = mounted.text();
    expect(t).toContain('Answer Quality cutoff: 40');
    expect(t.indexOf('Candidate 1')).toBeLessThan(t.indexOf('Candidate 2'));
    expect(t.indexOf('Candidate 2')).toBeLessThan(t.indexOf('Candidate 3'));
    expect(mounted.maybeButton('Previous page')).toBeNull();
  });

  it('"Next page" sends the returned cursor and keeps the cutoff; "Previous page" goes back', async () => {
    const { api, calls } = resultsApi();
    mounted = await mountResults(api);
    await mounted.click(mounted.button('Next page'));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.query).toEqual({ cursor: cursorFor(1) });
    const t = mounted.text();
    expect(t).toContain('Candidate 4');
    expect(t).toContain('Candidate 5');
    expect(t).not.toContain('Candidate 1');
    expect(t).toContain('Answer Quality cutoff: 40');
    expect(mounted.maybeButton('Next page')).toBeNull();

    await mounted.click(mounted.button('Previous page'));
    // "Previous page" asks for the first page again, without a cursor, exactly once.
    expect(calls).toHaveLength(3);
    expect(calls[2]?.query).toEqual({});
    expect(mounted.text()).toContain('Candidate 1');
    expect(mounted.text()).not.toContain('Candidate 4');
    expect(mounted.text()).toContain('Answer Quality cutoff: 40');
    expect(mounted.maybeButton('Previous page')).toBeNull();
    expect(mounted.maybeButton('Next page')).not.toBeNull();
  });

  it('an empty later page keeps "Previous page" and says the page is empty, not that nothing was submitted', async () => {
    const { api } = fakeApi((call) => ({
      body:
        call.query['cursor'] === cursorFor(1)
          ? { cutoff: 40, rows: [], nextCursor: null }
          : RESULTS_ONE,
    }));
    mounted = await mountResults(api);
    await mounted.click(mounted.button('Next page'));
    expect(mounted.maybeButton('Previous page')).not.toBeNull();
    expect(mounted.text()).toContain('No more rows on this page.');
    expect(mounted.text()).not.toContain('No submitted answers yet.');
  });

  it('a failed later page keeps "Previous page", which loads the first page again', async () => {
    const { api, calls } = fakeApi((call) =>
      call.query['cursor'] === cursorFor(1)
        ? failure(400, 'boom_internal_detail')
        : { body: RESULTS_ONE },
    );
    mounted = await mountResults(api);
    await mounted.click(mounted.button('Next page'));
    expect(mounted.text()).toContain('Something went wrong. Try again.');
    expect(mounted.text()).not.toContain('boom_internal_detail');
    await mounted.click(mounted.button('Previous page'));
    expect(calls).toHaveLength(3);
    expect(calls[2]?.query).toEqual({});
    expect(mounted.text()).toContain('Candidate 1');
    expect(mounted.text()).not.toContain('Something went wrong');
  });

  it('moves focus to the page heading after "Next page" and "Previous page"', async () => {
    const { api } = resultsApi();
    mounted = await mountResults(api);
    const heading = pick(mounted.container, 'h2');
    expect(document.activeElement).not.toBe(heading);
    await mounted.click(mounted.button('Next page'));
    expect(document.activeElement).toBe(pick(mounted.container, 'h2'));
    (document.activeElement as HTMLElement).blur();
    await mounted.click(mounted.button('Previous page'));
    expect(document.activeElement).toBe(pick(mounted.container, 'h2'));
  });

  it('shows no integrity value, band or bulk control on any page', async () => {
    const { api } = resultsApi();
    mounted = await mountResults(api);
    expect(mounted.text()).not.toMatch(/band|integrity|export|bulk|select all/i);
    expect(mounted.container.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it('shows a failure as fixed text, never the server’s words', async () => {
    const { api } = fakeApi(() => failure(500, 'boom_internal_detail'));
    mounted = await mountResults(api);
    expect(mounted.text()).toContain('Something went wrong. Try again.');
    expect(mounted.text()).not.toContain('boom_internal_detail');
  });

  it('makes no request for a test id that is not a uuid', async () => {
    const { api, calls } = resultsApi();
    mounted = await mountResults(api, 'not-a-uuid');
    expect(calls).toHaveLength(0);
    expect(mounted.text()).toContain('Not found');
  });
});

// A fetch whose answers the test releases one by one, to make a late answer arrive after a newer one.
function heldApi() {
  const calls: { path: string; query: Record<string, string>; answer(body: unknown): void }[] = [];
  const fetchImpl: FetchLike = (url) =>
    new Promise<Response>((resolve) => {
      const parsed = new URL(url);
      calls.push({
        path: parsed.pathname.replace(`/v1/orgs/${ORG_ID}`, ''),
        query: Object.fromEntries(parsed.searchParams.entries()),
        answer: (body) => {
          resolve(
            new Response(JSON.stringify(body), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          );
        },
      });
    });
  const api = new ApiClient({
    origin: 'https://trace-api-staging.example-sub.workers.dev',
    orgId: ORG_ID,
    getAccessToken: () => Promise.resolve('tok'),
    fetch: fetchImpl,
  });
  return { api, calls };
}

const OTHER_TEST_ID = uid(4);
function GoToOtherTest() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => void navigate(`/tests/${OTHER_TEST_ID}/results`)}>
      Other test
    </button>
  );
}

describe('the results list when the test changes', () => {
  it('drops a late answer for the old test: the new test’s cutoff and rows show, its first call has no cursor', async () => {
    const { api, calls } = heldApi();
    mounted = await mountScreen(
      <>
        <ResultsRoute />
        <GoToOtherTest />
      </>,
      {
        api,
        info: info('recruiter'),
        at: `/tests/${TEST_ID}/results`,
        path: '/tests/:testId/results',
      },
    );
    expect(calls).toHaveLength(1);
    calls[0]?.answer(RESULTS_ONE);
    await mounted.settle();
    await mounted.click(mounted.button('Next page'));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.query).toEqual({ cursor: cursorFor(1) });

    // Test A's page two is still on its way when the recruiter opens test B.
    await mounted.click(mounted.button('Other test'));
    expect(calls).toHaveLength(3);
    expect(calls[2]?.path).toBe(`/tests/${OTHER_TEST_ID}/results`);
    expect(calls[2]?.query).toEqual({});

    calls[2]?.answer({ cutoff: 70, rows: [row(9, ready(80))], nextCursor: null });
    await mounted.settle();
    calls[1]?.answer(RESULTS_TWO);
    await mounted.settle();

    const t = mounted.text();
    expect(t).toContain('Answer Quality cutoff: 70');
    expect(t).not.toContain('Answer Quality cutoff: 40');
    expect(t).toContain('Candidate 9');
    expect(t).not.toContain('Candidate 4');
    expect(mounted.maybeButton('Previous page')).toBeNull();
  });
});

const queueRow = (n: number, submittedAt: string) => ({
  ...row(n, ready(50)),
  submittedAt,
  testId: uid(90),
  testName: 'Test A',
});
// Page one is deliberately oldest-first to show that the screen keeps the server's order.
const QUEUE_ONE: ReviewQueueResponse = {
  reports: [queueRow(1, '2026-10-19T10:00:00.000Z'), queueRow(2, '2026-10-20T10:00:00.000Z')],
  nextCursor: cursorFor(2),
};
const QUEUE_TWO: ReviewQueueResponse = {
  reports: [queueRow(3, '2026-10-18T10:00:00.000Z')],
  nextCursor: null,
};

function queueApi() {
  return fakeApi((call) => {
    if (call.method !== 'GET' || call.path !== '/review/reports') return undefined;
    return { body: call.query['cursor'] === cursorFor(2) ? QUEUE_TWO : QUEUE_ONE };
  });
}
const mountQueue = (api: ReturnType<typeof queueApi>['api'] | null) =>
  mountScreen(<ReviewQueueRoute />, { api, info: info('reviewer'), at: '/review' });

describe('the review queue in pages', () => {
  it('renders the first page in the order received, then pages with the returned cursor', async () => {
    const { api, calls } = queueApi();
    mounted = await mountQueue(api);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.query).toEqual({});
    const t = mounted.text();
    expect(t.indexOf('Candidate 1')).toBeLessThan(t.indexOf('Candidate 2'));
    expect(mounted.maybeButton('Previous page')).toBeNull();

    await mounted.click(mounted.button('Next page'));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.query).toEqual({ cursor: cursorFor(2) });
    expect(mounted.text()).toContain('Candidate 3');
    expect(mounted.text()).not.toContain('Candidate 1');
    expect(mounted.maybeButton('Next page')).toBeNull();

    await mounted.click(mounted.button('Previous page'));
    // "Previous page" asks for the first page again, without a cursor, exactly once.
    expect(calls).toHaveLength(3);
    expect(calls[2]?.query).toEqual({});
    expect(mounted.text()).toContain('Candidate 1');
    expect(mounted.text()).not.toContain('Candidate 3');
    expect(mounted.maybeButton('Previous page')).toBeNull();
    expect(mounted.maybeButton('Next page')).not.toBeNull();
  });

  it('an empty later page keeps "Previous page" and says the page is empty', async () => {
    const { api } = fakeApi((call) => ({
      body: call.query['cursor'] === cursorFor(2) ? { reports: [], nextCursor: null } : QUEUE_ONE,
    }));
    mounted = await mountQueue(api);
    await mounted.click(mounted.button('Next page'));
    expect(mounted.maybeButton('Previous page')).not.toBeNull();
    expect(mounted.text()).toContain('No more rows on this page.');
    expect(mounted.text()).not.toContain('No reports are assigned to you yet.');
  });

  it('a failed later page keeps "Previous page", which loads the first page again', async () => {
    const { api, calls } = fakeApi((call) =>
      call.query['cursor'] === cursorFor(2)
        ? failure(400, 'boom_internal_detail')
        : { body: QUEUE_ONE },
    );
    mounted = await mountQueue(api);
    await mounted.click(mounted.button('Next page'));
    expect(mounted.text()).toContain('Something went wrong. Try again.');
    await mounted.click(mounted.button('Previous page'));
    expect(calls).toHaveLength(3);
    expect(calls[2]?.query).toEqual({});
    expect(mounted.text()).toContain('Candidate 1');
    expect(mounted.text()).not.toContain('Something went wrong');
  });

  it('moves focus to the page heading after "Next page" and "Previous page"', async () => {
    const { api } = queueApi();
    mounted = await mountQueue(api);
    expect(document.activeElement).not.toBe(pick(mounted.container, 'h2'));
    await mounted.click(mounted.button('Next page'));
    expect(document.activeElement).toBe(pick(mounted.container, 'h2'));
    (document.activeElement as HTMLElement).blur();
    await mounted.click(mounted.button('Previous page'));
    expect(document.activeElement).toBe(pick(mounted.container, 'h2'));
  });

  it('shows a failure as fixed text, never the server’s words', async () => {
    const { api } = fakeApi(() => failure(500, 'boom_internal_detail'));
    mounted = await mountQueue(api);
    expect(mounted.text()).toContain('Something went wrong. Try again.');
    expect(mounted.text()).not.toContain('boom_internal_detail');
  });
});

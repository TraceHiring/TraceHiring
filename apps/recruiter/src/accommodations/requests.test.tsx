// @vitest-environment happy-dom
// AT-M3b-29 (specs/m3b-candidate-experience.md §3.5, B-11, F-M3b-2, W1-6; rules 1, 2 and 5): the extra-time requests
// of the caller's workspaces. A row holds two percentages and two times, no person; the two answers have equal weight,
// silence gives only the automatic amount, and a request that was decided or has ended says so and is read again.
// Synthetic data only.
import type { ExtraTimeRequestRow } from '@trace/shared/contracts/m3b';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { RuntimeContext, type Runtime } from '../api/runtime';
import { FakeSupabase } from '../auth/testing/fake-supabase';
import { failure, fakeApi, info, ORG_ID, type Handler } from '../bank/testing/api.test-helpers';
import { mountScreen, type Mounted } from '../bank/testing/dom.test-helpers';
import { MemoryRouter } from 'react-router';
import { OrgInfoContext, ApiContext } from '../api/runtime';
import { errorText } from '../common/messages';
import { buildRoutes } from '../routes';
import { NO_ACCESS_TEXT, navFor } from '../shell/nav';
import { AccommodationsRoute, CONFLICT_TEXT } from './RequestsPage';

const uid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const WS = uid(5);
const WS_2 = uid(6);

const request = (n: number, patch: Partial<ExtraTimeRequestRow> = {}): ExtraTimeRequestRow => ({
  id: uid(100 + n),
  requestedPct: 50,
  automaticPct: 25,
  status: 'pending',
  requestedAt: `2026-12-0${String(n)}T04:30:00.000Z`,
  decisionDueAt: `2026-12-0${String(n + 2)}T04:25:00.000Z`,
  decidedAt: null,
  ...patch,
});

const workspaces = (...ids: string[]) =>
  ids.map((id, i) => ({ id, org_id: ORG_ID, name: `Synthetic workspace ${String(i + 1)}` }));

const listPath = (ws: string) => `/workspaces/${ws}/extra-time-requests`;
const grantPath = (n: number) => `/extra-time-requests/${uid(100 + n)}/grant`;

/** What the page says of a decision when no answer, or no readable one, came back. */
const UNKNOWN =
  'It is not known whether this decision was taken. You can choose again: a request is answered only once.';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function mount(handler: Handler, spaces = workspaces(WS)) {
  const { api, calls } = fakeApi(handler);
  const supabase = new FakeSupabase({
    session: { methods: ['otp'], aal: 'aal1' },
    workspaces: spaces,
  });
  const runtime = { supabase: supabase.client } as unknown as Runtime;
  mounted = await mountScreen(
    <RuntimeContext value={runtime}>
      <AccommodationsRoute />
    </RuntimeContext>,
    { api, info: info('recruiter') },
  );
  return { el: mounted, calls, supabase };
}

const rows = (el: Mounted) => [...el.container.querySelectorAll('tbody tr')];
const list =
  (requests: ExtraTimeRequestRow[], nextCursor: string | null = null): Handler =>
  (call) =>
    call.path === listPath(WS) ? { body: { requests, nextCursor } } : undefined;

describe('the waiting requests', () => {
  it('asks for the waiting ones of the caller’s org and shows them in the order the api pages them', async () => {
    const { el, calls, supabase } = await mount(list([request(1), request(2)]));
    expect(supabase.callsOf('select:workspaces')).toEqual([
      ['id,org_id,name', 'eq', 'org_id', ORG_ID],
    ]);
    expect(calls.map((c) => [c.path, c.query])).toEqual([[listPath(WS), { status: 'pending' }]]);
    expect(rows(el)).toHaveLength(2);
    expect(rows(el)[0]?.textContent).toContain('1 Dec 2026, 10:00 IST');
    expect(rows(el)[0]?.textContent).toContain('3 Dec 2026, 09:55 IST');
    expect(el.text()).toContain('With no decision only the automatic amount is given.');
  });

  it('a row holds percentages and times only: no name, contact, reason, id or link', async () => {
    const { el } = await mount(list([request(1)]));
    expect(
      [...el.container.querySelectorAll('th[scope="col"]')].map((th) => th.textContent),
    ).toEqual(['Extra time asked', 'Automatic amount', 'Asked', 'Due', 'Answer']);
    // The row holds no other id than its own (W2-12), and that one is not shown.
    expect(el.text()).not.toContain(uid(101));
    expect(el.text()).not.toMatch(/candidate|reason|accommodation|score|integrity|@/i);
    expect(el.links()).toEqual([]);
  });

  it('offers the two answers with the same weight, named by their amounts, and no rejecting word', async () => {
    const { el } = await mount(list([request(1, { requestedPct: 75, automaticPct: 20 })]));
    const approve = el.button('Approve +75 %');
    const automatic = el.button('Give the automatic +20 %');
    expect(approve.className).toBe(automatic.className);
    expect(approve.type).toBe('button');
    // Each button says which request it answers, through the row's time.
    const described = approve.getAttribute('aria-describedby') ?? '';
    expect(el.container.querySelector(`[id="${described}"]`)?.textContent).toContain('1 Dec 2026');
    expect(automatic.getAttribute('aria-describedby')).toBe(described);
    expect(el.text()).not.toMatch(/reject|decline|refuse|deny|denied/i);
  });

  it.each<[string, boolean, 'approved' | 'denied', string]>([
    ['Approve +50 %', true, 'approved', 'Approved +50 %'],
    ['Give the automatic +25 %', false, 'denied', 'Automatic +25 % given'],
  ])('%s: the answer replaces the row without a reload', async (name, approve, status, shown) => {
    const { el, calls } = await mount((call) => {
      if (call.path === grantPath(1)) {
        return { body: request(1, { status, decidedAt: '2026-12-02T04:30:00.000Z' }) };
      }
      return list([request(1), request(2)])(call);
    });
    await el.click(el.button(name));
    expect(calls.at(-1)).toMatchObject({ method: 'PUT', path: grantPath(1), body: { approve } });
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1);
    expect(rows(el)[0]?.textContent).toContain(shown);
    expect(rows(el)[0]?.querySelectorAll('button')).toHaveLength(0);
    expect(rows(el)[1]?.querySelectorAll('button')).toHaveLength(2);
    // Focus is on the answer itself, not on the page around it.
    const cell = rows(el)[0]?.querySelector('td:last-child');
    expect(cell?.textContent).toBe(shown);
    expect(document.activeElement).toBe(cell);
  });

  it('409 says that the request was decided or has ended, and reads the list again', async () => {
    let listed = 0;
    const { el, calls } = await mount((call) => {
      if (call.method === 'PUT') return failure(409, 'conflict');
      listed += 1;
      return list(listed === 1 ? [request(1), request(2)] : [request(2)])(call);
    });
    await el.click(rows(el)[0]?.querySelector('button') ?? el.button('missing'));
    expect(el.container.querySelector('[role="alert"]')?.textContent).toBe(CONFLICT_TEXT);
    expect(CONFLICT_TEXT).toBe('This request was already decided or has ended');
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2);
    expect(rows(el)).toHaveLength(1);
    // The button that was pressed is gone: the keyboard goes on from the message.
    expect(document.activeElement).toBe(el.container.querySelector('[role="alert"]'));
  });

  it('another failure keeps the row and its buttons, with the fixed text', async () => {
    const { el } = await mount((call) =>
      call.method === 'PUT' ? failure(503, 'unavailable') : list([request(1)])(call),
    );
    await el.click(el.button('Approve +50 %'));
    expect(el.container.querySelector('[role="alert"]')).not.toBeNull();
    expect(el.button('Approve +50 %').disabled).toBe(false);
    expect(document.activeElement).toBe(el.container.querySelector('[role="alert"]'));
    // The same failure again is a new message: the focus goes to it once more.
    await el.click(el.button('Approve +50 %'));
    expect(document.activeElement).toBe(el.container.querySelector('[role="alert"]'));
  });

  it('two rows can be answered at once: each stays busy until its own answer', async () => {
    const release: (() => void)[] = [];
    const { el, calls } = await mount((call) => {
      const n = [1, 2].find((i) => call.path === grantPath(i));
      if (n === undefined) return list([request(1), request(2)])(call);
      return {
        body: request(n, { status: 'approved', decidedAt: '2026-12-02T04:30:00.000Z' }),
        after: new Promise<void>((resolve) => {
          release[n] = resolve;
        }),
      };
    });
    const busy = () =>
      rows(el).map((row) => [...row.querySelectorAll('button')].map((b) => b.disabled));
    const approve = (at: number) => el.click(rows(el)[at]?.querySelector('button') as Element);
    await approve(0);
    expect(busy()).toEqual([
      [true, true],
      [false, false],
    ]);
    await approve(1);
    expect(busy()).toEqual([
      [true, true],
      [true, true],
    ]);
    release[1]?.();
    await el.settle();
    expect(busy()).toEqual([[], [true, true]]);
    release[2]?.();
    await el.settle();
    expect(busy()).toEqual([[], []]);
    expect(document.activeElement).toBe(rows(el)[1]?.querySelector('td:last-child'));
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2);
  });

  it.each<[string, string[], string]>([
    ['the page', [WS], 'h2'],
    ['its workspace', [WS, WS_2], 'h3'],
  ])('after paging, focus goes to the heading of %s', async (_name, spaces, heading) => {
    const { el } = await mount(
      (call) => {
        if (call.path === listPath(WS_2)) return { body: { requests: [], nextCursor: null } };
        if (call.path === grantPath(1)) {
          return {
            body: request(1, { status: 'approved', decidedAt: '2026-12-02T04:30:00.000Z' }),
          };
        }
        return call.query['cursor'] === undefined
          ? { body: { requests: [request(1), request(2)], nextCursor: 'next-1' } }
          : { body: { requests: [request(3)], nextCursor: null } };
      },
      workspaces(...spaces),
    );
    const title = el.container.querySelector(heading);
    expect(document.activeElement).not.toBe(title);
    // An answer on the first page ends with that page: coming back does not take the focus to its row.
    await el.click(el.button('Approve +50 %'));
    expect(document.activeElement).toBe(rows(el)[0]?.querySelector('td:last-child'));
    await el.click(el.button(/^Next page/));
    expect(rows(el)).toHaveLength(1);
    expect(document.activeElement).toBe(title);
    await el.click(el.button(/^Previous page/));
    expect(rows(el)).toHaveLength(2);
    expect(document.activeElement).toBe(title);
  });

  it('a message ends with its page', async () => {
    const { el } = await mount((call) => {
      if (call.method === 'PUT') return failure(503, 'unavailable');
      if (call.path !== listPath(WS)) return undefined;
      return call.query['cursor'] === undefined
        ? { body: { requests: [request(1)], nextCursor: 'next-1' } }
        : { body: { requests: [request(3)], nextCursor: null } };
    }, workspaces(WS));
    await el.click(el.button('Approve +50 %'));
    expect(el.container.querySelector('[role="alert"]')).not.toBeNull();
    await el.click(el.button(/^Next page/));
    expect(el.container.querySelector('[role="alert"]')).toBeNull();
  });

  it.each<[string, number, string, string]>([
    ['a refusal', 409, 'conflict', CONFLICT_TEXT],
    ['another failure', 503, 'unavailable', UNKNOWN],
  ])(
    '%s that comes after paging is said on the page the reader is on now, and leaves the reader there',
    async (_name, status, code, text) => {
      let answer: () => void = () => undefined;
      const { el, calls } = await mount((call) => {
        if (call.path === grantPath(1)) {
          return {
            ...failure(status, code),
            after: new Promise<void>((resolve) => {
              answer = resolve;
            }),
          };
        }
        if (call.path !== listPath(WS)) return undefined;
        return call.query['cursor'] === undefined
          ? { body: { requests: [request(1)], nextCursor: 'next-1' } }
          : { body: { requests: [request(3)], nextCursor: null } };
      });
      await el.click(el.button('Approve +50 %'));
      await el.click(el.button(/^Next page/));
      const reads = calls.filter((c) => c.method === 'GET').length;
      answer();
      await el.settle();
      expect(rows(el)[0]?.textContent).toContain('5 Dec 2026');
      expect(calls.filter((c) => c.method === 'GET')).toHaveLength(reads);
      // Never silent: the answer that was given did not count.
      expect(el.container.querySelector('[role="alert"]')?.textContent).toBe(
        `About a request on another page: ${text}`,
      );
      // The focus stays where the paging put it.
      expect(document.activeElement).toBe(el.container.querySelector('h2'));
    },
  );

  it('a refusal that finds the reader back on its page reads that page again', async () => {
    let answer: () => void = () => undefined;
    let decided = false;
    const { el } = await mount((call) => {
      if (call.path === grantPath(1)) {
        return {
          ...failure(409, 'conflict'),
          after: new Promise<void>((resolve) => {
            answer = resolve;
          }),
        };
      }
      if (call.path !== listPath(WS)) return undefined;
      return call.query['cursor'] === undefined
        ? { body: { requests: [request(decided ? 2 : 1)], nextCursor: 'next-1' } }
        : { body: { requests: [request(3)], nextCursor: null } };
    });
    await el.click(el.button('Approve +50 %'));
    await el.click(el.button(/^Next page/));
    await el.click(el.button(/^Previous page/));
    decided = true;
    answer();
    await el.settle();
    const alert = el.container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(CONFLICT_TEXT);
    expect(document.activeElement).toBe(alert);
    expect(rows(el)[0]?.textContent).toContain('2 Dec 2026');
  });

  it('pages by the cursor and keeps each workspace to itself', async () => {
    const { el, calls } = await mount(
      (call) => {
        if (call.path === listPath(WS)) {
          return call.query['cursor'] === undefined
            ? { body: { requests: [request(1)], nextCursor: 'next-1' } }
            : { body: { requests: [request(3)], nextCursor: null } };
        }
        if (call.path === listPath(WS_2)) return { body: { requests: [], nextCursor: null } };
        return undefined;
      },
      workspaces(WS, WS_2),
    );
    expect([...el.container.querySelectorAll('h3')].map((h) => h.textContent)).toEqual([
      'Synthetic workspace 1',
      'Synthetic workspace 2',
    ]);
    expect(el.text()).toContain('No requests are waiting.');
    await el.click(el.button('Next page of Synthetic workspace 1'));
    expect(calls.at(-1)?.query).toEqual({ status: 'pending', cursor: 'next-1' });
    expect(rows(el)[0]?.textContent).toContain('3 Dec 2026');
  });

  it('shows the decided and ended ones on request, each in words', async () => {
    const all = [
      request(1, { status: 'approved', decidedAt: '2026-12-02T04:30:00.000Z' }),
      request(2, { status: 'denied', decidedAt: '2026-12-02T04:30:00.000Z' }),
      request(3, { status: 'expired', decidedAt: '2026-12-05T04:30:00.000Z' }),
      request(4, { status: 'auto_approved', requestedPct: 25, decisionDueAt: null }),
      request(5, { status: 'auto_approved', requestedPct: 100, automaticPct: 10 }),
    ];
    const { el, calls } = await mount((call) =>
      list(call.query['status'] === 'pending' ? [] : all)(call),
    );
    await el.choose(el.field('Show'), 'all');
    await el.settle();
    expect(calls.at(-1)?.query).toEqual({});
    const answers = rows(el).map((tr) => tr.lastElementChild?.textContent);
    expect(answers).toEqual([
      'Approved +50 %',
      'Automatic +25 % given',
      'Not answered in time: automatic +25 % given',
      '+25 % given at once',
      '+10 % given at once',
    ]);
    expect(el.container.querySelectorAll('tbody button')).toHaveLength(0);
  });

  it('says when the list or the workspaces cannot be read', async () => {
    const { el } = await mount(() => failure(503, 'unavailable'));
    expect(el.container.querySelector('[role="alert"]')).not.toBeNull();
  });
});

/** An answer that waits until the test lets it come. `lost` breaks the connection instead. */
function held() {
  let come: () => void = () => undefined;
  let lose: (reason: Error) => void = () => undefined;
  const after = new Promise<void>((resolve, reject) => {
    come = resolve;
    lose = reject;
  });
  return {
    after,
    come: () => {
      come();
    },
    lost: () => {
      lose(new TypeError('synthetic: connection lost'));
    },
  };
}

/** The pages of one list, by the cursor that asks for them; the last page has no next cursor. */
const paged =
  (pages: () => ExtraTimeRequestRow[][]): Handler =>
  (call) => {
    if (call.path !== listPath(WS)) return undefined;
    const at = Number((call.query['cursor'] ?? 'next-0').replace('next-', ''));
    const all = pages();
    return {
      body: {
        requests: all[at] ?? [],
        nextCursor: at + 1 < all.length ? `next-${String(at + 1)}` : null,
      },
    };
  };

const alerts = (el: Mounted) =>
  [...el.container.querySelectorAll('[role="alert"]')].map((a) => a.textContent);
const reads = (calls: { method: string }[]) => calls.filter((c) => c.method === 'GET').length;

describe('a decision that fails on a later page', () => {
  it.each<[string, number, string, string]>([
    ['was already decided', 409, 'conflict', CONFLICT_TEXT],
    ['is out of reach', 404, 'not_found', errorText('not_found')],
  ])(
    'the refusal of a request that %s is said on that page, and that page is read again',
    async (_name, status, code, text) => {
      let decided = false;
      const { el, calls } = await mount((call) => {
        if (call.path === grantPath(3)) {
          decided = true;
          return failure(status, code);
        }
        return paged(() => [[request(1)], decided ? [request(4)] : [request(3), request(4)]])(call);
      });
      await el.click(el.button('Next page'));
      await el.click(rows(el)[0]?.querySelector('button') as Element);
      // Still page 2, as the server has it now.
      expect(calls.at(-1)).toMatchObject({ method: 'GET', query: { cursor: 'next-1' } });
      expect(rows(el)).toHaveLength(1);
      expect(rows(el)[0]?.textContent).toContain('4 Dec 2026');
      expect(el.maybeButton('Previous page')).not.toBeNull();
      expect(alerts(el)).toEqual([text]);
      expect(document.activeElement).toBe(el.container.querySelector('[role="alert"]'));
      // The row is gone, so the message says which one it was, in the words of the row.
      const about = el.container.querySelector('[role="alert"]')?.getAttribute('aria-describedby');
      expect(el.container.querySelector(`[id="${about ?? ''}"]`)?.textContent).toBe(
        'Request: +50 %, asked 3 Dec 2026, 10:00 IST',
      );
    },
  );

  it.each<[string, ExtraTimeRequestRow[][], string, boolean]>([
    ['the page before it', [[request(1)], [request(2)], []], '2 Dec 2026', true],
    ['the first page', [[request(1)], [], []], '1 Dec 2026', false],
  ])(
    'when the rows of that page are gone, the last page that exists is shown: %s',
    async (_name, left, first, previous) => {
      let decided = false;
      const { el } = await mount((call) => {
        if (call.method === 'PUT') {
          decided = true;
          return failure(409, 'conflict');
        }
        return paged(() => (decided ? left : [[request(1)], [request(2)], [request(3)]]))(call);
      });
      await el.click(el.button('Next page'));
      await el.click(el.button('Next page'));
      await el.click(el.button('Approve +50 %'));
      expect(rows(el)).toHaveLength(1);
      expect(rows(el)[0]?.textContent).toContain(first);
      expect(el.maybeButton('Previous page') !== null).toBe(previous);
      expect(alerts(el)).toEqual([CONFLICT_TEXT]);
      expect(document.activeElement).toBe(el.container.querySelector('[role="alert"]'));
      // The page knows where the reader is now: the next refusal is about this page, not another one.
      await el.click(el.button('Approve +50 %'));
      expect(alerts(el)).toEqual([CONFLICT_TEXT]);
    },
  );

  it('with no request left at all, the first page says so', async () => {
    let decided = false;
    const { el } = await mount((call) => {
      if (call.method === 'PUT') {
        decided = true;
        return failure(409, 'conflict');
      }
      return paged(() => (decided ? [[], []] : [[request(1)], [request(3)]]))(call);
    });
    await el.click(el.button('Next page'));
    await el.click(el.button('Approve +50 %'));
    expect(el.text()).toContain('No requests are waiting.');
    expect(el.maybeButton('Previous page')).toBeNull();
    expect(alerts(el)).toEqual([CONFLICT_TEXT]);
  });

  it.each<[string, () => { after: Promise<void>; body: unknown }]>([
    ['no answer', () => ({ after: Promise.reject(new TypeError('synthetic')), body: null })],
    ['an answer nobody can read', () => ({ after: Promise.resolve(), body: { odd: true } })],
  ])('%s: the page says that the outcome is not known, and keeps the row', async (_name, reply) => {
    const { el, calls } = await mount((call) =>
      call.method === 'PUT' ? reply() : paged(() => [[request(1)], [request(3)]])(call),
    );
    await el.click(el.button('Next page'));
    const before = reads(calls);
    await el.click(el.button('Approve +50 %'));
    expect(alerts(el)).toEqual([UNKNOWN]);
    expect(document.activeElement).toBe(el.container.querySelector('[role="alert"]'));
    expect(reads(calls)).toBe(before);
    expect(rows(el)[0]?.textContent).toContain('3 Dec 2026');
    expect(el.button('Approve +50 %').disabled).toBe(false);
  });
});

describe('what is known of a decision that failed', () => {
  const answered = async (status: number, body: unknown) => {
    const made = await mount((call) =>
      call.method === 'PUT' ? { status, body } : list([request(1)])(call),
    );
    await made.el.click(made.el.button('Approve +50 %'));
    return made;
  };

  it.each<[string, number, unknown]>([
    ['503', 503, { error: { code: 'unavailable' } }],
    ['500', 500, { error: { code: 'internal' } }],
    ['another 5xx', 503, { error: { code: 'crypto_unavailable' } }],
    ['a 502 without a code', 502, 'Bad gateway'],
    ['a code this page does not know', 500, { error: { code: 'synthetic_new_code' } }],
  ])('%s: it is not known whether the decision was taken', async (_name, status, body) => {
    const { el, calls } = await answered(status, body);
    expect(alerts(el)).toEqual([UNKNOWN]);
    expect(el.button('Approve +50 %').disabled).toBe(false);
    expect(reads(calls)).toBe(1);
  });

  it.each<[string, number, string]>([
    ['forbidden', 403, 'Something went wrong. Try again.'],
    ['bad_request', 400, errorText('bad_request')],
    ['unauthorized', 401, errorText('unauthorized')],
    ['aal2_required', 403, errorText('aal2_required')],
    ['rate_limited', 429, errorText('rate_limited')],
  ])('%s: the server did nothing, so nothing is unknown', async (code, status, text) => {
    const { el } = await answered(status, { error: { code } });
    expect(alerts(el)).toEqual([text]);
  });
});

describe('two rows of one page that both fail', () => {
  /** The messages, each with the request it is about. */
  const said = (el: Mounted) =>
    [...el.container.querySelectorAll('[role="alert"]')].map((a) => [
      a.textContent,
      el.container.querySelector(`[id="${a.getAttribute('aria-describedby') ?? ''}"]`)?.textContent,
    ]);

  it('both messages stay, each with its request, until the next decision', async () => {
    const answers = [held(), held()];
    const { el } = await mount((call) => {
      const n = [1, 2, 3].find((i) => call.path === grantPath(i));
      if (n === undefined) return list([request(1), request(2), request(3)])(call);
      const after = answers[n - 1]?.after;
      return { ...failure(409, 'conflict'), ...(after === undefined ? {} : { after }) };
    });
    await el.click(rows(el)[0]?.querySelector('button') as Element);
    await el.click(rows(el)[1]?.querySelector('button') as Element);
    answers[0]?.come();
    await el.settle();
    answers[1]?.lost();
    await el.settle();
    expect(said(el)).toEqual([
      [CONFLICT_TEXT, 'Request: +50 %, asked 1 Dec 2026, 10:00 IST'],
      [UNKNOWN, 'Request: +50 %, asked 2 Dec 2026, 10:00 IST'],
    ]);
    // The keyboard goes on from the message that came last.
    expect(document.activeElement).toBe(el.container.querySelectorAll('[role="alert"]')[1]);
    await el.click(rows(el)[2]?.querySelector('button') as Element);
    expect(said(el)).toEqual([[CONFLICT_TEXT, 'Request: +50 %, asked 3 Dec 2026, 10:00 IST']]);
  });

  it('so do two that are said on another page', async () => {
    const answers = [held(), held()];
    const { el } = await mount((call) => {
      const n = [1, 2].find((i) => call.path === grantPath(i));
      if (n === undefined) return paged(() => [[request(1), request(2)], [request(3)]])(call);
      return { ...failure(409, 'conflict'), after: answers[n - 1]?.after as Promise<void> };
    });
    await el.click(rows(el)[0]?.querySelector('button') as Element);
    await el.click(rows(el)[1]?.querySelector('button') as Element);
    await el.click(el.button('Next page'));
    answers[0]?.come();
    answers[1]?.come();
    await el.settle();
    const text = `About a request on another page: ${CONFLICT_TEXT}`;
    expect(said(el)).toEqual([
      [text, 'Request: +50 %, asked 1 Dec 2026, 10:00 IST'],
      [text, 'Request: +50 %, asked 2 Dec 2026, 10:00 IST'],
    ]);
    expect(document.activeElement).toBe(el.container.querySelector('h2'));
  });
});

describe('a decision that is taken after the filter was changed', () => {
  const taken = request(1, { status: 'approved', decidedAt: '2026-12-02T04:30:00.000Z' });

  /** Approves request 1 under "Waiting requests" (its answer is held), then shows all requests. */
  async function changed(all: () => ExtraTimeRequestRow[][], slow?: Promise<void>) {
    const answer = held();
    const made = await mount((call) => {
      if (call.path === grantPath(1)) return { body: taken, after: answer.after };
      if (call.query['status'] === 'pending') return paged(() => [[request(1)]])(call);
      const page = paged(all)(call);
      return page === undefined || slow === undefined ? page : { ...page, after: slow };
    });
    await made.el.click(made.el.button('Approve +50 %'));
    const filter = made.el.field('Show');
    filter.focus();
    await made.el.choose(filter, 'all');
    await made.el.settle();
    return { ...made, filter, answer };
  }
  const answers = (el: Mounted) => rows(el).map((tr) => tr.lastElementChild?.textContent);
  const BUTTONS = 'Approve +50 %Give the automatic +25 %';

  it('the new list shows the answer in its row; nothing else moves', async () => {
    // The list was read before the decision was taken.
    const { el, calls, filter, answer } = await changed(() => [[request(1), request(2)]]);
    expect(answers(el)).toEqual([BUTTONS, BUTTONS]);
    const before = reads(calls);
    answer.come();
    await el.settle();
    expect(answers(el)).toEqual(['Approved +50 %', BUTTONS]);
    expect(reads(calls)).toBe(before);
    expect(document.activeElement).toBe(filter);
    expect(alerts(el)).toEqual([]);
  });

  it('also when the new list was asked for before, and comes after, the decision', async () => {
    const slow = held();
    const { el, answer } = await changed(() => [[request(1), request(2)]], slow.after);
    answer.come();
    await el.settle();
    expect(rows(el)).toHaveLength(0);
    slow.come();
    await el.settle();
    expect(answers(el)).toEqual(['Approved +50 %', BUTTONS]);
  });

  it('a reader on another page of the new list stays there', async () => {
    const { el, calls, answer } = await changed(() => [[request(1)], [request(3)]]);
    await el.click(el.button('Next page'));
    const before = reads(calls);
    answer.come();
    await el.settle();
    expect(rows(el)[0]?.textContent).toContain('3 Dec 2026');
    expect(answers(el)).toEqual([BUTTONS]);
    expect(reads(calls)).toBe(before);
    expect(document.activeElement).toBe(el.container.querySelector('h2'));
  });

  it('a list that does not hold the request is left alone', async () => {
    const { el, calls, answer } = await changed(() => [[request(2)]]);
    const before = reads(calls);
    answer.come();
    await el.settle();
    expect(answers(el)).toEqual([BUTTONS]);
    expect(rows(el)[0]?.textContent).toContain('2 Dec 2026');
    expect(reads(calls)).toBe(before);
  });

  it.each<[string, number]>([
    ['on that row goes to its answer, because the buttons are gone', 0],
    ['on another row stays', 1],
  ])('the focus %s', async (_name, at) => {
    const { el, answer } = await changed(() => [[request(1), request(2)]]);
    const button = rows(el)[at]?.querySelector('button');
    button?.focus();
    expect(document.activeElement).toBe(button);
    answer.come();
    await el.settle();
    expect(document.activeElement).toBe(
      at === 0 ? rows(el)[0]?.querySelector('td:last-child') : button,
    );
  });
});

describe('a decision that fails after the filter was changed', () => {
  const about = 'About the request for +50 %, asked 1 Dec 2026, 10:00 IST';

  /** Approves request 1 (its answer is held), then shows all requests: two pages. */
  async function changed(answers: Record<number, ReturnType<typeof held>>, code = 'conflict') {
    const made = await mount((call) => {
      const n = [1, 2, 5].find((i) => call.path === grantPath(i));
      if (n !== undefined) {
        const after = answers[n]?.after;
        return { ...failure(409, code), ...(after === undefined ? {} : { after }) };
      }
      return paged(() =>
        call.query['status'] === 'pending'
          ? [[request(1), request(2)]]
          : [[request(4, { status: 'expired' })], [request(5)]],
      )(call);
    });
    for (const n of Object.keys(answers)) {
      await made.el.click(rows(made.el)[Number(n) - 1]?.querySelector('button') as Element);
    }
    const filter = made.el.field('Show');
    filter.focus();
    await made.el.choose(filter, 'all');
    await made.el.settle();
    return { ...made, filter };
  }

  it.each<[string, 'come' | 'lost', string]>([
    ['a refusal', 'come', CONFLICT_TEXT],
    ['a lost answer', 'lost', UNKNOWN],
  ])('%s is said under the new filter, by the request’s own words', async (_name, how, text) => {
    const answer = held();
    const { el, calls, filter } = await changed({ 1: answer });
    const before = reads(calls);
    expect(alerts(el)).toEqual([]);
    answer[how]();
    await el.settle();
    // role="alert": a screen reader hears it, wherever the focus is.
    expect(alerts(el)).toEqual([`${about}: ${text}`]);
    expect(el.text()).not.toContain(uid(101));
    // The new list is as it was: not read again, on its page, and the focus where the reader left it.
    expect(reads(calls)).toBe(before);
    expect(rows(el)[0]?.textContent).toContain('4 Dec 2026');
    expect(document.activeElement).toBe(filter);
  });

  it('it leaves the reader on the page of the new list, and stays while the reader pages', async () => {
    const answer = held();
    const { el, calls } = await changed({ 1: answer });
    await el.click(el.button('Next page'));
    const before = reads(calls);
    answer.come();
    await el.settle();
    expect(alerts(el)).toEqual([`${about}: ${CONFLICT_TEXT}`]);
    expect(rows(el)[0]?.textContent).toContain('5 Dec 2026');
    expect(reads(calls)).toBe(before);
    expect(document.activeElement).toBe(el.container.querySelector('h2'));
    await el.click(el.button('Previous page'));
    await el.choose(el.field('Show'), 'pending');
    await el.settle();
    expect(alerts(el)).toEqual([`${about}: ${CONFLICT_TEXT}`]);
  });

  it('it goes when it is dismissed, and the focus goes to the heading', async () => {
    const answer = held();
    const { el } = await changed({ 1: answer });
    answer.come();
    await el.settle();
    const dismiss = el.button('Dismiss');
    const described = dismiss.getAttribute('aria-describedby') ?? '';
    expect(el.container.querySelector(`[id="${described}"]`)?.textContent).toContain(about);
    await el.click(dismiss);
    expect(alerts(el)).toEqual([]);
    expect(el.maybeButton('Dismiss')).toBeNull();
    expect(document.activeElement).toBe(el.container.querySelector('h2'));
  });

  it('it goes when the next decision is made', async () => {
    const answer = held();
    const { el } = await changed({ 1: answer });
    answer.come();
    await el.settle();
    await el.click(el.button('Next page'));
    expect(alerts(el)).toEqual([`${about}: ${CONFLICT_TEXT}`]);
    await el.click(el.button('Approve +50 %'));
    // Only the new decision is spoken of, at its own list.
    expect(alerts(el)).toEqual([CONFLICT_TEXT]);
    expect(el.maybeButton('Dismiss')).toBeNull();
  });

  it('two decisions that failed are both said, and each is dismissed by itself', async () => {
    const first = held();
    const second = held();
    const { el } = await changed({ 1: first, 2: second });
    first.come();
    await el.settle();
    second.lost();
    await el.settle();
    const other = `About the request for +50 %, asked 2 Dec 2026, 10:00 IST: ${UNKNOWN}`;
    expect(alerts(el)).toEqual([`${about}: ${CONFLICT_TEXT}`, other]);
    await el.click(el.button('Dismiss'));
    expect(alerts(el)).toEqual([other]);
  });

  it('with several workspaces it names the one of the request', async () => {
    const answer = held();
    const { el } = await mount(
      (call) => {
        if (call.method === 'PUT') return { ...failure(409, 'conflict'), after: answer.after };
        return {
          body: { requests: call.path === listPath(WS_2) ? [request(1)] : [], nextCursor: null },
        };
      },
      workspaces(WS, WS_2),
    );
    await el.click(el.button('Approve +50 %'));
    await el.choose(el.field('Show'), 'all');
    answer.come();
    await el.settle();
    expect(alerts(el)).toEqual([`${about}, in Synthetic workspace 2: ${CONFLICT_TEXT}`]);
  });

  it('a decision that was taken says nothing under the new filter', async () => {
    const answer = held();
    const { el } = await mount((call) =>
      call.method === 'PUT'
        ? {
            body: request(1, { status: 'approved', decidedAt: '2026-12-02T04:30:00.000Z' }),
            after: answer.after,
          }
        : list([request(1)])(call),
    );
    await el.click(el.button('Approve +50 %'));
    await el.choose(el.field('Show'), 'all');
    answer.come();
    await el.settle();
    expect(alerts(el)).toEqual([]);
  });
});

describe('who sees it', () => {
  it('is a staff page in the route table and the nav, after Drives', () => {
    const gate = buildRoutes(null)[0]?.children?.find((c) => c.path === undefined && !c.index);
    const route = gate?.children?.find((c) => c.path === 'accommodations');
    for (const role of ['org_owner', 'admin', 'recruiter', 'reviewer', 'hiring_manager']) {
      const html = renderToString(
        <MemoryRouter>
          <OrgInfoContext value={info(role)}>
            <ApiContext value={null}>{route?.element}</ApiContext>
          </OrgInfoContext>
        </MemoryRouter>,
      );
      const staff = ['org_owner', 'admin', 'recruiter'].includes(role);
      expect(html.includes(NO_ACCESS_TEXT), role).toBe(!staff);
      const links = navFor([role], null).map((i) => i.to);
      expect(links.includes('/accommodations'), role).toBe(staff);
      if (staff) expect(links.indexOf('/accommodations')).toBe(links.indexOf('/drives') + 1);
    }
    expect(navFor(['recruiter'], null)).toContainEqual({
      to: '/accommodations',
      label: 'Extra time requests',
    });
  });
});

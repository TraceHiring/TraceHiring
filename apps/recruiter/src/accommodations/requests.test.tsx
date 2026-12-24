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
    ['another failure', 503, 'unavailable', errorText('unavailable')],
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

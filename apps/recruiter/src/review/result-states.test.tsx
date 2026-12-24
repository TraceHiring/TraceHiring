// @vitest-environment happy-dom
// The neutral states of a result (specs/m3b-candidate-experience.md W1-1, W1-12, B-27, ruling W2-2; rules 1, 2 and 6)
// on the results list, the review queue, the report and the invitation lists. "Withdrawn by the candidate" and "not
// scored" carry no score, no cutoff mark and no integrity word, move no row, offer nothing to do, and end the
// polling. Synthetic data only.
import type {
  QualityCard,
  ReportMetaResponse,
  ResultsListResponse,
} from '@trace/shared/contracts/d1';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../api/client';
import { InvitationsView } from '../authoring/InvitePage';
import { InvitationsPanel } from '../drives/InvitationsPanel';
import { drive, invitation } from '../drives/testing/fixtures.test-helpers';
import { QualityCardView } from '../reports/Cards';
import { ReportPage } from '../reports/ReportPage';
import { ReportController } from '../reports/report-controller';
import {
  API_ORIGIN,
  fakeApiFetch,
  INTEGRITY_READY,
  json,
  META,
  ORG_ID,
  QUALITY_READY,
  REPORT_ID,
  type RouteTable,
} from '../reports/report.test-helpers';
import { QualityCell, ResultsView } from './ResultsPage';
import { ReviewQueueView } from './ReviewQueuePage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AT = '2026-10-19T09:30:00.000Z';
const WITHDRAWN = 'Withdrawn by the candidate, 19 Oct 2026, 15:00 IST';
const NOT_SCORED = 'Not scored: this test has spoken answers';
const NOT_READY = 'Not shown: there is no Answer Quality result';
const INTEGRITY_WORDS = /integrity|flag|signal|\bband\b|strong concern|review suggested|\bclear\b/i;

type Row = ResultsListResponse['rows'][number];
const row = (n: number, quality: Row['quality'], withdrawnAt: string | null = null): Row => ({
  reportId: ID(n),
  label: `Candidate ${String(n)}`,
  submittedAt: '2026-10-19T08:00:00.000Z',
  withdrawnAt,
  quality,
});
const notScored: Row['quality'] = { state: 'not_scored', reason: 'voice_answers' };
const withheld: Row['quality'] = { state: 'withheld', reason: 'withdrawn' };
const rows: Row[] = [
  row(1, withheld, AT),
  // The api sends no such row (W2-10); the screen would still show no score.
  row(2, { state: 'ready', score: 83, belowCutoff: true }, AT),
  row(3, { state: 'pending' }, AT),
  row(4, notScored),
  // Withheld with no time: still a withdrawal, never a score or "Scoring...".
  row(5, withheld),
  row(6, { state: 'ready', score: 61, belowCutoff: false }),
];

const noop = () => undefined;
const host = (html: string) => {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
};
const cells = (html: string) =>
  [...host(html).querySelectorAll('tbody tr')].map((tr) => {
    const all = [...tr.querySelectorAll('th,td')];
    const at = [...(tr.closest('table')?.querySelectorAll('thead th') ?? [])].findIndex(
      (th) => th.textContent === 'Answer Quality',
    );
    return all[at]?.textContent ?? '';
  });
const EXPECTED = [WITHDRAWN, WITHDRAWN, WITHDRAWN, NOT_SCORED, 'Withdrawn by the candidate', '61'];

// Ruling W2-4 (W0-19): the check of reports/accommodations-unseen.test.tsx, for the sources of this folder.
describe('accommodations stay unseen', () => {
  it('the review sources call no extra-time or accommodation contract', () => {
    const own = import.meta.glob('./*.{ts,tsx}', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    const production = Object.entries(own).filter(([file]) => !/\.test(-helpers)?\./.test(file));
    expect(production.map(([file]) => file)).toEqual(
      expect.arrayContaining(['./ResultsPage.tsx', './ReviewQueuePage.tsx']),
    );
    for (const [file, text] of production) {
      expect(text, file).not.toMatch(/contracts\/m3b|ExtraTime|[Aa]ccommodationsRoute/);
    }
  });
});

describe('the results list and the review queue', () => {
  const results = renderToString(
    <MemoryRouter>
      <ResultsView data={{ cutoff: 40, rows }} />
    </MemoryRouter>,
  );
  const queue = renderToString(
    <MemoryRouter>
      <ReviewQueueView
        data={{ reports: rows.map((r) => ({ ...r, testId: ID(90), testName: 'Test A' })) }}
      />
    </MemoryRouter>,
  );

  it.each([
    ['results', results],
    ['queue', queue],
  ])('%s: each state in words, with no score or cutoff mark for a withdrawal', (_name, html) => {
    expect(cells(html)).toEqual(EXPECTED);
    const t = host(html).textContent;
    expect(t).not.toMatch(/Below cutoff|Scoring\.\.\.|83|35/);
    expect(t).not.toMatch(/reject|decline/i);
    expect(t).not.toMatch(INTEGRITY_WORDS);
  });

  it('keeps the rows in the order received and offers nothing to select, filter or do in bulk', () => {
    expect([...host(results).querySelectorAll('tbody th')].map((th) => th.textContent)).toEqual(
      rows.map((r) => r.label),
    );
    for (const html of [results, queue]) {
      expect(html).not.toMatch(/<(button|input|select)\b/);
    }
  });
});

describe('the report', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const open = async (table: RouteTable) => {
    vi.useFakeTimers();
    const { fetch, urls } = fakeApiFetch(table);
    const api = new ApiClient({
      origin: API_ORIGIN,
      orgId: ORG_ID,
      getAccessToken: () => Promise.resolve('tok'),
      fetch,
    });
    const controller = new ReportController(api, REPORT_ID);
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => {
      root.render(<ReportPage controller={controller} />);
      await vi.advanceTimersByTimeAsync(0);
    });
    const later = async () => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
    };
    const close = () => {
      act(() => {
        root.unmount();
      });
    };
    return { container, controller, urls, later, close };
  };

  const withdrawn: ReportMetaResponse = {
    ...META,
    report: { ...META.report, withdrawnAt: AT },
  };
  const tables: [string, RouteTable][] = [
    [
      'with a score and a band',
      {
        meta: () => json(withdrawn),
        quality: () => json(QUALITY_READY),
        integrity: () => json(INTEGRITY_READY),
      },
    ],
    [
      'with nothing ready',
      {
        meta: () => json(withdrawn),
        quality: () => json({ state: 'pending' }),
        integrity: () => json({ state: 'pending' }),
      },
    ],
  ];

  it.each(tables)(
    'withdrawn %s: says so at the top, shows no result and stops asking',
    async (_name, table) => {
      const page = await open(table);
      const header = page.container.querySelector('header');
      expect(header?.textContent).toContain(WITHDRAWN);
      expect(page.container.querySelectorAll('[data-region]')).toHaveLength(0);
      const t = page.container.textContent;
      expect(t).not.toContain(String(QUALITY_READY.state === 'ready' && QUALITY_READY.score));
      expect(t).not.toMatch(/cutoff|Scoring\.\.\.|Pending|Review suggested|reject|decline/i);
      expect(page.urls.filter((u) => /\/(quality|integrity)$/.test(u))).toEqual([]);
      await page.later();
      expect(page.urls).toHaveLength(1);
      page.close();
    },
  );

  it('draws no result before the header has said whether the candidate withdrew', async () => {
    const page = await open({
      meta: () => new Promise<Response>(() => undefined),
      quality: () => json(QUALITY_READY),
      integrity: () => json(INTEGRITY_READY),
    });
    expect(page.container.querySelectorAll('[data-region]')).toHaveLength(0);
    page.close();
  });

  // Fix round, point 1: only a header that answered and says "nobody withdrew" starts the two cards.
  const cards = (urls: readonly string[]) => urls.filter((u) => /\/(quality|integrity)$/.test(u));
  const down = () => json({ error: { code: 'unavailable' } }, 503);

  it('header 503 with both cards ready: no result is asked for and none is drawn', async () => {
    const page = await open({
      meta: down,
      quality: () => json(QUALITY_READY),
      integrity: () => json(INTEGRITY_READY),
    });
    await page.later();
    expect(page.container.querySelectorAll('[data-region]')).toHaveLength(0);
    expect(page.container.textContent).not.toMatch(/78|Review suggested/);
    expect(cards(page.urls)).toEqual([]);
    page.close();
  });

  it.each<[string, ReportMetaResponse, number]>([
    ['nobody withdrew: the cards are asked for once and drawn', META, 2],
    ['the candidate withdrew: no result is asked for or drawn', withdrawn, 0],
  ])('the header answers later, and %s', async (_name, meta, asked) => {
    let calls = 0;
    const page = await open({
      meta: () => {
        calls += 1;
        return calls === 1 ? down() : json(meta);
      },
      quality: () => json(QUALITY_READY),
      integrity: () => json(INTEGRITY_READY),
    });
    expect(cards(page.urls)).toEqual([]);
    await page.later();
    expect(calls).toBe(2);
    expect(cards(page.urls)).toHaveLength(asked);
    expect(page.container.querySelectorAll('[data-region="quality-card"]')).toHaveLength(asked / 2);
    page.close();
  });

  it('a later failure of the header or of a card hides nothing that is drawn', async () => {
    let failing = false;
    const answer = (body: unknown) => () => (failing ? down() : json(body));
    const page = await open({
      meta: answer(META),
      quality: answer(QUALITY_READY),
      integrity: answer(INTEGRITY_READY),
    });
    const drawn = page.container.innerHTML;
    expect(drawn).toContain('data-region="integrity-evidence"');
    failing = true;
    // The page is read again from the start (a remount): every answer fails now.
    page.controller.stop();
    page.controller.start();
    await page.later();
    expect(page.urls.length).toBeGreaterThan(3);
    for (const region of ['quality-card', 'integrity-card', 'integrity-evidence']) {
      expect(page.container.querySelector(`[data-region="${region}"]`), region).not.toBeNull();
    }
    expect(page.container.textContent).toContain('78');
    page.close();
  });

  it('not scored: the quality card says why and is not asked for again', async () => {
    const card: QualityCard = { state: 'not_scored', reason: 'voice_answers' };
    const page = await open({
      meta: () => json(META),
      quality: () => json(card),
      integrity: () => json(INTEGRITY_READY),
    });
    const quality = page.container.querySelector('[data-region="quality-card"]');
    expect(quality?.textContent).toContain(NOT_SCORED);
    expect(quality?.textContent).not.toMatch(/\d/);
    expect(quality?.textContent).not.toMatch(INTEGRITY_WORDS);
    await page.later();
    expect(page.urls.filter((u) => u.endsWith('/quality'))).toHaveLength(1);
    page.close();
  });

  // M3b W2-11, W2-14: no Answer Quality result, so no integrity value (rule 6) and no wait for one.
  it('spoken answers: the integrity card says why, shows nothing else and is not asked for again', async () => {
    const page = await open({
      meta: () => json(META),
      quality: () => json({ state: 'not_scored', reason: 'voice_answers' }),
      integrity: () => json({ state: 'not_ready', reason: 'voice_answers' }),
    });
    const card = page.container.querySelector('[data-region="integrity-card"]');
    expect(card?.textContent).toBe(`Integrity Signals${NOT_READY}`);
    expect(card?.querySelector('[role="status"]')?.textContent).toBe(NOT_READY);
    expect(page.container.querySelector('[data-region="integrity-evidence"]')).toBeNull();
    expect(page.container.textContent).not.toMatch(/Pending|Scoring\.\.\.|\byet\b/);
    await page.later();
    expect(page.urls.filter((u) => u.endsWith('/integrity'))).toHaveLength(1);
    page.close();
  });

  it('the card view is final and plain for not_scored', () => {
    const html = renderToString(
      <QualityCardView
        snapshot={{
          state: { kind: 'value', value: { state: 'not_scored', reason: 'voice_answers' } },
          slow: false,
        }}
      />,
    );
    expect(html).toContain(NOT_SCORED);
    expect(html).not.toMatch(/Retrying|Taking longer|Scoring\.\.\./);
  });
});

// Ruling W2-5: the invitation lists say it whenever `withdrawnAt` is set, also where the status says something else
// (a held test, an invitation that had expired or was revoked). Neutral, and no action depends on it.
describe('a withdrawal on the invitation lists', () => {
  const CASES = [
    ['withdrawn', AT, WITHDRAWN],
    ['started', AT, `Started · ${WITHDRAWN}`],
    ['expired', AT, `Expired · ${WITHDRAWN}`],
    ['revoked', AT, `Revoked · ${WITHDRAWN}`],
    ['sent', null, 'Invite sent'],
  ] as const;

  it('on the list of a test, beside a status that says something else', () => {
    const html = renderToString(
      <InvitationsView
        data={{
          invitations: CASES.map(([status, withdrawnAt], i) => ({
            id: ID(60 + i),
            label: `Candidate ${String(i + 1)}`,
            status,
            createdAt: AT,
            expiresAt: AT,
            withdrawnAt,
          })),
        }}
      />,
    );
    // This list shows the other statuses as the api names them.
    expect(
      [...host(html).querySelectorAll('tbody tr')].map((tr) => tr.children[1]?.textContent),
    ).toEqual([
      WITHDRAWN,
      `started · ${WITHDRAWN}`,
      `expired · ${WITHDRAWN}`,
      `revoked · ${WITHDRAWN}`,
      'sent',
    ]);
    expect(host(html).textContent).not.toMatch(/reject|decline/i);
  });

  const panel = (withdrawnAt: string | null) =>
    host(
      renderToString(
        <InvitationsPanel
          drive={drive(1, { status: 'scheduled' })}
          state={{
            kind: 'ready',
            rows: CASES.map(([status, at], i) =>
              invitation(i + 1, { status, withdrawnAt: at === null ? null : withdrawnAt }),
            ),
          }}
          hasPrevious={false}
          hasNext={false}
          onPrevious={noop}
          onNext={noop}
          ask={null}
          targets={null}
          choice=""
          busy={false}
          error={null}
          notice={null}
          onAsk={noop}
          onKeep={noop}
          onChoice={noop}
          onMove={noop}
          onResend={noop}
          onRevoke={noop}
        />,
      ),
    );

  it('on the list of a drive', () => {
    expect(
      [...panel(AT).querySelectorAll('tbody tr')].map((tr) => tr.children[5]?.textContent),
    ).toEqual(CASES.map(([, , shown]) => shown));
  });

  it('is never a reason for an action: each row offers what its status offers', () => {
    const actions = (el: HTMLElement) =>
      [...el.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
    expect(actions(panel(AT))).toEqual(actions(panel(null)));
  });
});

// The M4 bridge (docs/progress/m4-prep/bridge.md §3.4): M5 adds states, and a page that was open before then must not guess.
describe('a state this build does not know', () => {
  it('an unknown state shows no number', () => {
    const unknown = { state: 'needs_attention', score: 47, belowCutoff: true };
    const html = renderToString(
      <QualityCell quality={unknown as unknown as Row['quality']} withdrawnAt={null} />,
    );
    expect(html).toBe('<span>Scoring...</span>');
  });
});

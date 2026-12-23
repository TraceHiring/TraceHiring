// @vitest-environment happy-dom
// M3b, ruling W2-4 (W0-19; rules 5 and 7): the report, the results and the review queue say nothing about an
// accommodation, about extra time, or about why a start photo is missing. A missing photo beside either of the other
// two would point at "no camera". Synthetic data only.
import { ReportMetaResponse, ResultRow } from '@trace/shared/contracts/d1';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../api/client';
import { ResultsView } from '../review/ResultsPage';
import { ReviewQueueView } from '../review/ReviewQueuePage';
import { ReportPage } from './ReportPage';
import { ReportController } from './report-controller';
import {
  API_ORIGIN,
  fakeApiFetch,
  INTEGRITY_READY,
  json,
  META,
  ORG_ID,
  QUALITY_READY,
  REPORT_ID,
} from './report.test-helpers';
import { StartPhotoView } from './StartPhotoPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TELLS =
  /accommodat|extra[\s-]*time|no[\s_-]*camera|camera[\s_-]*off|disab|screen[\s-]*reader|captions|declined|skipped|skip reason/i;

afterEach(() => {
  vi.useRealTimers();
});

describe('accommodations stay unseen', () => {
  it('the report of a candidate with no start photo says only that there is none', async () => {
    vi.useFakeTimers();
    const { fetch, urls } = fakeApiFetch({
      meta: () => json(META),
      quality: () => json(QUALITY_READY),
      integrity: () => json({ ...INTEGRITY_READY, photoMissing: true }),
    });
    const api = new ApiClient({
      origin: API_ORIGIN,
      orgId: ORG_ID,
      getAccessToken: () => Promise.resolve('tok'),
      fetch,
    });
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => {
      root.render(<ReportPage controller={new ReportController(api, REPORT_ID)} />);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(container.textContent).toContain('No start photo');
    expect(container.innerHTML).not.toMatch(TELLS);
    expect(urls.filter((u) => /accommodat|extra-time/.test(u))).toEqual([]);
    act(() => {
      root.unmount();
    });
  });

  it('nor do the photo panel, the results list and the queue', () => {
    const row: ResultRow = {
      reportId: REPORT_ID,
      label: 'Candidate 1',
      submittedAt: '2026-10-19T10:00:00.000Z',
      withdrawnAt: null,
      quality: { state: 'ready', score: 70, belowCutoff: false },
    };
    const html = renderToString(
      <MemoryRouter>
        <StartPhotoView photoMissing state={{ kind: 'idle' }} onView={() => undefined} />
        <ResultsView data={{ cutoff: 40, rows: [row] }} />
        <ReviewQueueView data={{ reports: [{ ...row, testId: ORG_ID, testName: 'Test A' }] }} />
      </MemoryRouter>,
    );
    expect(html).not.toMatch(TELLS);
  });

  it('their contracts refuse such a field', () => {
    const row = {
      reportId: REPORT_ID,
      label: 'Candidate 1',
      submittedAt: '2026-10-19T10:00:00.000Z',
      withdrawnAt: null,
      quality: { state: 'pending' },
    };
    expect(ResultRow.safeParse(row).success).toBe(true);
    for (const key of ['extraTimePct', 'accommodations', 'photoSkipReason']) {
      expect(ResultRow.safeParse({ ...row, [key]: null }).success, key).toBe(false);
      const meta = { ...META, report: { ...META.report, [key]: null } };
      expect(ReportMetaResponse.safeParse(meta).success, key).toBe(false);
    }
  });

  // The same check for the sources of review/ is in review/result-states.test.tsx (a glob stays in its own folder).
  it('the report sources call no extra-time or accommodation contract', () => {
    const own = import.meta.glob('./*.{ts,tsx}', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    const production = Object.entries(own).filter(([file]) => !/\.test(-helpers)?\./.test(file));
    expect(production.length).toBeGreaterThan(5);
    for (const [file, text] of production) {
      expect(text, file).not.toMatch(/contracts\/m3b|ExtraTime|[Aa]ccommodationsRoute/);
    }
  });
});

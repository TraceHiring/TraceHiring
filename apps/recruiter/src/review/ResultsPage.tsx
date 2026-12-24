// Results of one test (specs/d1-demo-slice.md §6.1, §6.3): Answer Quality only. The cutoff is shown read-only;
// "Below cutoff" is plain text, not a control. There is no band column, no row selection, no bulk bar, no export.
// M3b (W1-1, W1-12): a withdrawal and a test that is not scored are neutral states of a row, in plain text.
// The list is paged (R5-31, R5-44): the api returns score-first pages and this screen renders each page in the order
// received; there is no client re-sort, so no page is reordered against another.
import type { ResultsListResponse } from '@trace/shared/contracts/d1';
import { useCallback } from 'react';
import { Link, useParams } from 'react-router';
import { testResults } from '../api/endpoints';
import { useApi } from '../api/runtime';
import { errorText } from '../common/messages';
import { formatTime } from '../common/format';
import { NOT_SCORED_TEXT, withdrawnText } from '../common/result-states';
import { PagerControls } from '../drives/PagerControls';
import { usePager } from '../drives/use-pager';
import { usePageFocus } from './page-focus';
import ui from '../common/Ui.module.css';

const noop = (): void => undefined;

/** An empty page after the first (rows moved since the cursor was issued): the pager stays so the user can go back. */
export const EMPTY_LATER_PAGE = 'No more rows on this page.';

export type Row = ResultsListResponse['rows'][number];

/** The Answer Quality cell. A withdrawal is all the cell says: no score and no cutoff mark beside it. */
export function QualityCell({
  quality,
  withdrawnAt,
}: {
  quality: Row['quality'];
  withdrawnAt: string | null;
}) {
  if (withdrawnAt !== null || quality.state === 'withheld') {
    return <span>{withdrawnText(withdrawnAt)}</span>;
  }
  if (quality.state === 'ready') {
    return (
      <span>
        {quality.score}
        {quality.belowCutoff ? ' · Below cutoff' : ''}
      </span>
    );
  }
  if (quality.state === 'not_scored') return <span>{NOT_SCORED_TEXT}</span>;
  // Pending, and every state this build does not know yet: never shown as a number.
  return <span>Scoring...</span>;
}

export interface ResultsViewProps {
  data: Pick<ResultsListResponse, 'cutoff' | 'rows'>;
  hasPrevious?: boolean;
  hasNext?: boolean;
  onPrevious?(): void;
  onNext?(): void;
}

export function ResultsView({
  data,
  hasPrevious = false,
  hasNext = false,
  onPrevious = noop,
  onNext = noop,
}: ResultsViewProps) {
  const rows = data.rows;
  return (
    <div className={ui.stack}>
      <p className={ui.note}>
        Answer Quality cutoff: {data.cutoff} (set when the test was published; it cannot change)
      </p>
      {rows.length === 0 ? (
        <p>{hasPrevious ? EMPTY_LATER_PAGE : 'No submitted answers yet.'}</p>
      ) : (
        <table className={ui.table}>
          <caption className={ui.note}>Sorted by Answer Quality, highest first (this page)</caption>
          <thead>
            <tr>
              <th scope="col">Candidate</th>
              <th scope="col">Answer Quality</th>
              <th scope="col">Submitted</th>
              <th scope="col">Report</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.reportId}>
                <th scope="row">{row.label}</th>
                <td>
                  <QualityCell quality={row.quality} withdrawnAt={row.withdrawnAt} />
                </td>
                <td>{formatTime(row.submittedAt)}</td>
                <td>
                  <Link to={`/reports/${row.reportId}`}>Open report</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <PagerControls
        hasPrevious={hasPrevious}
        hasNext={hasNext}
        onPrevious={onPrevious}
        onNext={onNext}
      />
    </div>
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One page as the pager holds it: the cutoff travels with its rows, so a dropped (stale) answer drops both. */
type ResultsPageData = Pick<ResultsListResponse, 'cutoff' | 'rows'>;

/** Remounts the screen when :testId changes, so no cursor, page or cutoff of one test reaches another. */
export function ResultsRoute() {
  const { testId } = useParams();
  return <ResultsScreen key={testId ?? ''} testId={testId} />;
}

function ResultsScreen({ testId }: { testId: string | undefined }) {
  const api = useApi();
  const valid = testId !== undefined && UUID.test(testId);
  // The pager keeps one entry per page: the page itself (the cutoff is fixed when the test is published, so every
  // page carries the same value; it is read only from the page the pager accepted as current).
  const load = useCallback(
    async (cursor: string | undefined) => {
      if (api === null || !valid) return { ok: false as const, code: 'not_found' };
      const result = await testResults(api, testId, cursor);
      if (!result.ok) return result;
      const page: ResultsPageData = { cutoff: result.data.cutoff, rows: result.data.rows };
      return { ok: true as const, data: { rows: [page], nextCursor: result.data.nextCursor } };
    },
    [api, testId, valid],
  );
  const pager = usePager<ResultsPageData>(load);
  const { state } = pager;
  const { headingRef, next, previous } = usePageFocus(pager);
  const page = state.kind === 'ready' ? state.rows[0] : undefined;
  return (
    <section className={ui.stack}>
      <h2 className={ui.title} ref={headingRef} tabIndex={-1}>
        Results
      </h2>
      {state.kind === 'loading' && <p role="status">Loading...</p>}
      {state.kind === 'error' && (
        <>
          <p role="alert" className={ui.alert}>
            {errorText(state.code)}
          </p>
          {/* A later page that failed keeps "Previous page", the way back to rows that loaded. */}
          <PagerControls
            hasPrevious={pager.hasPrevious}
            hasNext={false}
            onPrevious={previous}
            onNext={next}
          />
        </>
      )}
      {page !== undefined && (
        <ResultsView
          data={page}
          hasPrevious={pager.hasPrevious}
          hasNext={pager.hasNext}
          onPrevious={previous}
          onNext={next}
        />
      )}
    </section>
  );
}

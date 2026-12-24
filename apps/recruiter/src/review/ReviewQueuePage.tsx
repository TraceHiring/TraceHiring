// The reviewer's queue (specs/d1-demo-slice.md §6.1, aal2): assigned reports across assigned tests, newest first,
// the same quality-only row shape as the results. Paged (R5-64 g): each page renders in the order the api sent it. No band and no integrity value appear here (rule 6).
import type { ReviewQueueResponse } from '@trace/shared/contracts/d1';
import { useCallback } from 'react';
import { Link } from 'react-router';
import { reviewQueue } from '../api/endpoints';
import { useApi } from '../api/runtime';
import { formatTime } from '../common/format';
import { errorText } from '../common/messages';
import { PagerControls } from '../drives/PagerControls';
import { usePager } from '../drives/use-pager';
import ui from '../common/Ui.module.css';
import { usePageFocus } from './page-focus';
import { EMPTY_LATER_PAGE, QualityCell } from './ResultsPage';

export type QueueRow = ReviewQueueResponse['reports'][number];

const noop = (): void => undefined;

export interface ReviewQueueViewProps {
  data: Pick<ReviewQueueResponse, 'reports'> & { nextCursor?: string | null };
  hasPrevious?: boolean;
  hasNext?: boolean;
  onPrevious?(): void;
  onNext?(): void;
}

export function ReviewQueueView({
  data,
  hasPrevious = false,
  hasNext = false,
  onPrevious = noop,
  onNext = noop,
}: ReviewQueueViewProps) {
  const rows = data.reports;
  return (
    <div className={ui.stack}>
      {rows.length === 0 ? (
        <p>{hasPrevious ? EMPTY_LATER_PAGE : 'No reports are assigned to you yet.'}</p>
      ) : (
        <QueueTable rows={rows} />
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

function QueueTable({ rows }: { rows: readonly QueueRow[] }) {
  return (
    <table className={ui.table}>
      <caption className={ui.note}>Newest first</caption>
      <thead>
        <tr>
          <th scope="col">Candidate</th>
          <th scope="col">Test</th>
          <th scope="col">Answer Quality</th>
          <th scope="col">Submitted</th>
          <th scope="col">Report</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.reportId}>
            <th scope="row">{row.label}</th>
            <td>{row.testName}</td>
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
  );
}

export function ReviewQueueRoute() {
  const api = useApi();
  const load = useCallback(
    async (cursor: string | undefined) => {
      if (api === null) return { ok: false as const, code: 'unauthorized' };
      const result = await reviewQueue(api, cursor);
      return result.ok
        ? {
            ok: true as const,
            data: { rows: result.data.reports, nextCursor: result.data.nextCursor },
          }
        : result;
    },
    [api],
  );
  const pager = usePager<QueueRow>(load);
  const { state } = pager;
  const { headingRef, next, previous } = usePageFocus(pager);
  return (
    <section className={ui.stack}>
      <h2 className={ui.title} ref={headingRef} tabIndex={-1}>
        Review queue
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
      {state.kind === 'ready' && (
        <ReviewQueueView
          data={{ reports: state.rows as QueueRow[] }}
          hasPrevious={pager.hasPrevious}
          hasNext={pager.hasNext}
          onPrevious={previous}
          onNext={next}
        />
      )}
    </section>
  );
}

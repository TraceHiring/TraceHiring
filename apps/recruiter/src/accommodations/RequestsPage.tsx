// `/accommodations`, "Extra time requests" (specs/m3b-candidate-experience.md §3.5, B-11, F-M3b-2, W1-6; the reminder
// email links here). Staff only. A row is two percentages and two times: the api sends no name, contact, reason or
// kind of accommodation, and the page links to no candidate (rule 5, W0-19). The two answers have equal weight, and
// neither touches a result or an invitation (rule 2). Silence never approves: an unanswered request ends with the
// automatic amount.
import type { ExtraTimeRequestRow } from '@trace/shared/contracts/m3b';
import { useCallback, useContext, useEffect, useRef, useState, type RefObject } from 'react';
import { grantExtraTime, listExtraTimeRequests } from '../api/endpoints';
import { RuntimeContext, useApi, useOrgInfo } from '../api/runtime';
import type { ApiClient } from '../api/client';
import { formatTime } from '../common/format';
import { errorText } from '../common/messages';
import ui from '../common/Ui.module.css';
import { useResource } from '../common/useResource';
import { PagerControls } from '../drives/PagerControls';
import { usePager } from '../drives/use-pager';
import { usePageFocus } from '../review/page-focus';
import { loadWorkspaces, type Workspace } from './workspaces';

export const CONFLICT_TEXT = 'This request was already decided or has ended';
/** Before the text of a failure that comes after the reader has gone to another page. */
export const OTHER_PAGE_TEXT = 'About a request on another page: ';
export const SILENCE_TEXT = 'With no decision only the automatic amount is given.';

/** Which requests a list holds: the waiting ones first of all, or every one. */
export type Shown = 'pending' | 'all';

/** What became of a request that is no longer waiting. A "denied" one is never called that: it got the automatic part. */
export function answerText(r: ExtraTimeRequestRow): string {
  const automatic = `+${String(r.automaticPct)} %`;
  switch (r.status) {
    case 'pending':
      return 'Waiting';
    case 'approved':
      return `Approved +${String(r.requestedPct)} %`;
    case 'denied':
      return `Automatic ${automatic} given`;
    case 'expired':
      return `Not answered in time: automatic ${automatic} given`;
    case 'auto_approved':
      // Asked within the automatic amount, or the candidate chose to start with it.
      return `+${String(Math.min(r.requestedPct, r.automaticPct))} % given at once`;
  }
}

function RequestRow({
  request,
  busy,
  focus,
  onDecide,
}: {
  request: ExtraTimeRequestRow;
  busy: boolean;
  /** True for the row just answered: its buttons are gone, so the focus goes to the answer. */
  focus: boolean;
  onDecide(approve: boolean): void;
}) {
  const answer = useRef<HTMLTableCellElement>(null);
  useEffect(() => {
    if (focus) answer.current?.focus();
  }, [focus]);
  const asked = `asked-${request.id}`;
  return (
    <tr>
      <th scope="row">{`+${String(request.requestedPct)} %`}</th>
      <td>{`+${String(request.automaticPct)} %`}</td>
      <td id={asked}>{formatTime(request.requestedAt)}</td>
      <td>{request.decisionDueAt === null ? 'None' : formatTime(request.decisionDueAt)}</td>
      <td ref={answer} tabIndex={-1}>
        {request.status === 'pending' ? (
          <span className={ui.row}>
            <button
              type="button"
              className={ui.button}
              aria-describedby={asked}
              disabled={busy}
              onClick={() => {
                onDecide(true);
              }}
            >
              {`Approve +${String(request.requestedPct)} %`}
            </button>
            <button
              type="button"
              className={ui.button}
              aria-describedby={asked}
              disabled={busy}
              onClick={() => {
                onDecide(false);
              }}
            >
              {`Give the automatic +${String(request.automaticPct)} %`}
            </button>
          </span>
        ) : (
          answerText(request)
        )}
      </td>
    </tr>
  );
}

const NONE: ReadonlySet<string> = new Set();

export function RequestsTable({
  requests,
  busyIds = NONE,
  answeredId = null,
  onDecide,
}: {
  requests: readonly ExtraTimeRequestRow[];
  /** The requests whose answer is on its way: each row waits for its own. */
  busyIds?: ReadonlySet<string>;
  answeredId?: string | null;
  onDecide(id: string, approve: boolean): void;
}) {
  return (
    <table className={ui.table}>
      <caption className={ui.note}>Oldest first, so the one due soonest is at the top</caption>
      <thead>
        <tr>
          <th scope="col">Extra time asked</th>
          <th scope="col">Automatic amount</th>
          <th scope="col">Asked</th>
          <th scope="col">Due</th>
          <th scope="col">Answer</th>
        </tr>
      </thead>
      <tbody>
        {requests.map((request) => (
          <RequestRow
            key={request.id}
            request={request}
            busy={busyIds.has(request.id)}
            focus={answeredId === request.id}
            onDecide={(approve) => {
              onDecide(request.id, approve);
            }}
          />
        ))}
      </tbody>
    </table>
  );
}

function WorkspaceRequests({
  api,
  workspace,
  named,
  shown,
  title,
}: {
  api: ApiClient;
  workspace: Workspace;
  /** True when the org has several workspaces, so each list says which it is. */
  named: boolean;
  shown: Shown;
  /** The page's heading, which is also the heading of the only list. */
  title: RefObject<HTMLHeadingElement | null>;
}) {
  const load = useCallback(
    async (cursor: string | undefined) => {
      const result = await listExtraTimeRequests(api, workspace.id, {
        ...(shown === 'pending' ? { status: 'pending' as const } : {}),
        ...(cursor === undefined ? {} : { cursor }),
      });
      return result.ok
        ? {
            ok: true as const,
            data: { rows: result.data.requests, nextCursor: result.data.nextCursor },
          }
        : result;
    },
    [api, workspace.id, shown],
  );
  const pager = usePager<ExtraTimeRequestRow>(load);
  const { headingRef, next, previous } = usePageFocus(pager, named ? undefined : title);
  const [busyIds, setBusyIds] = useState(NONE);
  const [answeredId, setAnsweredId] = useState<string | null>(null);
  /** The row answered last: only its answer may take the focus. */
  const latest = useRef<string | null>(null);
  /** How many pages the reader is past the first one: an answer may come after the reader has left its page. */
  const position = useRef(0);
  const [failure, setFailure] = useState<{ text: string; here: boolean } | null>(null);
  const message = useRef<HTMLParagraphElement>(null);
  // The pressed button was disabled, and after a 409 it is gone: the keyboard goes on from the message. On another
  // page there was no such button: the message is only announced.
  useEffect(() => {
    if (failure?.here === true) message.current?.focus();
  }, [failure]);

  /** What was said about one row or one answer ends with the page it was on. */
  const forget = () => {
    latest.current = null;
    setAnsweredId(null);
    setFailure(null);
  };

  const decide = async (id: string, approve: boolean) => {
    forget();
    latest.current = id;
    const asked = position.current;
    setBusyIds((ids) => new Set([...ids, id]));
    const result = await grantExtraTime(api, id, { approve });
    setBusyIds((ids) => new Set([...ids].filter((other) => other !== id)));
    if (result.ok) {
      pager.patch((rows) => rows.map((r) => (r.id === id ? result.data : r)));
      if (latest.current === id) setAnsweredId(id);
      return;
    }
    const text = result.code === 'conflict' ? CONFLICT_TEXT : errorText(result.code);
    if (position.current !== asked) {
      // The reader is on another page: say it there, and leave the reader there. Going back reads that page again.
      setFailure({ text: OTHER_PAGE_TEXT + text, here: false });
      return;
    }
    setFailure({ text, here: true });
    if (result.code === 'conflict') {
      position.current = 0;
      pager.reset();
    }
  };

  const { state } = pager;
  return (
    <div className={ui.stack}>
      {named && (
        <h3 className={ui.subtitle} ref={headingRef} tabIndex={-1}>
          {workspace.name}
        </h3>
      )}
      {failure !== null && (
        <p role="alert" className={ui.alert} ref={message} tabIndex={-1}>
          {failure.text}
        </p>
      )}
      {state.kind === 'loading' && <p role="status">Loading...</p>}
      {state.kind === 'error' && (
        <p role="alert" className={ui.alert}>
          {errorText(state.code)}
        </p>
      )}
      {state.kind === 'ready' &&
        (state.rows.length === 0 ? (
          <p>{shown === 'pending' ? 'No requests are waiting.' : 'No requests yet.'}</p>
        ) : (
          <RequestsTable
            requests={state.rows}
            busyIds={busyIds}
            answeredId={answeredId}
            onDecide={(id, approve) => void decide(id, approve)}
          />
        ))}
      <PagerControls
        hasPrevious={pager.hasPrevious}
        hasNext={pager.hasNext}
        {...(named ? { of: workspace.name } : {})}
        onPrevious={() => {
          forget();
          position.current -= 1;
          previous();
        }}
        onNext={() => {
          forget();
          position.current += 1;
          next();
        }}
      />
    </div>
  );
}

export function AccommodationsRoute() {
  const api = useApi();
  const runtime = useContext(RuntimeContext);
  const orgId = useOrgInfo()?.orgId ?? null;
  const [shown, setShown] = useState<Shown>('pending');
  const title = useRef<HTMLHeadingElement | null>(null);
  const supabase = runtime?.supabase ?? null;
  const load = useCallback(
    () => loadWorkspaces(supabase as NonNullable<typeof supabase>, orgId ?? ''),
    [supabase, orgId],
  );
  const [workspaces] = useResource(supabase === null || orgId === null ? null : load);
  return (
    <section className={ui.stack}>
      <h2 className={ui.title} ref={title} tabIndex={-1}>
        Extra time requests
      </h2>
      <p>{SILENCE_TEXT}</p>
      <label className={ui.field}>
        <span className={ui.label}>Show</span>
        <select
          className={ui.select}
          value={shown}
          onChange={(e) => {
            setShown(e.target.value === 'all' ? 'all' : 'pending');
          }}
        >
          <option value="pending">Waiting requests</option>
          <option value="all">All requests</option>
        </select>
      </label>
      {workspaces.kind === 'loading' && <p role="status">Loading...</p>}
      {workspaces.kind === 'error' && (
        <p role="alert" className={ui.alert}>
          {errorText(workspaces.code)}
        </p>
      )}
      {workspaces.kind === 'ready' &&
        api !== null &&
        workspaces.data.map((workspace) => (
          <WorkspaceRequests
            key={`${workspace.id}:${shown}`}
            api={api}
            workspace={workspace}
            named={workspaces.data.length > 1}
            shown={shown}
            title={title}
          />
        ))}
    </section>
  );
}

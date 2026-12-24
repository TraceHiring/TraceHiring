// `/accommodations`, "Extra time requests" (specs/m3b-candidate-experience.md §3.5, B-11, F-M3b-2, W1-6; the reminder
// email links here). Staff only. A row is two percentages and two times: the api sends no name, contact, reason or
// kind of accommodation, and the page links to no candidate (rule 5, W0-19). The two answers have equal weight, and
// neither touches a result or an invitation (rule 2). Silence never approves: an unanswered request ends with the
// automatic amount.
import type { ExtraTimeRequestRow } from '@trace/shared/contracts/m3b';
import { useCallback, useContext, useEffect, useId, useRef, useState, type RefObject } from 'react';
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
/** No answer came back, none that can be read, or a fault of the server: the decision may have been taken. */
export const UNKNOWN_TEXT =
  'It is not known whether this decision was taken. You can choose again: a request is answered only once.';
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

/** The refusals with which the server certainly did nothing (services/api org-context.ts). Any other code leaves it open. */
const NOTHING_DONE: ReadonlySet<string> = new Set([
  'bad_request',
  'unauthorized',
  'aal2_required',
  'forbidden',
  'not_found',
  'rate_limited',
]);

/** What a decision that did not count, or may not have, is told as. */
function failureText(code: string): string {
  if (code === 'conflict') return CONFLICT_TEXT;
  return NOTHING_DONE.has(code) ? errorText(code) : UNKNOWN_TEXT;
}

/** A request in the words of its row: it has no other name (rule 5). */
const nameOf = (r: ExtraTimeRequestRow): string =>
  `+${String(r.requestedPct)} %, asked ${formatTime(r.requestedAt)}`;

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
  /** True while the reader is on a button here that was not pressed. */
  const onButton = useRef(false);
  const waiting = request.status === 'pending';
  useEffect(() => {
    // A decision made under another filter was taken: the button the reader was on is gone.
    if (!waiting && onButton.current) answer.current?.focus();
    if (!waiting) onButton.current = false;
  }, [waiting]);
  const decide = (approve: boolean) => {
    onButton.current = false;
    onDecide(approve);
  };
  const asked = `asked-${request.id}`;
  return (
    <tr>
      <th scope="row">{`+${String(request.requestedPct)} %`}</th>
      <td>{`+${String(request.automaticPct)} %`}</td>
      <td id={asked}>{formatTime(request.requestedAt)}</td>
      <td>{request.decisionDueAt === null ? 'None' : formatTime(request.decisionDueAt)}</td>
      <td ref={answer} tabIndex={-1}>
        {waiting ? (
          <span
            className={ui.row}
            onFocus={() => {
              onButton.current = true;
            }}
            onBlur={() => {
              onButton.current = false;
            }}
          >
            <button
              type="button"
              className={ui.button}
              aria-describedby={asked}
              disabled={busy}
              onClick={() => {
                decide(true);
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
                decide(false);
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
  onDecide(request: ExtraTimeRequestRow, approve: boolean): void;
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
              onDecide(request, approve);
            }}
          />
        ))}
      </tbody>
    </table>
  );
}

/** One failed decision, above the list. */
interface Failure {
  key: number;
  about: string;
  text: string;
  /** True on the page where the button was pressed. */
  here: boolean;
}

function FailureMessage({ failure }: { failure: Failure }) {
  const id = useId();
  const message = useRef<HTMLParagraphElement>(null);
  const { here } = failure;
  // The pressed button was disabled, and after a 409 it is gone: the keyboard goes on from the message. On another
  // page there was no such button: the message is only announced.
  useEffect(() => {
    if (here) message.current?.focus();
  }, [here]);
  return (
    <div>
      <p role="alert" className={ui.alert} ref={message} tabIndex={-1} aria-describedby={id}>
        {failure.text}
      </p>
      <p id={id} className={ui.note}>{`Request: ${failure.about}`}</p>
    </div>
  );
}

function WorkspaceRequests({
  api,
  workspace,
  named,
  shown,
  title,
  taken,
  onDecision,
  onTaken,
  onLateFailure,
}: {
  api: ApiClient;
  workspace: Workspace;
  /** True when the org has several workspaces, so each list says which it is. */
  named: boolean;
  shown: Shown;
  /** The page's heading, which is also the heading of the only list. */
  title: RefObject<HTMLHeadingElement | null>;
  /** The requests answered on this page since it was opened, whichever list they were answered in. */
  taken: ReadonlyMap<string, ExtraTimeRequestRow>;
  /** A decision is being made. */
  onDecision(): void;
  onTaken(request: ExtraTimeRequestRow): void;
  /** A decision failed after this list was replaced by one under another filter: the text to say above that one. */
  onLateFailure(text: string): void;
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
  /** The page the reader is on now, null once this list is gone: an answer may come after the reader has left. */
  const page = useRef<number | null>(pager.page);
  useEffect(() => {
    page.current = pager.page;
    return () => {
      page.current = null;
    };
  }, [pager.page]);
  /** Several rows can wait for their answers at once, so several can fail. */
  const [failures, setFailures] = useState<readonly Failure[]>([]);
  const failureKey = useRef(0);
  const addFailure = (failure: Omit<Failure, 'key'>) => {
    failureKey.current += 1;
    const key = failureKey.current;
    setFailures((all) => [...all, { ...failure, key }]);
  };

  /** What was said about one row or one answer ends with the page it was on. */
  const forget = () => {
    latest.current = null;
    setAnsweredId(null);
    setFailures([]);
  };

  const decide = async (request: ExtraTimeRequestRow, approve: boolean) => {
    const { id } = request;
    forget();
    onDecision();
    latest.current = id;
    const asked = page.current;
    setBusyIds((ids) => new Set([...ids, id]));
    const result = await grantExtraTime(api, id, { approve });
    setBusyIds((ids) => new Set([...ids].filter((other) => other !== id)));
    if (result.ok) {
      onTaken(result.data);
      if (latest.current === id) setAnsweredId(id);
      return;
    }
    const about = nameOf(request);
    const text = failureText(result.code);
    if (page.current === null) {
      const where = named ? `, in ${workspace.name}` : '';
      onLateFailure(`About the request for ${about}${where}: ${text}`);
      return;
    }
    if (page.current !== asked) {
      // The reader is on another page: say it there, and leave the reader there. Going back reads that page again.
      addFailure({ about, text: OTHER_PAGE_TEXT + text, here: false });
      return;
    }
    addFailure({ about, text, here: true });
    // The list is out of date about this request.
    if (result.code === 'conflict' || result.code === 'not_found') pager.reload();
  };

  const { state } = pager;
  // A list that was read before a decision was taken still has its request as waiting. An answer is final.
  const current = (r: ExtraTimeRequestRow) => (r.status === 'pending' ? (taken.get(r.id) ?? r) : r);
  return (
    <div className={ui.stack}>
      {named && (
        <h3 className={ui.subtitle} ref={headingRef} tabIndex={-1}>
          {workspace.name}
        </h3>
      )}
      {failures.map((failure) => (
        <FailureMessage key={failure.key} failure={failure} />
      ))}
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
            requests={state.rows.map(current)}
            busyIds={busyIds}
            answeredId={answeredId}
            onDecide={(request, approve) => void decide(request, approve)}
          />
        ))}
      <PagerControls
        hasPrevious={pager.hasPrevious}
        hasNext={pager.hasNext}
        {...(named ? { of: workspace.name } : {})}
        onPrevious={() => {
          forget();
          previous();
        }}
        onNext={() => {
          forget();
          next();
        }}
      />
    </div>
  );
}

/** A decision that failed after its list was gone. Only announced: the reader is busy with another list. */
function LateFailure({ text, onDismiss }: { text: string; onDismiss(): void }) {
  const id = useId();
  return (
    <div className={ui.row}>
      <p id={id} role="alert" className={ui.alert}>
        {text}
      </p>
      <button type="button" className={ui.button} aria-describedby={id} onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

export function AccommodationsRoute() {
  const api = useApi();
  const runtime = useContext(RuntimeContext);
  const orgId = useOrgInfo()?.orgId ?? null;
  const [shown, setShown] = useState<Shown>('pending');
  /** Kept here, because a list ends with its filter. */
  const [late, setLate] = useState<readonly { key: number; text: string }[]>([]);
  const lateKey = useRef(0);
  const [taken, setTaken] = useState<ReadonlyMap<string, ExtraTimeRequestRow>>(new Map());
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
      {late.map(({ key, text }) => (
        <LateFailure
          key={key}
          text={text}
          onDismiss={() => {
            setLate((all) => all.filter((one) => one.key !== key));
            // The pressed button is gone: the keyboard goes on from the heading.
            title.current?.focus();
          }}
        />
      ))}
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
            onDecision={() => {
              setLate([]);
            }}
            taken={taken}
            onTaken={(request) => {
              setTaken((all) => new Map([...all, [request.id, request]]));
            }}
            onLateFailure={(text) => {
              lateKey.current += 1;
              const key = lateKey.current;
              setLate((all) => [...all, { key, text }]);
            }}
          />
        ))}
    </section>
  );
}

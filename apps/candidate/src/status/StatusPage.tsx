// The status page (specs/m3b-candidate-experience.md B-29, §4.5): a code of its own purpose, then the candidate's own facts. The portal
// token lives in this component only, for 30 minutes: never in storage, in the address or in a log (M2 R5-19). A link without a
// status is told kindly and without a reason (W0-27); an answer that does not come is "try again", never "not withdrawn". The
// withdrawal is sent by the app's dialog; this page hands it the way to do so and takes it back when the login ends.
import type {
  PortalStatusRes,
  SupportContact,
  WithdrawRes,
} from '@trace/shared/contracts/candidate';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import type { ApiFailure, ApiResult, TraceApi } from '../api';
import { helpCopy } from '../help/copy';
import { commonCopy } from '../i18n/common';
import { useCopy } from '../i18n/language';
import { useBusy } from '../steps/busy';
import {
  CodeForm,
  codeProblemOf,
  isCode,
  useCodeProblemText,
  type CodeProblem,
} from '../steps/CodeForm';
import { ErrorSummary, StepHeading, ui } from '../ui';
import { statusCopy } from './copy';
import { StatusFacts } from './StatusFacts';

export interface StatusPageProps {
  /** Only what this page asks: it cannot start a test or withdraw with another token. */
  api: Pick<TraceApi, 'otpRequest' | 'otpVerify' | 'portalStatus' | 'portalWithdraw'>;
  /** For the code of purpose `status`. The portal token it gives stays in this screen. */
  linkToken: string;
  /** The candidate came to withdraw. */
  withdraw: boolean;
  /** Back to the receipt or the screen before; null when the link led here. */
  onBack: (() => void) | null;
  /** Under 18 (rule 9): the blocked screen, no status. */
  onBlocked(): void;
  /**
   * After the login, and with null when nothing can be withdrawn here (it was before, the login is over, or the page goes): how the
   * app's dialog sends the request. The portal token stays inside this function.
   */
  onWithdrawal(send: (() => Promise<ApiResult<WithdrawRes>>) | null): void;
  /**
   * The facts were read, just now: they say whether a withdrawal is recorded, so one that nobody had confirmed is in doubt no more.
   * Never after a call that failed.
   */
  onFacts(): void;
  /**
   * Not 0: a withdrawal sent from this page was not confirmed, and its dialog is closed. The page reads the facts again, and once more
   * for every other number (RE6-4).
   */
  unconfirmed: number;
  /** Opens the app's withdrawal dialog; `withdraw` asks for it as soon as the login allows it. */
  onWithdraw(): void;
  /** What of the spoken answers still has to leave this device: under the heading, whatever the page shows (M3B-REV-2). */
  upload: ReactNode;
  /** Nothing of them is still here, and nothing is missing. */
  allArrived: boolean;
  /** The employer's contact from the status answer, for the help panel. */
  onSupport(support: SupportContact): void;
}

/** The answers of a link that has no status to show: they say why, and the page does not (W0-27). */
const NOTHING_HERE: readonly ApiFailure['code'][] = [
  'step_required',
  'invalid_link',
  'link_expired',
  'link_revoked',
  'closed',
];
/** On a link that is over, any refusal of a code (W2-7). */
const LINK_OVER: readonly ApiFailure['code'][] = ['link_expired', 'link_revoked', 'closed'];
/** The 30 minutes ran out, or a newer code took this login's place. */
const LOGIN_OVER: readonly ApiFailure['code'][] = ['token_expired', 'token_invalid', 'superseded'];

/** Whether something is left to withdraw. */
const canWithdraw = ({ withdrawal, progress }: PortalStatusRes): boolean =>
  withdrawal === null && progress !== 'withdrawn';

export default function StatusPage(props: StatusPageProps) {
  const { api, linkToken, withdraw, onBack, unconfirmed, upload } = props;
  const t = useCopy(statusCopy);
  const common = useCopy(commonCopy);
  const help = useCopy(helpCopy);
  const problemText = useCodeProblemText();
  const [sent, setSent] = useState<number | null>(null);
  const [portalToken, setPortalToken] = useState<string | null>(null);
  const [status, setStatus] = useState<PortalStatusRes | null>(null);
  const [nothing, setNothing] = useState(false);
  /** Tries after the first: "Try again" goes meanwhile, and the focus starts again at the top. */
  const [tries, setTries] = useState(0);
  const [busy, run] = useBusy();
  const [problem, setProblem] = useState<CodeProblem | 'didNotWork' | 'loginOver' | null>(null);
  /** An answer that comes after the page was left is for nobody, and the portal token goes with the page (M2 R5-19). */
  const here = useRef(true);
  const page = useRef<HTMLElement>(null);
  const tokenGoes = useEffectEvent(() => props.onWithdrawal(null));
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      tokenGoes();
    };
  }, []);

  const refused = (f: ApiFailure) => {
    if (f.code === 'not_eligible') return props.onBlocked();
    if (NOTHING_HERE.includes(f.code)) {
      props.onWithdrawal(null);
      setPortalToken(null);
      return setNothing(true);
    }
    setProblem(codeProblemOf(f));
  };

  /** What came of reading the facts with this login. `again`: after an unconfirmed withdrawal, when no dialog opens by itself. */
  const read = (token: string, res: ApiResult<PortalStatusRes>, again: boolean) => {
    if (res.ok) {
      setStatus(res.value);
      props.onSupport(res.value.support);
      props.onFacts();
      if (!canWithdraw(res.value)) return props.onWithdrawal(null);
      props.onWithdrawal(() => api.portalWithdraw(token));
      if (withdraw && !again) props.onWithdraw();
      return;
    }
    if (!LOGIN_OVER.includes(res.code)) return refused(res);
    props.onWithdrawal(null);
    setStatus(null);
    setPortalToken(null);
    setSent(null);
    setProblem('loginOver');
  };

  const load = async (token: string) => {
    const res = await api.portalStatus(token);
    if (here.current) read(token, res, false);
  };
  const askAgain = useEffectEvent(async () =>
    portalToken === null ? null : api.portalStatus(portalToken),
  );
  const readAgain = useEffectEvent((res: ApiResult<PortalStatusRes>) => {
    if (portalToken !== null) read(portalToken, res, true);
  });
  useEffect(() => {
    if (unconfirmed === 0) return;
    // An answer that comes when the dialog is open again knows nothing of what is sent now.
    let newest = true;
    void askAgain().then((res) => {
      if (newest && res !== null) readAgain(res);
    });
    return () => {
      newest = false;
    };
  }, [unconfirmed]);
  // New facts may take away the button that has the focus ("Withdraw", or the app's own beside them).
  useEffect(() => {
    if (status === null || document.activeElement !== document.body) return;
    page.current?.querySelector<HTMLElement>('h1')?.focus();
  }, [status]);

  const send = () =>
    run(async () => {
      setProblem(null);
      const res = await api.otpRequest(linkToken, 'status');
      if (!here.current) return;
      if (res.ok) setSent(res.value.expiresInSeconds);
      else refused(res);
    });
  const verify = (code: string) =>
    run(async () => {
      if (!isCode(code)) return setProblem({ why: 'digits' });
      setProblem(null);
      const res = await api.otpVerify(linkToken, code);
      if (!here.current) return;
      if (!res.ok) return LINK_OVER.includes(res.code) ? setProblem('didNotWork') : refused(res);
      // A status code gives a portal token only (B-29).
      if (!('portalToken' in res.value)) return setProblem({ why: 'generic' });
      setPortalToken(res.value.portalToken);
      await load(res.value.portalToken);
    });
  const again = (token: string) =>
    run(async () => {
      setProblem(null);
      setTries((n) => n + 1);
      await load(token);
    });

  const error =
    problem === null
      ? null
      : typeof problem === 'string'
        ? t(`status.${problem}`)
        : problemText(problem);
  const back =
    onBack === null ? null : (
      <button type="button" className={ui.secondary} onClick={onBack}>
        {common('common.back')}
      </button>
    );

  if (nothing)
    return (
      <section key="nothing">
        <StepHeading>{t('status.title')}</StepHeading>
        {upload}
        <p className={ui.text}>{t('status.nothing')}</p>
        {back === null ? null : <div className={ui.actions}>{back}</div>}
      </section>
    );
  if (status !== null)
    return (
      <section key="facts" ref={page}>
        <StepHeading>{t('status.title')}</StepHeading>
        {upload}
        <StatusFacts status={status} allArrived={props.allArrived} />
        <div className={ui.actions}>
          {back}
          {canWithdraw(status) ? (
            <button type="button" className={ui.secondary} onClick={props.onWithdraw}>
              {help('withdraw.open')}
            </button>
          ) : null}
        </div>
      </section>
    );
  if (portalToken !== null)
    return (
      <section key="loading">
        <StepHeading key={tries}>{t('status.title')}</StepHeading>
        {upload}
        <ErrorSummary message={error} />
        {error === null ? <p className={ui.text}>{common('common.loading')}</p> : null}
        <div className={ui.actions}>
          {error === null ? null : (
            <button
              type="button"
              className={ui.button}
              onClick={() => void again(portalToken)}
              disabled={busy}
            >
              {common('common.retry')}
            </button>
          )}
          {back}
        </div>
      </section>
    );
  return (
    <section key="code">
      <StepHeading>{t('status.title')}</StepHeading>
      {upload}
      <CodeForm
        sent={sent}
        busy={busy}
        error={error}
        codeWrong={
          problem === 'didNotWork' ||
          (typeof problem === 'object' && (problem?.why === 'wrong' || problem?.why === 'digits'))
        }
        onSend={() => void send()}
        onVerify={(code) => void verify(code)}
        actions={back}
      >
        <p className={ui.text}>{t(withdraw ? 'status.codeToWithdraw' : 'status.code')}</p>
      </CodeForm>
    </section>
  );
}

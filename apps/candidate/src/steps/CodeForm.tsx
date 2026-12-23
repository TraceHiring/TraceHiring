// The one-time code, for every screen that asks for one (the test, a new test time, the status page): ask for it, then enter it.
// Nothing is sent before the candidate asks. The code goes to the address on the invitation, which this app never sees, and is never
// logged or stored. Each screen sends its own requests; this file has the form, the refusals that all of them share, and
// their words.
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import type { ApiFailure } from '../api';
import type { UnavailableWhy } from '../flow';
import { commonCopy } from '../i18n/common';
import { useCopy, useDurations, useProblemText } from '../i18n/language';
import { lobbyCopy } from '../lobby/copy';
import { refusalOf, type Problem } from '../refusal';
import { ErrorSummary, Status, ui } from '../ui';

export type CodeProblem =
  | Problem
  | { why: 'digits' | 'wrong' | 'expired' }
  | { why: 'locked' | 'tooSoon'; seconds: number | undefined };

/** A refusal that no screen has handled as its own, for the request and the check of a code. */
export const codeProblemOf = (f: ApiFailure): CodeProblem => {
  switch (f.code) {
    case 'otp_wrong':
      return { why: 'wrong' };
    case 'token_expired':
      return { why: 'expired' };
    case 'otp_locked':
      return { why: 'locked', seconds: f.retryAfterSeconds };
    case 'resend_too_soon':
      return { why: 'tooSoon', seconds: f.retryAfterSeconds };
    default: {
      const out = refusalOf(f);
      return 'problem' in out ? out.problem : { why: 'generic' };
    }
  }
};

export const useCodeProblemText = (): ((problem: CodeProblem) => string) => {
  const t = useCopy(lobbyCopy);
  const problemText = useProblemText();
  const { minutes, seconds } = useDurations();
  return useCallback(
    (problem) => {
      switch (problem.why) {
        case 'digits':
          return t('otp.needSixDigits');
        case 'wrong':
          return t('otp.wrong');
        case 'expired':
          return t('otp.expired');
        case 'locked':
          return problem.seconds === undefined
            ? t('otp.locked')
            : t('otp.lockedFor', { time: minutes(Math.max(1, Math.ceil(problem.seconds / 60))) });
        case 'tooSoon':
          return t('otp.tooSoon', { time: seconds(problem.seconds ?? 30) });
        default:
          return problemText(problem);
      }
    },
    [t, problemText, minutes, seconds],
  );
};

/** A link that gives no code any more. */
export const LINK_DEAD: Partial<Record<ApiFailure['code'], UnavailableWhy>> = {
  link_expired: 'expired',
  link_revoked: 'revoked',
  invalid_link: 'invalid',
};

export const isCode = (code: string): boolean => /^[0-9]{6}$/.test(code);

interface Props {
  /** For how many seconds the code that was sent works; null: none was asked for yet. */
  sent: number | null;
  busy: boolean;
  /** What to show above the form, in the language of the page. */
  error: string | null;
  /** The error is about the code in the field. */
  codeWrong: boolean;
  onSend(): void;
  onVerify(code: string): void;
  /** Between the error and the form. */
  children?: ReactNode;
  /** The screen's own buttons: before a code was asked for, and beside the form. */
  before?: ReactNode;
  actions?: ReactNode;
}

export function CodeForm(props: Props) {
  const { sent, busy, error, codeWrong, onSend, onVerify, children, before, actions } = props;
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const t = useCopy(lobbyCopy);
  const common = useCopy(commonCopy);
  const { minutes } = useDurations();
  const [code, setCode] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const asked = sent !== null;
  // The button that had the focus is gone, and the field is what comes next.
  useEffect(() => {
    if (asked) field.current?.focus();
  }, [asked]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onVerify(code);
  };
  return (
    <>
      <div id={errorId}>
        <ErrorSummary message={error} />
      </div>
      {children}
      <Status
        message={
          sent === null ? '' : t('otp.sent', { time: minutes(Math.max(1, Math.round(sent / 60))) })
        }
      />
      {sent === null ? (
        <div className={ui.actions}>
          <button type="button" className={ui.button} onClick={onSend} disabled={busy}>
            {t('otp.send')}
          </button>
          {before}
          {actions}
        </div>
      ) : (
        <form onSubmit={submit} noValidate>
          <div className={ui.field}>
            <label htmlFor={inputId} className={ui.label}>
              {t('otp.label')}
            </label>
            <input
              ref={field}
              id={inputId}
              className={ui.input}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))}
              aria-describedby={codeWrong ? `${errorId} ${hintId}` : hintId}
              aria-invalid={codeWrong}
            />
            <span id={hintId} className={ui.muted}>
              {t('otp.hint')}
            </span>
          </div>
          <div className={ui.actions}>
            <button type="submit" className={ui.button} disabled={busy}>
              {common('common.continue')}
            </button>
            <button type="button" className={ui.secondary} onClick={onSend} disabled={busy}>
              {t('otp.resend')}
            </button>
            {actions}
          </div>
        </form>
      )}
    </>
  );
}

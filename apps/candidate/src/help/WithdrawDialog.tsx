// The withdrawal (specs/m3b-candidate-experience.md B-27, E17; W3-SEC-1). Cancel has the focus, "Withdraw" stays off until the box is
// ticked, and Escape is Cancel. `send` has two callers: the click on "Withdraw", and the tries that this click started
// while nobody could confirm it. The tries end when the dialog is closed or goes. Nothing else here sends anything.
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { commonCopy } from '../i18n/common';
import { useCopy, useProblemText } from '../i18n/language';
import { ErrorSummary, ui } from '../ui';
import type { WithdrawOutcome } from '../withdraw';
import { helpCopy } from './copy';
import styles from './Help.module.css';

export interface WithdrawDialogProps {
  /** One request. Never rejects. After `done` the app has already left this step. */
  send(): Promise<WithdrawOutcome>;
  /** Cancel: nothing was changed, unless a request is already kept. */
  onClose(): void;
  /** The Cancel button, before `onClose`: the candidate does not want to withdraw, and takes back what nobody has confirmed. */
  onCancel?: (() => void) | undefined;
  /** After `newCode`: the status page, which asks for one. Null: this page has no link, and the words send to it. */
  onNewCode: (() => void) | null;
}

/** The waits between the tries; the last one goes on. */
const AGAIN_MS = [3_000, 6_000, 12_000, 30_000];
/** The wait after a limit that names none. */
const LIMIT_SECONDS = 10;

/** `asking`: the question, with what is wrong after a click that sent nothing. */
type Now =
  | { kind: 'asking'; problem: Extract<WithdrawOutcome, { kind: 'wait' | 'again' }> | null }
  | { kind: 'sending' }
  | Extract<WithdrawOutcome, { kind: 'unconfirmed' | 'running' | 'newCode' }>;

const TABBABLE = 'button:not(:disabled), input:not(:disabled)';

export default function WithdrawDialog(props: WithdrawDialogProps) {
  const { send, onClose, onCancel, onNewCode } = props;
  const t = useCopy(helpCopy);
  const common = useCopy(commonCopy);
  const problemText = useProblemText();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const message = useRef<HTMLParagraphElement>(null);
  const [understood, setUnderstood] = useState(false);
  const [now, setNow] = useState<Now>({ kind: 'asking', problem: null });
  /** The one click that is under way, with all its tries. */
  const click = useRef<{ stop(): void } | null>(null);

  const withdraw = () => {
    if (click.current !== null) return;
    let going = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    click.current = {
      stop() {
        going = false;
        clearTimeout(timer);
      },
    };
    const ask = async (tries: number) => {
      const outcome = await send();
      if (!going || outcome.kind === 'done') return;
      // After an answer that left it open, a limit says nothing about the request before it.
      if (outcome.kind === 'unconfirmed' || (outcome.kind === 'wait' && tries > 0)) {
        const pause = AGAIN_MS[Math.min(tries, AGAIN_MS.length - 1)];
        const wait =
          outcome.kind === 'wait' ? (outcome.seconds ?? LIMIT_SECONDS) * 1000 : (pause ?? 0);
        setNow({ kind: 'unconfirmed' });
        timer = setTimeout(() => void ask(tries + 1), wait);
        return;
      }
      click.current = null;
      setNow(
        outcome.kind === 'wait' || outcome.kind === 'again'
          ? { kind: 'asking', problem: outcome }
          : outcome,
      );
    };
    setNow({ kind: 'sending' });
    void ask(0);
  };
  const close = () => {
    click.current?.stop();
    onClose();
  };

  useEffect(() => {
    const opener = document.activeElement;
    // Everything behind it is out of reach, for a screen reader too.
    const el = dialog.current;
    if (el !== null && !el.open && typeof el.showModal === 'function') el.showModal();
    return () => {
      click.current?.stop();
      // Not when the step itself went: the heading of the next one has the focus then.
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  const asking = now.kind === 'asking';
  useEffect(() => {
    if (asking) cancel.current?.focus();
    else message.current?.focus();
  }, [asking]);

  /** Before anybody else hears the key, wherever the focus is: Escape is for this dialog alone, and Tab stays inside. */
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      return close();
    }
    if (event.key !== 'Tab' || dialog.current === null) return;
    const inside = [...dialog.current.querySelectorAll<HTMLElement>(TABBABLE)];
    const at = inside.findIndex((el) => el === document.activeElement);
    const onMessage = document.activeElement === message.current;
    const leaves = event.shiftKey ? at <= 0 : at === inside.length - 1 || (at < 0 && !onMessage);
    if (!leaves) return;
    event.preventDefault();
    inside.at(event.shiftKey ? -1 : 0)?.focus();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    document.addEventListener('keydown', listener, true);
    return () => document.removeEventListener('keydown', listener, true);
  }, []);

  const problem = asking ? now.problem : null;
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        // The "back" of a phone: the app closes the dialog, not the browser.
        event.preventDefault();
        close();
      }}
      // A browser may close it without asking (a second "back"): the tries end then too.
      onClose={close}
    >
      <h2 id={`${id}-title`} className={styles.title}>
        {t('withdraw.title')}
      </h2>
      {asking ? (
        <>
          <ul className={ui.list}>
            <li>{t('withdraw.ends')}</li>
            <li>{t('withdraw.stops')}</li>
            <li>{t('withdraw.deleted')}</li>
          </ul>
          <ErrorSummary
            message={
              problem === null
                ? null
                : problemText(
                    problem.kind === 'wait'
                      ? { why: 'wait', seconds: problem.seconds }
                      : { why: 'generic' },
                  )
            }
          />
          <div className={ui.check}>
            <input
              id={`${id}-understood`}
              type="checkbox"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
            />
            <label htmlFor={`${id}-understood`}>{t('withdraw.understood')}</label>
          </div>
          <div className={ui.actions}>
            <button
              ref={cancel}
              type="button"
              className={ui.secondary}
              onClick={() => {
                onCancel?.();
                close();
              }}
            >
              {t('withdraw.cancel')}
            </button>
            <button type="button" className={ui.button} onClick={withdraw} disabled={!understood}>
              {t('withdraw.confirm')}
            </button>
          </div>
        </>
      ) : (
        <>
          <p ref={message} role="status" tabIndex={-1} className={styles.message}>
            {now.kind === 'newCode' && onNewCode === null
              ? t('withdraw.newCodeByLink')
              : t(`withdraw.${now.kind}`)}
          </p>
          {now.kind === 'sending' ? <p className={ui.muted}>{t('withdraw.onItsWay')}</p> : null}
          {now.kind === 'unconfirmed' ? <p className={ui.muted}>{t('withdraw.ifClosed')}</p> : null}
          <div className={ui.actions}>
            {now.kind === 'newCode' && onNewCode !== null ? (
              <button type="button" className={ui.button} onClick={onNewCode}>
                {common('common.continue')}
              </button>
            ) : null}
            <button type="button" className={ui.secondary} onClick={close}>
              {common('common.close')}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}

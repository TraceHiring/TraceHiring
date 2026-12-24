// Steps that only show a message: resolving, unavailable, blocked (neutral copy, rule 9) and error.
import { useEffect, useState } from 'react';
import type { ErrorWhy, UnavailableWhy } from '../flow';
import { commonCopy } from '../i18n/common';
import { useCopy, useProblemText } from '../i18n/language';
import { lobbyCopy } from '../lobby/copy';
import { StepHeading, ui } from '../ui';
import { PracticeButton } from './PracticeButton';
import { StatusButton } from './StatusButton';

/** `restoring` (M3a W2-8): what an earlier page kept on this device is being sent first. */
export function ResolvingStep({ restoring = false }: { restoring?: boolean }) {
  const t = useCopy(lobbyCopy);
  return (
    <section aria-busy="true">
      <StepHeading>{t('resolving.title')}</StepHeading>
      <p className={ui.text} role="status">
        {t(restoring ? 'resolving.restoring' : 'resolving.body')}
      </p>
    </section>
  );
}

/** `onStatus`: a link that is over still leads to the status page and to a withdrawal (W0-27); null where it cannot. */
export function UnavailableStep({
  why,
  onStatus,
}: {
  why: UnavailableWhy;
  onStatus: (() => void) | null;
}) {
  const t = useCopy(lobbyCopy);
  return (
    <section>
      <StepHeading>{t('unavailable.title')}</StepHeading>
      <p className={ui.text}>{t(`unavailable.${why}`)}</p>
      {onStatus === null ? null : <StatusButton onStatus={onStatus} />}
    </section>
  );
}

/** Under 18 (rule 9): a neutral message, no consent, no camera. Only the practice test stays open (Q37). */
export function BlockedStep({ onPractice }: { onPractice(): void }) {
  const t = useCopy(lobbyCopy);
  return (
    <section>
      <StepHeading>{t('age.blocked.title')}</StepHeading>
      <p className={ui.text}>{t('age.blocked.body')}</p>
      <div className={ui.actions}>
        <PracticeButton onPractice={onPractice} />
      </div>
    </section>
  );
}

/**
 * An error, with "Try again" when the step can be retried. With `waitSeconds` (a 429 from the edge), the wait copy is
 * shown and "Try again" stays disabled until that wait has passed; nothing is retried on its own.
 */
export function ErrorStep({
  why,
  onRetry,
  waitSeconds,
}: {
  why: ErrorWhy;
  onRetry: (() => void) | null;
  waitSeconds?: number | undefined;
}) {
  const t = useCopy(lobbyCopy);
  const common = useCopy(commonCopy);
  const problemText = useProblemText();
  // Each refusal mounts a new ErrorStep (the step passes through `resolving`), so the initial state starts the wait.
  const [waiting, setWaiting] = useState(waitSeconds !== undefined);
  useEffect(() => {
    if (waitSeconds === undefined) return;
    const timer = setTimeout(() => setWaiting(false), waitSeconds * 1000);
    return () => clearTimeout(timer);
  }, [waitSeconds]);
  const message = (() => {
    switch (why) {
      case 'rate_limited':
        return problemText({ why: 'wait', seconds: waitSeconds });
      case 'network':
      case 'generic':
        return problemText({ why });
      default:
        return t(`error.${why}`);
    }
  })();
  return (
    <section>
      <StepHeading>{t('error.title')}</StepHeading>
      <div role="alert">
        <p className={ui.text}>{message}</p>
      </div>
      {onRetry === null ? null : (
        <div className={ui.actions}>
          <button type="button" className={ui.button} onClick={onRetry} disabled={waiting}>
            {common('common.retry')}
          </button>
        </div>
      )}
    </section>
  );
}

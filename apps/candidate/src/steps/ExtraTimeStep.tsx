// An extra-time request that the employer has not answered (specs/m3b-candidate-experience.md B-11, E15): a first version that stream
// D6 completes. Silence never approves; the automatic amount is always there to take.
import type { CandidateSchedule, ExtraTimeState } from '@trace/shared/contracts/candidate';
import { useState } from 'react';
import { useCopy, useProblemText } from '../i18n/language';
import { lobbyCopy } from '../lobby/copy';
import type { Problem } from '../refusal';
import { ManageEntry } from '../schedule/ScheduleStep';
import { istTime } from '../schedule/time';
import { ErrorSummary, StepHeading, ui } from '../ui';

interface Props {
  extraTime: ExtraTimeState;
  /** What the employer gives without being asked, 0 to 25. */
  automaticPct: number;
  /** When the link stops working (E15): before the decision is due, the request alone is no help. */
  endsAt: string | undefined;
  schedule?: CandidateSchedule | undefined;
  /** Null when the app moved on, else what to show here. */
  onStartNow(): Promise<Problem | null>;
  /** A drive invitation can move to another time while the request waits; null for any other. */
  onManage: (() => void) | null;
}

export function ExtraTimeStep({ extraTime, automaticPct, endsAt, onStartNow, onManage }: Props) {
  const t = useCopy(lobbyCopy);
  const problemText = useProblemText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const due = extraTime.decisionDueAt;
  const endsFirst = endsAt !== undefined && due !== null && Date.parse(endsAt) < Date.parse(due);
  const startNow = async () => {
    setBusy(true);
    setError(null);
    const problem = await onStartNow();
    setBusy(false);
    if (problem !== null) setError(problemText(problem));
  };
  return (
    <section>
      <StepHeading>{t('extra.title')}</StepHeading>
      <ErrorSummary message={error} />
      <p className={ui.text}>{t('extra.waiting')}</p>
      {endsFirst ? (
        <p className={ui.text}>{t('extra.linkEndsFirst', { when: istTime(endsAt) })}</p>
      ) : null}
      <div className={ui.actions}>
        <button type="button" className={ui.button} onClick={() => void startNow()} disabled={busy}>
          {automaticPct > 0
            ? t('extra.startNow', { pct: automaticPct })
            : t('extra.startNowWithout')}
        </button>
        {onManage === null ? null : <ManageEntry onManage={onManage} disabled={busy} />}
      </div>
    </section>
  );
}

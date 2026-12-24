// An extra-time request that the employer has not answered (specs/m3b-candidate-experience.md B-11, E14, E15). Silence never approves
// (F-M3b-2), so the screen says what an unanswered request brings; the automatic amount is always there to take.
import type { CandidateSchedule, ExtraTimeState } from '@trace/shared/contracts/candidate';
import { useState } from 'react';
import { useCopy, useLanguage, useProblemText } from '../i18n/language';
import { lobbyCopy } from '../lobby/copy';
import type { Problem } from '../refusal';
import { ManageEntry } from '../schedule/ScheduleStep';
import { istTime, startWindowText } from '../schedule/time';
import { ErrorSummary, StepHeading, ui } from '../ui';
import { useBusy } from './busy';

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

export function ExtraTimeStep({
  extraTime,
  automaticPct,
  endsAt,
  schedule,
  onStartNow,
  onManage,
}: Props) {
  const t = useCopy(lobbyCopy);
  const { language } = useLanguage();
  const problemText = useProblemText();
  const [busy, run] = useBusy();
  const [problem, setProblem] = useState<Problem | null>(null);
  const startWindow = schedule === undefined ? null : startWindowText(schedule, language);
  const due = extraTime.decisionDueAt;
  const endsFirst = endsAt !== undefined && due !== null && Date.parse(endsAt) < Date.parse(due);
  const startNow = () =>
    run(async () => {
      setProblem(null);
      setProblem(await onStartNow());
    });
  return (
    <section>
      <StepHeading>{t('extra.title')}</StepHeading>
      <ErrorSummary message={problem === null ? null : problemText(problem)} />
      <p className={ui.text}>{t('extra.asked', { pct: extraTime.requestedPct })}</p>
      <p className={ui.text}>{t('extra.waiting')}</p>
      {due === null ? null : (
        <p className={ui.text}>
          {automaticPct > 0
            ? t('extra.due', { when: istTime(due, language), pct: automaticPct })
            : t('extra.dueNone', { when: istTime(due, language) })}
        </p>
      )}
      {endsFirst ? (
        <p className={ui.text}>{t('extra.linkEndsFirst', { when: istTime(endsAt, language) })}</p>
      ) : null}
      {startWindow === null ? null : <p className={ui.text}>{startWindow}</p>}
      {onManage === null ? null : <p className={ui.text}>{t('extra.move')}</p>}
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

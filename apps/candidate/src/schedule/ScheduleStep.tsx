// M2 drive invitation outside its lobby (specs/m2-scheduling-invites.md §6.5, R5-23; lead decisions g, h): before the
// lobby opens (`wait_lobby`: the times, "Check again", no code is sent), or after the start window without a start
// (`window_missed`, `reschedule_offer`). The phase is the server's; this screen only prints it. "Can't make this
// time?" leads to the self-reschedule; `closed` never reaches this screen. No count and nothing about another
// candidate (rule 5).
import type { CandidateSchedule } from '@trace/shared/contracts/candidate';
import { useCopy } from '../i18n/language';
import { Invited } from '../steps/Invited';
import { PracticeButton } from '../steps/PracticeButton';
import { StatusButton } from '../steps/StatusButton';
import { StepHeading, ui } from '../ui';
import { scheduleCopy } from './copy';
import { When } from './time';

interface Props {
  schedule: CandidateSchedule;
  title: string | undefined;
  durationMinutes: number | undefined;
  /** Resolve the link again (the phase may have moved on). */
  onCheckAgain(): void;
  onManage(): void;
  /** The status page, for a candidate who may have agreed before and wants to withdraw (B-27, B-29, L9). */
  onStatus: (() => void) | null;
  /** While the candidate waits for the lobby (M3b B-2). */
  onPractice(): void;
}

/**
 * The "Can't make this time?" entry (lead decision g): shown on every phase but `closed`. Disabled while the screen
 * waits on a call (a lobby code being checked, B6-3), so that answer cannot land after the candidate moved on.
 */
export function ManageEntry({
  onManage,
  disabled = false,
}: {
  onManage(): void;
  disabled?: boolean;
}) {
  const t = useCopy(scheduleCopy);
  return (
    <button type="button" className={ui.secondary} onClick={onManage} disabled={disabled}>
      {t('manage.entry')}
    </button>
  );
}

/** The times the edge sent. After the start window (`missed`) only the slot's own time is still useful. */
function Times({ schedule, missed = false }: { schedule: CandidateSchedule; missed?: boolean }) {
  const t = useCopy(scheduleCopy);
  const rows: [string, string][] = [];
  if (schedule.mode === 'scheduled' && schedule.slotStartsAt !== undefined)
    rows.push([t('schedule.testTime'), schedule.slotStartsAt]);
  if (!missed) {
    if (schedule.lobbyOpensAt !== undefined)
      rows.push([
        schedule.mode === 'scheduled' ? t('schedule.enterFrom') : t('schedule.startFrom'),
        schedule.lobbyOpensAt,
      ]);
    if (schedule.startWindowEndsAt !== undefined)
      rows.push([t('schedule.startBy'), schedule.startWindowEndsAt]);
  }
  if (rows.length === 0) return null;
  return (
    <dl>
      {rows.map(([label, iso]) => (
        <div key={label}>
          <dt className={ui.label}>{label}</dt>
          <dd className={ui.text}>
            <When iso={iso} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ScheduleStep({
  schedule,
  title,
  durationMinutes,
  onCheckAgain,
  onManage,
  onStatus,
  onPractice,
}: Props) {
  const t = useCopy(scheduleCopy);
  if (schedule.phase === 'wait_lobby') {
    return (
      <section>
        <StepHeading>{t('schedule.waitTitle')}</StepHeading>
        <Invited title={title} durationMinutes={durationMinutes} />
        <Times schedule={schedule} />
        <p className={ui.text}>{t('schedule.wait')}</p>
        <div className={ui.actions}>
          <button type="button" className={ui.button} onClick={onCheckAgain}>
            {t('schedule.checkAgain')}
          </button>
          <PracticeButton onPractice={onPractice} />
          <ManageEntry onManage={onManage} />
        </div>
        {onStatus === null ? null : <StatusButton onStatus={onStatus} />}
      </section>
    );
  }
  const offer = schedule.phase === 'reschedule_offer';
  return (
    <section>
      <StepHeading>{t('schedule.missedTitle')}</StepHeading>
      <p className={ui.text}>{offer ? t('schedule.offer') : t('schedule.missed')}</p>
      <Times schedule={schedule} missed />
      <div className={ui.actions}>
        <ManageEntry onManage={onManage} />
      </div>
      {onStatus === null ? null : <StatusButton onStatus={onStatus} />}
    </section>
  );
}

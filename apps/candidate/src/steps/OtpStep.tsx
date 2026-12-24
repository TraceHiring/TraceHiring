// Step 2 (specs/d1-demo-slice.md §4.1): the candidate asks for a code, then enters it (CodeForm.tsx).
// M2 (specs/m2-scheduling-invites.md §6.5, R5-19; lead decision g): for a drive invitation in its lobby the screen
// also shows the test time and "Can’t make this time?"; a 409 `lobby_closed` (the lobby window moved on) resolves
// the link again so the screen for the current phase appears. The lobby code keeps D1's request body (no purpose).
import type { CandidateSchedule, OtpVerifyRes } from '@trace/shared/contracts/candidate';
import { useState } from 'react';
import type { ApiFailure, CandidateApi } from '../api';
import type { UnavailableWhy } from '../flow';
import { useCopy, useLanguage } from '../i18n/language';
import { lobbyCopy } from '../lobby/copy';
import { scheduleCopy } from '../schedule/copy';
import { ManageEntry } from '../schedule/ScheduleStep';
import { istTime } from '../schedule/time';
import { StepHeading, ui } from '../ui';
import { useBusy } from './busy';
import {
  CodeForm,
  codeProblemOf,
  isCode,
  LINK_DEAD,
  useCodeProblemText,
  type CodeProblem,
} from './CodeForm';
import { Invited } from './Invited';
import { PracticeButton } from './PracticeButton';

interface Props {
  api: CandidateApi;
  linkToken: string;
  title: string | undefined;
  durationMinutes: number | undefined;
  onVerified(login: OtpVerifyRes): void;
  onBlocked(): void;
  onUnavailable(why: UnavailableWhy): void;
  /** A withdrawal stands (M3b W0-14): this link gives no lobby code any more. */
  onWithdrawn(): void;
  /** M2: a drive invitation's schedule (phase `lobby_open`); absent for D1 rows and started ones. */
  schedule?: CandidateSchedule | undefined;
  /** M2: "Can’t make this time?"; absent when the entry is not offered. */
  onManage?: (() => void) | undefined;
  /** M3b B-2: before a code is asked for; the practice test takes this screen's place meanwhile. */
  onPractice(): void;
  /** M2: the lobby window is closed (409 `lobby_closed`): resolve the link again. */
  onLobbyClosed?: (() => void) | undefined;
}

export function OtpStep(props: Props) {
  const { api, linkToken, schedule, onManage } = props;
  const t = useCopy(lobbyCopy);
  const times = useCopy(scheduleCopy);
  const { language } = useLanguage();
  const problemText = useCodeProblemText();
  const [sent, setSent] = useState<number | null>(null);
  const [busy, run] = useBusy();
  const [problem, setProblem] = useState<CodeProblem | null>(null);

  /** Common refusals of both calls: another screen, or what to show here. */
  const refused = (f: ApiFailure) => {
    const dead = LINK_DEAD[f.code];
    if (dead !== undefined) return props.onUnavailable(dead);
    if (f.code === 'not_eligible') return props.onBlocked();
    if (f.code === 'withdrawn') return props.onWithdrawn();
    if (f.code === 'lobby_closed' && props.onLobbyClosed !== undefined)
      return props.onLobbyClosed();
    setProblem(codeProblemOf(f));
  };

  const send = () =>
    run(async () => {
      setProblem(null);
      const res = await api.otpRequest(linkToken);
      if (res.ok) setSent(res.value.expiresInSeconds);
      else refused(res);
    });

  const verify = (code: string) =>
    run(async () => {
      if (!isCode(code)) return setProblem({ why: 'digits' });
      setProblem(null);
      if (sessionStorage.getItem('been') !== null) void navigator.mediaDevices.enumerateDevices();
      sessionStorage.setItem('been', '1');
      const res = await api.otpVerify(linkToken, code);
      if (!res.ok) return refused(res);
      // The lobby code mints a lobby token (R5-19); a portal answer here fits nothing this step expects.
      if ('portalToken' in res.value) return setProblem({ why: 'generic' });
      props.onVerified(res.value);
    });

  return (
    <section>
      <StepHeading>{t('otp.title')}</StepHeading>
      <Invited title={props.title} durationMinutes={props.durationMinutes} />
      {schedule?.slotStartsAt === undefined ? null : (
        <p className={ui.text}>
          {times('schedule.otpWhen', { when: istTime(schedule.slotStartsAt, language) })}
        </p>
      )}
      <CodeForm
        sent={sent}
        busy={busy}
        error={problem === null ? null : problemText(problem)}
        codeWrong={problem?.why === 'wrong' || problem?.why === 'digits'}
        onSend={() => void send()}
        onVerify={(code) => void verify(code)}
        before={<PracticeButton onPractice={props.onPractice} disabled={busy} />}
        actions={
          onManage === undefined ? null : <ManageEntry onManage={onManage} disabled={busy} />
        }
      >
        <p className={ui.text}>{t('otp.explain')}</p>
      </CodeForm>
    </section>
  );
}

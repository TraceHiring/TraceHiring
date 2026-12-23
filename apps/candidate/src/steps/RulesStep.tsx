// The rules (specs/d1-demo-slice.md §4.1, specs/m3b-candidate-experience.md §3.3). `declare`: they come with the declaration, which
// is sent once; stream D6 adds the accommodations and the extra time. Else "Start test" stands here, for a test that is
// already running or a candidate without a photo step. App.tsx sends both and chooses the next screen.
// M2 (specs/m2-scheduling-invites.md §6.5, R5-63): a drive invitation's first start is accepted only inside its start time,
// which this step shows; outside it the candidate stays here (the lobby token lasts to the end of the window).
import type {
  AccommodationsReq,
  CandidateSchedule,
  LobbyContext,
} from '@trace/shared/contracts/candidate';
import { useId, useState } from 'react';
import { COPY } from '../copy';
import { commonCopy } from '../i18n/common';
import { useCopy, useProblemText } from '../i18n/language';
import { ExtraTimeNote } from '../lobby/ExtraTimeNote';
import type { Problem } from '../refusal';
import { startWindowText } from '../schedule/time';
import { ErrorSummary, StepHeading, ui } from '../ui';

interface Props {
  declare: boolean;
  /** What the last login said (B-43): the employer's automatic maximum, and what came of a request. */
  lobby: LobbyContext | null;
  /** M2: a drive invitation's schedule (absent for D1 rows). */
  schedule?: CandidateSchedule | undefined;
  /** Both answer null when the app moved on, else what to show here. */
  onDeclare(body: AccommodationsReq): Promise<Problem | null>;
  onStart(): Promise<Problem | null>;
}

export function RulesStep({ declare, lobby, schedule, onDeclare, onStart }: Props) {
  const checkId = useId();
  const common = useCopy(commonCopy);
  const problemText = useProblemText();
  /** One declaration per page visit: sent again after a lost answer, it changes nothing (B-10). */
  const [declarationId] = useState(() => crypto.randomUUID());
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startWindow = schedule === undefined ? null : startWindowText(schedule);

  const go = async () => {
    if (!ack) {
      setError(COPY.rules.mustAck);
      return;
    }
    setBusy(true);
    setError(null);
    const problem = await (declare
      ? onDeclare({ declarationId, kinds: [], extraTime: null })
      : onStart());
    setBusy(false);
    if (problem !== null) setError(problemText(problem));
  };

  return (
    <section>
      <StepHeading>{COPY.rules.title}</StepHeading>
      <p className={ui.text}>{COPY.rules.intro}</p>
      {startWindow === null ? null : <p className={ui.text}>{startWindow}</p>}
      {declare ? null : <ExtraTimeNote lobby={lobby} />}
      <ErrorSummary message={error} />
      <ul className={ui.list}>
        {COPY.rules.items.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ul>
      <div className={ui.check}>
        <input
          id={checkId}
          type="checkbox"
          checked={ack}
          onChange={(e) => setAck(e.target.checked)}
        />
        <label htmlFor={checkId}>{COPY.rules.ackLabel}</label>
      </div>
      <div className={ui.actions}>
        <button type="button" className={ui.button} onClick={() => void go()} disabled={busy}>
          {declare ? common('common.continue') : COPY.rules.start}
        </button>
      </div>
    </section>
  );
}

// Step 3 (rule 9, RT-8; specs/m3b-candidate-experience.md §4.1, F-M3b-11): 18 or older, or not. A "No" is confirmed once, on a screen
// that holds the question and the two answers and nothing else; until then nothing about it is sent, stored or logged. A "No"
// after an unconfirmed one is final. Under 18 is blocked whatever the network does: the answer is sent (the edge stores only the
// boolean and answers 403 `not_eligible`), and the app shows the neutral blocked screen with no consent and no camera.
import { useState } from 'react';
import type { ApiFailure, CandidateApi } from '../api';
import { useCopy, useProblemText } from '../i18n/language';
import { lobbyCopy } from '../lobby/copy';
import type { Problem } from '../refusal';
import { ErrorSummary, StepHeading, ui } from '../ui';
import { useBusy } from './busy';

interface Props {
  api: CandidateApi;
  lobbyToken: string;
  onAdult(): void;
  onBlocked(): void;
  refuse(failure: ApiFailure): Problem | null;
}

export function AgeStep({ api, lobbyToken, onAdult, onBlocked, refuse }: Props) {
  const t = useCopy(lobbyCopy);
  const problemText = useProblemText();
  const [busy, run] = useBusy();
  /** `confirming`: after a first "No". `asked`: it was not confirmed, and nobody is asked a second time. */
  const [no, setNo] = useState<'confirming' | 'asked' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  const answer = (adult: boolean) =>
    run(async () => {
      setProblem(null);
      const res = await api.age(lobbyToken, adult);
      if (!adult) return onBlocked();
      if (res.ok) return onAdult();
      setProblem(refuse(res));
    });
  const sayNo = () => {
    if (no === 'asked') return void answer(false);
    setProblem(null);
    setNo('confirming');
  };

  /** Of equal weight, in the same order on both screens. */
  const answers = (onYes: () => void, onNo: () => void) => (
    <div className={ui.actions}>
      <button type="button" className={ui.secondary} onClick={onYes} disabled={busy}>
        {t('age.yes')}
      </button>
      <button type="button" className={ui.secondary} onClick={onNo} disabled={busy}>
        {t('age.no')}
      </button>
    </div>
  );

  if (no === 'confirming')
    return (
      <section key="confirm">
        <StepHeading>{t('age.confirm.question')}</StepHeading>
        {answers(
          () => void answer(false),
          () => setNo('asked'),
        )}
      </section>
    );
  return (
    <section key="question">
      <StepHeading>{t('age.title')}</StepHeading>
      <ErrorSummary message={problem === null ? null : problemText(problem)} />
      <p className={ui.text}>{t('age.question')}</p>
      {answers(() => void answer(true), sayNo)}
    </section>
  );
}

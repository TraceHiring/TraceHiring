// Step 4 (specs/d1-demo-slice.md §4.1, Q36): the notice exactly as the server rendered it (its text is hashed
// there), then the candidate agrees. The camera may not be asked for until this call answered success; the photo step
// (and its camera module) is loaded only after it.
import type { NoticeRes } from '@trace/shared/contracts/candidate';
import { useEffect, useEffectEvent, useId, useState } from 'react';
import type { ApiFailure, CandidateApi } from '../api';
import { COPY } from '../copy';
import { useCopy, useLanguage, useProblemText } from '../i18n/language';
import { lobbyCopy } from '../lobby/copy';
import type { Problem } from '../refusal';
import { ErrorSummary, StepHeading, ui } from '../ui';

interface Props {
  api: CandidateApi;
  lobbyToken: string;
  /** With the server's answer: the only thing that can open the camera later (M3b B-22). */
  onConsented(answer: { ok: true }): void;
  refuse(failure: ApiFailure): Problem | null;
}

export function ConsentStep({ api, lobbyToken, onConsented, refuse }: Props) {
  const problemText = useProblemText();
  const { language } = useLanguage();
  const checkId = useId();
  const [notice, setNotice] = useState<NoticeRes | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The text is another one than the candidate agreed to a moment ago. */
  const [changed, setChanged] = useState(false);
  const t = useCopy(lobbyCopy);
  const refused = useEffectEvent((failure: ApiFailure) => {
    const problem = refuse(failure);
    if (problem !== null) setError(problemText(problem));
  });

  useEffect(() => {
    let live = true;
    void api.notice(lobbyToken, language).then((res) => {
      if (!live) return;
      if (res.ok) {
        setNotice(res.value);
        setAgreed(false); // agreed to another text
        setError(null);
      } else refused(res);
    });
    return () => {
      live = false;
    };
  }, [api, lobbyToken, language, attempt]);

  const agree = async () => {
    if (notice === null) return;
    if (!agreed) {
      setError(COPY.consent.mustAgree);
      return;
    }
    setBusy(true);
    setChanged(false);
    setError(null);
    const res = await api.consent(lobbyToken, {
      language: notice.language,
      noticeVersionId: notice.noticeVersionId,
      renderedSha256: notice.renderedSha256,
      accepted: true,
    });
    setBusy(false);
    if (res.ok) return onConsented(res);
    const problem = refuse(res);
    if (problem === null) return;
    // The employer changed its details, or another page agreed to another text: read it again (RE-SPEC-7).
    if (problem.why === 'changed') {
      setChanged(true);
      return setAttempt((n) => n + 1);
    }
    setError(problemText(problem));
  };

  return (
    <section>
      <StepHeading>{COPY.consent.title}</StepHeading>
      <p className={ui.text}>{COPY.consent.intro}</p>
      <ErrorSummary message={error ?? (changed ? t('consent.changed') : null)} />
      {notice === null ? (
        <>
          <p className={ui.text}>{COPY.loading}</p>
          {error === null ? null : (
            <div className={ui.actions}>
              <button type="button" className={ui.button} onClick={() => setAttempt((n) => n + 1)}>
                {COPY.error.retry}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className={ui.notice} data-testid="notice-text" lang={notice.language}>
            {notice.bodyText}
          </div>
          <div className={ui.check}>
            <input
              id={checkId}
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
            />
            <label htmlFor={checkId}>{COPY.consent.agreeLabel}</label>
          </div>
          <div className={ui.actions}>
            <button
              type="button"
              className={ui.button}
              onClick={() => void agree()}
              disabled={busy}
            >
              {COPY.consent.agree}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

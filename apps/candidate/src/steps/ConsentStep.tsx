// Step 4 (specs/d1-demo-slice.md §4.1, Q36; specs/m3b-candidate-experience.md §4.2, B-3): the notice exactly as the server rendered it
// (its text is hashed there), in cards, then the candidate agrees with one box. What goes back is the server's own hash and the
// language of that text. The camera may not be asked for until this call answered success; the photo step (and its camera module)
// is loaded only after it.
import type { NoticeRes } from '@trace/shared/contracts/candidate';
import { useEffect, useEffectEvent, useId, useState } from 'react';
import type { ApiFailure, CandidateApi } from '../api';
import { commonCopy } from '../i18n/common';
import { useCopy, useLanguage, useProblemText } from '../i18n/language';
import { lobbyCopy } from '../lobby/copy';
import { NoticeCards, partsOf } from '../lobby/NoticeCards';
import type { Problem } from '../refusal';
import { ErrorSummary, StepHeading, ui } from '../ui';
import { useBusy } from './busy';

interface Props {
  api: CandidateApi;
  lobbyToken: string;
  /** With the server's answer: the only thing that can open the camera later (M3b B-22). */
  onConsented(answer: { ok: true }): void;
  refuse(failure: ApiFailure): Problem | null;
}

export function ConsentStep({ api, lobbyToken, onConsented, refuse }: Props) {
  const t = useCopy(lobbyCopy);
  const common = useCopy(commonCopy);
  const problemText = useProblemText();
  const { language } = useLanguage();
  const checkId = useId();
  const errorId = useId();
  const [notice, setNotice] = useState<NoticeRes | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [agreed, setAgreed] = useState(false);
  const [busy, run] = useBusy();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [notTicked, setNotTicked] = useState(false);
  /** The text is another one than the candidate agreed to a moment ago. */
  const [changed, setChanged] = useState(false);
  const refused = useEffectEvent((failure: ApiFailure) => setProblem(refuse(failure)));

  useEffect(() => {
    let live = true;
    void api.notice(lobbyToken, language).then((res) => {
      if (!live) return;
      if (res.ok) setNotice(res.value);
      else refused(res);
    });
    return () => {
      live = false;
      // Another language, or a text that changed: nobody can agree to this one any more, nor has agreed to the next.
      setNotice(null);
      setAgreed(false);
      setNotTicked(false);
      setProblem(null);
    };
  }, [api, lobbyToken, language, attempt]);

  const agree = (shown: NoticeRes) =>
    run(async () => {
      if (!agreed) return setNotTicked(true);
      setChanged(false);
      setProblem(null);
      const res = await api.consent(lobbyToken, {
        language: shown.language,
        noticeVersionId: shown.noticeVersionId,
        renderedSha256: shown.renderedSha256,
        accepted: true,
      });
      if (res.ok) return onConsented(res);
      const found = refuse(res);
      // The employer changed its details, or another page agreed to another text: read it again (RE-SPEC-7).
      if (found?.why === 'changed') {
        setChanged(true);
        return setAttempt((n) => n + 1);
      }
      setProblem(found);
    });

  const error = (() => {
    if (notTicked) return t('consent.mustAgree');
    return problem === null ? null : problemText(problem);
  })();
  // Beside the button that was pressed: the notice above it is long.
  const errorHere = (
    <div id={errorId}>
      <ErrorSummary message={error} />
    </div>
  );
  const parts = notice === null ? null : partsOf(notice.bodyText);
  return (
    <section>
      {/* Read again, the text and its buttons go for a moment: the focus starts again at the top. */}
      <StepHeading key={attempt}>{t('consent.title')}</StepHeading>
      <p className={ui.text}>{t('consent.intro')}</p>
      {/* This one is above the notice, which is to be read again. */}
      <ErrorSummary message={changed && error === null ? t('consent.changed') : null} />
      {notice === null ? (
        problem === null ? (
          <p className={ui.text}>{common('common.loading')}</p>
        ) : (
          <>
            {errorHere}
            <div className={ui.actions}>
              <button type="button" className={ui.button} onClick={() => setAttempt((n) => n + 1)}>
                {common('common.retry')}
              </button>
            </div>
          </>
        )
      ) : (
        <>
          <div
            className={parts === null ? ui.notice : undefined}
            data-testid="notice-text"
            lang={notice.language}
          >
            {parts === null ? (
              notice.bodyText
            ) : (
              <NoticeCards text={notice.bodyText} parts={parts} heading={t('consent.title')} />
            )}
          </div>
          <div className={ui.check}>
            <input
              id={checkId}
              type="checkbox"
              checked={agreed}
              onChange={(e) => {
                setAgreed(e.target.checked);
                setNotTicked(false);
              }}
              aria-invalid={notTicked}
              aria-describedby={notTicked ? errorId : undefined}
            />
            <label htmlFor={checkId}>{t('consent.agreeLabel')}</label>
          </div>
          {errorHere}
          <div className={ui.actions}>
            <button
              type="button"
              className={ui.button}
              onClick={() => void agree(notice)}
              disabled={busy}
            >
              {t('consent.agree')}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

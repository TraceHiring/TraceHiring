// The facts of the status page (specs/m3b-candidate-experience.md B-29, §4.5), each with a plain sentence. A withdrawal comes before
// everything else, whatever `progress` says (W2-15), and no report is promised beside one (W2-6). Never a score, a band, a flag,
// a reviewer or an outcome (rules 1, 2, 5).
import type { PortalStatusRes } from '@trace/shared/contracts/candidate';
import type { ReactNode } from 'react';
import { commonCopy } from '../i18n/common';
import { useCopy, useDurations, useLanguage } from '../i18n/language';
import { istClock, istDate, istTime } from '../schedule/time';
import { ui } from '../ui';
import { statusCopy } from './copy';

type VoiceAnswer = NonNullable<PortalStatusRes['media']>['voiceAnswers'][number];

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt className={ui.label}>{name}</dt>
      <dd className={ui.text}>{children}</dd>
    </div>
  );
}

interface Props {
  status: PortalStatusRes;
  /** False while this device still sends spoken answers, or could not send all. */
  allArrived: boolean;
}

export function StatusFacts({ status, allArrived }: Props) {
  const t = useCopy(statusCopy);
  const common = useCopy(commonCopy);
  const { language } = useLanguage();
  const { minutes, seconds } = useDurations();
  const { withdrawal, extraTime, submittedAt, receiptRef, media, consentLanguage } = status;

  const length = (ms: number): string => {
    const all = Math.round(ms / 1000);
    const [m, s] = [Math.floor(all / 60), all % 60];
    return [m > 0 ? minutes(m) : '', s > 0 || m === 0 ? seconds(s) : ''].filter(Boolean).join(' ');
  };
  const answerLine = ({ number, attempt, durationMs, complete }: VoiceAnswer): string =>
    t(complete ? 'status.voice.complete' : 'status.voice.part', {
      answer: t(attempt === 1 ? 'status.voice.first' : 'status.voice.again', { number }),
      time: length(durationMs),
    });
  const extraLine = (): string | null => {
    if (extraTime === null) return null;
    if (extraTime.grantedPct === null)
      return withdrawal === null
        ? t('status.extra.pending', { pct: extraTime.requestedPct })
        : null;
    return extraTime.grantedPct > 0
      ? t('status.extra.added', { pct: extraTime.grantedPct })
      : t('status.extra.none');
  };
  const extra = extraLine();
  return (
    <dl>
      <Fact name={t('status.fact.test')}>{status.title}</Fact>
      <Fact name={t('status.fact.state')}>
        {t(
          withdrawal !== null
            ? 'status.progress.withdrawn'
            : status.progress === 'submitted' && !allArrived
              ? 'status.progress.submittedSoFar'
              : `status.progress.${status.progress}`,
        )}
      </Fact>
      {withdrawal === null ? null : (
        <Fact name={t('status.fact.withdrawal')}>
          {t('status.withdrawal.at', { when: istTime(withdrawal.requestedAt, language) })}{' '}
          {t(`status.withdrawal.${withdrawal.status}`)}
        </Fact>
      )}
      {submittedAt === null ? null : (
        <Fact name={t('status.fact.submitted')}>
          {t('receipt.saved', {
            time: istClock(submittedAt, language),
            date: istDate(submittedAt, language),
          })}
        </Fact>
      )}
      {receiptRef === null ? null : <Fact name={t('receipt.reference')}>{`TR-${receiptRef}`}</Fact>}
      {status.reportDueAt === null || withdrawal !== null ? null : (
        <Fact name={t('status.fact.report')}>
          {t('status.report', { date: istDate(status.reportDueAt, language) })}
        </Fact>
      )}
      {extra === null ? null : <Fact name={t('status.fact.extra')}>{extra}</Fact>}
      <Fact name={t('status.fact.language')}>
        <span lang={consentLanguage}>{common(`common.language.${consentLanguage}`)}</span>
      </Fact>
      <Fact name={t('status.fact.stored')}>
        {media === null ? (
          t(status.progress === 'on_hold' ? 'status.stored.onHold' : 'status.stored.later')
        ) : (
          <ul className={ui.list}>
            <li>{t(media.startPhoto ? 'status.photo.yes' : 'status.photo.no')}</li>
            {media.voiceAnswers.length === 0 ? <li>{t('status.voice.no')}</li> : null}
            {media.voiceAnswers.map((answer) => (
              <li key={`${answer.number}-${answer.attempt}`}>{answerLine(answer)}</li>
            ))}
          </ul>
        )}
      </Fact>
    </dl>
  );
}

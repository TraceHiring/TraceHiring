// Step 8 (D1-11, rule 5; specs/m3b-candidate-experience.md §4.5, B-28): the receipt only, `TR-XXXXXXXX` and the time in India it was
// saved, and what of the spoken answers still has to leave this device. Never a score or a band.
import type { Receipt } from '@trace/shared/contracts/candidate';
import { useCopy, useLanguage } from '../i18n/language';
import { istClock, istDate } from '../schedule/time';
import { statusCopy } from '../status/copy';
import { StepHeading, ui } from '../ui';
import type { VoiceUpload } from '../voice/types';
import { StatusButton } from './StatusButton';
import { allArrived, UploadLine } from './UploadLine';

interface Props {
  receipt: Receipt;
  /** M3a W2-16: this device held changes that could not be delivered. */
  unsaved?: boolean | undefined;
  /** M3b B-28: what of the spoken answers still has to leave this device. */
  upload: VoiceUpload;
  onStatus: (() => void) | null;
}

export function SubmittedStep({ receipt, unsaved = false, upload, onStatus }: Props) {
  const t = useCopy(statusCopy);
  const { language } = useLanguage();
  const at = receipt.submittedAt;
  return (
    <section>
      <StepHeading>{t('receipt.title')}</StepHeading>
      <p className={ui.text}>{t(allArrived(upload) ? 'receipt.body' : 'receipt.bodyTest')}</p>
      {unsaved ? <p className={ui.text}>{t('receipt.unsaved')}</p> : null}
      <p className={ui.text}>
        {t('receipt.saved', { time: istClock(at, language), date: istDate(at, language) })}
      </p>
      <dl>
        <dt className={ui.label}>{t('receipt.reference')}</dt>
        <dd className={ui.receipt} data-testid="receipt-ref">
          {`TR-${receipt.receiptRef}`}
        </dd>
      </dl>
      <UploadLine upload={upload} />
      <p className={ui.muted}>{t('receipt.keep')}</p>
      <p className={ui.text}>{t('receipt.sameLink')}</p>
      {onStatus === null ? null : <StatusButton onStatus={onStatus} />}
    </section>
  );
}

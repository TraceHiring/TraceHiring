// Step 8 (D1-11, rule 5): the receipt only, `TR-XXXXXXXX` and the time it was submitted. Never a score or a band.
import type { Receipt } from '@trace/shared/contracts/candidate';
import { COPY, receiptLabel } from '../copy';
import { useCopy } from '../i18n/language';
import { statusCopy } from '../status/copy';
import { Status, StepHeading, ui } from '../ui';
import type { VoiceUpload } from '../voice/types';
import { StatusButton } from './StatusButton';

const formatTime = (iso: string): string => {
  try {
    return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso),
    );
  } catch {
    return iso;
  }
};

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
  return (
    <section>
      <StepHeading>{COPY.submitted.title}</StepHeading>
      <p className={ui.text}>{COPY.submitted.body}</p>
      {unsaved ? <p className={ui.text}>{COPY.unsaved}</p> : null}
      <dl>
        <dt className={ui.label}>{COPY.submitted.receiptLabel}</dt>
        <dd className={ui.receipt} data-testid="receipt-ref">
          {receiptLabel(receipt.receiptRef)}
        </dd>
        <dt className={ui.label}>{COPY.submitted.submittedAtLabel}</dt>
        <dd className={ui.text}>
          <time dateTime={receipt.submittedAt}>{formatTime(receipt.submittedAt)}</time>
        </dd>
      </dl>
      <Status message={upload.kind === 'none' ? '' : t(`status.upload.${upload.kind}`)} />
      <p className={ui.muted}>{COPY.submitted.keep}</p>
      {onStatus === null ? null : <StatusButton onStatus={onStatus} />}
    </section>
  );
}

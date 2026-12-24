// The session waits for the recruiter (specs/m3a-session-authority.md A-4, §7): what happened, that the answers are
// kept, what of the spoken answers still has to leave this device (M3B-REV-2), and what comes next. No score, outcome or judgement (rules 1, 2). The status page is the only way on (M3b B-29).
import { useCopy } from '../i18n/language';
import { statusCopy } from '../status/copy';
import { StepHeading, ui } from '../ui';
import type { VoiceUpload } from '../voice/types';
import { StatusButton } from './StatusButton';
import { UploadLine } from './UploadLine';

/** `unsaved`: this device held changes that could not be delivered. */
export function SuspendedStep({
  unsaved = false,
  upload,
  onStatus,
}: {
  unsaved?: boolean | undefined;
  upload: VoiceUpload;
  onStatus: (() => void) | null;
}) {
  const t = useCopy(statusCopy);
  return (
    <section>
      <StepHeading>{t('hold.title')}</StepHeading>
      <p className={ui.text}>{t('hold.body')}</p>
      {unsaved ? <p className={ui.text}>{t('receipt.unsaved')}</p> : null}
      <UploadLine upload={upload} />
      {onStatus === null ? null : <StatusButton onStatus={onStatus} />}
    </section>
  );
}

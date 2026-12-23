// The candidate withdrew (specs/m3b-candidate-experience.md B-27, §3.6): that it is recorded, and nothing about an outcome (rule 2).
import { useCopy } from '../i18n/language';
import { statusCopy } from '../status/copy';
import { StepHeading, ui } from '../ui';
import { StatusButton } from './StatusButton';

/** `pending`: recorded at the edge, and completed shortly. Never "it did not work". */
export function WithdrawnStep({
  pending,
  onStatus,
}: {
  pending: boolean;
  onStatus: (() => void) | null;
}) {
  const t = useCopy(statusCopy);
  return (
    <section>
      <StepHeading>{t('status.withdrawn.title')}</StepHeading>
      <p className={ui.text}>{t(pending ? 'status.withdrawn.pending' : 'status.withdrawn.body')}</p>
      {onStatus === null ? null : <StatusButton onStatus={onStatus} withdrawn />}
    </section>
  );
}

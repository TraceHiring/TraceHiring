// The status page (specs/m3b-candidate-experience.md B-29, §4.5): a stub that stream D6 replaces. The code of purpose `status`, the
// facts and the withdrawal come with it; the props are fixed.
import type { SupportContact } from '@trace/shared/contracts/candidate';
import type { TraceApi } from '../api';
import { commonCopy } from '../i18n/common';
import { useCopy } from '../i18n/language';
import { StepHeading, ui } from '../ui';
import { statusCopy } from './copy';

export interface StatusPageProps {
  api: TraceApi;
  /** For the code of purpose `status`. The portal token it gives stays in this screen. */
  linkToken: string;
  /** The candidate came to withdraw. */
  withdraw: boolean;
  /** Back to the receipt or the screen before; null when the link led here. */
  onBack: (() => void) | null;
  /** Under 18 (rule 9): the blocked screen, no status. */
  onBlocked(): void;
  /** The employer's contact from the status answer, for the help panel. */
  onSupport(support: SupportContact): void;
}

export default function StatusPage({ onBack }: StatusPageProps) {
  const t = useCopy(statusCopy);
  const common = useCopy(commonCopy);
  return (
    <section>
      <StepHeading>{t('status.title')}</StepHeading>
      <p className={ui.text}>{t('status.over')}</p>
      {onBack === null ? null : (
        <div className={ui.actions}>
          <button type="button" className={ui.secondary} onClick={onBack}>
            {common('common.back')}
          </button>
        </div>
      )}
    </section>
  );
}

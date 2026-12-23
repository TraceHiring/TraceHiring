// The status page (specs/m3b-candidate-experience.md B-29, §4.5): a stub that stream D6 replaces. The code of purpose `status`, the
// facts and the withdrawal come with it; the props are fixed.
import type { SupportContact, WithdrawRes } from '@trace/shared/contracts/candidate';
import type { ApiResult, TraceApi } from '../api';
import { commonCopy } from '../i18n/common';
import { useCopy } from '../i18n/language';
import { StepHeading, ui } from '../ui';
import { statusCopy } from './copy';

export interface StatusPageProps {
  /** Only what this page asks: it cannot start a test or withdraw with another token. */
  api: Pick<TraceApi, 'otpRequest' | 'otpVerify' | 'portalStatus' | 'portalWithdraw'>;
  /** For the code of purpose `status`. The portal token it gives stays in this screen. */
  linkToken: string;
  /** The candidate came to withdraw. */
  withdraw: boolean;
  /** Back to the receipt or the screen before; null when the link led here. */
  onBack: (() => void) | null;
  /** Under 18 (rule 9): the blocked screen, no status. */
  onBlocked(): void;
  /**
   * After the login, and with null when nothing can be withdrawn here (it was before, or the login is over): how the app's dialog
   * sends the request. The portal token stays inside this function.
   */
  onWithdrawal(send: (() => Promise<ApiResult<WithdrawRes>>) | null): void;
  /** Opens the app's withdrawal dialog; `withdraw` asks for it as soon as the login allows it. */
  onWithdraw(): void;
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

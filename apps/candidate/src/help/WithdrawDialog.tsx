// The withdrawal (specs/m3b-candidate-experience.md B-27): a stub that stream D6 replaces with the dialog. The props are fixed. It
// sends nothing: the only caller of `send` will be the dialog's own "Withdraw" button and, while the dialog stays open, its
// repeated tries.
import { commonCopy } from '../i18n/common';
import { useCopy } from '../i18n/language';
import { ui } from '../ui';
import type { WithdrawOutcome } from '../withdraw';

export interface WithdrawDialogProps {
  /** One request. Never rejects. After `done` the app has already left this step. */
  send(): Promise<WithdrawOutcome>;
  /** Cancel: nothing was changed, unless a request is already kept. */
  onClose(): void;
  /** After `newCode`: the status page, which asks for one. Null: this page has no link, and the words send to it. */
  onNewCode: (() => void) | null;
}

export default function WithdrawDialog({ onClose }: WithdrawDialogProps) {
  const t = useCopy(commonCopy);
  return (
    <div role="dialog" aria-modal="true" aria-label={t('common.help')}>
      <button type="button" className={ui.secondary} onClick={onClose}>
        {t('common.close')}
      </button>
    </div>
  );
}

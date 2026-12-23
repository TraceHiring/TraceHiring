// The way to the status page (specs/m3b-candidate-experience.md B-29, W0-27): on the last screens of a test and on a link that is
// over, where nothing says whether the candidate had agreed to anything. The page behind it words a refusal.
import { useCopy } from '../i18n/language';
import { statusCopy } from '../status/copy';
import { ui } from '../ui';

/** `withdrawn`: there is nothing left to withdraw. */
export function StatusButton({
  onStatus,
  withdrawn = false,
}: {
  onStatus(): void;
  withdrawn?: boolean;
}) {
  const t = useCopy(statusCopy);
  return (
    <div className={ui.actions}>
      <button type="button" className={ui.secondary} onClick={onStatus}>
        {t(withdrawn ? 'status.check' : 'status.entry')}
      </button>
    </div>
  );
}

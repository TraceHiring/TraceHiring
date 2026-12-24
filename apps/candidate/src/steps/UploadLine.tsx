// What of the spoken answers still has to leave this device (specs/m3b-candidate-experience.md B-20, B-28; M3B-REV-2): on every screen
// after the test, because the page has to stay open for it whichever one is shown. While something is on its way, the browser
// asks before the page goes.
import { useCopy } from '../i18n/language';
import { useLeaveWarning } from '../leave-guard';
import { statusCopy } from '../status/copy';
import { Status, ui } from '../ui';
import type { VoiceUpload } from '../voice/types';

/** Nothing of the spoken answers is still on this device, and nothing is missing. */
export const allArrived = ({ kind }: VoiceUpload): boolean => kind === 'none' || kind === 'done';

export function UploadLine({ upload }: { upload: VoiceUpload }) {
  const t = useCopy(statusCopy);
  useLeaveWarning(upload.kind === 'sending');
  return (
    <>
      <Status message={upload.kind === 'none' ? '' : t(`status.upload.${upload.kind}`)} />
      {upload.kind === 'sending' ? (
        <p className={ui.muted}>
          {t('status.upload.progress', { sent: upload.sent, total: upload.total })}
        </p>
      ) : null}
    </>
  );
}

// The practice test (specs/m3b-candidate-experience.md B-2, §4.3): a stub that stream D7 replaces. It names no api, store or
// uploader and calls no `fetch` but for its own static file (candidate-guards.test.ts), and it is given no consent proof:
// no camera and no microphone opens here (Q36).
import { commonCopy } from '../i18n/common';
import { useCopy } from '../i18n/language';
import { StepHeading, ui } from '../ui';
import { practiceCopy } from './copy';

export interface PracticeProps {
  /** Back to the screen it was opened from. */
  onLeave(): void;
}

export default function Practice({ onLeave }: PracticeProps) {
  const t = useCopy(practiceCopy);
  const common = useCopy(commonCopy);
  return (
    <section>
      <StepHeading>{t('practice.title')}</StepHeading>
      <p className={ui.text}>{t('practice.banner')}</p>
      <div className={ui.actions}>
        <button type="button" className={ui.button} onClick={onLeave}>
          {common('common.back')}
        </button>
      </div>
    </section>
  );
}

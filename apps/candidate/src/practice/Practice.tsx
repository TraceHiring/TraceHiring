// The practice test (specs/m3b-candidate-experience.md B-2, §4.3): a stub that stream D7 replaces. It names no api, store or
// uploader and calls no `fetch` (candidate-guards.test.ts): the app hands it the one static file. It is given no consent
// proof and reaches no device code: no camera and no microphone opens here (Q36). A shared component that records must
// therefore get its recorder as a prop.
import { commonCopy } from '../i18n/common';
import { useCopy } from '../i18n/language';
import { StepHeading, ui } from '../ui';
import { practiceCopy } from './copy';

export interface PracticeProps {
  /** The app's own static file `/practice/practice-v1.json`, unchecked; null when it could not be read. */
  load(): Promise<unknown>;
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

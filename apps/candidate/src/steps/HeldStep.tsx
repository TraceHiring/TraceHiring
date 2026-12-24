// In place of a step that uses the camera or the microphone, while a withdrawal is asked for and nobody has confirmed it
// (specs/m3b-candidate-experience.md FIX-3): the step itself is gone, and with it everything it had open.
import { useCopy } from '../i18n/language';
import { StepHeading, ui } from '../ui';
import { voiceCopy } from '../voice/copy';

/** `onGoOn`: the candidate takes the withdrawal back. Null while its answer is awaited. */
export function HeldStep({ onGoOn }: { onGoOn: (() => void) | null }) {
  const t = useCopy(voiceCopy);
  return (
    <section>
      <StepHeading>{t('voice.held.title')}</StepHeading>
      <p className={ui.text}>{t('voice.prep.held')}</p>
      {onGoOn === null ? null : (
        <div className={ui.actions}>
          <button type="button" className={ui.secondary} onClick={onGoOn}>
            {t('voice.prep.goOn')}
          </button>
        </div>
      )}
    </section>
  );
}

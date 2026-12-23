// The way to the practice test (specs/m3b-candidate-experience.md B-2, §4.3): for whoever holds the link, before any code and also
// under 18 (Q37). Off while the screen waits for an answer: the practice test takes the screen's place, and the answer would be lost.
import { useCopy } from '../i18n/language';
import { lobbyCopy } from '../lobby/copy';
import { ui } from '../ui';

export function PracticeButton({
  onPractice,
  disabled = false,
}: {
  onPractice(): void;
  disabled?: boolean;
}) {
  const t = useCopy(lobbyCopy);
  return (
    <button type="button" className={ui.secondary} onClick={onPractice} disabled={disabled}>
      {t('practice.entry')}
    </button>
  );
}

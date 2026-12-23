// The way to the practice test (specs/m3b-candidate-experience.md B-2, §4.3): for whoever holds the link, before any code and also
// under 18 (Q37).
import { useCopy } from '../i18n/language';
import { lobbyCopy } from '../lobby/copy';
import { ui } from '../ui';

export function PracticeButton({ onPractice }: { onPractice(): void }) {
  const t = useCopy(lobbyCopy);
  return (
    <button type="button" className={ui.secondary} onClick={onPractice}>
      {t('practice.entry')}
    </button>
  );
}

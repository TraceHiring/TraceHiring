// The current section's header on a v2 test screen (R5-9, R5-24, R5-59 e, R5-66 c, g): its name, its rules (order, paste, drop) and
// "Finish this section" with a confirm that says finishing is final. Neutral copy only: a closed section is never worded as
// suspicion. Its time stands with the time of the test, where it stays in view (SectionTimer.tsx).
import type { Ref } from 'react';
import { useCopy } from '../i18n/language';
import { ui } from '../ui';
import { testCopy } from './copy';
import { InPlaceQuestion } from './InPlaceQuestion';
import type { SectionInfo } from './sections';
import styles from './Test.module.css';

interface Props {
  ref: Ref<HTMLDivElement>;
  section: SectionInfo;
  /** Its time is over here, and the edge has not said yet whether it is. */
  isAsked: boolean;
  of: number;
  /** Whether "Finish this section" is offered (an open section of a test with more than one). */
  canFinish: boolean;
  confirming: boolean;
  onAsk(): void;
  onConfirm(): void;
  onCancel(): void;
}

export function SectionBar(props: Props) {
  const { ref, section, isAsked, of, canFinish, confirming } = props;
  const t = useCopy(testCopy);
  const open = section.state === 'open';
  return (
    <div ref={ref} className={styles.section}>
      <p className={styles.sectionTitle}>
        {t('test.section', { n: section.index + 1, of, title: section.title })}
      </p>
      {open ? (
        <ul className={ui.list}>
          {section.navigation === 'forward_only' ? <li>{t('test.forwardOnly')}</li> : null}
          {section.spoken === true ? <li>{t('test.voiceSection')}</li> : null}
          {section.pasteRule === 'blocked' ? <li>{t('test.pasteBlocked')}</li> : null}
          {section.pasteRule === 'allowed_logged' ? <li>{t('test.pasteAllowed')}</li> : null}
          {section.pasteRule !== undefined ? <li>{t('test.dropBlocked')}</li> : null}
        </ul>
      ) : (
        <p className={ui.text}>
          {section.state !== 'closed'
            ? t('test.sectionNotOpen')
            : t(isAsked ? 'test.sectionEnding' : 'test.sectionClosed')}
        </p>
      )}
      {open && canFinish ? (
        <InPlaceQuestion
          words={{
            ask: t('test.finishSection'),
            title: t('test.finishTitle'),
            body: t('test.finishBody'),
            yes: t('test.finishConfirm'),
            no: t('test.finishCancel'),
          }}
          asking={confirming}
          onAsk={props.onAsk}
          onYes={props.onConfirm}
          onNo={props.onCancel}
        />
      ) : null}
    </div>
  );
}

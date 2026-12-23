// The help panel (specs/m3b-candidate-experience.md B-25): a stub that stream D6 replaces with the questions, the contacts and the
// withdrawal. The props are fixed. The button that opens it is in the header (Shell.tsx), which also takes the focus back.
import type { SupportContact } from '@trace/shared/contracts/candidate';
import { useEffect, useRef } from 'react';
import type { StepName } from '../flow';
import { commonCopy } from '../i18n/common';
import { useCopy } from '../i18n/language';
import { ui } from '../ui';

/**
 * Whether the candidate can withdraw from here (RE-SEC-3: only after the consent). `here`: opens the dialog. `link`: the page was
 * loaded again without its link, so the panel says that the link leads there. Null: not offered.
 */
export type WithdrawEntry = { from: 'here'; open(): void } | { from: 'link' } | null;

export interface HelpPanelProps {
  where: StepName | 'practice';
  /** The employer's contact; null before a code was entered (W0-21). */
  support: SupportContact | null;
  withdraw: WithdrawEntry;
  /** Closes the panel; the focus goes back to the button. */
  onClose(): void;
}

export default function HelpPanel({ onClose }: HelpPanelProps) {
  const t = useCopy(commonCopy);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section aria-label={t('common.help')}>
      <h2 ref={heading} tabIndex={-1} className={ui.h2}>
        {t('common.help')}
      </h2>
      <button type="button" className={ui.secondary} onClick={onClose}>
        {t('common.close')}
      </button>
    </section>
  );
}

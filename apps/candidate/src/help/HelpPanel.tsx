// The help panel (specs/m3b-candidate-experience.md B-25, WCAG 3.2.6): the questions, the contacts, the withdrawal and the way out, in
// this order on every step. The button that opens it is in the header (Shell.tsx), which also takes the focus back. Nothing
// about the candidate is put into an address: the chat link is the number alone.
import type { SupportContact } from '@trace/shared/contracts/candidate';
import { useEffect, useEffectEvent, useRef } from 'react';
import { TRACE_SUPPORT } from '../config';
import type { StepName } from '../flow';
import { commonCopy } from '../i18n/common';
import { useCopy } from '../i18n/language';
import { ui } from '../ui';
import { helpCopy } from './copy';
import styles from './Help.module.css';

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

const QUESTIONS = ['connection', 'code', 'device', 'time', 'record'] as const;

/** The address is any text an employer saved: only its `@` stands as it is, so that nothing in it can add a field to the mail. */
const mailTo = (address: string): string =>
  `mailto:${encodeURIComponent(address).replaceAll('%40', '@')}`;
/** The number and nothing else (B-25: no data in an address). */
const chatWith = (number: string): string => `https://wa.me/${number.replace(/[^0-9]/g, '')}`;

export default function HelpPanel({ support, withdraw, onClose }: HelpPanelProps) {
  const t = useCopy(helpCopy);
  const common = useCopy(commonCopy);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  // From anywhere on the page. The withdrawal dialog, which may lie over this panel, keeps its own Escape to itself.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape') onClose();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    document.addEventListener('keydown', listener);
    return () => document.removeEventListener('keydown', listener);
  }, []);
  const email = support?.email ?? null;
  const whatsapp = support?.whatsapp ?? null;
  return (
    <section aria-label={common('common.help')} className={styles.panel}>
      <h2 ref={heading} tabIndex={-1} className={styles.title}>
        {common('common.help')}
      </h2>
      <h3 className={styles.part}>{t('help.questions')}</h3>
      {QUESTIONS.map((key) => (
        <details key={key} className={styles.entry}>
          <summary className={styles.question}>{t(`help.${key}.q`)}</summary>
          <p className={ui.text}>{t(`help.${key}.a`)}</p>
        </details>
      ))}
      <h3 className={styles.part}>{t('help.contact')}</h3>
      {email === null && whatsapp === null ? (
        <p className={ui.text}>{t('help.noContact')}</p>
      ) : (
        <>
          <p className={ui.text}>{t('help.employer')}</p>
          <ul className={ui.list}>
            {email === null ? null : (
              <li>
                <a href={mailTo(email)}>{t('help.email', { address: email })}</a>
              </li>
            )}
            {whatsapp === null ? null : (
              <li>
                <a href={chatWith(whatsapp)} target="_blank" rel="noopener noreferrer">
                  {t('help.whatsapp', { number: whatsapp })}
                </a>
              </li>
            )}
          </ul>
        </>
      )}
      {TRACE_SUPPORT === null ? null : (
        <p className={ui.text}>
          <a href={mailTo(TRACE_SUPPORT)}>{t('help.trace', { address: TRACE_SUPPORT })}</a>
        </p>
      )}
      {withdraw === null ? null : (
        <>
          <h3 className={styles.part}>{t('withdraw.section')}</h3>
          <p className={ui.text}>{t('withdraw.any')}</p>
          {withdraw.from === 'here' ? (
            <div className={ui.actions}>
              <button type="button" className={ui.secondary} onClick={withdraw.open}>
                {t('withdraw.open')}
              </button>
            </div>
          ) : (
            <p className={ui.text}>{t('withdraw.byLink')}</p>
          )}
        </>
      )}
      <div className={ui.actions}>
        <button type="button" className={ui.secondary} onClick={onClose}>
          {common('common.close')}
        </button>
      </div>
    </section>
  );
}

// A question that takes the place of the button that asks it: "Submit your test?", "Finish this section?" (specs/m3b-candidate-
// experience.md §4.6, B-33). Whoever pressed the button with a key would lose the place on the page with it, so the focus goes to the
// question, which a screen reader then reads, and back to the button afterwards.
import { useEffect, useRef } from 'react';
import { ui } from '../ui';
import styles from './Test.module.css';

interface Props {
  words: Record<'ask' | 'title' | 'body' | 'yes' | 'no', string>;
  asking: boolean;
  /** The button cannot be pressed now. */
  disabled?: boolean;
  /** "Yes" cannot be pressed now. */
  waits?: boolean;
  /** The button looks like the main one of the screen. */
  main?: boolean;
  onAsk(): void;
  onYes(): void;
  onNo(): void;
}

export function InPlaceQuestion({ words, asking, disabled, waits, main, ...on }: Props) {
  const place = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const before = useRef(asking);
  useEffect(() => {
    if (before.current === asking) return;
    before.current = asking;
    // Somebody whose focus is elsewhere keeps it: only the one that went with the pressed button is missing.
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    if (asking) title.current?.focus();
    else if (button.current?.disabled === false) button.current.focus();
    else place.current?.focus();
  }, [asking]);
  return (
    <div ref={place} tabIndex={-1}>
      {asking ? (
        <div className={styles.confirm}>
          <h2 ref={title} tabIndex={-1} className={ui.h2}>
            {words.title}
          </h2>
          <p className={ui.text}>{words.body}</p>
          <div className={ui.actions}>
            <button type="button" className={ui.button} onClick={on.onYes} disabled={waits}>
              {words.yes}
            </button>
            <button type="button" className={ui.secondary} onClick={on.onNo}>
              {words.no}
            </button>
          </div>
        </div>
      ) : (
        <button
          ref={button}
          type="button"
          className={main === true ? ui.button : ui.secondary}
          onClick={on.onAsk}
          disabled={disabled}
        >
          {words.ask}
        </button>
      )}
    </div>
  );
}

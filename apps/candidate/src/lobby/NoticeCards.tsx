// The server's notice as cards (specs/m3b-candidate-experience.md §4.2, B-3): its own text, cut at the renderer's markers. The candidate
// agrees to the hash of the whole text, so every character of it is in the page: what only separates (a marker, a line break,
// the dash of a list) is there too, hidden. The full notice opens in place.
import { splitNotice, type NoticeParts } from '@trace/shared/notice-v2';
import { useId, useState } from 'react';
import { useCopy } from '../i18n/language';
import { ui } from '../ui';
import { lobbyCopy } from './copy';
import styles from './Notice.module.css';

/** A text of version 1, which a test published before M3b is still pinned to, has no cards. */
export const partsOf = (text: string): NoticeParts | null => {
  try {
    return splitNotice(text);
  } catch {
    return null;
  }
};

/** Some words of the notice, and what stands between them and the words before. */
interface Piece {
  gap: string;
  words: string;
}
const Words = ({ gap, words }: Piece) => (
  <>
    <span hidden>{gap}</span>
    {words}
  </>
);

/** Finds the words of the parts in the text, one after the other, so that nothing between them is lost. */
const cut = (text: string, { title, intro, sections }: NoticeParts) => {
  let at = 0;
  const next = (words: string): Piece => {
    const from = text.indexOf(words, at);
    const gap = text.slice(at, from);
    at = from + words.length;
    return { gap, words };
  };
  return {
    title: next(title),
    intro: intro.split('\n').map(next),
    sections: sections.map((s) => ({
      key: s.key,
      title: next(s.title),
      lines: s.lines.map((line) => next(line.replace(/^- /, ''))),
    })),
    rest: text.slice(at),
  };
};

interface Props {
  text: string;
  parts: NoticeParts;
  /** What the heading of the screen says: the title of the notice is not shown a second time. */
  heading: string;
}

export function NoticeCards({ text, parts, heading }: Props) {
  const t = useCopy(lobbyCopy);
  const id = useId();
  const [open, setOpen] = useState(false);
  const { title, intro, sections, rest } = cut(text, parts);
  return (
    <>
      <p className={styles.title} hidden={title.words === heading}>
        <Words {...title} />
      </p>
      {intro.map((piece, k) => (
        <p key={k} className={ui.text}>
          <Words {...piece} />
        </p>
      ))}
      {sections.map((section) =>
        section.key === 'full' ? (
          <div key={section.key}>
            <span hidden>{section.title.gap}</span>
            <h2 className={styles.fullTitle}>
              <button
                type="button"
                className={ui.secondary}
                aria-label={t('consent.readFull')}
                aria-expanded={open}
                aria-controls={`${id}-full`}
                onClick={() => setOpen(!open)}
              >
                {section.title.words}
              </button>
            </h2>
            <div id={`${id}-full`} className={styles.full} hidden={!open}>
              {section.lines.map((line, k) => (
                <p key={k} className={ui.text}>
                  <Words {...line} />
                </p>
              ))}
            </div>
          </div>
        ) : (
          <section
            key={section.key}
            className={styles.card}
            aria-labelledby={`${id}-${section.key}`}
          >
            <span hidden>{section.title.gap}</span>
            <h2 id={`${id}-${section.key}`} className={styles.cardTitle}>
              {section.title.words}
            </h2>
            <ul className={ui.list}>
              {section.lines.map((line, k) => (
                <li key={k}>
                  <Words {...line} />
                </li>
              ))}
            </ul>
          </section>
        ),
      )}
      <span hidden>{rest}</span>
    </>
  );
}

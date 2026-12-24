// One question without its images (M3b B-2): the prompt and the control that takes the answer, the same in the test and in the
// practice test, which has no images because they come from the edge. Options render exactly in the served order (the DO
// already shuffled them; never re-sorted here). `editable` false locks the control.
import type { ReactNode } from 'react';
import { AnswerEditor } from './AnswerEditor';
import { McqItem } from './McqItem';
import styles from './Test.module.css';

/** The edge's limit for a written item without its own `maxChars` (§4.4). */
export const DEFAULT_MAX_CHARS = 10_000;

export interface QuestionItem {
  position: number;
  kind: 'mcq' | 'written' | 'voice';
  prompt: string;
  options?: { id: string; label: string }[] | undefined;
  maxChars?: number | undefined;
}

interface Props {
  item: QuestionItem;
  /** The language the question is written in, not the page's (B-41, WCAG 3.1.2). Absent when nobody knows it. */
  lang?: string | undefined;
  images?: ReactNode;
  editable: boolean;
  text: string;
  choice: string | null;
  onText(next: string): void;
  onChoose(option: string | null): void;
  /** What takes a spoken answer. */
  voice: ReactNode;
}

export function Question({ item, lang, images = null, editable, voice, ...answer }: Props) {
  return (
    <>
      <p className={styles.prompt} lang={lang}>
        {item.prompt}
      </p>
      {images}
      {item.kind === 'mcq' ? (
        <McqItem
          position={item.position}
          options={item.options ?? []}
          choice={answer.choice}
          lang={lang}
          disabled={!editable}
          onChoose={answer.onChoose}
        />
      ) : item.kind === 'written' ? (
        <AnswerEditor
          value={answer.text}
          maxChars={item.maxChars ?? DEFAULT_MAX_CHARS}
          disabled={!editable}
          onChange={answer.onText}
        />
      ) : (
        voice
      )}
    </>
  );
}

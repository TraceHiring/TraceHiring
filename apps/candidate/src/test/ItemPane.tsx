// One question on the test screen (specs/d1-demo-slice.md §4.4; M1 R5-9, R5-10; M3b B-15): what stands there until it is
// loaded, then the question (Question.tsx, shared with the practice test) with its images.
import type { ReactNode } from 'react';
import type { AnyItem, CandidateApi } from '../api';
import { useCopy } from '../i18n/language';
import { ErrorSummary, ui } from '../ui';
import { testCopy } from './copy';
import { ItemImages } from './ItemImages';
import { DEFAULT_MAX_CHARS, Question } from './Question';

export { DEFAULT_MAX_CHARS };

/** What to show when the item is not loaded: loading, a failure with a retry, or a neutral line (no request). */
export type Missing = 'loading' | 'failed' | 'passed' | 'unavailable';

interface Props {
  api: Pick<CandidateApi, 'media'>;
  sessionToken: string;
  item: AnyItem | undefined;
  missing: Missing;
  editable: boolean;
  /** The language the questions are written in. */
  lang: string | undefined;
  text: string;
  choice: string | null;
  /** What takes a spoken answer. */
  voice: ReactNode;
  onText(next: string): void;
  onChoose(option: string | null): void;
  onRetry(): void;
}

export function ItemPane({ api, sessionToken, item, missing, onRetry, ...rest }: Props) {
  const t = useCopy(testCopy);
  if (item === undefined) {
    if (missing === 'failed') {
      return (
        <>
          <ErrorSummary message={t('test.itemFailed')} />
          <button type="button" className={ui.secondary} onClick={onRetry}>
            {t('test.retry')}
          </button>
        </>
      );
    }
    if (missing === 'passed') return <p className={ui.text}>{t('test.passedQuestion')}</p>;
    if (missing === 'unavailable') return null;
    return <p className={ui.text}>{t('test.loadingItem')}</p>;
  }
  const media = 'media' in item ? item.media : undefined;
  return (
    <Question
      item={item}
      images={
        media === undefined ? null : (
          <ItemImages
            key={item.position}
            api={api}
            sessionToken={sessionToken}
            media={media}
            lang={rest.lang}
          />
        )
      }
      {...rest}
    />
  );
}

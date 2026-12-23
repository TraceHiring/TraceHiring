// The practice test (specs/m3b-candidate-experience.md B-2, §4.3): three questions with the components of the real test, and a
// panel that shows, live, what a real test would note. Everything stays in the memory of this page: it names no api, store
// or uploader (candidate-guards.test.ts), and the app hands it the one static file. It is given no consent proof and
// reaches no device code, so no camera and no microphone opens here (Q36): the spoken question gets no recorder.
import { useCallback, useEffect, useRef, useState } from 'react';
import { askFullscreen, onComputer } from '../fullscreen';
import { commonCopy } from '../i18n/common';
import { useCopy, useDurations, useLanguage } from '../i18n/language';
import { pageNow } from '../page-clock';
import type { SignalBody } from '../test/outbox';
import { Question } from '../test/Question';
import { installSignals } from '../test/signals';
import { ErrorSummary, StepHeading, ui } from '../ui';
import { VoiceItem } from '../voice/VoiceItem';
import { practiceCopy } from './copy';
import { questionsOf, type PracticeItem } from './questions';

export interface PracticeProps {
  /** The app's own static file `/practice/practice-v1.json`, unchecked; null when it could not be read. */
  load(): Promise<unknown>;
  /** Back to the screen it was opened from. */
  onLeave(): void;
}

/** The newest moments the panel lists. */
const PANEL_MAX = 8;

export default function Practice({ load, onLeave }: PracticeProps) {
  const t = useCopy(practiceCopy);
  const common = useCopy(commonCopy);
  /** Undefined while the file loads, null when there is none. */
  const [questions, setQuestions] = useState<PracticeItem[] | null | undefined>(undefined);
  const alive = useRef(true);

  const read = useCallback(async () => {
    const found = questionsOf(await load());
    if (alive.current) setQuestions(found);
  }, [load]);
  useEffect(() => {
    alive.current = true;
    void read();
    return () => {
      alive.current = false;
    };
  }, [read]);

  return (
    <section>
      <StepHeading>{t('practice.title')}</StepHeading>
      <p className={ui.text}>
        <strong>{t('practice.banner')}</strong>
      </p>
      {questions === undefined ? <p className={ui.text}>{common('common.loading')}</p> : null}
      {questions === null ? (
        <>
          <ErrorSummary message={t('practice.unavailable')} />
          <button
            type="button"
            className={ui.secondary}
            onClick={() => {
              setQuestions(undefined);
              void read();
            }}
          >
            {common('common.retry')}
          </button>
        </>
      ) : null}
      {questions == null ? null : <Questions questions={questions} />}
      <div className={ui.actions}>
        <button type="button" className={ui.button} onClick={onLeave}>
          {common('common.back')}
        </button>
      </div>
    </section>
  );
}

function Questions({ questions }: { questions: PracticeItem[] }) {
  const t = useCopy(practiceCopy);
  const { language } = useLanguage();
  const [at, setAt] = useState(0);
  const [text, setText] = useState('');
  const [choice, setChoice] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const item = questions[at];
  if (item === undefined) return null;
  const go = (to: number) => {
    setAt(to);
    heading.current?.focus();
  };
  return (
    <>
      <h2 ref={heading} tabIndex={-1} className={ui.h2}>
        {t('practice.question', { n: at + 1, of: questions.length })}
      </h2>
      <Question
        item={{
          position: at + 1,
          kind: item.kind,
          prompt: item.prompt[language],
          ...(item.kind === 'mcq'
            ? { options: item.options.map(({ id, label }) => ({ id, label: label[language] })) }
            : {}),
          ...(item.kind === 'written' ? { maxChars: item.maxChars } : {}),
        }}
        lang={language}
        editable
        text={text}
        choice={choice}
        onText={setText}
        onChoose={setChoice}
        voice={item.kind === 'voice' ? <Spoken key={at} item={item} /> : null}
      />
      <div className={ui.actions}>
        <button
          type="button"
          className={ui.secondary}
          disabled={at === 0}
          onClick={() => go(at - 1)}
        >
          {t('practice.previous')}
        </button>
        <button
          type="button"
          className={ui.secondary}
          disabled={at === questions.length - 1}
          onClick={() => go(at + 1)}
        >
          {t('practice.next')}
        </button>
      </div>
      <Noted />
    </>
  );
}

function Spoken({ item }: { item: Extract<PracticeItem, { kind: 'voice' }> }) {
  const [servedAtMs] = useState(() => pageNow());
  useEffect(() => {
    void navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => undefined);
  }, []);
  return (
    <VoiceItem
      prepSeconds={item.prepSeconds}
      maxAnswerSeconds={item.maxAnswerSeconds}
      servedAtMs={servedAtMs}
      offsetMs={0}
      record={null}
      status={{ kind: 'fresh' }}
      onSkip={null}
      disabled={false}
    />
  );
}

/** What the real test would note, from the same listeners, for this page only. */
function Noted() {
  const t = useCopy(practiceCopy);
  const { seconds } = useDurations();
  const [noted, setNoted] = useState<{ id: number; signal: SignalBody }[]>([]);
  useEffect(() => {
    let id = 0;
    const signals = installSignals({
      doc: document,
      currentItem: () => null,
      emit(signal) {
        if (signal.sig === 'untrusted_input') return; // no moment of the candidate's own to show
        id += 1;
        const next = { id, signal };
        setNoted((all) => [next, ...all].slice(0, PANEL_MAX));
      },
    });
    return () => signals.dispose();
  }, []);
  const textOf = (signal: SignalBody): string => {
    switch (signal.sig) {
      case 'paste':
        return t('practice.panel.paste', { n: signal.len });
      case 'drop':
        return t('practice.panel.drop');
      case 'tab_hidden':
        return t('practice.panel.tab', { time: seconds(Math.round(signal.ms / 1_000)) });
      default:
        return t('practice.panel.fullscreen');
    }
  };
  return (
    <aside aria-labelledby="practice-noted">
      <h2 id="practice-noted" className={ui.h2}>
        {t('practice.panel.title')}
      </h2>
      <p className={ui.text}>{t('practice.panel.about')}</p>
      <p className={ui.text}>{t('practice.panel.voice')}</p>
      {onComputer() ? (
        <button type="button" className={ui.secondary} onClick={askFullscreen}>
          {t('practice.fullscreen')}
        </button>
      ) : null}
      <div role="log" aria-labelledby="practice-noted">
        {noted.length === 0 ? (
          <p className={ui.muted}>{t('practice.panel.none')}</p>
        ) : (
          <ul className={ui.list}>
            {noted.map(({ id, signal }) => (
              <li key={id}>{textOf(signal)}</li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}

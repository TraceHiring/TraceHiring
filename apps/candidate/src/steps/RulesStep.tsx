// The rules (specs/d1-demo-slice.md §4.1, specs/m3b-candidate-experience.md §3.3). `declare`: with them come the accommodations and
// the extra time (B-7, B-11), sent together and once. Nothing is stored before the candidate has chosen (E13): above the
// employer's automatic amount there are two buttons, ask or start now, and each sends the declaration. Else "Start test" stands
// here, for a test that is already running or a candidate without a photo step. App.tsx sends both and chooses the next screen.
// M2 (specs/m2-scheduling-invites.md §6.5, R5-63): a drive invitation's first start is accepted only inside its start time,
// which this step shows; outside it the candidate stays here (the lobby token lasts to the end of the window).
import type {
  AccommodationKind,
  AccommodationsReq,
  CandidateSchedule,
  LobbyContext,
} from '@trace/shared/contracts/candidate';
import { useId, useState } from 'react';
import { commonCopy } from '../i18n/common';
import { useCopy, useLanguage, useProblemText } from '../i18n/language';
import { lobbyCopy } from '../lobby/copy';
import { ExtraTimeNote } from '../lobby/ExtraTimeNote';
import { startsTheTest } from '../media/accommodations';
import type { Problem } from '../refusal';
import { startWindowText } from '../schedule/time';
import { ErrorSummary, Status, StepHeading, ui } from '../ui';
import { useBusy } from './busy';
import styles from './Rules.module.css';

interface Props {
  declare: boolean;
  /** What the last login said (B-43): the employer's automatic maximum, and what came of a request. */
  lobby: LobbyContext | null;
  /** M2: a drive invitation's schedule (absent for D1 rows). */
  schedule?: CandidateSchedule | undefined;
  /** Both answer null when the app moved on, else what to show here. */
  onDeclare(body: AccommodationsReq): Promise<Problem | null>;
  onStart(): Promise<Problem | null>;
  /** The start waits for code that the test needs. */
  waits?: boolean;
}

type Pct = NonNullable<AccommodationsReq['extraTime']>['pct'];

const RULES = ['own', 'paper', 'record', 'also', 'never', 'time', 'end', 'people'] as const;
const KINDS: readonly AccommodationKind[] = [
  'assistive_input',
  'screen_reader',
  'no_camera',
  'no_voice',
];
const AMOUNTS: readonly (Pct | null)[] = [null, 25, 50, 75, 100];

export function RulesStep({ declare, lobby, schedule, onDeclare, onStart, waits }: Props) {
  const id = useId();
  const t = useCopy(lobbyCopy);
  const common = useCopy(commonCopy);
  const { language } = useLanguage();
  const problemText = useProblemText();
  /** One declaration per page visit: sent again after a lost answer, it changes nothing (B-10). */
  const [declarationId] = useState(() => crypto.randomUUID());
  const [ack, setAck] = useState(false);
  const [kinds, setKinds] = useState<readonly AccommodationKind[]>([]);
  const [pct, setPct] = useState<Pct | null>(null);
  /** Sent without an answer: it may be stored, and the same id with other choices would change nothing and say nothing. */
  const [unanswered, setUnanswered] = useState<AccommodationsReq | null>(null);
  const [busy, run] = useBusy();
  const [problem, setProblem] = useState<Problem | 'mustAck' | null>(null);
  const startWindow = schedule === undefined ? null : startWindowText(schedule, language);
  const automaticPct = lobby?.extraTimeAutoMaxPct ?? 0;

  const press = (work: () => Promise<Problem | null>) =>
    run(async () => {
      if (!ack) return setProblem('mustAck');
      setProblem(null);
      setProblem(await work());
    });
  const send = (body: AccommodationsReq) =>
    press(async () => {
      const found = await onDeclare(body);
      if (found?.why === 'network') setUnanswered(body);
      return found;
    });

  const needsYes = pct !== null && pct > automaticPct;
  const bodyWith = (choice: 'ask' | 'start_now'): AccommodationsReq => ({
    declarationId,
    kinds: KINDS.filter((kind) => kinds.includes(kind)),
    extraTime: pct === null ? null : { pct, choice },
  });
  /**
   * One button for each way on. An amount within the maximum is asked for too: the edge says yes at once, and had the maximum been
   * lowered meanwhile, the candidate would get the waiting screen and not less time without a word (E13).
   */
  const ways = (() => {
    if (unanswered !== null) return [unanswered];
    return needsYes ? [bodyWith('ask'), bodyWith('start_now')] : [bodyWith('ask')];
  })();
  const labelOf = (body: AccommodationsReq): string => {
    if (needsYes) {
      if (body.extraTime?.choice === 'ask') return t('extra.ask');
      return automaticPct > 0
        ? t('extra.startNow', { pct: automaticPct })
        : t('extra.startNowWithout');
    }
    return startsTheTest(body, automaticPct) ? t('start.button') : common('common.continue');
  };

  return (
    <section>
      {/* The declaration is in and nothing has started: the pressed button is gone, and the focus starts at the top again. */}
      <StepHeading key={String(declare)}>{t('rules.title')}</StepHeading>
      <p className={ui.text}>{t('rules.intro')}</p>
      {startWindow === null ? null : <p className={ui.text}>{startWindow}</p>}
      {declare ? null : <ExtraTimeNote lobby={lobby} />}
      <ul className={ui.list}>
        {RULES.map((rule) => (
          <li key={rule}>{t(`rules.item.${rule}`)}</li>
        ))}
      </ul>
      <div className={ui.check}>
        <input
          id={`${id}-ack`}
          type="checkbox"
          checked={ack}
          onChange={(e) => {
            setAck(e.target.checked);
            if (problem === 'mustAck') setProblem(null);
          }}
          aria-invalid={problem === 'mustAck'}
          aria-describedby={problem === 'mustAck' ? `${id}-error` : undefined}
        />
        <label htmlFor={`${id}-ack`}>{t('rules.ackLabel')}</label>
      </div>
      {declare ? (
        <>
          <fieldset
            className={styles.group}
            disabled={unanswered !== null}
            aria-describedby={`${id}-need`}
          >
            <legend className={styles.legend}>{t('need.title')}</legend>
            <p id={`${id}-need`} className={ui.text}>
              {t('need.hint')}
            </p>
            {KINDS.map((kind) => (
              <div key={kind} className={styles.choice}>
                <input
                  id={`${id}-${kind}`}
                  type="checkbox"
                  checked={kinds.includes(kind)}
                  onChange={(e) =>
                    setKinds(e.target.checked ? [...kinds, kind] : kinds.filter((k) => k !== kind))
                  }
                  aria-describedby={`${id}-${kind}-hint`}
                />
                <div>
                  <label htmlFor={`${id}-${kind}`}>{t(`need.${kind}`)}</label>
                  <p id={`${id}-${kind}-hint`} className={styles.hint}>
                    {t(`need.${kind}.hint`)}
                  </p>
                </div>
              </div>
            ))}
          </fieldset>
          <fieldset
            className={styles.group}
            disabled={unanswered !== null}
            aria-describedby={`${id}-extra`}
          >
            <legend className={styles.legend}>{t('extra.question')}</legend>
            <p id={`${id}-extra`} className={ui.text}>
              {automaticPct > 0
                ? t('extra.automatic', { pct: automaticPct })
                : t('extra.automaticNone')}
            </p>
            {AMOUNTS.map((amount) => (
              <div key={amount} className={styles.choice}>
                <input
                  id={`${id}-${amount}`}
                  type="radio"
                  name={`${id}-amount`}
                  checked={pct === amount}
                  onChange={() => setPct(amount)}
                />
                <label htmlFor={`${id}-${amount}`}>
                  {amount === null ? t('extra.no') : t('extra.pct', { pct: amount })}
                </label>
              </div>
            ))}
          </fieldset>
          <Status message={needsYes ? t('extra.above', { pct }) : ''} />
          {unanswered === null ? null : <p className={ui.text}>{t('rules.sentBefore')}</p>}
        </>
      ) : null}
      <Status message={waits === true ? common('common.startWaits') : ''} />
      {/* Beside the button that was pressed: the rules above it are long. */}
      <div id={`${id}-error`}>
        <ErrorSummary
          message={
            problem === null
              ? null
              : problem === 'mustAck'
                ? t('rules.mustAck')
                : problemText(problem)
          }
        />
      </div>
      <div className={ui.actions}>
        {declare ? (
          ways.map((body, k) => (
            <button
              key={body.extraTime?.choice}
              type="button"
              className={k === 0 ? ui.button : ui.secondary}
              onClick={() => void send(body)}
              disabled={busy}
            >
              {labelOf(body)}
            </button>
          ))
        ) : (
          <button
            type="button"
            className={ui.button}
            onClick={() => void press(onStart)}
            disabled={busy}
          >
            {t('start.button')}
          </button>
        )}
      </div>
    </section>
  );
}

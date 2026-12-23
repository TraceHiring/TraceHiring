// M2 self-reschedule (specs/m2-scheduling-invites.md §6.6, R5-19, R5-24; AT-M2-07, AT-M2-21, AT-M2-34; lead decision
// g): "Can't make this time?" → a code for purpose `manage` → the portal token (memory only: this component's state,
// never browser storage or the URL; gone when the screen closes) → the drive's future slots, each with an
// `available` boolean only (never a count, rule 5) → POST the chosen slot. The api allows one change; its refusals
// `reschedule_used`, `too_late_to_reschedule` and `slot_full` each have their own copy. A code or a token is never
// logged. Nothing here decides anything about a candidate (rule 2): the screen only moves a test time.
import type { CandidateSchedule, PortalSlotsRes } from '@trace/shared/contracts/candidate';
import { useId, useState } from 'react';
import type { ApiFailure, CandidateApi, PortalApi } from '../api';
import type { UnavailableWhy } from '../flow';
import { commonCopy } from '../i18n/common';
import { useCopy, useLanguage } from '../i18n/language';
import { scheduleCopy } from '../schedule/copy';
import { istTime, When } from '../schedule/time';
import { useBusy } from '../steps/busy';
import {
  CodeForm,
  codeProblemOf,
  isCode,
  LINK_DEAD,
  useCodeProblemText,
  type CodeProblem,
} from '../steps/CodeForm';
import { ErrorSummary, Status, StepHeading, ui } from '../ui';
import styles from './Reschedule.module.css';

type Slot = PortalSlotsRes['slots'][number];

interface Props {
  api: Pick<CandidateApi, 'otpRequest' | 'otpVerify'> & PortalApi;
  linkToken: string;
  schedule: CandidateSchedule;
  /** Leave the screen: the link is resolved again. */
  onBack(): void;
  onDone(slotStartsAt: string): void;
  onBlocked(): void;
  onUnavailable(why: UnavailableWhy): void;
  /** A withdrawal stands (M3b W0-14): there is no test to move. */
  onWithdrawn(): void;
}

/** What only this screen can say; the rest is a problem with the code. By the key of its words. */
type MoveProblem = 'used' | 'tooLate' | 'mustChoose' | 'slotFull' | 'portalExpired';

/** A portal token that no longer works (its 30 minutes ran out, or a newer manage login replaced it). */
const PORTAL_ENDED: readonly ApiFailure['code'][] = [
  'token_invalid',
  'token_expired',
  'superseded',
];

const sameInstant = (a: string, b: string | undefined): boolean =>
  b !== undefined && Date.parse(a) === Date.parse(b);

export function RescheduleStep(props: Props) {
  const { api, linkToken, schedule } = props;
  const groupName = useId();
  const errorId = useId();
  const t = useCopy(scheduleCopy);
  const common = useCopy(commonCopy);
  const { language } = useLanguage();
  const problemText = useCodeProblemText();
  const [sent, setSent] = useState<number | null>(null);
  const [portalToken, setPortalToken] = useState<string | null>(null);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  /** The slot list did not load while the portal token may still work: "Try again" with the same token (B6-1). */
  const [slotsFailed, setSlotsFailed] = useState(false);
  /** How often the list was asked for: its buttons go meanwhile, and the focus starts again at the top. */
  const [loads, setLoads] = useState(0);
  const [choice, setChoice] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const [busy, run] = useBusy();
  const [problem, setProblem] = useState<CodeProblem | MoveProblem | null>(null);
  const error =
    problem === null
      ? null
      : typeof problem === 'string'
        ? t(`manage.${problem}`)
        : problemText(problem);

  /** Refusals any call can get: the screen moves on, or says what is wrong. */
  const refused = (f: ApiFailure) => {
    const dead = LINK_DEAD[f.code];
    if (dead !== undefined) return props.onUnavailable(dead);
    if (f.code === 'not_eligible') return props.onBlocked();
    if (f.code === 'withdrawn') return props.onWithdrawn();
    if (f.code === 'reschedule_used' || f.code === 'too_late_to_reschedule') {
      setPortalToken(null);
      setStopped(true);
      return setProblem(f.code === 'reschedule_used' ? 'used' : 'tooLate');
    }
    setProblem(codeProblemOf(f));
  };

  /** A portal call's refusal: an ended portal token goes back to the code, with a fresh code to ask for. */
  const portalRefused = (f: ApiFailure) => {
    if (!PORTAL_ENDED.includes(f.code)) return refused(f);
    setPortalToken(null);
    setSlots(null);
    setChoice(null);
    setSent(null);
    setProblem('portalExpired');
  };

  const loadSlots = async (token: string) => {
    setSlots(null);
    setSlotsFailed(false);
    setLoads((n) => n + 1);
    const res = await api.portalSlots(token);
    if (res.ok) return setSlots(res.value.slots);
    // An ended token leaves this screen (back to the code); anything else (429 from the per-invitation bucket, no
    // answer, a 503) keeps the token, which lasts 30 minutes, so the list can be asked for again without a new code.
    setSlotsFailed(true);
    portalRefused(res);
  };

  const retrySlots = (token: string) =>
    run(async () => {
      setProblem(null);
      await loadSlots(token);
    });

  const send = () =>
    run(async () => {
      setProblem(null);
      const res = await api.otpRequest(linkToken, 'manage');
      if (res.ok) setSent(res.value.expiresInSeconds);
      else refused(res);
    });

  const verify = (code: string) =>
    run(async () => {
      if (!isCode(code)) return setProblem({ why: 'digits' });
      setProblem(null);
      const res = await api.otpVerify(linkToken, code);
      if (!res.ok) return refused(res);
      // A manage code mints a portal token only (R5-19); a lobby answer here fits nothing this screen expects.
      if (!('portalToken' in res.value)) return setProblem({ why: 'generic' });
      const token = res.value.portalToken;
      setPortalToken(token);
      await loadSlots(token);
    });

  const confirm = (token: string) =>
    run(async () => {
      if (choice === null) return setProblem('mustChoose');
      setProblem(null);
      const res = await api.portalReschedule(token, choice);
      if (res.ok) return props.onDone(res.value.slotStartsAt);
      if (res.code !== 'slot_full') return portalRefused(res);
      setChoice(null);
      setProblem('slotFull');
      await loadSlots(token);
    });

  const back = (
    <button type="button" className={ui.secondary} onClick={props.onBack} disabled={busy}>
      {common('common.back')}
    </button>
  );

  if (stopped) {
    return (
      <section key="stopped">
        <StepHeading>{t('manage.title')}</StepHeading>
        <ErrorSummary message={error} />
        <div className={ui.actions}>{back}</div>
      </section>
    );
  }

  if (portalToken !== null) {
    const choosable = (slot: Slot) =>
      slot.available && !sameInstant(slot.startsAt, schedule.slotStartsAt);
    const any = slots !== null && slots.some(choosable);
    const loading = slots === null && !slotsFailed;
    return (
      <section key="slots">
        <StepHeading key={loads}>{t('manage.slotsTitle')}</StepHeading>
        <div id={errorId}>
          <ErrorSummary message={error} />
        </div>
        <Status
          message={
            loading ? t('manage.loadingSlots') : slots !== null && busy ? t('manage.saving') : ''
          }
        />
        {slots === null ? null : any ? (
          <fieldset
            className={styles.slots}
            aria-describedby={problem === null ? undefined : errorId}
          >
            <legend className={styles.legend}>{t('manage.slotsLegend')}</legend>
            {slots.map((slot) => {
              const id = `${groupName}-${slot.slotId}`;
              const current = sameInstant(slot.startsAt, schedule.slotStartsAt);
              return (
                <div key={slot.slotId} className={styles.slot}>
                  <input
                    id={id}
                    type="radio"
                    name={groupName}
                    value={slot.slotId}
                    checked={choice === slot.slotId}
                    disabled={!choosable(slot) || busy}
                    onChange={() => setChoice(slot.slotId)}
                  />
                  <label htmlFor={id}>
                    <When iso={slot.startsAt} />
                    {current
                      ? ` ${t('manage.currentSlot')}`
                      : slot.available
                        ? ''
                        : ` ${t('manage.notAvailable')}`}
                  </label>
                </div>
              );
            })}
          </fieldset>
        ) : (
          <p className={ui.text}>{t('manage.noSlots')}</p>
        )}
        <div className={ui.actions}>
          {any ? (
            <button
              type="button"
              className={ui.button}
              onClick={() => void confirm(portalToken)}
              disabled={busy}
            >
              {t('manage.confirm')}
            </button>
          ) : null}
          {slots === null && slotsFailed ? (
            <button
              type="button"
              className={ui.button}
              onClick={() => void retrySlots(portalToken)}
              disabled={busy}
            >
              {common('common.retry')}
            </button>
          ) : null}
          {back}
        </div>
      </section>
    );
  }

  return (
    <section key="code">
      <StepHeading>{t('manage.title')}</StepHeading>
      <p className={ui.text}>{t('manage.intro')}</p>
      {schedule.slotStartsAt === undefined ? null : (
        <p className={ui.text}>
          {t('manage.current', { when: istTime(schedule.slotStartsAt, language) })}
        </p>
      )}
      <CodeForm
        sent={sent}
        busy={busy}
        error={error}
        codeWrong={
          typeof problem === 'object' && (problem?.why === 'wrong' || problem?.why === 'digits')
        }
        onSend={() => void send()}
        onVerify={(code) => void verify(code)}
        actions={back}
      />
    </section>
  );
}

/** The final screen: the new time, and that the new invitation email brings the new link. */
export function RescheduledStep({ slotStartsAt }: { slotStartsAt: string }) {
  const t = useCopy(scheduleCopy);
  const { language } = useLanguage();
  return (
    <section>
      <StepHeading>{t('manage.doneTitle')}</StepHeading>
      <p className={ui.text}>{t('manage.done', { when: istTime(slotStartsAt, language) })}</p>
      <p className={ui.text}>{t('manage.newLink')}</p>
    </section>
  );
}

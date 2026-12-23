// M2 self-reschedule (specs/m2-scheduling-invites.md §6.6, R5-19, R5-24; AT-M2-07, AT-M2-21, AT-M2-34; lead decision
// g): "Can't make this time?" → a code for purpose `manage` → the portal token (memory only: this component's state,
// never browser storage or the URL; gone when the screen closes) → the drive's future slots, each with an
// `available` boolean only (never a count, rule 5) → POST the chosen slot. The api allows one change; its refusals
// `reschedule_used`, `too_late_to_reschedule` and `slot_full` each have their own copy. A code or a token is never
// logged. Nothing here decides anything about a candidate (rule 2): the screen only moves a test time.
import type { CandidateSchedule, PortalSlotsRes } from '@trace/shared/contracts/candidate';
import { useId, useState, type FormEvent } from 'react';
import { isOffline, type ApiFailure, type CandidateApi, type PortalApi } from '../api';
import { COPY } from '../copy';
import type { UnavailableWhy } from '../flow';
import { istTime, When } from '../schedule/time';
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

const LINK_DEAD: Partial<Record<ApiFailure['code'], UnavailableWhy>> = {
  link_expired: 'expired',
  link_revoked: 'revoked',
  invalid_link: 'invalid',
};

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
  const inputId = useId();
  const hintId = useId();
  const groupName = useId();
  const [sent, setSent] = useState<number | null>(null);
  const [otp, setOtp] = useState('');
  const [portalToken, setPortalToken] = useState<string | null>(null);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  /** The slot list did not load while the portal token may still work: "Try again" with the same token (B6-1). */
  const [slotsFailed, setSlotsFailed] = useState(false);
  const [choice, setChoice] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Refusals any call can get; returns the message to show, or null when the screen moved on. */
  const refusal = (f: ApiFailure): string | null => {
    const dead = LINK_DEAD[f.code];
    if (dead !== undefined) {
      props.onUnavailable(dead);
      return null;
    }
    if (f.code === 'not_eligible') {
      props.onBlocked();
      return null;
    }
    if (f.code === 'withdrawn') {
      props.onWithdrawn();
      return null;
    }
    if (f.code === 'reschedule_used' || f.code === 'too_late_to_reschedule') {
      setPortalToken(null);
      setStopped(true);
      return f.code === 'reschedule_used' ? COPY.manage.used : COPY.manage.tooLate;
    }
    if (f.code === 'otp_locked') return COPY.otp.locked(f.retryAfterSeconds);
    if (f.code === 'resend_too_soon') return COPY.otp.tooSoon(f.retryAfterSeconds);
    if (f.code === 'rate_limited') return COPY.rules.wait(f.retryAfterSeconds);
    if (isOffline(f)) return COPY.error.network;
    return COPY.error.generic;
  };

  /** A portal call's refusal: an ended portal token goes back to the code, with a fresh code to ask for. */
  const portalRefusal = (f: ApiFailure): string | null => {
    if (PORTAL_ENDED.includes(f.code)) {
      setPortalToken(null);
      setSlots(null);
      setChoice(null);
      setSent(null);
      setOtp('');
      return COPY.manage.portalExpired;
    }
    return refusal(f);
  };

  const loadSlots = async (token: string) => {
    setSlots(null);
    setSlotsFailed(false);
    const res = await api.portalSlots(token);
    if (res.ok) {
      setSlots(res.value.slots);
      return;
    }
    // An ended token leaves this screen (back to the code); anything else (429 from the per-invitation bucket, no
    // answer, a 503) keeps the token, which lasts 30 minutes, so the list can be asked for again without a new code.
    setSlotsFailed(true);
    setError(portalRefusal(res));
  };

  const retrySlots = async () => {
    if (portalToken === null) return;
    setBusy(true);
    setError(null);
    await loadSlots(portalToken);
    setBusy(false);
  };

  const send = async () => {
    setBusy(true);
    setError(null);
    const res = await api.otpRequest(linkToken, 'manage');
    setBusy(false);
    if (res.ok) {
      setSent(res.value.expiresInSeconds);
      return;
    }
    setError(refusal(res));
  };

  const verify = async (event: FormEvent) => {
    event.preventDefault();
    const code = otp.trim();
    if (!/^[0-9]{6}$/.test(code)) {
      setError(COPY.otp.needSixDigits);
      return;
    }
    setBusy(true);
    setError(null);
    const res = await api.otpVerify(linkToken, code);
    if (res.ok) {
      // A manage code mints a portal token only (R5-19); a lobby answer here fits nothing this screen expects.
      if (!('portalToken' in res.value)) {
        setBusy(false);
        setError(COPY.error.generic);
        return;
      }
      const token = res.value.portalToken;
      setOtp('');
      setPortalToken(token);
      await loadSlots(token);
      setBusy(false);
      return;
    }
    setBusy(false);
    if (res.code === 'otp_wrong') return setError(COPY.otp.wrong);
    if (res.code === 'token_expired') return setError(COPY.otp.expired);
    setError(refusal(res));
  };

  const confirm = async () => {
    if (portalToken === null) return;
    if (choice === null) {
      setError(COPY.manage.mustChoose);
      return;
    }
    setBusy(true);
    setError(null);
    const res = await api.portalReschedule(portalToken, choice);
    if (res.ok) {
      setBusy(false);
      props.onDone(res.value.slotStartsAt);
      return;
    }
    if (res.code === 'slot_full') {
      setChoice(null);
      setError(COPY.manage.slotFull);
      await loadSlots(portalToken);
      setBusy(false);
      return;
    }
    setBusy(false);
    setError(portalRefusal(res));
  };

  const back = (
    <button type="button" className={ui.secondary} onClick={props.onBack} disabled={busy}>
      {COPY.manage.back}
    </button>
  );

  if (stopped) {
    return (
      <section key="stopped">
        <StepHeading>{COPY.manage.title}</StepHeading>
        <ErrorSummary message={error} />
        <div className={ui.actions}>{back}</div>
      </section>
    );
  }

  if (portalToken !== null) {
    const choosable = (slot: Slot) =>
      slot.available && !sameInstant(slot.startsAt, schedule.slotStartsAt);
    const any = slots !== null && slots.some(choosable);
    return (
      <section key="slots">
        <StepHeading>{COPY.manage.slotsTitle}</StepHeading>
        <ErrorSummary message={error} />
        <Status
          message={
            slots === null
              ? slotsFailed
                ? ''
                : COPY.manage.loadingSlots
              : busy
                ? COPY.manage.saving
                : ''
          }
        />
        {slots === null ? null : any ? (
          <fieldset className={styles.slots}>
            <legend className={styles.legend}>{COPY.manage.slotsLegend}</legend>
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
                      ? ` ${COPY.manage.currentSlot}`
                      : slot.available
                        ? ''
                        : ` ${COPY.manage.notAvailable}`}
                  </label>
                </div>
              );
            })}
          </fieldset>
        ) : (
          <p className={ui.text}>{COPY.manage.noSlots}</p>
        )}
        <div className={ui.actions}>
          {any ? (
            <button
              type="button"
              className={ui.button}
              onClick={() => void confirm()}
              disabled={busy}
            >
              {COPY.manage.confirm}
            </button>
          ) : null}
          {slots === null && slotsFailed ? (
            <button
              type="button"
              className={ui.button}
              onClick={() => void retrySlots()}
              disabled={busy}
            >
              {COPY.manage.retrySlots}
            </button>
          ) : null}
          {back}
        </div>
      </section>
    );
  }

  return (
    <section key="code">
      <StepHeading>{COPY.manage.title}</StepHeading>
      <p className={ui.text}>{COPY.manage.intro}</p>
      {schedule.slotStartsAt === undefined ? null : (
        <p className={ui.text}>{COPY.manage.current(istTime(schedule.slotStartsAt))}</p>
      )}
      <ErrorSummary message={error} />
      <Status message={sent === null ? '' : COPY.otp.sent(sent)} />
      {sent === null ? (
        <div className={ui.actions}>
          <button type="button" className={ui.button} onClick={() => void send()} disabled={busy}>
            {COPY.otp.send}
          </button>
          {back}
        </div>
      ) : (
        <form onSubmit={(e) => void verify(e)} noValidate>
          <div className={ui.field}>
            <label htmlFor={inputId} className={ui.label}>
              {COPY.otp.label}
            </label>
            <input
              id={inputId}
              className={ui.input}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, ''))}
              aria-describedby={hintId}
              aria-invalid={error === COPY.otp.wrong || error === COPY.otp.needSixDigits}
            />
            <span id={hintId} className={ui.muted}>
              {COPY.otp.hint}
            </span>
          </div>
          <div className={ui.actions}>
            <button type="submit" className={ui.button} disabled={busy}>
              {COPY.otp.verify}
            </button>
            <button
              type="button"
              className={ui.secondary}
              onClick={() => void send()}
              disabled={busy}
            >
              {COPY.otp.resend}
            </button>
            {back}
          </div>
        </form>
      )}
    </section>
  );
}

/** The final screen: the new time, and that the new invitation email brings the new link. */
export function RescheduledStep({ slotStartsAt }: { slotStartsAt: string }) {
  return (
    <section>
      <StepHeading>{COPY.manage.doneTitle}</StepHeading>
      <p className={ui.text}>{COPY.manage.done(istTime(slotStartsAt))}</p>
      <p className={ui.text}>{COPY.manage.newLink}</p>
    </section>
  );
}

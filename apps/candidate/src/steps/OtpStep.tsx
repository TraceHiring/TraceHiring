// Step 2 (specs/d1-demo-slice.md §4.1): the candidate asks for a code (nothing is sent before), then enters it. The
// code goes to the address on the invitation, which this app never sees. The code is never logged or stored.
// M2 (specs/m2-scheduling-invites.md §6.5, R5-19; lead decision g): for a drive invitation in its lobby the screen
// also shows the test time and "Can’t make this time?"; a 409 `lobby_closed` (the lobby window moved on) resolves
// the link again so the screen for the current phase appears. The lobby code keeps D1's request body (no purpose).
import type { CandidateSchedule, OtpVerifyRes } from '@trace/shared/contracts/candidate';
import { useId, useState, type FormEvent } from 'react';
import { isOffline, type ApiFailure, type CandidateApi } from '../api';
import { COPY } from '../copy';
import type { UnavailableWhy } from '../flow';
import { ManageEntry } from '../schedule/ScheduleStep';
import { istTime } from '../schedule/time';
import { ErrorSummary, Status, StepHeading, ui } from '../ui';
import { PracticeButton } from './PracticeButton';

interface Props {
  api: CandidateApi;
  linkToken: string;
  title: string | undefined;
  durationMinutes: number | undefined;
  onVerified(login: OtpVerifyRes): void;
  onBlocked(): void;
  onUnavailable(why: UnavailableWhy): void;
  /** A withdrawal stands (M3b W0-14): this link gives no lobby code any more. */
  onWithdrawn(): void;
  /** M2: a drive invitation's schedule (phase `lobby_open`); absent for D1 rows and started ones. */
  schedule?: CandidateSchedule | undefined;
  /** M2: "Can’t make this time?"; absent when the entry is not offered. */
  onManage?: (() => void) | undefined;
  /** M3b B-2: before a code is asked for; the practice test takes this screen's place meanwhile. */
  onPractice(): void;
  /** M2: the lobby window is closed (409 `lobby_closed`): resolve the link again. */
  onLobbyClosed?: (() => void) | undefined;
}

const LINK_DEAD: Partial<Record<ApiFailure['code'], UnavailableWhy>> = {
  link_expired: 'expired',
  link_revoked: 'revoked',
  invalid_link: 'invalid',
};

export function OtpStep(props: Props) {
  const { api, linkToken } = props;
  const inputId = useId();
  const hintId = useId();
  const [sent, setSent] = useState<number | null>(null);
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Common refusals of both calls; returns the message to show, or null when the step moved on. */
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
    if (f.code === 'lobby_closed' && props.onLobbyClosed !== undefined) {
      props.onLobbyClosed();
      return null;
    }
    if (f.code === 'otp_locked') return COPY.otp.locked(f.retryAfterSeconds);
    if (f.code === 'resend_too_soon') return COPY.otp.tooSoon(f.retryAfterSeconds);
    if (f.code === 'rate_limited') return COPY.rules.wait(f.retryAfterSeconds);
    if (isOffline(f)) return COPY.error.network;
    return COPY.error.generic;
  };

  const send = async () => {
    setBusy(true);
    setError(null);
    const res = await api.otpRequest(linkToken);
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
    setBusy(false);
    if (res.ok) {
      // The lobby code mints a lobby token (R5-19); a portal answer here fits nothing this step expects.
      if ('portalToken' in res.value) {
        setError(COPY.error.generic);
        return;
      }
      props.onVerified(res.value);
      return;
    }
    if (res.code === 'otp_wrong') {
      setError(COPY.otp.wrong);
      return;
    }
    if (res.code === 'token_expired') {
      setError(COPY.otp.expired);
      return;
    }
    setError(refusal(res));
  };

  return (
    <section>
      <StepHeading>{COPY.otp.title}</StepHeading>
      <p className={ui.text}>{COPY.otp.intro(props.title, props.durationMinutes)}</p>
      {props.schedule?.slotStartsAt === undefined ? null : (
        <p className={ui.text}>{COPY.schedule.otpWhen(istTime(props.schedule.slotStartsAt))}</p>
      )}
      <ErrorSummary message={error} />
      <p className={ui.text}>{COPY.otp.explain}</p>
      <Status message={sent === null ? '' : COPY.otp.sent(sent)} />
      {sent === null ? (
        <div className={ui.actions}>
          <button type="button" className={ui.button} onClick={() => void send()} disabled={busy}>
            {COPY.otp.send}
          </button>
          <PracticeButton onPractice={props.onPractice} />
          {props.onManage === undefined ? null : (
            <ManageEntry onManage={props.onManage} disabled={busy} />
          )}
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
            {props.onManage === undefined ? null : (
              <ManageEntry onManage={props.onManage} disabled={busy} />
            )}
          </div>
        </form>
      )}
    </section>
  );
}

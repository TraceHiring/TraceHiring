// Step 6 (specs/d1-demo-slice.md §4.1): the rules, then "Start test", which asks for fullscreen (inside the click,
// tolerated silently if refused, RT-14) and calls `session/start` with the photo choice. The DO stamps the start time;
// the app stores what a reload needs, and opens the test, the receipt or (M3a) the "on hold" screen.
// M2 (specs/m2-scheduling-invites.md §6.5, R5-63): a drive invitation's first start is accepted only inside its start
// time, which this step shows; a 409 `outside_start_window` says so and keeps the candidate here (the lobby token
// stays valid until the end of the window, so pressing Start test again at the start time works).
import type { CandidateSchedule, SessionStartAnswer } from '@trace/shared/contracts/candidate';
import { useId, useState } from 'react';
import { isOffline, type CandidateApi } from '../api';
import { COPY } from '../copy';
import type { PhotoChoice, UnavailableWhy } from '../flow';
import { startWindowText } from '../schedule/time';
import { ErrorSummary, StepHeading, ui } from '../ui';

/** When the start was sent and answered, for the server-clock offset and the stream's first contact (W2-11). */
export interface StartTimes {
  sentAt: number;
  receivedAt: number;
  sentAtMono: number;
}

interface Props {
  api: CandidateApi;
  lobbyToken: string;
  photo: PhotoChoice;
  /** The start went through: the app opens the test, the receipt or the "on hold" screen. */
  onStarted(answer: SessionStartAnswer, times: StartTimes): Promise<void>;
  onBlocked(): void;
  onUnavailable(why: UnavailableWhy): void;
  onStepError(): void;
  /** M2: a drive invitation's schedule (absent for D1 rows). */
  schedule?: CandidateSchedule | undefined;
}

/** Fullscreen is asked for, never required (RT-14): a refusal or a missing API changes nothing. */
const askFullscreen = () => {
  try {
    const el = document.documentElement;
    if (document.fullscreenElement === null && typeof el.requestFullscreen === 'function') {
      void el.requestFullscreen().catch(() => undefined);
    }
  } catch {
    // tolerated
  }
};

export function RulesStep(props: Props) {
  const { api, lobbyToken, photo } = props;
  const checkId = useId();
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startWindow = props.schedule === undefined ? null : startWindowText(props.schedule);

  const start = async () => {
    if (!ack) {
      setError(COPY.rules.mustAck);
      return;
    }
    askFullscreen();
    setBusy(true);
    setError(null);
    const sentAtMono = performance.now();
    const sentAt = Date.now();
    const res = await api.start(lobbyToken, { rulesAcknowledged: true, photo });
    const receivedAt = Date.now();
    // Busy until the next screen shows: answers an earlier page left on this device may have to go first (W2-8).
    if (res.ok) return props.onStarted(res.value, { sentAt, receivedAt, sentAtMono });
    setBusy(false);
    if (res.code === 'not_eligible') return props.onBlocked();
    if (res.code === 'outside_start_window') return setError(COPY.rules.outsideWindow);
    if (res.code === 'closed') return props.onUnavailable('closed');
    if (res.code === 'link_expired') return props.onUnavailable('expired');
    if (res.code === 'link_revoked') return props.onUnavailable('revoked');
    if (
      res.code === 'step_required' ||
      res.code === 'superseded' ||
      res.code === 'token_invalid' ||
      res.code === 'token_expired'
    )
      return props.onStepError();
    if (res.status === 429) return setError(COPY.rules.wait(res.retryAfterSeconds));
    setError(isOffline(res) ? COPY.error.network : COPY.error.generic);
  };

  return (
    <section>
      <StepHeading>{COPY.rules.title}</StepHeading>
      <p className={ui.text}>{COPY.rules.intro}</p>
      {startWindow === null ? null : <p className={ui.text}>{startWindow}</p>}
      <ErrorSummary message={error} />
      <ul className={ui.list}>
        {COPY.rules.items.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ul>
      <div className={ui.check}>
        <input
          id={checkId}
          type="checkbox"
          checked={ack}
          onChange={(e) => setAck(e.target.checked)}
        />
        <label htmlFor={checkId}>{COPY.rules.ackLabel}</label>
      </div>
      <div className={ui.actions}>
        <button type="button" className={ui.button} onClick={() => void start()} disabled={busy}>
          {COPY.rules.start}
        </button>
      </div>
    </section>
  );
}

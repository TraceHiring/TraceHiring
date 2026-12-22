// Drive times as a candidate reads them (specs/m2-scheduling-invites.md §6.5, E13): the server's instants, shown in
// India time with an "IST" suffix. The app never decides a phase from the device clock; it only prints the times the
// edge sent. Nothing here is about other candidates (rule 5).
import type { CandidateSchedule } from '@trace/shared/contracts/candidate';
import { COPY } from '../copy';

/** `1 Dec 2026, 10:00 am IST`; the raw instant if the browser cannot format it. */
export const istTime = (iso: string): string => {
  try {
    const format = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    return COPY.schedule.ist(format.format(new Date(iso)));
  } catch {
    return iso;
  }
};

/** One instant in a `<time>` element (its machine-readable value is the server's ISO time). */
export function When({ iso }: { iso: string }) {
  return <time dateTime={iso}>{istTime(iso)}</time>;
}

/**
 * When a first start is accepted (R5-63): a scheduled slot from its start, an open window from its opening, until
 * the end of the start window. Null when the schedule names no end.
 */
export const startWindowText = (schedule: CandidateSchedule): string | null => {
  const until = schedule.startWindowEndsAt;
  if (until === undefined) return null;
  const from = schedule.mode === 'scheduled' ? schedule.slotStartsAt : schedule.lobbyOpensAt;
  return from === undefined
    ? COPY.rules.startUntil(istTime(until))
    : COPY.rules.startBetween(istTime(from), istTime(until));
};

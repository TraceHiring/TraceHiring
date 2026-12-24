// Times as a candidate reads them (specs/m2-scheduling-invites.md §6.5, E13; specs/m3b-candidate-experience.md §4.5): the server's
// instants, shown in India time with an "IST" suffix, in the language of the page and in Western digits. The app never decides a
// phase from the device clock; it only prints the times the edge sent. Nothing here is about other candidates (rule 5).
import type { CandidateSchedule } from '@trace/shared/contracts/candidate';
import { say, type Language } from '../i18n/define';
import { useLanguage } from '../i18n/language';
import { scheduleCopy } from './copy';

/** In India time; the raw instant if the browser cannot format it. */
const inIndia = (
  iso: string,
  locale: 'en-IN' | 'hi-IN-u-nu-latn',
  options: Intl.DateTimeFormatOptions,
): string => {
  try {
    const format = new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Kolkata', ...options });
    return format.format(new Date(iso));
  } catch {
    return iso;
  }
};

/** `12 December 2026` */
export const istDate = (iso: string, language: Language): string =>
  inIndia(iso, language === 'hi' ? 'hi-IN-u-nu-latn' : 'en-IN', { dateStyle: 'long' });

/** `4:12 pm IST`; in Hindi the part of the day stands before the hour. */
export const istClock = (iso: string, language: Language): string =>
  say(scheduleCopy['time.ist'], language, {
    time:
      language === 'hi'
        ? inIndia(iso, 'hi-IN-u-nu-latn', {
            hour: 'numeric',
            minute: '2-digit',
            hour12: true,
            dayPeriod: 'short',
          })
        : inIndia(iso, 'en-IN', { timeStyle: 'short' }),
  });

/** `1 Dec 2026, 10:00 am IST`; the raw instant if the browser cannot format it. */
export const istTime = (iso: string, language: Language = 'en'): string => {
  if (Number.isNaN(Date.parse(iso))) return iso;
  if (language === 'hi') return `${istDate(iso, 'hi')}, ${istClock(iso, 'hi')}`;
  const time = inIndia(iso, 'en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  return say(scheduleCopy['time.ist'], 'en', { time });
};

/** One instant in a `<time>` element (its machine-readable value is the server's ISO time). */
export function When({ iso }: { iso: string }) {
  const { language } = useLanguage();
  return <time dateTime={iso}>{istTime(iso, language)}</time>;
}

/**
 * When a first start is accepted (R5-63): a scheduled slot from its start, an open window from its opening, until
 * the end of the start window. Null when the schedule names no end.
 */
export const startWindowText = (
  schedule: CandidateSchedule,
  language: Language = 'en',
): string | null => {
  const until = schedule.startWindowEndsAt;
  if (until === undefined) return null;
  const from = schedule.mode === 'scheduled' ? schedule.slotStartsAt : schedule.lobbyOpensAt;
  return from === undefined
    ? say(scheduleCopy['schedule.startUntil'], language, { until: istTime(until, language) })
    : say(scheduleCopy['schedule.startBetween'], language, {
        from: istTime(from, language),
        until: istTime(until, language),
      });
};

// What the candidate is invited to and how long it takes, before a code is asked for (specs/d1-demo-slice.md §4.1).
import { useCopy, useDurations } from '../i18n/language';
import { lobbyCopy } from '../lobby/copy';
import { ui } from '../ui';

export function Invited({
  title,
  durationMinutes,
}: {
  title: string | undefined;
  durationMinutes: number | undefined;
}) {
  const t = useCopy(lobbyCopy);
  const { minutes } = useDurations();
  const what = title === undefined ? t('otp.invited') : t('otp.invitedTo', { title });
  const takes =
    durationMinutes === undefined ? '' : ` ${t('otp.takes', { time: minutes(durationMinutes) })}`;
  return <p className={ui.text}>{what + takes}</p>;
}

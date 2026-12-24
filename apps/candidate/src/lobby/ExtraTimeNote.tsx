// What came of a request for extra time, told before the timer starts (specs/m3b-candidate-experience.md B-11): a candidate without a
// drive gets no message, so this is where they learn it. Whoever asked for none sees nothing.
import type { LobbyContext } from '@trace/shared/contracts/candidate';
import { useCopy } from '../i18n/language';
import { ui } from '../ui';
import { lobbyCopy } from './copy';

export function ExtraTimeNote({ lobby }: { lobby: LobbyContext | null }) {
  const t = useCopy(lobbyCopy);
  const pct = lobby?.extraTime?.grantedPct ?? null;
  if (pct === null) return null;
  return <p className={ui.text}>{pct > 0 ? t('extra.added', { pct }) : t('extra.none')}</p>;
}

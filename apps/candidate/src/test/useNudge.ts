// The full-screen reminder (specs/m3b-candidate-experience.md B-26, W0-25): only on a computer, only in a test that notes when
// full screen is left, at most three times, and as help. The number of each goes to the edge, which counts too.
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { onComputer } from '../fullscreen';
import type { MomentBody } from './outbox';

export const NUDGES_MAX = 3;

interface NudgeDeps {
  /** How many the session has shown; undefined: this test keeps no full-screen exits, so there is no reminder at all. */
  shown: number | undefined;
  /** The page itself leaves full screen (the test is being submitted or is over). */
  leaving(): boolean;
  emit(event: MomentBody): void;
}

export const useNudge = ({ shown, leaving, emit }: NudgeDeps) => {
  const [open, setOpen] = useState(false);
  const count = useRef(0);
  /** The last one, until full screen is back. */
  const waiting = useRef<number | null>(null);
  const inFullscreen = useRef(false);

  useEffect(() => {
    count.current = Math.max(count.current, shown ?? 0);
  }, [shown]);

  const changed = useEffectEvent(() => {
    const was = inFullscreen.current;
    const is = document.fullscreenElement !== null;
    inFullscreen.current = is;
    if (is) {
      setOpen(false);
      if (waiting.current !== null) emit({ kind: 'nudge.corrected', nudgeNo: waiting.current });
      waiting.current = null;
      return;
    }
    if (!was || shown === undefined || leaving() || !onComputer()) return;
    if (count.current >= NUDGES_MAX) return;
    count.current += 1;
    waiting.current = count.current;
    emit({ kind: 'nudge.shown', nudgeNo: count.current, key: 'fullscreen_exit' });
    setOpen(true);
  });
  useEffect(() => {
    inFullscreen.current = document.fullscreenElement !== null;
    const listener = () => changed();
    document.addEventListener('fullscreenchange', listener);
    return () => document.removeEventListener('fullscreenchange', listener);
  }, []);

  return { open, close: () => setOpen(false) };
};

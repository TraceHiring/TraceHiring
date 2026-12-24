// One request at a time from a screen: a second press or a second submit in the same moment, before the button is drawn as
// disabled, does nothing. A browser takes the focus from a button that is switched off; when the work is over the button gets it
// back, unless it is gone or the candidate is somewhere else by then.
import { useCallback, useEffect, useRef, useState } from 'react';

export const useBusy = (): [busy: boolean, run: (work: () => Promise<void>) => Promise<void>] => {
  const running = useRef(false);
  const pressed = useRef<Element | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (busy) return;
    const button = pressed.current;
    pressed.current = null;
    if (!(button instanceof HTMLElement) || !button.isConnected) return;
    if (document.activeElement === document.body) button.focus();
  }, [busy]);
  const run = useCallback(async (work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    pressed.current = document.activeElement;
    setBusy(true);
    try {
      await work();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return [busy, run];
};

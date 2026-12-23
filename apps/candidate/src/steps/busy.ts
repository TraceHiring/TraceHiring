// One request at a time from a screen: a second press or a second submit in the same moment, before the button is drawn as
// disabled, does nothing.
import { useCallback, useRef, useState } from 'react';

export const useBusy = (): [busy: boolean, run: (work: () => Promise<void>) => Promise<void>] => {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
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

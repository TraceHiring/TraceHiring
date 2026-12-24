// A warning before a reload or a closed tab, only where it would cost the candidate something (founder, M3A-REV-21): offline, the
// page would not come back, and after two minutes its session asks for the link and a new code. The browser shows its own
// words. This file knows of nothing else that can happen on the way out, and does nothing there (B-27).
import { useEffect } from 'react';

const ask = (event: BeforeUnloadEvent): void => {
  event.preventDefault();
  event.returnValue = true; // older browsers
};

export const useLeaveWarning = (active: boolean): void => {
  useEffect(() => {
    if (!active) return;
    globalThis.addEventListener('beforeunload', ask);
    return () => globalThis.removeEventListener('beforeunload', ask);
  }, [active]);
};

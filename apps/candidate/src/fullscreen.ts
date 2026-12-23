// Full screen is asked for inside a click, on a computer (specs/m3b-candidate-experience.md §3.3, B-26), and never required: a
// refusal or a missing API changes nothing (RT-14).
/** A device with a mouse or a touchpad: a phone has no window to leave. */
export const onComputer = (): boolean => {
  try {
    return globalThis.matchMedia('(pointer: fine)').matches;
  } catch {
    return false;
  }
};

export const leaveFullscreen = (): void => {
  try {
    if (document.fullscreenElement !== null && typeof document.exitFullscreen === 'function') {
      void document.exitFullscreen().catch(() => undefined);
    }
  } catch {
    // tolerated
  }
};

export const askFullscreen = (): void => {
  try {
    const el = document.documentElement;
    if (!onComputer() || document.fullscreenElement !== null) return;
    if (typeof el.requestFullscreen === 'function') {
      void el.requestFullscreen().catch(() => undefined);
    }
  } catch {
    // tolerated
  }
};

// What the device check finds out (specs/m3b-candidate-experience.md B-6, B-36, §3.2). Every probe has a limit and an answer for
// "unknown"; none can stop the candidate. Of all this only the DeviceCheckSummary leaves the device: no user-agent text, no
// device name or id, no picture and no sound.
import type { DeviceCheckSummary } from '@trace/shared/contracts/candidate';
import { DEVICE_TIER_POLICY_V1, deviceTier, type DeviceTier } from '@trace/shared/device-policy';

export type Browser = DeviceCheckSummary['browser'];
export type InputMethod = DeviceCheckSummary['inputMethod'];
export type NetworkSpeed = DeviceCheckSummary['network'];

/** More special names first: most browsers also call themselves Chrome and Safari. */
const FAMILIES: [Browser['family'], RegExp][] = [
  ['edge', /\bEdg(?:e|A|iOS)?\/(\d{1,4})/],
  ['opera', /\bOPR\/(\d{1,4})/],
  ['samsung', /\bSamsungBrowser\/(\d{1,4})/],
  ['firefox', /\b(?:Firefox|FxiOS)\/(\d{1,4})/],
  ['chrome', /\b(?:Chrome|CriOS)\/(\d{1,4})/],
  ['safari', /\bVersion\/(\d{1,4})[\d.]* (?:Mobile\/\w+ )?Safari\//],
];
export const browserOf = (userAgent: string): Browser => {
  for (const [family, pattern] of FAMILIES) {
    const major = pattern.exec(userAgent)?.[1];
    if (major !== undefined) return { family, major: Number(major) };
  }
  return { family: 'other', major: null };
};
/** `ok`: on the supported list. `best_effort`: Safari. `other`: nobody has tried it. */
export const browserFit = ({ family }: Browser): 'ok' | 'best_effort' | 'other' =>
  family === 'safari' ? 'best_effort' : family === 'other' ? 'other' : 'ok';

export const NETWORK_LIMIT_MS = 10_000;
/** For 64 KiB up and 64 KiB down together: above the first about 512 kbit/s or less, below the second 2 Mbit/s or more. */
const SLOW_FROM_MS = 2_000;
const FAST_UP_TO_MS = 500;
export const networkSpeed = (ms: number | null): NetworkSpeed => {
  if (ms === null || !Number.isFinite(ms)) return 'unknown';
  if (ms > SLOW_FROM_MS) return 'slow';
  return ms <= FAST_UP_TO_MS ? 'fast' : 'ok';
};
export const probeNetwork = async (
  netcheck: () => Promise<number | null>,
): Promise<NetworkSpeed> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Longer than the limit is an answer too: it is slow.
  const limit = new Promise<number>((resolve) => {
    timer = setTimeout(() => resolve(NETWORK_LIMIT_MS), NETWORK_LIMIT_MS);
  });
  try {
    return networkSpeed(await Promise.race([netcheck(), limit]));
  } catch {
    return 'unknown';
  } finally {
    clearTimeout(timer);
  }
};

/** The best of the runs that came in time (E28). Calls back once, and never after the returned function was called. */
export const probeSpeed = (onTier: (tier: DeviceTier) => void): (() => void) => {
  const runs: number[] = [];
  let worker: Worker | null = null;
  let over = false;
  const stop = () => {
    over = true;
    clearTimeout(timer);
    worker?.terminate();
  };
  const finish = () => {
    if (over) return;
    stop();
    onTier(deviceTier(runs));
  };
  const timer = setTimeout(finish, DEVICE_TIER_POLICY_V1.benchmarkMaxMs);
  try {
    worker = new Worker(new URL('./benchmark.worker.ts', import.meta.url), { type: 'module' });
    worker.onerror = finish;
    worker.onmessage = ({ data }: MessageEvent<{ ms: number }>) => {
      runs.push(data.ms);
      if (runs.length >= DEVICE_TIER_POLICY_V1.runs) finish();
    };
  } catch {
    clearTimeout(timer);
    queueMicrotask(finish);
  }
  return stop;
};

/** What a key or a composition says about how this candidate types. */
export const inputMethodOf = (event: 'key' | 'composition', touch: boolean): InputMethod => {
  if (touch) return 'touch'; // an on-screen keyboard composes too
  return event === 'composition' ? 'ime' : 'keyboard';
};
export const isTouchDevice = (): boolean => {
  try {
    return globalThis.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
};

/** Mean brightness below this, of 255, gives the advice about light. It is shown and goes nowhere (W0-26). */
const DARK_BELOW = 60;
/** `pixels`: RGBA. */
export const isDark = (pixels: Uint8ClampedArray): boolean => {
  let sum = 0;
  for (let i = 0; i < pixels.length; i += 4)
    sum +=
      0.2126 * (pixels[i] ?? 0) + 0.7152 * (pixels[i + 1] ?? 0) + 0.0722 * (pixels[i + 2] ?? 0);
  return pixels.length > 0 && sum / (pixels.length / 4) < DARK_BELOW;
};

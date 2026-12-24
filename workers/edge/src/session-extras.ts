// What a session pins at its first start besides its package (specs/m3b-candidate-experience.md B-10, B-12, B-36, §3.4, W0-21):
// the granted extra time, the three accommodation flags, the device summary and the employer's support contact. A later login
// never changes them. Pure.
import type { TestPackage } from '@trace/shared/contracts/candidate';
import { pageFlags, type SessionStartExtras } from '@trace/shared/contracts/m3b';
import type { PackageV2, V2Header } from './session-core-v2.js';

export type Extras = SessionStartExtras;

const share = (seconds: number, pct: number): number => Math.floor((seconds * pct) / 100);

/**
 * The extra seconds of a package at `pct` (B-12): the floor of the total, or, when its sections have their own clocks, the
 * sum of each section's floor, which is the time the clocks give.
 */
export const extraTimeOf = (pkg: TestPackage | PackageV2, pct: number): number => {
  const limits = pkg.sections.flatMap((s) =>
    'timeLimitSeconds' in s ? (s.timeLimitSeconds ?? []) : [],
  );
  if (limits.length === 0) return share(pkg.durationSeconds, pct);
  return limits.reduce((sum, limit) => sum + share(limit, pct), 0);
};

/** The header with each section's time limit scaled (B-12): every section clock reads it from there. */
export const scaledHeader = (header: V2Header, pct: number): V2Header => ({
  ...header,
  sections: header.sections.map((meta) => {
    const limit = meta.section.timeLimitSeconds;
    if (limit === undefined) return meta;
    const section: PackageV2['sections'][number] = {
      ...meta.section,
      timeLimitSeconds: limit + share(limit, pct),
    };
    return { ...meta, section };
  }),
});

/**
 * What the candidate's own view shows of them (a session stored before M3b has none). The flags steer the camera and the
 * microphone of a running test; a finished session's view leaves them out.
 */
export const extrasView = (extras: Extras | undefined, finished: boolean) => ({
  extraTimeSeconds: extras?.extraTimeSeconds ?? 0,
  ...(extras === undefined ? {} : { support: extras.support }),
  // M4 A4-13: the page's own three; that the candidate types with a help never leaves the edge.
  ...(extras === undefined || finished ? {} : { accommodationFlags: pageFlags(extras.flags) }),
});

/**
 * What every mirror message carries of them (§3.4): that an accommodation applied, never which one (W0-19). Nothing for a
 * session stored before M3b, whose row was made without.
 */
export const extrasMirror = (extras: Extras | undefined) =>
  extras === undefined
    ? {}
    : {
        extraTimeSeconds: extras.extraTimeSeconds,
        accommodationApplied: extras.flags.applied,
        device: extras.device,
      };

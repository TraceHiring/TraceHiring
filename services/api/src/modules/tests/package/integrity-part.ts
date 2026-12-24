// What the integrity side puts into a test's package (specs/m4-capture-integrity.md §12.2). Owned by M4 (stream S6); core.ts asks it.
// Pure: settings in, fields out. A bad draft is a `problem`, never a throw.
import { captureSignalsFor, type IntegritySettingValues } from '@trace/shared';
import type { PackageIntegrityV4 } from '@trace/shared/contracts/m4';

export interface IntegrityPartInput {
  settings: IntegritySettingValues;
  catalogVersion: string;
  /** ruleset_versions.integrity_bundle; null is b1. */
  bundle: 'b1' | 'b2' | null;
}
export type IntegrityPart =
  | {
      ok: true;
      captureSignals: string[];
      /** Only for bundle b2: its presence makes the package v4. */
      integrity?: PackageIntegrityV4;
    }
  | { ok: false; problem: 'no_settings' };

export const integrityPart = ({
  settings,
  catalogVersion,
  bundle,
}: IntegrityPartInput): IntegrityPart => {
  // The bridge knows b1 only, and no ruleset has b2 yet: M4's Wave 0 adds both together.
  if (bundle === 'b2') return { ok: false, problem: 'no_settings' };
  try {
    return { ok: true, captureSignals: captureSignalsFor(settings, catalogVersion) };
  } catch {
    return { ok: false, problem: 'no_settings' };
  }
};

// The integrity settings of bundle b2 (specs/m4-capture-integrity.md §5.2, §6.1), exported as "@trace/shared/contracts/m4-settings". A
// file of its own, because the candidate's side imports contracts-m4.ts and has no business with an org's contracts. Owned by M4.
import { z } from 'zod';
import { ALWAYS_LOCKED_SETTINGS, INTEGRITY_SETTING_VALUES, PresetKey } from './contracts-m1.js';
import { SIGNAL_NAMES_V2, SIGNALS_V2, type SignalV2 } from './signal-catalog.js';

// ---- Settings of catalog m4-settings-v1 (§5.2, §6.1; the database seed is the source, rls_m4_rulesets pins it) ---------------

export const SETTINGS_CATALOG_V4 = 'm4-settings-v1';
/** M1's thirteen, then the one that M4 adds. */
export const SETTING_VALUES_V4 = {
  ...INTEGRITY_SETTING_VALUES,
  coverage_minimum: ['on', 'off'],
} as const;
type SettingName = keyof typeof SETTING_VALUES_V4;
const SETTING_NAMES = Object.keys(SETTING_VALUES_V4) as [SettingName, ...SettingName[]];
export const SettingKeyV4 = z.enum(SETTING_NAMES);
export type SettingKeyV4 = z.infer<typeof SettingKeyV4>;
export const SettingValuesV4 = z.strictObject(
  Object.fromEntries(
    SETTING_NAMES.map((key) => [
      key,
      z.enum(SETTING_VALUES_V4[key] as unknown as [string, ...string[]]),
    ]),
  ) as { [K in SettingName]: z.ZodEnum<{ [V in (typeof SETTING_VALUES_V4)[K][number]]: V }> },
);
export type SettingValuesV4 = z.infer<typeof SettingValuesV4>;

/** The three presets, version 2: version 1 and the new setting, on in Strict alone. */
const STANDARD: SettingValuesV4 = {
  calibration_warmup: 'on',
  typing_provenance: 'on',
  burst_after_tab: 'on',
  fullscreen_tab_focus: 'warn_first',
  single_screen: 'off',
  camera_face_presence: 'on',
  mic_speech_presence: 'off',
  explain_probe: 'off',
  question_copy: 'on',
  paste_written: 'allowed_logged',
  integrity_review_scope: 'shortlist_only',
  accommodations: 'on',
  id_verification: 'off',
  coverage_minimum: 'off',
};
export const PRESETS_V2: Readonly<Record<PresetKey, Readonly<SettingValuesV4>>> = Object.freeze({
  strict: Object.freeze({
    ...STANDARD,
    fullscreen_tab_focus: 'on',
    single_screen: 'on',
    mic_speech_presence: 'on',
    explain_probe: 'on',
    paste_written: 'blocked',
    coverage_minimum: 'on',
  }),
  standard: Object.freeze(STANDARD),
  open_book: Object.freeze({
    ...STANDARD,
    burst_after_tab: 'off',
    fullscreen_tab_focus: 'off',
    camera_face_presence: 'off',
    question_copy: 'off',
  }),
});

/** PUT …/tests/:testId/integrity for a draft whose catalog is m4-settings-v1. */
export const IntegritySettingsRequestV4 = z.strictObject({
  presetKey: PresetKey.nullable(),
  values: SettingValuesV4,
});
export type IntegritySettingsRequestV4 = z.infer<typeof IntegritySettingsRequestV4>;
/** The settings screen shows the catalog that the database names (A4-45); a draft of the old one answers M1's view. */
export const IntegritySettingsViewV4 = z
  .strictObject({
    catalogVersion: z.literal(SETTINGS_CATALOG_V4),
    presetKey: PresetKey.nullable(),
    values: SettingValuesV4,
    locked: z.partialRecord(SettingKeyV4, z.enum(['admin', 'always'])),
    candidateSummary: z.array(z.string().min(1).max(300)).max(30),
    stored: z.boolean(),
  })
  .refine(
    (view) =>
      SETTING_NAMES.every(
        (key) =>
          (ALWAYS_LOCKED_SETTINGS as readonly string[]).includes(key) ===
          (view.locked[key] === 'always'),
      ),
    { message: 'always-locked settings, and only they, are locked as always' },
  );
export type IntegritySettingsViewV4 = z.infer<typeof IntegritySettingsViewV4>;

/** A lock on a setting of this catalog, by an admin: M1's rules, one setting more (AT-M4-34). */
const lockFits = (lock: { settingKey: SettingKeyV4; lockedValue: string }): boolean =>
  !(ALWAYS_LOCKED_SETTINGS as readonly string[]).includes(lock.settingKey) &&
  (SETTING_VALUES_V4[lock.settingKey] as readonly string[]).includes(lock.lockedValue);
const LOCK_MESSAGE = { message: 'a lockable setting and one of its own values' };
const LockFields = z.strictObject({
  settingKey: SettingKeyV4,
  lockedValue: z.string().min(1).max(40),
});
export const IntegrityLockCreateRequestV4 = LockFields.refine(lockFits, LOCK_MESSAGE);
export type IntegrityLockCreateRequestV4 = z.infer<typeof IntegrityLockCreateRequestV4>;
export const IntegrityLockViewV4 = LockFields.extend({
  id: z.uuid(),
  lockedBy: z.uuid().nullable(),
  lockedAt: z.iso.datetime({ offset: true }),
}).refine(lockFits, LOCK_MESSAGE);
export type IntegrityLockViewV4 = z.infer<typeof IntegrityLockViewV4>;
export const IntegrityLockListResponseV4 = z.strictObject({
  locks: z
    .array(IntegrityLockViewV4)
    .max(SETTING_NAMES.length - ALWAYS_LOCKED_SETTINGS.length)
    .refine((locks) => new Set(locks.map((l) => l.settingKey)).size === locks.length, {
      message: 'one lock per setting',
    }),
});
export type IntegrityLockListResponseV4 = z.infer<typeof IntegrityLockListResponseV4>;

/** What a page of a test with these settings may send, in catalog order (`captureSignals`). */
export const captureSignalsV4 = (settings: SettingValuesV4): SignalV2[] =>
  SIGNAL_NAMES_V2.filter((sig) => {
    const setting = SIGNALS_V2[sig];
    return setting === null || settings[setting] !== 'off';
  });

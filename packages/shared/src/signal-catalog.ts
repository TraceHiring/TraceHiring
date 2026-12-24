// The versioned client-signal catalog (spec §4.6, §5.2). The client sends neither tier nor validated: the integrity
// job stamps each signal from the catalog of the message's signalCatalogVersion, and `capturedFamilies` is the
// catalog's family list minus each family whose every kind the ruleset's signal settings switch off (M1 R5-23 a,
// R5-52 f; D1 rulesets switch none off). Every client signal is T3 (rule 3). `validated` mirrors rule table v1
// (docs/progress/d1-wave0-drafts/m3/d1-v1.json): only paste/drop and untrusted_input can raise the band;
// tab_hidden and fullscreen_exit are context only (D1-6). A test cross-checks both against the rule table and the
// ClientSignal contract.

export const SIGNAL_CATALOG_VERSION = 'd1-signals-v1';

type SignalEntry = Readonly<{
  family: 'paste' | 'input_origin' | 'focus';
  tier: 'T3';
  validated: boolean;
}>;
const entry = (family: SignalEntry['family'], validated: boolean): SignalEntry =>
  Object.freeze({ family, tier: 'T3', validated });

export const SIGNAL_CATALOG = Object.freeze({
  version: SIGNAL_CATALOG_VERSION,
  families: Object.freeze(['paste', 'input_origin', 'focus'] as const),
  signals: Object.freeze({
    paste: entry('paste', true),
    drop: entry('paste', true),
    untrusted_input: entry('input_origin', true),
    tab_hidden: entry('focus', false),
    fullscreen_exit: entry('focus', false),
  }),
});
export type SignalCatalog = typeof SIGNAL_CATALOG;
export type CatalogSignal = keyof SignalCatalog['signals'];

/** The catalog of a mirror message's signalCatalogVersion; an unknown version is an error, never a default. */
export function signalCatalog(version: string): SignalCatalog {
  if (version !== SIGNAL_CATALOG_VERSION) throw new Error('unknown signal catalog version');
  return SIGNAL_CATALOG;
}

// ---- Bundle b2 (specs/m4-capture-integrity.md §4.4, §5.4, §6.2; rulings A4-8, spec 4.6 "the ten families") ----------------------
// Two lists, because a page reports one thing and the rules read another: `SIGNALS_V2` is what a page of a b2 test may send, by the
// name on the wire (the names of `captureSignals`); `SIGNAL_KINDS_V2` is what `integrity.signals` stores. The database holds both
// again (catalog m4-settings-v1, the CHECK of integrity.signals.kind): rls_m4_rulesets and the sync tests compare them.

export const SIGNAL_CATALOG_VERSION_V2 = 'm4-signals-v1';

/** The families of rule table m4-v1. `photo` and `screen` have no rule: they touch the evidence strength alone. */
export const FAMILIES_V2 = Object.freeze([
  ...(['paste', 'input_origin', 'replay', 'content', 'similarity', 'provenance'] as const),
  ...(['focus', 'camera', 'photo', 'screen'] as const),
] as const);
export type FamilyV2 = (typeof FAMILIES_V2)[number];

/** The settings of catalog m4-settings-v1 that switch a signal. */
export type SignalSetting =
  | 'paste_written'
  | 'typing_provenance'
  | 'burst_after_tab'
  | 'fullscreen_tab_focus'
  | 'question_copy'
  | 'single_screen'
  | 'camera_face_presence'
  | 'mic_speech_presence';

/** What a page may send, and the setting that switches it off; null: always on. */
export const SIGNALS_V2 = Object.freeze({
  paste: 'paste_written',
  drop: 'paste_written',
  untrusted_input: 'typing_provenance',
  tab_hidden: 'fullscreen_tab_focus',
  fullscreen_exit: 'fullscreen_tab_focus',
  question_copy: 'question_copy',
  input_nokey: 'typing_provenance',
  'face.absent': 'camera_face_presence',
  'face.second': 'camera_face_presence',
  'face.stat': 'camera_face_presence',
  'camera.state': 'camera_face_presence',
  'camera.calibrated': 'camera_face_presence',
  'media.missed': 'camera_face_presence',
  'speech.stat': 'mic_speech_presence',
  'screen.extended': 'single_screen',
  marker: null,
} as const satisfies Readonly<Record<string, SignalSetting | null>>);
export type SignalV2 = keyof typeof SIGNALS_V2;
export const SIGNAL_NAMES_V2 = Object.freeze(Object.keys(SIGNALS_V2) as SignalV2[]);

type KindEntry = Readonly<{
  /** Who says so: the page (T3), the session's object, or the deriver. */
  origin: 'client' | 'do' | 'derived';
  /** The family of its rule in m4-v1, or null: context by construction. */
  family: FamilyV2 | null;
  /** The setting that switches it off; null: none does. */
  setting: SignalSetting | null;
}>;
const kind = (
  origin: KindEntry['origin'],
  family: KindEntry['family'],
  setting: KindEntry['setting'] = null,
): KindEntry => Object.freeze({ origin, family, setting });

/** Every kind a b2 session can store. A kind without a family is in no rule and can never raise a band. */
export const SIGNAL_KINDS_V2 = Object.freeze({
  // As the page sent them
  paste: kind('client', 'paste', 'paste_written'),
  drop: kind('client', 'paste', 'paste_written'),
  untrusted_input: kind('client', 'input_origin', 'typing_provenance'),
  tab_hidden: kind('client', null, 'fullscreen_tab_focus'),
  fullscreen_exit: kind('client', null, 'fullscreen_tab_focus'),
  question_copy: kind('client', 'paste', 'question_copy'),
  input_nokey: kind('client', null, 'typing_provenance'),
  face_absent_raw: kind('client', null, 'camera_face_presence'),
  second_face_raw: kind('client', null, 'camera_face_presence'),
  speech: kind('client', null, 'mic_speech_presence'),
  screen_extended: kind('client', null, 'single_screen'),
  marker: kind('client', null),
  // Facts of the session's object
  connectivity_gap: kind('do', null),
  nonce_unknown: kind('do', 'replay'),
  clock_inconsistent: kind('do', 'replay'),
  strict_pause: kind('do', null),
  media_missed: kind('do', null, 'camera_face_presence'),
  probe_not_possible: kind('do', null),
  // Worked out by derive-1
  assisted_input: kind('derived', null, 'typing_provenance'),
  replay_mismatch: kind('derived', 'replay'),
  focus_exits: kind('derived', 'focus', 'fullscreen_tab_focus'),
  burst_after_return: kind('derived', 'provenance', 'burst_after_tab'),
  retyping: kind('derived', 'provenance', 'typing_provenance'),
  provenance_unusable: kind('derived', null, 'typing_provenance'),
  face_absent: kind('derived', 'camera', 'camera_face_presence'),
  second_face: kind('derived', 'camera', 'camera_face_presence'),
  second_speaker: kind('derived', null),
  help_windows: kind('derived', null),
  first_input: kind('derived', null),
  first_speech: kind('derived', null),
  similarity: kind('derived', 'similarity'),
  copied_stream: kind('derived', 'replay'),
  stream_was_copied: kind('derived', null),
  duplicate_material: kind('derived', null),
  grader_instruction: kind('derived', 'content'),
  probe_result: kind('derived', 'content'),
} as const satisfies Readonly<Record<string, KindEntry>>);
export type SignalKindV2 = keyof typeof SIGNAL_KINDS_V2;
export const SIGNAL_KIND_NAMES_V2 = Object.freeze(Object.keys(SIGNAL_KINDS_V2) as SignalKindV2[]);

/** These four are one thing to a person: "matched another submission in this drive" (rule 5, A4-36). */
export const MATCH_KINDS = Object.freeze([
  ...(['similarity', 'copied_stream', 'stream_was_copied', 'duplicate_material'] as const),
] as const satisfies readonly SignalKindV2[]);
/** The public name of the four in the timeline, and the constants that stand in the place of the rule and its tier. */
export const MATCHED_SUBMISSION = Object.freeze({
  kind: 'matched_submission',
  family: 'match',
  ruleId: 'M4-MATCH',
  tier: 'T1',
} as const);

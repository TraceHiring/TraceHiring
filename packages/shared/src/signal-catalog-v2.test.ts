// The signals of bundle b2 (specs/m4-capture-integrity.md §4.4, §4.6, §5.4, §6.2). Synthetic data only.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FAMILIES_V2,
  MATCH_KINDS,
  MATCHED_SUBMISSION,
  SIGNAL_CATALOG,
  SIGNAL_KIND_NAMES_V2,
  SIGNAL_KINDS_V2,
  SIGNAL_NAMES_V2,
  SIGNALS_V2,
  type SignalKindV2,
} from './signal-catalog.js';

const spec = readFileSync(
  resolve(import.meta.dirname, '../../..', 'specs/m4-capture-integrity.md'),
  'utf8',
);
/** The words in backticks of one stretch of the spec, split at commas. */
const named = (from: string, to: string): string[] => {
  const start = spec.indexOf(from);
  expect(start, from).toBeGreaterThan(0);
  const part = spec.slice(start, spec.indexOf(to, start));
  return [...part.matchAll(/`([a-z_, /]+)`/g)].flatMap((m) => (m[1] ?? '').split(/[, /]+/));
};

describe('the signals of bundle b2', () => {
  it('has the ten families of spec 4.6, and photo and screen in no rule', () => {
    expect([...FAMILIES_V2]).toEqual([
      ...['paste', 'input_origin', 'replay', 'content', 'similarity', 'provenance'],
      ...['focus', 'camera', 'photo', 'screen'],
    ]);
    const used = new Set(Object.values(SIGNAL_KINDS_V2).map((k) => k.family));
    expect(FAMILIES_V2.filter((f) => !used.has(f))).toEqual(['photo', 'screen']);
    expect(FAMILIES_V2).not.toContain(MATCHED_SUBMISSION.family);
  });

  it('stores exactly the raw kinds and the facts that spec 4.4 names', () => {
    const of = (origin: string) =>
      SIGNAL_KIND_NAMES_V2.filter((k) => SIGNAL_KINDS_V2[k].origin === origin).sort();
    expect(of('client')).toEqual(named('**Raw kinds**', '**DO facts:**').sort());
    const facts = named('**DO facts:**', '(numbered 900,000').sort();
    expect(of('do')).toEqual(facts);
  });

  it('derives exactly the kinds of the table in spec 4.4', () => {
    const start = spec.indexOf('| Derived kind | Definition |');
    const rows = spec
      .slice(start, spec.indexOf('\nCamera kinds exist only', start))
      .split('\n')
      .slice(2)
      .flatMap((row) => [...(row.split('|')[1] ?? '').matchAll(/`([a-z_]+)`/g)].map((m) => m[1]));
    const derived = SIGNAL_KIND_NAMES_V2.filter((k) => SIGNAL_KINDS_V2[k].origin === 'derived');
    expect([...derived].sort()).toEqual(rows.sort());
  });

  it('keeps the five signals of before, and the settings that switch them', () => {
    expect(SIGNAL_NAMES_V2.slice(0, 5)).toEqual(Object.keys(SIGNAL_CATALOG.signals));
    expect(SIGNALS_V2.tab_hidden).toBe(SIGNALS_V2.fullscreen_exit);
    // Leaving the tab once is context: only the derived kind has a rule, and that one waits for the study.
    expect(SIGNAL_KINDS_V2.tab_hidden.family).toBeNull();
  });

  // Written out, so that a changed setting is a decision here and not a slip there (W0-SPEC-16). null: no setting switches it.
  it('knows which setting switches which kind', () => {
    const by: Record<string, string[]> = {};
    for (const k of SIGNAL_KIND_NAMES_V2) {
      (by[SIGNAL_KINDS_V2[k].setting ?? 'none'] ??= []).push(k);
    }
    expect(by).toEqual({
      paste_written: ['paste', 'drop'],
      typing_provenance: [
        ...['untrusted_input', 'input_nokey', 'assisted_input', 'retyping', 'provenance_unusable'],
      ],
      burst_after_tab: ['burst_after_return'],
      fullscreen_tab_focus: ['tab_hidden', 'fullscreen_exit', 'focus_exits'],
      question_copy: ['question_copy'],
      single_screen: ['screen_extended'],
      camera_face_presence: [
        ...['face_absent_raw', 'second_face_raw', 'media_missed', 'face_absent', 'second_face'],
      ],
      mic_speech_presence: ['speech'],
      none: [
        ...['marker', 'connectivity_gap', 'nonce_unknown', 'clock_inconsistent', 'strict_pause'],
        ...['probe_not_possible', 'replay_mismatch', 'second_speaker', 'help_windows'],
        ...['first_input', 'first_speech', 'similarity', 'copied_stream', 'stream_was_copied'],
        ...['duplicate_material', 'grader_instruction', 'probe_result'],
      ],
    });
  });

  it('gives the four kinds of a match one public name', () => {
    expect(MATCH_KINDS.every((k) => SIGNAL_KIND_NAMES_V2.includes(k))).toBe(true);
    expect(SIGNAL_KIND_NAMES_V2).not.toContain(MATCHED_SUBMISSION.kind);
  });

  // The shipped table lives in packages/band-engine, which may import nothing; so the two lists are compared here.
  it('agrees with rule table m4-v1: families, and which kind counts in which', () => {
    const file = resolve(import.meta.dirname, '../..', 'band-engine/src/rules/m4-v1.json');
    const table = JSON.parse(readFileSync(file, 'utf8')) as {
      families: string[];
      rules: { kinds: SignalKindV2[]; family: string }[];
    };
    expect(table.families).toEqual([...FAMILIES_V2]);
    const inRules = Object.fromEntries(
      table.rules.flatMap((r) => r.kinds.map((k) => [k, r.family] as const)),
    );
    const inCatalog = Object.fromEntries(
      SIGNAL_KIND_NAMES_V2.flatMap((k) => {
        const { family } = SIGNAL_KINDS_V2[k];
        return family === null ? [] : [[k, family] as const];
      }),
    );
    expect(inRules).toEqual(inCatalog);
  });

  it('has no kind for what is never built (rule 7)', () => {
    const words = /gaze|emotion|stress|personality|likeness|voiceprint|landmark|address|asn/;
    for (const name of [...SIGNAL_NAMES_V2, ...SIGNAL_KIND_NAMES_V2]) {
      expect(name).not.toMatch(words);
    }
  });
});

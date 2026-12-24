// The contracts of the M4 bridge (specs/m4-capture-integrity.md §6.4, §12.2; bridge.md §9). Synthetic data only.
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { SessionMirrorMessageV2, TestPackageV2, TestPackageV3 } from './contracts-candidate.js';
import {
  IntegrityQueueMessage,
  PROBE_KEY,
  PackageIntegrityV4,
  PackageSignalV4,
  ProbeFileV1,
  TestPackageV4,
} from './contracts-m4.js';
import { signalCatalog } from './signal-catalog.js';

const id = (n: number): string => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (schema: z.ZodType, value: unknown): boolean => schema.safeParse(value).success;

const integrity = {
  ...{ bundle: 'b2', warmup: true, probe: false, camera: true, coverageMinimum: false },
  monitoring: { grid: 6, random: 2, eventMedia: [] },
};
const section = (n: number, patch: object = {}) => ({
  ...{ id: id(70 + n), title: `Section ${n}`, position: n, format: 'mcq', navigation: 'free' },
  ...{ shuffleItems: false, shuffleOptions: false, draw: null },
  ...patch,
});
const base = (n: number, sec: number) => ({
  ...{ sectionId: id(70 + sec), itemVersionId: id(100 + n), itemId: id(200 + n) },
  ...{ prompt: `Question ${n}`, exposureAtPublish: 0 },
});
const mcq = (n: number, sec: number, patch: object = {}) => ({
  ...{ ...base(n, sec), kind: 'mcq' },
  options: [
    { id: 'a', label: 'One' },
    { id: 'b', label: 'Two' },
  ],
  ...patch,
});
const voice = (n: number, sec: number, patch: object = {}) => ({
  ...{ ...base(n, sec), kind: 'voice', prepSeconds: 30, maxAnswerSeconds: 90 },
  ...patch,
});
const typing = (n: number, sec: number, patch: object = {}) => ({
  ...{ ...base(n, sec), kind: 'typing', typing: { passage: 'word '.repeat(50), seconds: 60 } },
  ...patch,
});
const typingSection = (n: number, patch: object = {}) =>
  section(n, {
    ...{ format: 'typing', navigation: 'forward_only', draw: { count: 1, strata: [] } },
    ...patch,
  });
const voiceSection = (n: number) =>
  section(n, { format: 'voice', navigation: 'forward_only', draw: { count: 1, strata: [] } });
const pkg = (v: number, patch: object = {}) => ({
  ...{ v, testVersionId: id(50), rulesetVersionId: id(51), title: 'Synthetic test' },
  ...{ language: 'en', durationSeconds: 1800, heartbeatSeconds: 10 },
  ...{ signalCatalogVersion: 'd1-signals-v1', captureSignals: ['paste'] },
  ...(v === 4 ? { integrity } : {}),
  sections: [section(1)],
  items: [mcq(1, 1)],
  ...patch,
});
const followUps = [1, 2, 3].map((no) => ({ no, text: `Tell me more, ${no}` }));

describe('TestPackageV4 (B-7): the package of bundle b2, whatever its sections are', () => {
  it('takes every kind of section, follow-up questions and a language for each item', () => {
    const full = pkg(4, {
      sections: [section(1), voiceSection(2), typingSection(3)],
      items: [
        mcq(1, 1, { language: 'hi' }),
        voice(2, 2, { followUps }),
        voice(3, 2),
        typing(4, 3),
        typing(5, 3),
      ],
    });
    expect(TestPackageV4.parse(full)).toEqual(full);
    expect(ok(TestPackageV4, pkg(4))).toBe(true);
  });

  it('v4 without integrity is refused, and so is b1', () => {
    expect(ok(TestPackageV4, pkg(4, { integrity: undefined }))).toBe(false);
    expect(ok(TestPackageV4, pkg(4, { integrity: { ...integrity, bundle: 'b1' } }))).toBe(false);
    expect(ok(TestPackageV4, pkg(3, { integrity }))).toBe(false);
  });

  it('v2 and v3 parse as before and refuse the new fields', () => {
    const v3 = (patch: object = {}) =>
      pkg(3, { sections: [voiceSection(1)], items: [voice(1, 1, patch), voice(2, 1)] });
    expect(ok(TestPackageV2, pkg(2))).toBe(true);
    expect(ok(TestPackageV3, v3())).toBe(true);
    for (const patch of [{ language: 'hi' }, { followUps }, { typing: typing(1, 1).typing }]) {
      expect(ok(TestPackageV2, pkg(2, { items: [mcq(1, 1, patch)] }))).toBe(false);
      expect(ok(TestPackageV3, v3(patch))).toBe(false);
    }
    const typed = { sections: [typingSection(1)], items: [typing(1, 1), typing(2, 1)] };
    expect(ok(TestPackageV4, pkg(4, typed))).toBe(true);
    for (const [schema, v] of [[TestPackageV2, 2] as const, [TestPackageV3, 3] as const]) {
      expect(ok(schema, pkg(v, typed))).toBe(false);
      expect(ok(schema, pkg(v, { integrity }))).toBe(false);
    }
  });

  it('a typing item only in a typing section, with its passage and nothing of another kind', () => {
    const one = (sec: object, item: object) =>
      ok(TestPackageV4, pkg(4, { sections: [sec], items: [item] }));
    expect(one(typingSection(1), typing(1, 1))).toBe(true);
    expect(one(section(1), typing(1, 1))).toBe(false);
    expect(one(typingSection(1), mcq(1, 1))).toBe(false);
    expect(one(typingSection(1), typing(1, 1, { typing: undefined }))).toBe(false);
    expect(one(typingSection(1), typing(1, 1, { maxChars: 100 }))).toBe(false);
    expect(one(typingSection(1), typing(1, 1, { options: mcq(1, 1).options }))).toBe(false);
    expect(one(typingSection(1), typing(1, 1, { prepSeconds: 5 }))).toBe(false);
    expect(one(section(1), mcq(1, 1, { typing: typing(1, 1).typing }))).toBe(false);
    expect(one(typingSection(1, { navigation: 'free' }), typing(1, 1))).toBe(false);
    expect(one(typingSection(1, { pasteRule: 'blocked' }), typing(1, 1))).toBe(false);
    const short = { typing: { passage: 'too short', seconds: 60 } };
    expect(one(typingSection(1), typing(1, 1, short))).toBe(false);
  });

  it('follow-up questions: 3 to 10, each with a number of its own, on a voice item only', () => {
    const spoken = (list: object[]) =>
      ok(
        TestPackageV4,
        pkg(4, {
          sections: [voiceSection(1)],
          items: [voice(1, 1, { followUps: list }), voice(2, 1)],
        }),
      );
    expect(spoken(followUps)).toBe(true);
    expect(spoken(followUps.slice(0, 2))).toBe(false);
    expect(spoken([...followUps, { no: 3, text: 'Again' }])).toBe(false);
    expect(ok(TestPackageV4, pkg(4, { items: [mcq(1, 1, { followUps })] }))).toBe(false);
  });

  it('says of the integrity rules only what the test page needs, and nothing of a grade', () => {
    expect(Object.keys(PackageIntegrityV4.shape).sort()).toEqual([
      ...['bundle', 'camera', 'coverageMinimum', 'monitoring', 'probe', 'warmup'],
    ]);
    const extra = { ...integrity, accommodation: true };
    expect(ok(PackageIntegrityV4, extra)).toBe(false);
    expect(ok(TestPackageV4, pkg(4, { items: [typing(1, 1, { typingBenchmark: {} })] }))).toBe(
      false,
    );
  });

  it('may record exactly the signals of today until M4 widens the list', () => {
    const today = Object.keys(signalCatalog('d1-signals-v1').signals).sort();
    expect([...PackageSignalV4.options].sort()).toEqual(today);
  });
});

describe('IntegrityQueueMessage', () => {
  const message = {
    ...{ v: 1, jobKind: 'integrity_band', orgId: id(1), sessionId: id(2) },
    ...{ rulesetVersionId: id(3), cause: 'quality' },
  };
  it('holds ids and a cause, and refuses an unknown key', () => {
    expect(IntegrityQueueMessage.parse(message)).toEqual(message);
    for (const extra of [{ score: 80 }, { meetsCutoff: true }, { band: 'clear' }]) {
      expect(ok(IntegrityQueueMessage, { ...message, ...extra })).toBe(false);
    }
    expect(ok(IntegrityQueueMessage, { ...message, jobKind: 'grade' })).toBe(false);
    expect(ok(IntegrityQueueMessage, { ...message, cause: 'below_cutoff' })).toBe(false);
  });
});

describe('ProbeFileV1', () => {
  const file = {
    ...{ v: 1, sessionId: id(2), item: 3, quote: 'A sentence.', answerSha256: 'a'.repeat(64) },
    ...{ state: 'answered', text: 'More about it.' },
    ...{ offeredAt: '2026-12-24T10:00:00.000Z', endedAt: '2026-12-24T10:01:00.000Z' },
  };
  it('is strict, and lies beside the other files of its session', () => {
    expect(ProbeFileV1.parse(file)).toEqual(file);
    expect(ok(ProbeFileV1, { ...file, reason: 'accommodation' })).toBe(false);
    expect(PROBE_KEY(id(1), id(2))).toBe(`sessions/${id(1)}/${id(2)}/probe.json`);
  });
});

describe('the mirror message: what M5 needs of a served item (§12.2)', () => {
  it('has the three new fields, all optional: an edge of before M4 sends none', () => {
    const served = SessionMirrorMessageV2.shape.served.unwrap();
    const row = {
      ...{ position: 1, itemVersionId: id(1), sectionId: id(2) },
      servedAt: '2026-12-24T10:00:00.000Z',
    };
    expect(served.parse(row)).toEqual(row);
    expect(ok(served, { ...row, assessable: false, activeMs: 0 })).toBe(true);
    expect(ok(served, { ...row, activeMs: -1 })).toBe(false);
    expect(ok(served, { ...row, notAssessableReason: 'no_voice' })).toBe(false);
    expect(SessionMirrorMessageV2.shape.probeAnswered.parse(undefined)).toBeUndefined();
  });
});

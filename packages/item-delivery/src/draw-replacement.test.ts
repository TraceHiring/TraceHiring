// drawReplacement (specs/m3b-candidate-experience.md B-17, B-18; AT-M3b-22, DC-M3b-6). Synthetic items only.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DrawError,
  drawReplacement,
  drawSection,
  type PackageItem,
  type ReplacementInput,
} from './index.js';
import { SECTION_ID, item, section, uuidOf } from './test-fixtures.js';

const voice = (n: number, patch: Partial<PackageItem> = {}): PackageItem => {
  const base = item(n, { kind: 'written' });
  delete base.maxChars;
  return { ...base, kind: 'voice', prepSeconds: 30, maxAnswerSeconds: 90, ...patch };
};
const pool = (n: number, patch: (i: number) => Partial<PackageItem> = () => ({})) =>
  Array.from({ length: n }, (_, i) => voice(i, patch(i)));
const voiceSection = (count: number) =>
  section({ format: 'voice', navigation: 'forward_only', draw: { count, strata: [] } });
const version = (n: number) => uuidOf('1', n);
const seedOf = (n: number) => Uint8Array.from({ length: 32 }, (_, i) => (n * 31 + i * 7) & 255);
const input = (patch: Partial<ReplacementInput> = {}): ReplacementInput => ({
  section: voiceSection(1),
  items: pool(10),
  used: new Set([version(0)]),
  failed: version(0),
  seed: seedOf(1),
  position: 1,
  ...patch,
});
const PINNED = [2, 9, 7].map((n) => version(n));
const code = (patch: Partial<ReplacementInput>) => {
  try {
    drawReplacement(input(patch));
  } catch (e) {
    return e instanceof DrawError ? e.code : e;
  }
  return 'no error';
};

describe('drawReplacement', () => {
  it('property: never a drawn or served item, the same for the same input, and every retake of a session differs', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 60 }),
        fc.integer({ min: 1, max: 8 }),
        fc.uint8Array({ minLength: 16, maxLength: 32 }),
        fc.infiniteStream(fc.integer({ min: 0, max: 40 })),
        (size, wanted, seed, exposures) => {
          const count = Math.min(wanted, size - 1);
          const items = pool(size, () => ({ exposureAtPublish: exposures.next().value ?? 0 }));
          const sec = voiceSection(count);
          const drawn = drawSection(sec, items, seed).items.map((d) => d.itemVersionId);
          const used = new Set(drawn);
          drawn.forEach((failed, i) => {
            const ask = { section: sec, items, used: new Set(used), failed, seed, position: i + 1 };
            const pick = drawReplacement(ask);
            expect(drawReplacement(ask)).toEqual(pick);
            if (used.size === size) return expect(pick).toBeNull();
            expect(used.has(pick!.itemVersionId)).toBe(false);
            used.add(pick!.itemVersionId);
          });
        },
      ),
    );
  });

  it('picks a question of the same skill and difficulty first, any other when there is none', () => {
    const alike = { skillKey: 'spoken_english', difficultyBand: 3 };
    const items = pool(30, (i) => (i === 0 || i === 17 ? alike : {}));
    for (let s = 0; s < 50; s += 1) {
      const ask = input({ items, seed: seedOf(s) });
      expect(drawReplacement(ask)?.itemVersionId).toBe(version(17));
      const both = drawReplacement({ ...ask, used: new Set([version(0), version(17)]) });
      expect([version(0), version(17)]).not.toContain(both?.itemVersionId);
    }
  });

  it('another version of a used item counts as used', () => {
    const items = [voice(0), voice(1, { itemId: uuidOf('2', 0) })];
    expect(drawReplacement(input({ items }))).toBeNull();
  });

  it('ignores the other sections, and a pool with nothing left gives null', () => {
    const other = voice(5, { sectionId: uuidOf('5ec7', 2) });
    expect(drawReplacement(input({ items: [voice(0), other] }))).toBeNull();
    expect(SECTION_ID).not.toBe(other.sectionId);
  });

  it('uses the position: retakes of one section are not all the same pick', () => {
    const picks = [1, 2, 3, 4, 5, 6, 7, 8].map(
      (position) => drawReplacement(input({ items: pool(100), position }))?.itemVersionId,
    );
    expect(new Set(picks).size).toBeGreaterThan(4);
  });

  it('is the pinned pick (a change moves live sessions to other questions)', () => {
    const picks = [1, 2, 3].map((position) => drawReplacement(input({ position }))?.itemVersionId);
    expect(picks).toEqual(PINNED);
  });

  it('refuses a bad call by code', () => {
    expect(code({ position: 0 })).toBe('bad_position');
    expect(code({ position: 1.5 })).toBe('bad_position');
    expect(code({ failed: version(99) })).toBe('no_items');
    expect(code({ used: new Set() })).toBe('no_items');
    expect(code({ seed: new Uint8Array(8) })).toBe('bad_seed');
  });
});

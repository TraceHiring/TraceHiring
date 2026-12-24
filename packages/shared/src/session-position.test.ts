// The one map between a question's two numbers (M4 spec §5.2 "Positions"; M3b W0-20). The property runs it against the check
// that every mirror message passes (session-layout.ts), so the two can never disagree about a stored session.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkServedLayout, MIRROR_LAYOUT_CODES, type LayoutMessage } from './session-layout.js';
import { sessionPositionOf, type PositionSection } from './session-position.js';

const pool = (id: string, drawCount: number): PositionSection => ({
  id,
  drawCount,
  inlineItems: 0,
});
const inline = (id: string, inlineItems: number): PositionSection => ({
  ...{ id, inlineItems },
  drawCount: null,
});

describe('sessionPositionOf', () => {
  it('pool, inline and mixed tests', () => {
    const pools = [pool('a', 3), pool('b', 2)];
    expect(sessionPositionOf(pools, { sectionId: 'a', position: 3 })).toBe(3);
    expect(sessionPositionOf(pools, { sectionId: 'b', position: 1 })).toBe(4);
    // The row of an inline section holds the number of the whole test already.
    const inlines = [inline('a', 2), inline('b', 2)];
    expect(sessionPositionOf(inlines, { sectionId: 'b', position: 4 })).toBe(4);
    const mixed = [inline('a', 2), pool('b', 3), inline('c', 1), pool('d', 1)];
    expect(sessionPositionOf(mixed, { sectionId: 'b', position: 2 })).toBe(4);
    expect(sessionPositionOf(mixed, { sectionId: 'c', position: 6 })).toBe(6);
    expect(sessionPositionOf(mixed, { sectionId: 'd', position: 1 })).toBe(7);
  });

  it('a section outside the version is an error, never a number', () => {
    expect(() => sessionPositionOf([pool('a', 1)], { sectionId: 'x', position: 1 })).toThrow(
      'unknown_section',
    );
  });

  it("a retake has its first attempt's number, because it has its section and place", () => {
    const sections = [inline('a', 2), pool('b', 2)];
    const first = { sectionId: 'b', position: 2 };
    const retake = { ...first, attempt: 2 };
    expect(sessionPositionOf(sections, retake)).toBe(sessionPositionOf(sections, first));
  });

  it('property: agrees with checkServedLayout for every accepted message', () => {
    const section = fc.record({ slots: fc.integer({ min: 1, max: 6 }), isPool: fc.boolean() });
    fc.assert(
      fc.property(fc.array(section, { minLength: 1, maxLength: 6 }), (shape) => {
        const sections = shape.map((s, i) => (s.isPool ? pool : inline)(`s${i}`, s.slots));
        const named = (i: number, k: number) => `s${i}-item${k}`;
        const message: LayoutMessage = {
          poolSectionIds: sections.filter((s) => s.drawCount !== null).map((s) => s.id),
          draws: shape.flatMap((s, i) =>
            s.isPool
              ? [
                  {
                    sectionId: `s${i}`,
                    itemVersionIds: Array.from({ length: s.slots }, (_, k) => named(i, k)),
                  },
                ]
              : [],
          ),
          // Every row at the number this module gives it: a drawn row by its place in the draw, an inline one by its own.
          served: shape.flatMap((s, i) => {
            const before = shape.slice(0, i).reduce((n, x) => n + x.slots, 0);
            return Array.from({ length: s.slots }, (_, k) => {
              const stored = s.isPool ? k + 1 : before + k + 1;
              const position = sessionPositionOf(sections, {
                sectionId: `s${i}`,
                position: stored,
              });
              return { position, itemVersionId: named(i, k), sectionId: `s${i}` };
            });
          }),
        };
        const items = shape.flatMap((s, i) =>
          s.isPool
            ? []
            : Array.from({ length: s.slots }, (_, k) => ({
                sectionId: `s${i}`,
                itemVersionId: named(i, k),
              })),
        );
        const layout = sections.map(({ id, drawCount }) => ({ id, drawCount }));
        expect(() => checkServedLayout(layout, items, message, MIRROR_LAYOUT_CODES)).not.toThrow();
        expect(message.served.map((r) => r.position)).toEqual(message.served.map((_, n) => n + 1));
        // The control: one drawn row a place further is refused, so the check above says something.
        const at = message.served.findIndex((r) => message.poolSectionIds.includes(r.sectionId));
        if (at < 0) return;
        const moved = message.served.map((r, n) =>
          n === at ? { ...r, position: r.position + 1 } : r,
        );
        expect(() =>
          checkServedLayout(layout, items, { ...message, served: moved }, MIRROR_LAYOUT_CODES),
        ).toThrow(MIRROR_LAYOUT_CODES.badServedPosition);
      }),
    );
  });
});

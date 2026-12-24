// A question has two numbers (M3b W0-20): `session_items.position` is its place in its section's own draw; events, signals,
// `final.json`, facts, flags, fingerprints and pairs count over the whole test. This is the one map between them (M4 spec 5.2).
// The rule is the one checkServedLayout already checks every mirror message against (session-layout.ts).
export interface PositionSection {
  id: string;
  /** sections.draw_count; null for an inline section. */
  drawCount: number | null;
  /** How many items the section holds itself; read for an inline section only. */
  inlineItems: number;
}

/**
 * The session-wide number of a stored item. `sections`: every section of the version, in `position` order. A pool section takes
 * draw_count slots, an inline one a slot per item; the row of an inline section holds the session-wide number already. The
 * retake of a voice answer has the number of its first attempt, because it has its section and position.
 */
export const sessionPositionOf = (
  sections: readonly PositionSection[],
  row: { sectionId: string; position: number },
): number => {
  let before = 0;
  for (const s of sections) {
    if (s.id === row.sectionId) return s.drawCount === null ? row.position : before + row.position;
    before += s.drawCount ?? s.inlineItems;
  }
  throw new Error('unknown_section');
};

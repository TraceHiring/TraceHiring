// What the kinds of items put into a test's package (specs/m4-capture-integrity.md §12.2). Owned by M5 (stream T4); core.ts asks it.
// Pure: rows in, fields out. A row that does not fit its kind is null or a `problem`, never a throw.

/** The columns of an item row this part reads. */
export interface ItemsPartRow {
  format: string;
  prep_seconds?: number | null | undefined;
  max_answer_seconds?: number | null | undefined;
}
export type PackageVersion = 2 | 3 | 4;

/** The fields of one item beyond those every kind has, or null when the row does not fit its kind. */
type ItemFields = (item: ItemsPartRow, version: PackageVersion) => Record<string, unknown> | null;
export const itemFields: ItemFields = (item) =>
  item.format === 'voice'
    ? { prepSeconds: item.prep_seconds, maxAnswerSeconds: item.max_answer_seconds }
    : {};

/** The rules of a section that need its items. B-17, B-18: a retake asks another question of the pool; versions of one item are one. */
export const sectionProblem = (
  section: { format: string; draw_count: number | null },
  items: readonly { item_id: string }[],
): 'pool_too_small' | null =>
  section.format === 'voice' &&
  new Set(items.map((i) => i.item_id)).size <= (section.draw_count ?? 0)
    ? 'pool_too_small'
    : null;

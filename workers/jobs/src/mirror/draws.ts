// The session_items rows of a package v2 session (spec m1 R5-19, R5-41, R5-42, R5-47, R5-59 a). Pure.
//   - Pool sections: one row per drawn item, in draw order, `position` = 1 + its index in the section's
//     `draws[].itemVersionIds` (the draw position, never the candidate's session-wide `served[].position`); a served
//     item's `served_at`, option order and draw seed hash are merged into its row; the variant comes from the draw.
//     A drawn item never served keeps `served_at` null (it counts in Answer Quality as 0 and writes no exposure).
//   - Inline sections keep D1: one row per served item at its served position; an unserved inline item has no row.
// Every row is built before anything is written, so the mirror inserts each session's rows exactly once (R5-41).
// A message that breaks an invariant is malformed: a constant code, never a partial write.
// M3b (B-17, B-18, W0-20): a retake (`attempt: 2`) is in no draw. Its row takes the section and position of the row it
// replaces, whichever that is, and comes after it.
import {
  MirrorInvariantError,
  checkMirrorV2,
  servedRowsOf,
  type SessionMirrorMessageV2,
  type SessionProgressMessage,
  type SessionWithdrawnMessage,
} from '@trace/shared/contracts/candidate';

export interface SessionItemInsert {
  item_version_id: string;
  section_id: string;
  position: number;
  served_at: string | null;
  item_variant_id: string | null;
  option_order: string[] | null;
  draw_seed_sha256: string | null;
  /** M3a A-11: the hash of the serve nonce; null for a drawn item never served and for pre-M3a rows. */
  nonce_sha256: string | null;
  /** M4: false when the item could not be answered for a reason that is not the candidate's choice; absent: not said. */
  assessable?: boolean;
  /** The item this one replaces and why (M3b); absent for a first attempt. */
  retake?: { ofItem: string; reason: string };
}

/** What the rows of a session are built from: the served rows with the draws that place them. */
export type ServedMessage = Pick<SessionMirrorMessageV2, 'served' | 'poolSectionIds' | 'draws'>;

const fail = (code: string): never => {
  throw new Error(code);
};

/** A broken invariant (checkMirrorV2) as a constant code of the stage (`<stage>_invariant_<code>`). */
const checked = <T>(stage: 'mirror' | 'progress' | 'withdrawn', check: () => T): T => {
  try {
    return check();
  } catch (err) {
    if (err instanceof MirrorInvariantError) return fail(`${stage}_invariant_${err.code}`);
    throw err;
  }
};

const assessableOf = (served: { assessable?: boolean | undefined } | undefined) =>
  served?.assessable === undefined ? {} : { assessable: served.assessable };

/** The served rows of a progress or withdrawn message with their draws, or null when it has none with a section. */
export const servedOf = (
  stage: 'progress' | 'withdrawn',
  message: SessionProgressMessage | SessionWithdrawnMessage,
): ServedMessage | null => checked(stage, () => servedRowsOf(message));

export const sessionItemsV2 = (message: ServedMessage): SessionItemInsert[] => {
  checked('mirror', () => checkMirrorV2(message));
  const pool = new Set(message.poolSectionIds);
  const servedByItem = new Map(message.served.map((s) => [s.itemVersionId, s]));
  const rows: SessionItemInsert[] = [];
  const seen = new Set<string>();
  const once = (itemVersionId: string): void => {
    // session_items is unique per (session, item version): an item in two draws, or drawn and served inline, would
    // be stored once by ON CONFLICT DO NOTHING and lose a row. It is malformed instead.
    if (seen.has(itemVersionId)) fail('mirror_bad_draws');
    seen.add(itemVersionId);
  };

  for (const draw of message.draws) {
    draw.itemVersionIds.forEach((itemVersionId, index) => {
      once(itemVersionId);
      const served = servedByItem.get(itemVersionId);
      if (served !== undefined && served.sectionId !== draw.sectionId) fail('mirror_bad_draws');
      rows.push({
        item_version_id: itemVersionId,
        section_id: draw.sectionId,
        position: index + 1,
        served_at: served?.servedAt ?? null,
        item_variant_id: draw.itemVariantIds[index] ?? null,
        option_order: served?.optionOrder ?? null,
        draw_seed_sha256: served?.drawSeedSha256 ?? null,
        nonce_sha256: served?.nonceSha256 ?? null,
        ...assessableOf(served),
      });
    });
  }
  for (const served of message.served) {
    if (served.attempt === 2) continue; // below, once the row it replaces is there
    if (pool.has(served.sectionId)) continue; // stored above from its draw (checkMirrorV2: it is in the draw)
    once(served.itemVersionId);
    rows.push({
      item_version_id: served.itemVersionId,
      section_id: served.sectionId,
      position: served.position,
      served_at: served.servedAt,
      item_variant_id: served.itemVariantId ?? null,
      option_order: served.optionOrder ?? null,
      draw_seed_sha256: served.drawSeedSha256 ?? null,
      nonce_sha256: served.nonceSha256 ?? null,
      ...assessableOf(served),
    });
  }
  for (const served of message.served) {
    const { retakeOf, retakeReason } = served;
    if (served.attempt !== 2 || retakeOf === undefined || retakeReason === undefined) continue;
    const original = rows.find((r) => r.item_version_id === retakeOf);
    if (original === undefined) return fail('mirror_bad_draws');
    once(served.itemVersionId);
    rows.push({
      item_version_id: served.itemVersionId,
      section_id: original.section_id,
      position: original.position,
      served_at: served.servedAt,
      item_variant_id: served.itemVariantId ?? null,
      option_order: served.optionOrder ?? null,
      draw_seed_sha256: null,
      nonce_sha256: served.nonceSha256 ?? null,
      ...assessableOf(served),
      retake: { ofItem: retakeOf, reason: retakeReason },
    });
  }
  return rows;
};

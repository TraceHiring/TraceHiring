// The recordings of a session as media rows (specs/m3b-candidate-experience.md §3.4, B-19, B-38, W0-20). Pure. `voice[]`
// counts positions over the whole test, as `served[]` does; the R2 key and the session_items row use the place in the
// section's own draw. So a recording is matched to the served row it answers first, and its key is built again from that row:
// a message that names any other key, item or attempt is malformed, as the database's guard would say on every redelivery.
// An attempt that stored nothing (no key) has no row. No audio byte is ever read here.
import type { SessionMirrorMessageV2 } from '@trace/shared/contracts/candidate';
import { voiceObjectKey } from '@trace/shared/voice-policy';
import type { ServedMessage, SessionItemInsert } from './draws.js';

export type VoiceMirror = NonNullable<SessionMirrorMessageV2['voice']>[number];

export interface VoiceMedia {
  itemVersionId: string;
  r2_key: string;
  sha256: string;
  bytes: number;
  mime: string;
  duration_ms: number;
  complete: boolean;
}

const fail = (): never => {
  throw new Error('mirror_bad_voice');
};

export const voiceMedia = (
  session: { orgId: string; sessionId: string },
  voice: readonly VoiceMirror[],
  message: ServedMessage | null,
  rows: readonly SessionItemInsert[],
): VoiceMedia[] => {
  const seen = new Set<string>();
  return voice.flatMap((v) => {
    const served = message?.served.some(
      (s) =>
        s.itemVersionId === v.itemVersionId &&
        s.sectionId === v.sectionId &&
        s.position === v.position &&
        (s.attempt ?? 1) === v.attempt,
    );
    const row = rows.find((r) => r.item_version_id === v.itemVersionId);
    if (served !== true || row === undefined || seen.has(v.itemVersionId)) return fail();
    seen.add(v.itemVersionId);
    if (v.r2Key === null || v.sha256 === null) return [];
    const place = {
      orgId: session.orgId,
      sessionId: session.sessionId,
      sectionId: v.sectionId,
      drawPosition: row.position,
      attempt: v.attempt,
    };
    if (v.r2Key !== voiceObjectKey(place, v.mime)) return fail();
    return [
      {
        itemVersionId: v.itemVersionId,
        r2_key: v.r2Key,
        sha256: v.sha256,
        bytes: v.bytes,
        mime: v.mime,
        duration_ms: v.durationMs,
        complete: v.complete,
      },
    ];
  });
};

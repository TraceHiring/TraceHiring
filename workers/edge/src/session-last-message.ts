// A session's last message and the served rows every message with rows shares (specs/m1-test-authoring.md R5-19, R5-42;
// m3a-session-authority.md §3.7; m3b-candidate-experience.md §3.4, W0-10, W0-20). The final mirror and `session_withdrawn` are
// built once each from the session's meta and storage. Ids, times, counts and hashes only: the raw nonce never leaves the
// object but in its item answer. Reads storage; writes nothing.
import {
  checkMirrorV2,
  SessionMirrorMessage,
  SessionWithdrawnMessage,
  type PhotoSkippedReason,
  type SessionProgressMessage,
  type TestPackage,
} from '@trace/shared/contracts/candidate';
import { sha256HexSync } from '@trace/shared/sha256-sync';
import { authorityOf, identityOf, type MirrorSource } from './mirror-progress.js';
import type { PhotoRef } from './session-core.js';
import { readDraw, readHeader, slotAt, type V2Kv } from './session-core-v2.js';
import { iso, type Gap } from './session-evidence.js';
import { extrasMirror } from './session-extras.js';
import type { notesMirror } from './session-notes.js';
import { mirrorOf, type VoiceAttempt } from './session-voice.js';

/** What the rows are read from. `pkg`: the package of a v1 session, or null. */
export interface RowSource {
  kv: V2Kv;
  pkg: TestPackage | null;
  /** Position -> when it was first served. */
  served: Record<string, number>;
  /** M3a A-11: a position's serve nonce; it leaves as its sha256. */
  nonceOf: (position: number) => string | undefined;
  /** The session's voice attempts (M3b): the retakes among them have rows of their own. */
  attempts: readonly VoiceAttempt[];
  notes: ReturnType<typeof notesMirror>;
}

/**
 * The served rows (R5-19, R5-42): with their section, variant, served option order and draw seed hash; every pool section of
 * the version; and the stored draw of every entered pool section, in draw order with a parallel list of variant ids. A v1
 * session's rows have no section, and `pools` is null.
 *
 * Two positions (R5-59 a). `served[].position` is the candidate's session-wide position, the one of final.json and
 * events.ndjson: sections in `position` order, a pool section takes `draw.count` slots and an inline one a slot per item, and
 * the k-th drawn item of a section (k from 0) sits at that section's first slot + k. The draw position of a pool item is 1 +
 * its index in that section's `draws[].itemVersionIds` (at most its draw count); that is what `session_items.position` stores
 * (R5-42), never `served[].position`. The jobs map an answer to an item only through `served[]`.
 *
 * A voice retake (M3b B-18, W0-20) is a second row at the same section and position, in no draw, which names what it replaces.
 */
export const servedRows = ({ kv, pkg, served, nonceOf, attempts, notes }: RowSource) => {
  const at = Object.entries(served)
    .map(([key, ms]) => ({ position: Number(key), servedAt: iso(ms) }))
    .sort((a, b) => a.position - b.position);
  const nonce = (position: number): { nonceSha256?: string } => {
    const raw = nonceOf(position);
    return raw === undefined ? {} : { nonceSha256: sha256HexSync(raw) };
  };
  if (pkg !== null) {
    const versions = new Map(pkg.items.map((item) => [item.position, item.itemVersionId]));
    return {
      served: at.map((row) => ({
        position: row.position,
        itemVersionId: versions.get(row.position) ?? '',
        servedAt: row.servedAt,
        ...nonce(row.position),
      })),
      pools: null,
      signalCatalogVersion: pkg.signalCatalogVersion,
      attempts: [],
      notes,
    };
  }
  const header = readHeader(kv);
  const rows = at.flatMap(({ position, servedAt }) => {
    const slot = slotAt(kv, header, position);
    if (slot === undefined) throw new Error('session_draw_missing');
    const { drawn } = slot.content;
    const sectionId = slot.meta.section.id;
    const first = {
      position,
      itemVersionId: drawn.itemVersionId,
      servedAt,
      sectionId,
      ...(drawn.variantId === null ? {} : { itemVariantId: drawn.variantId }),
      ...(drawn.optionOrder === null ? {} : { optionOrder: [...drawn.optionOrder] }),
      drawSeedSha256: slot.draw.seedSha256,
      ...nonce(position),
    };
    const retakes = attempts.flatMap((a) =>
      a.position !== position || a.retakeOf === null
        ? []
        : [
            {
              position,
              itemVersionId: a.itemVersionId,
              servedAt: iso(a.servedAt),
              sectionId,
              nonceSha256: sha256HexSync(a.nonce),
              attempt: 2 as const,
              retakeOf: a.retakeOf.itemVersionId,
              retakeReason: a.retakeOf.reason,
            },
          ],
    );
    return [first, ...retakes];
  });
  const pools = header.sections.filter((m) => m.section.draw !== null);
  const draws = pools.flatMap((m) => {
    const draw = readDraw(kv, m.index);
    if (draw === undefined) return [];
    return [
      {
        sectionId: m.section.id,
        itemVersionIds: draw.items.map((i) => i.itemVersionId),
        itemVariantIds: draw.items.map((i) => i.variantId),
      },
    ];
  });
  return {
    served: rows,
    pools: { poolSectionIds: pools.map((m) => m.section.id), draws },
    signalCatalogVersion: header.signalCatalogVersion,
    attempts,
    notes,
  };
};
export type ServedRows = ReturnType<typeof servedRows>;

/** What the two last messages read besides `MirrorSource` (the session's meta has it all). */
export interface EndedSource extends MirrorSource {
  mirrorSeq: number;
  submittedAt: number | null;
  withdrawnAt?: number;
  withdrawnAfterEndAt?: number;
  photo: PhotoRef | null;
  photoSkippedReason: PhotoSkippedReason | null;
  replay: 'ok' | 'mismatch' | null;
  coverage: { activeMs: number; coveredMs: number } | null;
  gaps: Gap[];
}

/** An evidence object of the message: its key and the sha256 of its text. */
export interface EvidenceFile {
  key: string;
  sha256: string;
}

export const photoMirror = (source: Pick<EndedSource, 'photo'>) => ({
  photo:
    source.photo === null
      ? null
      : { ...source.photo, mime: 'image/jpeg' as const, blurredOnDevice: true as const },
});
/** M3b (§3.4): the recordings, the diary and the nudges. A session stored before M3b has none to name. */
const leftBehind = (source: EndedSource, rows: ServedRows) =>
  source.extras === undefined ? {} : { voice: mirrorOf(source, rows.attempts), ...rows.notes };
const photoOf = (source: EndedSource) => ({
  ...photoMirror(source),
  photoSkippedReason: source.photo === null ? source.photoSkippedReason : null,
});

/** What a `suspend` or `tail` message adds (M3b SR2-3, W1-9). A v1 session's rows have no section, so they are left out. */
export const endedSoFar = (
  source: MirrorSource & Pick<EndedSource, 'photo'>,
  rows: ServedRows,
): Partial<SessionProgressMessage> => ({
  ...(rows.pools === null
    ? {}
    : { served: rows.served, ...rows.pools, voice: mirrorOf(source, rows.attempts) }),
  ...photoMirror(source),
});

/** The final mirror of a submitted or auto-submitted session. `chain`: absent for one finished before M3a (W1-13). */
export const finalMessage = (
  source: EndedSource,
  rows: ServedRows,
  files: { final: EvidenceFile; events: EvidenceFile; chain: EvidenceFile | null },
): SessionMirrorMessage => {
  const { final, events, chain } = files;
  const message = SessionMirrorMessage.parse({
    ...identityOf(source),
    v: rows.pools === null ? 1 : 2,
    jobKind: 'session_mirror',
    mirrorSeq: Math.max(1, source.mirrorSeq),
    jobKey: `${source.sessionId}:session_mirror:${source.rulesetVersionId}`,
    state: source.state,
    submittedAt: iso(source.submittedAt ?? source.deadlineAt),
    lastEventSeq: source.gseqHw,
    streamCount: source.streamCount,
    resumeCount: source.streamCount - 1,
    served: rows.served,
    ...rows.pools,
    evidence: {
      finalKey: final.key,
      finalSha256: final.sha256,
      eventsKey: events.key,
      eventsSha256: events.sha256,
      ...(chain === null ? {} : { chainKey: chain.key, chainSha256: chain.sha256 }),
    },
    ...(chain === null ? {} : { authority: authorityOf(source) }),
    replay: source.replay ?? 'mismatch',
    signalCatalogVersion: rows.signalCatalogVersion,
    coverage: source.coverage ?? { activeMs: 0, coveredMs: 0 },
    gaps: source.gaps.map((gap) => ({
      from: iso(gap.from),
      to: iso(gap.to),
      label: 'connectivity',
    })),
    ...photoOf(source),
    ...extrasMirror(source.extras),
    ...leftBehind(source, rows),
    ...(source.withdrawnAfterEndAt === undefined
      ? {}
      : { withdrawnAfterEndAt: iso(source.withdrawnAfterEndAt) }),
  });
  if (message.v === 2) checkMirrorV2(message);
  return message;
};

/** The last message of a session its candidate withdrew from during the test (W0-10): no submit time and no answers. */
export const withdrawnMessage = (
  source: EndedSource,
  rows: ServedRows,
  files: { events: EvidenceFile; chain: EvidenceFile },
): SessionWithdrawnMessage =>
  SessionWithdrawnMessage.parse({
    ...identityOf(source),
    v: 1,
    jobKind: 'session_withdrawn',
    mirrorSeq: source.mirrorSeq,
    state: 'withdrawn',
    withdrawnAt: iso(source.withdrawnAt ?? source.startedAt),
    lastEventSeq: source.gseqHw,
    authority: authorityOf(source),
    served: rows.served,
    ...rows.pools,
    evidence: {
      eventsKey: files.events.key,
      eventsSha256: files.events.sha256,
      chainKey: files.chain.key,
      chainSha256: files.chain.sha256,
    },
    ...photoOf(source),
    ...extrasMirror(source.extras),
    ...leftBehind(source, rows),
  });

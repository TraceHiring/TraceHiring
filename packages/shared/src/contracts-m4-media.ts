// The leaf schemas of M4's pictures and warm-up (specs/m4-capture-integrity.md §4.2, §6.3, §6.4), exported with
// "@trace/shared/contracts/m4". A file of its own because the mirror messages of contracts-candidate.ts are built from them, and
// contracts-m4.ts is built from contracts-candidate.ts.
import { z } from 'zod';
import { TICKET_KINDS, type TicketKind as TicketKindName } from './ticket-limits.js';

export { TICKET_LIMITS } from './ticket-limits.js';

const Time = z.iso.datetime();
const Position = z.int().min(1);
const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

// ---- Media tickets (§4.2, M4-15) ---------------------------------------------------------------------------------------------

export const TicketKind = z.enum(TICKET_KINDS);
export type TicketKind = TicketKindName;
export const TicketNo = z.int().min(1).max(99);
export const MediaTicket = z.strictObject({
  ticketNo: TicketNo,
  kind: TicketKind,
  maxBytes: z.int().min(1).max(500_000),
  expiresAt: Time,
});
export type MediaTicket = z.infer<typeof MediaTicket>;
/** Where a ticket's picture lies (I-M4-6). The database guard and the jobs' eraser know the same names. */
export const ticketObjectKey = (
  orgId: string,
  sessionId: string,
  kind: TicketKind,
  ticketNo: number,
): string =>
  `media/${orgId}/${sessionId}/${kind}/${ticketNo}.${kind === 'flag_clip' ? 'frames' : 'jpg'}`;
export const MediaMissedReason = z.enum(['no_camera', 'dark', 'encode_failed', 'late', 'offline']);

/** One stored picture in a mirror message, a progress message included: the check needs its row (M4-18, E19). */
export const MediaMirror = z.strictObject({
  ticketNo: TicketNo,
  kind: TicketKind,
  r2Key: z.string().min(1).max(400),
  sha256: Sha256Hex,
  bytes: z.int().min(1).max(500_000),
  capturedAt: Time,
  /** The event a still or clip was granted for, by its session number. */
  forGseq: Position.nullable(),
});
export type MediaMirror = z.infer<typeof MediaMirror>;

/** PUT /v1/session/evidence/:ticketNo. The same picture again gets the same answer. */
export const EvidencePutRes = z.strictObject({ ticketNo: TicketNo, sha256: Sha256Hex });
export type EvidencePutRes = z.infer<typeof EvidencePutRes>;

/** How the warm-up ended (M4-12). Skipped, left out by the server and never begun are one thing: `skipped`. */
export const WarmupState = z.enum(['done', 'partial', 'skipped']);
export type WarmupState = z.infer<typeof WarmupState>;

// What a picture of the test may be (specs/m4-capture-integrity.md §4.2, M4-15, M4-19), exported as "@trace/shared/ticket-limits". No zod: the
// capture package bundles this file, the edge and the jobs check with the same numbers.
export const TICKET_KINDS = ['snapshot_still', 'server_still', 'flag_still', 'flag_clip'] as const;
export type TicketKind = (typeof TICKET_KINDS)[number];

const STILL = { maxBytes: 80_000, longSide: 480, shortSide: 360 } as const;
/** Per kind: how many a session gets, how big one may be, and the exact frame. */
export const TICKET_LIMITS = Object.freeze({
  snapshot_still: Object.freeze({ perSession: 6, ...STILL }),
  server_still: Object.freeze({ perSession: 2, ...STILL }),
  flag_still: Object.freeze({ perSession: 6, ...STILL }),
  flag_clip: Object.freeze({ perSession: 3, maxBytes: 500_000, longSide: 320, shortSide: 240 }),
} satisfies Record<TicketKind, object>);
/** A clip is so many blurred pictures at two a second: 10 seconds, no sound (`trace-frames-v1`). */
export const CLIP_FRAMES = 20;

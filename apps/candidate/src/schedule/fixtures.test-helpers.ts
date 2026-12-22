// Synthetic M2 wire samples for the schedule and reschedule tests (no PII: fixed fake ids and times). Each parses with
// its zod contract (api.test.ts checks that), so the screens are tested against the edge's real shapes.
import type {
  CandidateSchedule,
  InviteResolveRes,
  PortalSlotsRes,
} from '@trace/shared/contracts/candidate';

/** A compact JWS shape for the portal token (format only; nothing verifies it in the app). */
export const PORTAL_TOKEN = 'fakePortalHead.fakePortalBody.fakePortalSig';

export const SLOT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const SLOT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const SLOT_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

/** 2026-12-01 10:00 IST is 04:30 UTC; the lobby opens 30 minutes before, the start window ends 15 minutes after. */
export const SLOT_A_STARTS = '2026-12-01T04:30:00.000Z';
export const SLOT_B_STARTS = '2026-12-02T08:30:00.000Z';
export const SLOT_C_STARTS = '2026-12-03T05:00:00.000Z';

export const scheduled = (
  phase: CandidateSchedule['phase'],
  over: Partial<CandidateSchedule> = {},
): CandidateSchedule => ({
  mode: 'scheduled',
  phase,
  slotStartsAt: SLOT_A_STARTS,
  lobbyOpensAt: '2026-12-01T04:00:00.000Z',
  startWindowEndsAt: '2026-12-01T04:45:00.000Z',
  deadlineAt: '2026-12-05T18:29:00.000Z',
  ...over,
});

export const openWindow = (
  phase: CandidateSchedule['phase'],
  over: Partial<CandidateSchedule> = {},
): CandidateSchedule => ({
  mode: 'open_window',
  phase,
  lobbyOpensAt: '2026-12-01T03:30:00.000Z',
  startWindowEndsAt: '2026-12-05T18:29:00.000Z',
  deadlineAt: '2026-12-05T18:29:00.000Z',
  ...over,
});

/** A drive invitation's resolve answer. */
export const driveResolve = (
  schedule: CandidateSchedule,
  state: InviteResolveRes['state'] = 'sent',
): InviteResolveRes => ({
  state,
  title: 'Synthetic drive test',
  durationMinutes: 30,
  schedule,
});

/** Three future slots: A (the current one), B (open), C (no seat left). Booleans only, never counts (rule 5). */
export const SLOTS: PortalSlotsRes = {
  slots: [
    { slotId: SLOT_A, startsAt: SLOT_A_STARTS, available: true },
    { slotId: SLOT_B, startsAt: SLOT_B_STARTS, available: true },
    { slotId: SLOT_C, startsAt: SLOT_C_STARTS, available: false },
  ],
};

// Registers the extra-time views for tests/m1-guards.test.tsx, so its word lists and no-selection rules apply to them
// (specs/m3b-candidate-experience.md §3.5). Synthetic data only.
import type { ExtraTimeRequestRow } from '@trace/shared/contracts/m3b';
import type { ReactNode } from 'react';
import { RequestsTable } from './RequestsPage';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STATUSES = ['pending', 'approved', 'denied', 'expired', 'auto_approved'] as const;
const requests: ExtraTimeRequestRow[] = STATUSES.map((status, i) => ({
  id: ID(i + 1),
  invitationId: ID(i + 101),
  requestedPct: 50,
  automaticPct: 25,
  status,
  requestedAt: '2026-12-01T04:30:00.000Z',
  decisionDueAt: status === 'auto_approved' ? null : '2026-12-03T04:25:00.000Z',
  decidedAt: status === 'pending' ? null : '2026-12-02T04:30:00.000Z',
}));

export function m1Screens(): Record<string, ReactNode> {
  return { 'extra-time': <RequestsTable requests={requests} onDecide={() => undefined} /> };
}

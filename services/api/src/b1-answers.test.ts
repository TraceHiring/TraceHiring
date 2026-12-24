// What api answers for a test from before M4 (bundle b1), byte for byte (docs/progress/m4-prep/preflight.md section 5, A4-45): the edge
// for a candidate, and staff. Recorded on 2026-12-24, before any stream of M4 or M5 touched these modules. It stays in `pnpm verify`
// for good: M8 relies on it. The recording is never written again to make it pass: a part that is one deploy behind refuses an
// answer with a key it does not know. The candidate's half at the edge: workers/edge/src/b1-answers.test.ts. Synthetic data only.
import { describe, expect, it } from 'vitest';
import recorded from './b1-answers.recorded.json' with { type: 'json' };
import {
  grant,
  LINK,
  m2Setup,
  MIN,
  scheduledInvite,
  T0,
  toConsented,
} from './modules/candidate/schedule.test-helpers.js';
import * as I from './modules/report-integrity/integrity.test-helpers.js';
import { createReportIntegrityRoutes } from './modules/report-integrity/routes.js';
import * as Q from './modules/report-quality/quality.test-helpers.js';
import { createReportQualityRoutes } from './modules/report-quality/routes.js';
import * as R from './modules/reports/reports.test-helpers.js';
import { createReportsRoutes } from './modules/reports/routes.js';

const JWS = /[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
const said = (value: unknown): string => JSON.stringify(value).replace(JWS, '<token>');
const read = async (res: Response | Promise<Response>): Promise<string> => {
  const { status } = await res;
  return `${status} ${await (await res).text()}`;
};

const forTheEdge = async (): Promise<Record<string, string>> => {
  const ctx = await m2Setup();
  const { inv } = await scheduledInvite(ctx, 60);
  const out: Record<string, string> = {};
  out['resolve'] = said(await ctx.svc.inviteResolve({ token: LINK }));
  ctx.setNow(T0 + 45 * MIN);
  inv.status = 'otp_verified';
  const minted = await toConsented(ctx, inv.id);
  out['login'] = said(minted);
  // An invitation of its own: the fake drive's contact key cannot be opened.
  const other = await m2Setup();
  const declared = await toConsented(other, other.fake.addInvitation().id);
  out['declaration'] = said(
    await other.svc.accommodationDeclare({
      ...{ lobbyToken: declared.lobbyToken, kinds: ['assistive_input', 'no_camera'] },
      ...{ declarationId: '12121212-1212-4212-8212-121212121212', extraTime: null },
    }),
  );
  ctx.setNow(T0 + 61 * MIN);
  out['grant'] = said(await grant(ctx, minted.lobbyToken));
  return out;
};

const forStaff = async (): Promise<Record<string, string>> => {
  const cohort = R.merge(
    R.baseTables(),
    R.candidateRows({ n: 1, score: 72, integrity: 'reviewed' }),
    R.candidateRows({ n: 2, score: 15, integrity: 'not_reviewed_below_cutoff' }),
    R.candidateRows({ n: 3, score: null, integrity: 'awaiting_quality' }),
  );
  const lists = createReportsRoutes(R.fakeDeps(cohort, R.callerOf('aal2')).deps);
  const quality = createReportQualityRoutes(
    Q.fakeQualitySource({
      ...{ reports: [Q.reportRow()], quality_cards: [Q.qualityCardRow()] },
      ...{ sections: Q.sectionRows(), sessions: [Q.sessionRow()] },
    } as Q.Tables).source,
  );
  const integrity = createReportIntegrityRoutes(
    I.fakeIntegritySource({
      ...{ reports: [I.reportRow()], quality_cards: [I.qualityRow(true)] },
      integrity_cards: [I.integrityCardRow()],
      integrity_timeline_entries: [
        I.entryRow({ position: 1, signal_seqs: [3, 7] }),
        I.contextEntry({ position: 2, offset_ms: 70_000, signal_seqs: [11] }),
      ],
    } as I.Tables).source,
  );
  const base = `http://api.test/v1/orgs/${R.ORG}`;
  const card = await read(integrity.request(`${base}/reports/${I.REPORT}/integrity`, {}, I.ENV));
  return {
    results: await read(lists.request(`${base}/tests/${R.TEST}/results`, {}, R.ENV)),
    queue: await read(lists.request(`${base}/review/reports`, {}, R.ENV)),
    quality: await read(quality.request(`${base}/reports/${Q.REPORT}/quality`, {}, Q.ENV)),
    // The one field that goes away for old tests too (preflight section 5, point 2; A4-15).
    integrity: card.replace(',"photoMissing":false', ''),
  };
};

describe('the answers of a test of bundle b1', () => {
  it('to the edge: the same bytes as before M4', async () => {
    expect(await forTheEdge()).toEqual(recorded.edge);
  });
  it('to staff: the results list, the queue and both cards are the same bytes', async () => {
    expect(await forStaff()).toEqual(recorded.staff);
  });
  it('the recording says nothing of what M4 and M5 add', () => {
    expect(Object.keys(recorded.edge)).toEqual(['resolve', 'login', 'declaration', 'grant']);
    expect(Object.keys(recorded.staff)).toEqual(['results', 'queue', 'quality', 'integrity']);
    for (const text of Object.values(recorded.staff)) expect(text).toMatch(/^200 \{/);
    expect(JSON.stringify(recorded)).not.toMatch(
      /usesCamera|warmup|tagScope|labMode|inputAssist|partial|calibrated|assigned_only|revision/,
    );
  });
});

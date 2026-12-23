// The two neutral states of a result (specs/m3b-candidate-experience.md W1-1, W1-12, B-27; rules 1, 2 and 6), in the
// results list, the report header and the reviewer queue. `withdrawnAt` is read as the caller (RLS shows the request to
// staff only, so a caller who cannot see it gets null); `not_scored` is a result with no card on a test version with a
// voice section. Neither carries a score or an integrity value, and neither moves a row. The quality of a withdrawn row
// is `withheld` (W2-10). Synthetic data only.
import {
  ReportMetaResponse,
  ResultsListResponse,
  ReviewQueueResponse,
} from '@trace/shared/contracts/d1';
import { describe, expect, it } from 'vitest';
import {
  baseTables,
  callerOf,
  candidateRows,
  ENV,
  fakeDeps,
  fakeRest,
  invitationId,
  merge,
  ORG,
  ORG_B,
  reportId,
  TEST,
  TV,
  type Tables,
} from './reports.test-helpers.js';
import type { Rest } from '../tests/org-context.js';
import { createReportsRoutes } from './routes.js';

const AT = '2026-10-18T09:30:00+00:00';

const withdrawn = (n: number, org = ORG): Tables => ({
  withdrawal_requests: [
    {
      id: `request-${String(n)}`,
      org_id: org,
      invitation_id: invitationId(n),
      requested_at: AT,
      stage: 'after_end',
      status: 'recorded',
    },
  ],
});
const voiceSection = (versionId = TV, org = ORG): Tables => ({
  sections: [{ id: 'voice-section', org_id: org, test_version_id: versionId, format: 'voice' }],
});

const get = async <T>(
  tables: Tables,
  path: string,
  schema: { parse(value: unknown): T },
): Promise<{ body: T; seen: { table: string; query: Readonly<Record<string, string>> }[] }> => {
  const { deps, seen } = fakeDeps(tables, callerOf('aal2'));
  const res = await createReportsRoutes(deps).request(`http://api.test${path}`, {}, ENV);
  expect(res.status, path).toBe(200);
  return { body: schema.parse(await res.json()), seen };
};

const results = (t: Tables) => get(t, `/v1/orgs/${ORG}/tests/${TEST}/results`, ResultsListResponse);
const queue = (t: Tables) => get(t, `/v1/orgs/${ORG}/review/reports`, ReviewQueueResponse);
const meta = (t: Tables, n: number) =>
  get(t, `/v1/orgs/${ORG}/reports/${reportId(n)}`, ReportMetaResponse);

const cohort = (): Tables =>
  merge(
    baseTables(),
    candidateRows({ n: 1, score: 72 }),
    candidateRows({ n: 2, score: 15 }),
    candidateRows({ n: 3, score: null }),
    candidateRows({ n: 4, score: null }),
  );

const summary = (rows: readonly { label: string; withdrawnAt: string | null; quality: object }[]) =>
  rows.map((r) => [r.label, r.withdrawnAt, r.quality]);

describe('withdrawn by the candidate (W1-12)', () => {
  const tables = () => merge(cohort(), withdrawn(1), withdrawn(3));

  it('names the time on the row, with or without a score, and moves no row', async () => {
    const before = (await results(cohort())).body.rows.map((r) => r.reportId);
    const { body } = await results(tables());
    expect(body.rows.map((r) => r.reportId)).toEqual(before);
    expect(body.rows.map((r) => [r.label, r.withdrawnAt])).toEqual([
      ['Candidate 1', AT],
      ['Candidate 2', null],
      ['Candidate 4', null],
      ['Candidate 3', AT],
    ]);
  });

  it('its score and cutoff mark do not leave the api, on either list (W2-10)', async () => {
    const all = merge(tables(), withdrawn(2), voiceSection());
    const lists = [(await results(all)).body.rows, (await queue(all)).body.reports];
    for (const rows of lists) {
      const gone = rows.filter((r) => r.withdrawnAt !== null);
      expect(gone.map((r) => r.label).sort()).toEqual([
        'Candidate 1',
        'Candidate 2',
        'Candidate 3',
      ]);
      for (const r of gone) expect(r.quality).toEqual({ state: 'withheld', reason: 'withdrawn' });
      expect(JSON.stringify(rows)).not.toMatch(/score"|belowCutoff/);
      expect(rows.find((r) => r.label === 'Candidate 4')?.quality.state).toBe('not_scored');
    }
  });

  it.each(['reports', 'sessions'])(
    'a results row whose %s row cannot be read again is unavailable, never "not withdrawn"',
    async (table) => {
      const { rest } = fakeRest(tables());
      const gone: Rest = {
        ...rest,
        select: (t, query) => (t === table ? Promise.resolve([]) : rest.select(t, query)),
      };
      const deps = { context: () => Promise.resolve({ caller: callerOf('aal2'), rest: gone }) };
      const res = await createReportsRoutes(deps).request(
        `http://api.test/v1/orgs/${ORG}/tests/${TEST}/results`,
        {},
        ENV,
      );
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: { code: 'unavailable' } });
    },
  );

  it('is in the queue row and at the top of the report', async () => {
    const q = (await queue(tables())).body;
    expect(q.reports.filter((r) => r.withdrawnAt === AT).map((r) => r.label)).toEqual([
      'Candidate 3',
      'Candidate 1',
    ]);
    expect((await meta(tables(), 1)).body.report.withdrawnAt).toBe(AT);
    expect((await meta(tables(), 2)).body.report.withdrawnAt).toBeNull();
  });

  it('is read as the caller by invitation, with the path org and no other column', async () => {
    for (const read of [await results(tables()), await queue(tables()), await meta(tables(), 1)]) {
      const asked = read.seen.filter((s) => s.table === 'withdrawal_requests');
      expect(asked.length).toBeGreaterThan(0);
      for (const s of asked) {
        expect(s.query.org_id).toBe(`eq.${ORG}`);
        expect(s.query.select).toBe('invitation_id,requested_at');
        expect(s.query.invitation_id).toMatch(/^(in|eq)\./);
      }
      expect(read.seen.filter((s) => s.table.startsWith('integrity'))).toEqual([]);
    }
  });

  it('is null for a caller who is shown no request, and for another org’s', async () => {
    const hidden = merge(cohort(), withdrawn(1, ORG_B));
    expect((await results(hidden)).body.rows.every((r) => r.withdrawnAt === null)).toBe(true);
    expect((await meta(hidden, 1)).body.report.withdrawnAt).toBeNull();
  });
});

describe('not scored yet: spoken answers (W1-1)', () => {
  const notScored = { state: 'not_scored', reason: 'voice_answers' };

  it('is the state of a result with no card when the version has a voice section', async () => {
    const { body } = await results(merge(cohort(), voiceSection()));
    expect(summary(body.rows)).toEqual([
      ['Candidate 1', null, { state: 'ready', score: 72, belowCutoff: false }],
      ['Candidate 2', null, { state: 'ready', score: 15, belowCutoff: true }],
      ['Candidate 4', null, notScored],
      ['Candidate 3', null, notScored],
    ]);
    const q = (await queue(merge(cohort(), voiceSection()))).body;
    expect(q.reports.map((r) => r.quality.state)).toEqual([
      'not_scored',
      'not_scored',
      'ready',
      'ready',
    ]);
  });

  it('stays pending on a test without one, and for the voice section of another version', async () => {
    const other = merge(cohort(), voiceSection('00000000-0000-4000-8000-000000000abc'));
    expect((await results(other)).body.rows.map((r) => r.quality.state)).toEqual([
      'ready',
      'ready',
      'pending',
      'pending',
    ]);
    expect((await queue(other)).body.reports.map((r) => r.quality.state)).toEqual([
      'pending',
      'pending',
      'ready',
      'ready',
    ]);
  });

  it('asks for sections only when a result has no card', async () => {
    const all = merge(baseTables(), candidateRows({ n: 1, score: 72 }));
    expect((await results(all)).seen.map((s) => s.table)).not.toContain('sections');
    expect((await queue(all)).seen.map((s) => s.table)).not.toContain('sections');
  });
});

// Ruling W2-4 (W0-19): nothing about an accommodation or extra time reaches the results or the report header.
describe('accommodations stay unseen', () => {
  it('reads neither their tables nor a photo skip reason', async () => {
    const t = merge(cohort(), withdrawn(1), voiceSection());
    for (const read of [await results(t), await queue(t), await meta(t, 1)]) {
      expect(
        read.seen.map((s) => s.table).filter((x) => /accommodation|extra_time|media/.test(x)),
      ).toEqual([]);
      expect(read.seen.map((s) => s.query.select).join(',')).not.toMatch(
        /extra_time|accommodat|skip/,
      );
      expect(JSON.stringify(read.body)).not.toMatch(/accommodat|extra|camera|skip/i);
    }
  });
});

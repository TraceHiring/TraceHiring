// Test doubles for the reports module: a fake PostgREST `Rest` over in-memory rows (select columns, eq/in filters,
// order, limit) that applies the visibility RLS gives the fake caller (§3.3: integrity cards and timeline entries only
// while `reviewed`; the caller is in two orgs, so a missing `org_id` filter shows up as a leak) and records every
// table and query. Synthetic data only: labels are `Candidate N`, contacts `@example.test`.
import { RestError, type OrgCaller, type OrgDeps, type Rest } from '../tests/org-context.js';

export const ORG = '11111111-1111-4111-8111-111111111111';
export const ORG_B = '22222222-2222-4222-8222-222222222222';
export const WS = '33333333-3333-4333-8333-333333333333';
export const TEST = '44444444-4444-4444-8444-444444444444';
export const TEST_2 = '44444444-4444-4444-8444-000000000002';
export const TV = '55555555-5555-4555-8555-555555555555';
export const RULESET = '99999999-9999-4999-8999-999999999999';
export const USER = '0f000000-0000-4000-8000-000000000001';
export const MEMBERSHIP = '0e000000-0000-4000-8000-000000000001';
export const T0 = '2026-10-17T08:00:00+00:00';

export type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;

const hex = (n: number, len: number) => n.toString(16).padStart(len, '0');
export const uuidOf = (prefix: string, n: number) =>
  `${prefix}${prefix}${prefix}${prefix}${prefix}${prefix}${prefix}${prefix}-0000-4000-8000-${hex(n, 12)}`;

export const reportId = (n: number) => uuidOf('a', n);
export const sessionId = (n: number) => uuidOf('b', n);
export const invitationId = (n: number) => uuidOf('c', n);
export const consentId = (n: number) => uuidOf('d', n);
export const qcardId = (n: number) => uuidOf('e', n);
export const icardId = (n: number) => uuidOf('f', n);

export interface CandidateSpec {
  n: number;
  /** null: no quality card yet. */
  score: number | null;
  cutoff?: number;
  org?: string;
  test?: string;
  submittedAt?: string | null;
  /** The integrity card's review state, when one exists. */
  integrity?: 'reviewed' | 'not_reviewed_below_cutoff' | 'awaiting_quality';
  receiptRef?: string;
}

/** One submitted candidate across every table a report touches (both card kinds, for leak checks). */
export const candidateRows = (spec: CandidateSpec): Tables => {
  const org = spec.org ?? ORG;
  const test = spec.test ?? TEST;
  const cutoff = spec.cutoff ?? 40;
  const sid = sessionId(spec.n);
  const qc = spec.score === null ? null : qcardId(spec.n);
  const ic = spec.integrity === 'reviewed' ? icardId(spec.n) : null;
  const tables: Tables = {
    reports: [
      {
        id: reportId(spec.n),
        org_id: org,
        workspace_id: WS,
        test_id: test,
        session_id: sid,
        quality_card_id: qc,
        integrity_card_id: ic,
        created_at: spec.submittedAt ?? `2026-10-17T08:${String(spec.n).padStart(2, '0')}:00+00:00`,
      },
    ],
    sessions: [
      {
        id: sid,
        org_id: org,
        workspace_id: WS,
        test_id: test,
        test_version_id: TV,
        ruleset_version_id: RULESET,
        invitation_id: invitationId(spec.n),
        consent_id: consentId(spec.n),
        state: 'submitted',
        submitted_at:
          spec.submittedAt === undefined
            ? `2026-10-17T08:${String(spec.n).padStart(2, '0')}:00+00:00`
            : spec.submittedAt,
        receipt_ref: spec.receiptRef ?? `ABCD${String(1000 + spec.n)}`,
      },
    ],
    invitations: [
      {
        id: invitationId(spec.n),
        org_id: org,
        workspace_id: WS,
        test_id: test,
        candidate_label: `Candidate ${String(spec.n)}`,
        contact_email: `cand${String(spec.n)}@example.test`,
        status: 'submitted',
      },
    ],
    consents: [
      {
        id: consentId(spec.n),
        org_id: org,
        invitation_id: invitationId(spec.n),
        rendered_sha256: 'bb'.repeat(32),
      },
    ],
    quality_cards:
      spec.score === null
        ? []
        : [
            {
              id: qc,
              org_id: org,
              workspace_id: WS,
              test_id: test,
              session_id: sid,
              score: spec.score,
              section_scores: [],
              quality_cutoff: cutoff,
              meets_cutoff: spec.score >= cutoff,
              scoring_version: 'd1-scoring-v1',
              rubric_set_sha256: 'ab'.repeat(32),
              grader_model_id: 'mock-grader-v1',
              test_version_id: TV,
              quality_score_id: qc,
              rubric_version_ids: [],
              grader_adapter_version: 'mock-1',
              computed_at: T0,
            },
          ],
    integrity_cards:
      spec.integrity === undefined
        ? []
        : [
            {
              id: icardId(spec.n),
              org_id: org,
              workspace_id: WS,
              test_id: test,
              session_id: sid,
              integrity_result_id: icardId(spec.n),
              ruleset_version_id: RULESET,
              band_rule_version_id: uuidOf('7', 1),
              rule_table_version: 'd1-v1',
              engine_version: 'band-engine-1',
              review_state: spec.integrity,
              band: 'strong_concern',
              evidence_strength: 1,
              coverage_permille: 900,
              coverage_floor_permille: 700,
              photo_missing: false,
              computed_at: T0,
            },
          ],
    sections: [],
    integrity_timeline_entries: [],
  };
  return tables;
};

export const baseTables = (): Tables => ({
  tests: [
    { id: TEST, org_id: ORG, workspace_id: WS, name: 'Sample test' },
    { id: TEST_2, org_id: ORG, workspace_id: WS, name: 'Second test' },
  ],
  test_versions: [
    { id: TV, org_id: ORG, test_id: TEST, version_no: 1, status: 'published', quality_cutoff: 40 },
  ],
  memberships: [
    { id: MEMBERSHIP, org_id: ORG, user_id: USER, roles: ['reviewer'], status: 'active' },
  ],
  assignments: [
    {
      id: uuidOf('9', 1),
      org_id: ORG,
      membership_id: MEMBERSHIP,
      test_id: TEST,
      as_role: 'reviewer',
    },
  ],
});

export const merge = (...parts: Tables[]): Tables => {
  const out: Tables = {};
  for (const part of parts) {
    for (const [table, rows] of Object.entries(part)) out[table] = [...(out[table] ?? []), ...rows];
  }
  return out;
};

export interface Seen {
  table: string;
  query: Readonly<Record<string, string>>;
}

const matches = (row: Row, key: string, filter: string): boolean => {
  const value = row[key];
  const text = value === null || value === undefined ? 'null' : String(value);
  if (filter.startsWith('eq.')) return text === filter.slice(3);
  if (filter.startsWith('neq.')) return text !== filter.slice(4);
  if (filter.startsWith('in.(') && filter.endsWith(')')) {
    return filter.slice(4, -1).split(',').includes(text);
  }
  // M2 paging (AT-M2-29): time comparisons as PostgREST makes them, on instants (Date.parse).
  if (filter === 'not.is.null') return value !== null && value !== undefined;
  const cmp = /^(lt|lte|gt|gte)\.(.+)$/.exec(filter);
  if (cmp !== null) {
    if (value === null || value === undefined) return false;
    const x = Date.parse(String(value));
    const y = Date.parse(cmp[2] ?? '');
    if (Number.isNaN(x) || Number.isNaN(y)) throw new Error(`fake: not a time ${key}`);
    return cmp[1] === 'lt' ? x < y : cmp[1] === 'lte' ? x <= y : cmp[1] === 'gt' ? x > y : x >= y;
  }
  throw new Error(`fake: unsupported filter ${key}`);
};

/** `and=(col.op.value,col.op.value)` (values never contain a comma here). */
const matchesAnd = (row: Row, filter: string): boolean => {
  if (!filter.startsWith('(') || !filter.endsWith(')')) throw new Error('fake: bad and');
  return filter
    .slice(1, -1)
    .split(',')
    .every((term) => {
      const dot = term.indexOf('.');
      return matches(row, term.slice(0, dot), term.slice(dot + 1));
    });
};

const runSelect = (rows: readonly Row[], query: Readonly<Record<string, string>>): Row[] => {
  let out = [...rows];
  for (const [key, value] of Object.entries(query)) {
    if (key === 'select' || key === 'order' || key === 'limit') continue;
    if (key === 'and') {
      out = out.filter((row) => matchesAnd(row, value));
      continue;
    }
    out = out.filter((row) => matches(row, key, value));
  }
  if (query.order !== undefined) {
    const terms = query.order.split(',').map((t) => {
      const [col, dir] = t.split('.');
      return { col: col ?? '', desc: dir === 'desc' };
    });
    out.sort((a, b) => {
      for (const { col, desc } of terms) {
        const x = a[col] as string | number;
        const y = b[col] as string | number;
        if (x < y) return desc ? 1 : -1;
        if (x > y) return desc ? -1 : 1;
      }
      return 0;
    });
  }
  if (query.limit !== undefined) out = out.slice(0, Number(query.limit));
  const cols = (query.select ?? '*').split(',');
  if (cols[0] === '*') return out.map((row) => ({ ...row }));
  return out.map((row) =>
    Object.fromEntries(
      cols.map((col) => {
        if (!(col in row)) throw new Error(`fake: unknown column ${col}`);
        return [col, row[col]];
      }),
    ),
  );
};

const visible = (tables: Tables, table: string, row: Row): boolean => {
  if (row.org_id !== ORG && row.org_id !== ORG_B) return false;
  if (table === 'integrity_cards') return row.review_state === 'reviewed';
  if (table === 'integrity_timeline_entries') {
    return (tables.integrity_cards ?? []).some(
      (c) => c.id === row.integrity_card_id && c.review_state === 'reviewed',
    );
  }
  return true;
};

const badInput = (): never => {
  throw new RestError(400, '22P02');
};

/**
 * public.results_page (migration 20261027070000_m2_wave2_reads.sql) as the caller sees it: reports of the test pinned
 * to the TEST's org, joined to submitted sessions and invitations, the quality card left-joined (rule 1: no
 * integrity table), ordered score desc nulls last, submit desc at millisecond precision, report id asc; the cursor
 * keys exactly score/submittedAt/reportId; a bad limit or cursor is 22P02.
 */
export const fakeResultsPage = (tables: Tables, args: Readonly<Record<string, unknown>>): Row[] => {
  const see = (table: string) => (tables[table] ?? []).filter((r) => visible(tables, table, r));
  const limit = args.p_limit;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 200) badInput();
  const after = args.p_after as Record<string, unknown> | null;
  if (after !== null) {
    if (
      typeof after !== 'object' ||
      Object.keys(after).sort().join(',') !== 'reportId,score,submittedAt'
    ) {
      badInput();
    }
    const okScore =
      after.score === null ||
      (typeof after.score === 'number' &&
        Number.isInteger(after.score) &&
        after.score >= 0 &&
        after.score <= 100);
    if (
      !okScore ||
      typeof after.submittedAt !== 'string' ||
      Number.isNaN(Date.parse(after.submittedAt))
    )
      badInput();
    if (typeof after.reportId !== 'string' || !/^[0-9a-f-]{36}$/.test(after.reportId)) badInput();
  }
  const testOrg = see('tests').find((t) => t.id === args.p_test)?.org_id;
  // Each table is filtered for visibility once and indexed by its join key (the 2,001-row case was quadratic).
  const key = (...parts: unknown[]) => parts.map(String).join('|');
  const sessionsBy = new Map(
    see('sessions')
      .filter((x) => x.submitted_at !== null)
      .map((x) => [key(x.org_id, x.id), x] as const),
  );
  const invitationsBy = new Map(see('invitations').map((x) => [key(x.org_id, x.id), x] as const));
  const cardsBy = new Map(
    see('quality_cards').map((x) => [key(x.org_id, x.id, x.session_id), x] as const),
  );
  const rows = see('reports')
    .filter((r) => r.test_id === args.p_test && r.org_id === testOrg)
    .flatMap((r) => {
      const s = sessionsBy.get(key(r.org_id, r.session_id));
      if (s === undefined) return [];
      const i = invitationsBy.get(key(s.org_id, s.invitation_id));
      if (i === undefined) return [];
      const q = cardsBy.get(key(r.org_id, r.quality_card_id, r.session_id));
      return [
        {
          report_id: r.id as string,
          candidate_label: i.candidate_label,
          submitted_at: s.submitted_at as string,
          score: q === undefined ? null : (q.score as number),
          meets_cutoff: q === undefined ? null : q.meets_cutoff,
          ms: Math.floor(Date.parse(s.submitted_at as string)),
        },
      ];
    });
  type Key = { score: number | null; ms: number; report_id: string };
  const before = (a: Key, b: Key): number => {
    const sa = a.score ?? -1;
    const sb = b.score ?? -1;
    return (
      sb - sa || b.ms - a.ms || (a.report_id < b.report_id ? -1 : a.report_id > b.report_id ? 1 : 0)
    );
  };
  const cursor: Key | null =
    after === null
      ? null
      : {
          score: after.score as number | null,
          ms: Math.floor(Date.parse(after.submittedAt as string)),
          report_id: after.reportId as string,
        };
  return rows
    .filter((r) => cursor === null || before(cursor, r) < 0)
    .sort(before)
    .slice(0, limit as number)
    .map((r) => ({
      report_id: r.report_id,
      candidate_label: r.candidate_label,
      submitted_at: r.submitted_at,
      score: r.score,
      meets_cutoff: r.meets_cutoff,
    }));
};

export const fakeRest = (tables: Tables) => {
  const seen: Seen[] = [];
  const rpcs: { fn: string; args: Readonly<Record<string, unknown>> }[] = [];
  const refuse = (): never => {
    throw new Error('fake: the reports module never writes');
  };
  const rest: Rest = {
    async select<T>(table: string, query: Readonly<Record<string, string>>): Promise<T[]> {
      seen.push({ table, query });
      const rows = (tables[table] ?? []).filter((row) => visible(tables, table, row));
      return Promise.resolve(runSelect(rows, query) as T[]);
    },
    insert: refuse,
    update: refuse,
    remove: refuse,
    async rpc<T>(fn: string, args: Readonly<Record<string, unknown>>): Promise<T> {
      rpcs.push({ fn, args });
      if (fn !== 'results_page') throw new Error(`fake: unexpected rpc ${fn}`);
      return Promise.resolve(fakeResultsPage(tables, args) as T);
    },
  };
  return { rest, seen, rpcs };
};

export const callerOf = (aal: 'aal1' | 'aal2' = 'aal2'): OrgCaller => ({
  userId: USER,
  aal,
  amr: aal === 'aal2' ? ['password', 'totp'] : ['otp'],
  jwt: 'h.p.s',
});

export const fakeDeps = (tables: Tables, caller: OrgCaller = callerOf()) => {
  const { rest, seen, rpcs } = fakeRest(tables);
  const deps: OrgDeps = { context: () => Promise.resolve({ caller, rest }) };
  return { deps, seen, rpcs };
};

/** Every key of a JSON value, at any depth. */
export const keysDeep = (value: unknown, out: string[] = []): string[] => {
  if (Array.isArray(value)) {
    for (const v of value) keysDeep(v, out);
  } else if (typeof value === 'object' && value !== null) {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      keysDeep(v, out);
    }
  }
  return out;
};

export const ENV = {} as Env;

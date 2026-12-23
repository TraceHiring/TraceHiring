// What the store makes of the rows its statements return (specs/d1-demo-slice.md §4.2; m2-scheduling-invites.md §3; m3b B-11). The
// service's tests run on an in-memory store and pgTAP runs the statements; this is the piece between them: every column
// under its own name, numbers as numbers, no row as null, and a guard's refusal told apart from a failure. Found by the
// coverage list (M3A-REV-10). Synthetic data only.
import { describe, expect, it } from 'vitest';
import type { ApiDb, SqlParam, SqlTx } from './api-db.js';
import { ORG } from './candidate.test-helpers.js';
import { createSqlCandidateStore, GuardRefusal, SQL, type OrgStore } from './store.js';

const ID = '66666666-6666-4666-8666-000000000001';
const SLOT = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const T = '2026-10-17T08:00:00.000Z';

/** A store whose statements answer `rows` by their text; every call is recorded. */
const storeOf = (rows: Record<string, object[] | Error>) => {
  const calls: { text: string; params: readonly SqlParam[] }[] = [];
  const query: SqlTx['query'] = async <R extends object>(
    text: string,
    params: readonly SqlParam[] = [],
  ) => {
    calls.push({ text, params });
    const out = rows[text] ?? [];
    if (out instanceof Error) throw out;
    return out as R[];
  };
  const db: ApiDb = { withOrg: async (_org, fn) => fn({ query }) };
  const store = createSqlCandidateStore(db);
  return { calls, store, run: <T>(fn: (s: OrgStore) => Promise<T>) => store.withOrg(ORG, fn) };
};

const RAW_INVITATION = {
  ...{ id: ID, org_id: ORG, status: 'started', candidate_id: 'c', session_id: 's' },
  ...{ started_at: T, test_version_id: 'tv', candidate_label: 'Candidate 1' },
  ...{ contact_email: 'cand1@example.test', adult_confirmed_by_inviter: true },
  ...{ adult_self_declared: false, expires_at: '2030-01-01T00:00:00.000Z' },
  ...{ drive_id: 'd', session_grant_exp: '2026-10-17T11:00:00.000Z' },
};
const INVITATION = {
  ...{ id: ID, orgId: ORG, status: 'started', candidateId: 'c', sessionId: 's' },
  ...{ startedAt: T, testVersionId: 'tv', candidateLabel: 'Candidate 1' },
  ...{ contactEmail: 'cand1@example.test', adultConfirmedByInviter: true },
  ...{ adultSelfDeclared: false, expiresAt: '2030-01-01T00:00:00.000Z' },
  ...{ driveId: 'd', sessionGrantExp: '2026-10-17T11:00:00.000Z' },
};
const RAW_WINDOW = {
  ...{ mode: 'scheduled', nb: T, na: '2026-10-17T08:15:00.000Z' },
  ...{ lobby_opens_at: '2026-10-17T07:30:00.000Z', drive_end: '2026-10-20T00:00:00.000Z' },
  ...{ drive_status: 'scheduled', deadline_at: '2026-10-19T00:00:00.000Z' },
  ...{ self_reschedule_allowed: true, self_reschedules_used: '1' },
};
const WINDOW = {
  ...{ mode: 'scheduled', nb: T, na: '2026-10-17T08:15:00.000Z' },
  ...{ lobbyOpensAt: '2026-10-17T07:30:00.000Z', driveEnd: '2026-10-20T00:00:00.000Z' },
  ...{ driveStatus: 'scheduled', deadlineAt: '2026-10-19T00:00:00.000Z' },
  ...{ selfRescheduleAllowed: true, selfReschedulesUsed: 1 },
};
const RAW_KEY = { purpose: 'contacts', key_version: '2', kms_key_ref: 'dev:1', wrapped_dek: 'w' };

type Read = [
  name: string,
  text: string,
  read: (s: OrgStore) => Promise<unknown>,
  raw: object,
  row: unknown,
  params: SqlParam[],
];
const READS: Read[] = [
  ['invitation', SQL.invitation, (s) => s.invitation(ID), RAW_INVITATION, INVITATION, [ORG, ID]],
  [
    'lockedInvitation',
    SQL.lockedInvitation,
    (s) => s.lockedInvitation(ID),
    RAW_INVITATION,
    INVITATION,
    [ORG, ID],
  ],
  [
    'testVersion',
    SQL.testVersion,
    (s) => s.testVersion('tv'),
    {
      ...{ id: 'tv', status: 'published', total_time_seconds: '1800' },
      ...{ ruleset_version_id: 'r', notice_version_id: 'n', content_sha256: 'h' },
    },
    {
      ...{ id: 'tv', status: 'published', totalTimeSeconds: 1800 },
      ...{ rulesetVersionId: 'r', noticeVersionId: 'n', contentSha256: 'h' },
    },
    [ORG, 'tv'],
  ],
  [
    'notice',
    SQL.notice,
    (s) => s.notice('n'),
    { id: 'n', body_template: 'Text' },
    { id: 'n', bodyTemplate: 'Text' },
    [ORG, 'n'],
  ],
  ['consent', SQL.consent, (s) => s.consent(ID), { id: 'x' }, { id: 'x' }, [ORG, ID]],
  ['window', SQL.window, (s) => s.window(ID), RAW_WINDOW, WINDOW, [ID]],
  [
    'recipient',
    SQL.recipient,
    (s) => s.recipient(ID),
    { email_ct: 'v1.1.c', key_version: '3' },
    { emailCt: 'v1.1.c', keyVersion: 3 },
    [ID],
  ],
  [
    'orgKey',
    SQL.orgKey,
    (s) => s.orgKey('contacts', 2),
    RAW_KEY,
    { purpose: 'contacts', keyVersion: 2, kmsKeyRef: 'dev:1', wrappedDek: 'w' },
    [ORG, 'contacts', 2],
  ],
  [
    'extraTime',
    SQL.extraTime,
    (s) => s.extraTime(ID),
    { choice: 'ask', status: 'approved', requested_pct: 100, granted_pct: 50, moved: true },
    { choice: 'ask', status: 'approved', requestedPct: 100, grantedPct: 50, moved: true },
    [ORG, ID],
  ],
  [
    'markStarted',
    SQL.markStarted,
    (s) => s.markStarted(ID, 's', T),
    { started_at: T },
    T,
    [ORG, ID, 's', T],
  ],
];

describe('one row, and none', () => {
  it.each(READS)('%s', async (_name, text, read, raw, row, params) => {
    const found = storeOf({ [text]: [raw] });
    expect(await found.run(read)).toEqual(row);
    expect(found.calls).toEqual([{ text, params }]);
    expect(await storeOf({}).run(read)).toBeNull();
  });

  it.each(['nb', 'na', 'lobby_opens_at', 'drive_end'])(
    'a window without %s is no window: a drive row that has no slot is never open',
    async (column) => {
      const { run } = storeOf({ [SQL.window]: [{ ...RAW_WINDOW, [column]: null }] });
      expect(await run((s) => s.window(ID))).toBeNull();
    },
  );

  it('the slots of the portal, in the order the database gave them', async () => {
    const rows = [
      { slot_id: 'b', starts_at: T, available: false },
      { slot_id: 'a', starts_at: T, available: true },
    ];
    expect(await storeOf({ [SQL.portalSlots]: rows }).run((s) => s.portalSlots(ID))).toEqual([
      { slotId: 'b', startsAt: T, available: false },
      { slotId: 'a', startsAt: T, available: true },
    ]);
  });

  it('a first key of the org is written with all it needs to be read again', async () => {
    const { run, calls } = storeOf({});
    const key = {
      purpose: 'contacts',
      keyVersion: 1,
      kmsKeyRef: 'dev:1',
      wrappedDek: 'w',
    } as const;
    await run((s) => s.insertOrgKey(key));
    expect(calls.map((c) => c.params)).toEqual([[ORG, 'contacts', 1, 'dev:1', 'w']]);
  });
});

describe('the lookup by the hash of the link', () => {
  it('runs without an organisation, and names the one it found', async () => {
    const orgs: (string | null)[] = [];
    const raw = {
      ...{ org_id: ORG, id: ID, status: 'sent', candidate_id: 'c', session_id: 's' },
      ...{ test_version_id: 'tv', expires_at: T, drive_id: 'd' },
    };
    const db: ApiDb = {
      withOrg: async (org, fn) => {
        orgs.push(org);
        return fn({
          query: async <R extends object>(text: string, params: readonly SqlParam[] = []) => {
            expect(text).toBe(SQL.resolve);
            return (params[0] === 'known' ? [raw] : []) as R[];
          },
        });
      },
    };
    const store = createSqlCandidateStore(db);
    expect(await store.resolveByHash('known')).toEqual({
      ...{ orgId: ORG, id: ID, status: 'sent', candidateId: 'c', sessionId: 's' },
      ...{ testVersionId: 'tv', expiresAt: T, driveId: 'd' },
    });
    expect(await store.resolveByHash('unknown')).toBeNull();
    expect(orgs).toEqual([null, null]);
  });
});

describe('the two moves of a slot (R5-65, M3b B-11)', () => {
  const pg = (code: unknown, message: unknown) => Object.assign(new Error(), { code, message });
  const MOVES: [string, string, (s: OrgStore) => Promise<void>][] = [
    ['selfReschedule', SQL.selfReschedule, (s) => s.selfReschedule(ID, SLOT)],
    ['extraTimeReschedule', SQL.extraTimeReschedule, (s) => s.extraTimeReschedule(ID, SLOT)],
  ];

  it.each(MOVES)(
    '%s: a refusal of the guard is a GuardRefusal with its words',
    async (_n, text, move) => {
      const { run, calls } = storeOf({ [text]: pg('42501', 'TRACE_GUARD: slot full') });
      const refusal = await run(move).catch((err: unknown) => err);
      expect(refusal).toBeInstanceOf(GuardRefusal);
      expect((refusal as GuardRefusal).guard).toBe('slot full');
      expect(calls).toEqual([{ text, params: [ORG, ID, SLOT] }]);
      expect(await storeOf({}).run(move)).toBeUndefined();
    },
  );

  it.each(MOVES)('%s: any other failure is passed on as it is', async (_name, text, move) => {
    for (const err of [
      pg('42501', 'permission denied for function self_reschedule'),
      pg('40P01', 'TRACE_GUARD: slot full'),
      pg(undefined, undefined),
    ]) {
      await expect(storeOf({ [text]: err }).run(move)).rejects.toBe(err);
    }
  });
});

describe('moveStatus', () => {
  it('names the states it moves from as an array of plain words, and takes nothing else', async () => {
    const { run, calls } = storeOf({ [SQL.moveStatus]: [{ id: ID }] });
    expect(await run((s) => s.moveStatus(ID, ['created', 'sent'], 'otp_verified'))).toBe(true);
    expect(calls[0]?.params).toEqual([ORG, ID, 'otp_verified', '{created,sent}']);
    const bad = ['sent},{started'] as unknown as Parameters<OrgStore['moveStatus']>[1];
    await expect(run((s) => s.moveStatus(ID, bad, 'sent'))).rejects.toThrow('bad_array_value');
    expect(calls).toHaveLength(1);
  });
});

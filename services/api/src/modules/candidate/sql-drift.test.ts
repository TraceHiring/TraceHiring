// W2M-2: half one of the drift check between the trace_api statements the api exports and their copies in
// supabase/tests/rls_m2_api_statements.test.sql (run as trace_api, DB-B2-8).
//
// The Workers test pool has no file system and api code may not reach into supabase/ (eslint boundaries, no '..' in
// globs), so the check is split on a workspace-local snapshot, sql-statements.snapshot.json:
// - here: the snapshot's `statements` must equal the TS exports exactly, name by name, text byte for byte (a changed,
//   added or removed export fails until the snapshot is updated);
// - scripts/test/api-sql-drift.test.mjs: every statement the pgTAP file copies must match that snapshot (rules there).
// To refresh after changing a statement: copy the `received` object this test prints into `statements`, and update the
// pgTAP file's copy of the statement, or the second test fails. An export without a case sits in `notCopied` with its
// status (excluded | owed), a reason and its text (compared here too); that list is frozen in EXPECTED_NOT_COPIED.
import { describe, expect, it } from 'vitest';
import { ORG_KEY_SQL, sqlOrgKeys } from '../candidates/org-keys.js';
import { createDriveBackend, DRIVE_INVITATIONS_SQL } from '../drives/backend.js';
import { RECORD_SQL } from '../webhooks/ses.js';
import type { ApiDb, SqlParam, SqlTx } from './api-db.js';
import snapshotText from './sql-statements.snapshot.json?raw';
import { createSqlCandidateStore, SQL, type OrgStore } from './store.js';

/**
 * An export without a pgTAP case. `excluded`: a D1 statement whose table or function is tested elsewhere (the reason
 * names where); `owed`: an M2 path that still needs a case in rls_m2_api_statements.test.sql (the reason names it).
 * `text` is the export's text, so a change to an uncopied statement still fails here.
 */
interface NotCopied {
  status: 'excluded' | 'owed';
  reason: string;
  text: string;
}
interface Snapshot {
  statements: Record<string, string>;
  notCopied: Record<string, NotCopied>;
}
const snapshot = JSON.parse(snapshotText) as Snapshot;

/**
 * W2D-1: the frozen list of uncopied exports and their status. Adding, removing or reclassifying one is an edit here
 * AND in the snapshot, so the escape hatch cannot widen silently. Owed entries are printed as test titles below.
 */
// M3a (A-17, AT-M3a-20): SQL.declareAdult, SQL.insertConsent and SQL.setSessionId left store.ts with the lobby steps
// (they run on the candidate gateway now), so they left the snapshot and this list too.
const EXPECTED_NOT_COPIED: Record<string, NotCopied['status']> = {
  'SQL.consent': 'excluded',
  'SQL.extraTime': 'owed',
  'SQL.extraTimeReschedule': 'owed',
  'SQL.markStarted': 'owed',
  'SQL.moveStatus': 'owed',
  'SQL.notice': 'excluded',
  'SQL.support': 'owed',
  'SQL.testTitle': 'excluded',
  'SQL.testVersion': 'excluded',
};

/** Every exported statement by the name the pgTAP labels use (`SQL.invitation: ...`). */
const received: Record<string, string> = {
  ...Object.fromEntries(Object.entries(SQL).map(([k, v]) => [`SQL.${k}`, v])),
  ...Object.fromEntries(Object.entries(ORG_KEY_SQL).map(([k, v]) => [`ORG_KEY_SQL.${k}`, v])),
  DRIVE_INVITATIONS_SQL,
  RECORD_SQL,
};

describe('trace_api statement snapshot (copied into rls_m2_api_statements.test.sql)', () => {
  it('statements equal the TS exports', () => {
    const { statements } = snapshot;
    const expected = Object.fromEntries(Object.entries(received).filter(([k]) => k in statements));
    expect(statements, `received: ${JSON.stringify(expected, null, 2)}`).toEqual(expected);
  });

  it('every export is a copied statement or listed as not yet copied, never both', () => {
    const copied = Object.keys(snapshot.statements);
    const listed = Object.keys(snapshot.notCopied);
    const names = Object.keys(received);
    expect(names.filter((n) => !copied.includes(n) && !listed.includes(n))).toEqual([]);
    expect(copied.filter((n) => listed.includes(n))).toEqual([]);
    expect([...copied, ...listed].filter((n) => !names.includes(n))).toEqual([]);
  });

  it('the notCopied names and their status are the frozen list (W2D-1)', () => {
    const got = Object.fromEntries(
      Object.entries(snapshot.notCopied).map(([k, v]) => [k, v.status]),
    );
    expect(got).toEqual(EXPECTED_NOT_COPIED);
  });

  it('every notCopied entry stores its statement text, equal to the TS export (W2D-1)', () => {
    const got = Object.fromEntries(Object.entries(snapshot.notCopied).map(([k, v]) => [k, v.text]));
    const expected = Object.fromEntries(Object.entries(received).filter(([k]) => k in got));
    expect(got, `received: ${JSON.stringify(expected, null, 2)}`).toEqual(expected);
  });

  it('every notCopied entry gives a reason that names where it is tested or what is owed', () => {
    for (const [name, entry] of Object.entries(snapshot.notCopied)) {
      expect(entry.reason.length, name).toBeGreaterThan(40);
      if (entry.status === 'excluded') expect(entry.reason, name).toMatch(/\.test\.sql/);
    }
  });

  const owed = Object.entries(snapshot.notCopied).filter(([, v]) => v.status === 'owed');
  it.each(owed.map(([name, v]) => [name, v.reason]))('owed pgTAP case for %s: %s', (name) => {
    expect(Object.keys(received)).toContain(name);
  });
});

// W2D-4: each exported statement receives its parameters in the order its text documents. A fake transaction records
// (text, params) per call; the statement text is parsed into "what each $n stands for" (`col = $n`, `col < $n`,
// `col = any ($n)`, insert column <- value, `fn` argument k), and every binding below must find its value at that $n.
// A swapped pair in store.ts (or in the SQL text) fails here even when the pgTAP copy still matches.
type Recorded = { orgId: string | null; text: string; params: readonly SqlParam[] };
const recordingDb = () => {
  const calls: Recorded[] = [];
  const db: ApiDb = {
    withOrg: async (orgId, fn) => {
      const tx: SqlTx = {
        query: async <R extends object>(text: string, params: readonly SqlParam[] = []) => {
          calls.push({ orgId, text, params });
          return [] as R[];
        },
      };
      // SQL.markExpired runs inside a savepoint (M2-REV-10); its statement is recorded like any other.
      return fn({ ...tx, savepoint: (inner) => inner(tx) });
    },
  };
  return { db, calls };
};

/** What each `$n` of a statement stands for, by name (`org_id`, `status any`, `insert:id`, `private.fn#2`). */
const bindingsOf = (text: string): Map<string, number> => {
  const out = new Map<string, number>();
  const put = (k: string, n: number) => {
    const had = out.get(k);
    if (had !== undefined && had !== n)
      throw new Error(`${k} bound to $${String(had)} and $${String(n)}`);
    out.set(k, n);
  };
  for (const m of text.matchAll(/(\w+)(?:::\w+)? = any \(\$(\d+)/g))
    put(`${m[1]} any`, Number(m[2]));
  for (const m of text.matchAll(/(\w+) (?:=|<) \$(\d+)(?!\d)/g)) put(m[1] ?? '', Number(m[2]));
  const ins = /insert into \S+ \(([^)]*)\) values \(([^)]*)\)/.exec(text);
  if (ins !== null) {
    const cols = (ins[1] ?? '').split(', ');
    (ins[2] ?? '').split(', ').forEach((v, i) => {
      const m = /^\$(\d+)$/.exec(v);
      if (m !== null) put(`insert:${cols[i] ?? ''}`, Number(m[1]));
    });
  }
  for (const m of text.matchAll(/(private\.\w+)\(([^()]*)\)/g)) {
    (m[2] ?? '').split(', ').forEach((a, i) => {
      const p = /^\$(\d+)(?:::[\w[\]]+)*$/.exec(a);
      if (p !== null) put(`${m[1] ?? ''}#${String(i + 1)}`, Number(p[1]));
    });
  }
  return out;
};

const ORG = 'a1000000-0000-4000-8000-000000000001';
const INV = 'f1000000-0000-4000-8000-000000000001';
const SID = 'f1000000-0000-4000-8000-000000000002';
const SLOT = 'f1000000-0000-4000-8000-000000000003';
const TV = 'f1000000-0000-4000-8000-000000000004';
const NV = 'f1000000-0000-4000-8000-000000000005';
const USER = 'f1000000-0000-4000-8000-000000000008';
const DRIVE = 'f1000000-0000-4000-8000-000000000009';
const AFTER_ID = 'f1000000-0000-4000-8000-00000000000a';
const HASH = 'a'.repeat(64);
const T1 = '2026-12-08T10:00:00.000Z';
const T2 = '2026-12-08T11:00:00.000Z';

interface ParamCase {
  name: string;
  /** The org the transaction is bound to (null: the cross-org lookup). */
  org: string | null;
  run: (db: ApiDb) => Promise<unknown>;
  /** binding name -> the value that must sit at its $n (every $n of the text is named here). */
  binds: Record<string, SqlParam>;
}
const inOrg = (db: ApiDb, fn: (s: OrgStore) => Promise<unknown>) =>
  createSqlCandidateStore(db).withOrg(ORG, fn);
const PARAM_CASES: ParamCase[] = [
  {
    name: 'SQL.resolve',
    org: null,
    run: (db) => createSqlCandidateStore(db).resolveByHash(HASH),
    binds: { 'private.resolve_invitation_by_hash#1': HASH },
  },
  {
    name: 'SQL.invitation',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.invitation(INV)),
    binds: { org_id: ORG, id: INV },
  },
  {
    name: 'SQL.lockedInvitation',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.lockedInvitation(INV)),
    binds: { org_id: ORG, id: INV },
  },
  {
    name: 'SQL.testVersion',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.testVersion(TV)),
    binds: { org_id: ORG, id: TV },
  },
  {
    name: 'SQL.testTitle',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.testTitle(TV)),
    binds: { 'private.api_test_title#1': TV },
  },
  {
    name: 'SQL.notice',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.notice(NV)),
    binds: { org_id: ORG, id: NV },
  },
  {
    name: 'SQL.consent',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.consent(INV)),
    binds: { org_id: ORG, invitation_id: INV },
  },
  {
    name: 'SQL.withdrawn',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.withdrawn(INV)),
    binds: { org_id: ORG, invitation_id: INV },
  },
  {
    name: 'SQL.moveStatus',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.moveStatus(INV, ['created', 'sent'], 'sent')),
    binds: { org_id: ORG, id: INV, status: 'sent', 'status any': '{created,sent}' },
  },
  {
    name: 'SQL.markStarted',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.markStarted(INV, SID, T1)),
    binds: { org_id: ORG, id: INV, session_id: SID, started_at: T1 },
  },
  {
    name: 'SQL.markExpired',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.markExpired(INV)),
    binds: { org_id: ORG, id: INV },
  },
  {
    name: 'SQL.moveGrantExp',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.moveGrantExp(INV, T2)),
    binds: { org_id: ORG, id: INV, session_grant_exp: T2 },
  },
  {
    name: 'SQL.window',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.window(INV)),
    binds: { 'private.invitation_window#1': INV },
  },
  {
    name: 'SQL.recipient',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.recipient(INV)),
    binds: { 'private.invitation_recipient_ct#1': INV },
  },
  {
    name: 'SQL.orgKey',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.orgKey('contacts', 2)),
    binds: { org_id: ORG, purpose: 'contacts', key_version: 2 },
  },
  {
    name: 'SQL.portalSlots',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.portalSlots(INV)),
    binds: { 'private.portal_slots#1': ORG, 'private.portal_slots#2': INV },
  },
  {
    name: 'SQL.selfReschedule',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.selfReschedule(INV, SLOT)),
    binds: {
      'private.self_reschedule#1': ORG,
      'private.self_reschedule#2': INV,
      'private.self_reschedule#3': SLOT,
    },
  },
  {
    name: 'SQL.extraTime',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.extraTime(INV)),
    binds: { org_id: ORG, invitation_id: INV },
  },
  {
    name: 'SQL.support',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.support()),
    binds: { org_id: ORG },
  },
  {
    name: 'SQL.extraTimeReschedule',
    org: ORG,
    run: (db) => inOrg(db, (s) => s.extraTimeReschedule(INV, SLOT)),
    binds: {
      'private.reschedule_for_extra_time#1': ORG,
      'private.reschedule_for_extra_time#2': INV,
      'private.reschedule_for_extra_time#3': SLOT,
    },
  },
  {
    name: 'ORG_KEY_SQL.byVersion',
    org: ORG,
    run: (db) => db.withOrg(ORG, (tx) => sqlOrgKeys(tx, ORG).orgKey('bidx', 3)),
    binds: { org_id: ORG, purpose: 'bidx', key_version: 3 },
  },
  {
    name: 'ORG_KEY_SQL.latest',
    org: ORG,
    run: (db) => db.withOrg(ORG, (tx) => sqlOrgKeys(tx, ORG).latestOrgKey('contacts')),
    binds: { org_id: ORG, purpose: 'contacts' },
  },
  {
    name: 'ORG_KEY_SQL.insert',
    org: ORG,
    run: (db) =>
      db.withOrg(ORG, (tx) =>
        sqlOrgKeys(tx, ORG).insertOrgKey({
          purpose: 'contacts',
          keyVersion: 4,
          kmsKeyRef: 'dev:4',
          wrappedDek: 'AAAA',
        }),
      ),
    binds: {
      'insert:org_id': ORG,
      'insert:purpose': 'contacts',
      'insert:key_version': 4,
      'insert:kms_key_ref': 'dev:4',
      'insert:wrapped_dek': 'AAAA',
    },
  },
  {
    name: 'DRIVE_INVITATIONS_SQL',
    org: ORG,
    run: (db) =>
      createDriveBackend(db, null).invitations(
        ORG,
        { userId: USER, aal: 'aal2', amr: ['otp', 'totp'] },
        DRIVE,
        { createdAt: T1, id: AFTER_ID },
        51,
      ),
    binds: {
      'private.drive_invitations#1': USER,
      'private.drive_invitations#2': 'aal2',
      'private.drive_invitations#3': '{otp,totp}',
      'private.drive_invitations#4': DRIVE,
      'private.drive_invitations#5': T1,
      'private.drive_invitations#6': AFTER_ID,
      'private.drive_invitations#7': 51,
    },
  },
];
/**
 * RECORD_SQL has no fake-tx case: its only caller, sesSinkFromEnv, opens the database from the env itself (no ApiDb
 * to inject). Its parameter order is covered only by the pgTAP RECORD_SQL cases.
 */
const NO_PARAM_CASE = ['RECORD_SQL'];

describe('trace_api statements receive their parameters in the documented order (W2D-4)', () => {
  it('every export has a parameter case, except the frozen NO_PARAM_CASE list', () => {
    const named = PARAM_CASES.map((c) => c.name);
    expect([...named, ...NO_PARAM_CASE].sort()).toEqual(Object.keys(received).sort());
  });

  it.each(PARAM_CASES.map((c) => [c.name, c] as const))('%s', async (name, c) => {
    const { db, calls } = recordingDb();
    await c.run(db);
    expect(calls.map((k) => k.text)).toEqual([received[name]]);
    const [call] = calls;
    if (call === undefined) throw new Error('no call');
    expect(call.orgId).toBe(c.org);
    const map = bindingsOf(call.text);
    // Every $n of the text is named by one binding, and the call sends exactly that many values.
    const used = new Set([...call.text.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
    expect(new Set(Object.keys(c.binds).map((k) => map.get(k)))).toEqual(used);
    expect(call.params.length).toBe(used.size);
    const got = Object.fromEntries(
      Object.keys(c.binds).map((k) => {
        const n = map.get(k);
        return [k, n === undefined ? `<no $n for ${k}>` : call.params[n - 1]];
      }),
    );
    expect(got).toEqual(c.binds);
  });

  it('the binding parser reads each form, and refuses one name bound to two placeholders', () => {
    const map = bindingsOf(
      "update t set a = $3, b = $1 where org_id = $1 and s::text = any ($4::text[]) and c < $3 and x = private.f('k', $2::uuid, $5::text::timestamptz)",
    );
    expect(Object.fromEntries(map)).toEqual({
      a: 3,
      b: 1,
      org_id: 1,
      's any': 4,
      c: 3,
      'private.f#2': 2,
      'private.f#3': 5,
    });
    expect(Object.fromEntries(bindingsOf('insert into t (a, b) values ($2, $1)'))).toEqual({
      'insert:a': 2,
      'insert:b': 1,
    });
    expect(() => bindingsOf('select 1 where a = $1 and a = $2')).toThrow('a bound to $1 and $2');
  });
});

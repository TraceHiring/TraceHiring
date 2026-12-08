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
import { ORG_KEY_SQL } from '../candidates/org-keys.js';
import { DRIVE_INVITATIONS_SQL } from '../drives/backend.js';
import { RECORD_SQL } from '../webhooks/ses.js';
import snapshotText from './sql-statements.snapshot.json?raw';
import { SQL } from './store.js';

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
const EXPECTED_NOT_COPIED: Record<string, NotCopied['status']> = {
  'SQL.consent': 'excluded',
  'SQL.declareAdult': 'owed',
  'SQL.insertConsent': 'owed',
  'SQL.markStarted': 'owed',
  'SQL.moveStatus': 'owed',
  'SQL.notice': 'excluded',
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

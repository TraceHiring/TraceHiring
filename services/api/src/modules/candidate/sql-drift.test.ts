// W2M-2: half one of the drift check between the trace_api statements the api exports and their copies in
// supabase/tests/rls_m2_api_statements.test.sql (run as trace_api, DB-B2-8).
//
// The Workers test pool has no file system and api code may not reach into supabase/ (eslint boundaries, no '..' in
// globs), so the check is split on a workspace-local snapshot, sql-statements.snapshot.json:
// - here: the snapshot's `statements` must equal the TS exports exactly, name by name, text byte for byte (a changed,
//   added or removed export fails until the snapshot is updated);
// - scripts/test/api-sql-drift.test.mjs: every statement the pgTAP file copies must match that snapshot (rules there).
// To refresh after changing a statement: copy the `received` object this test prints into `statements`, and update the
// pgTAP file's copy of the statement, or the second test fails.
import { describe, expect, it } from 'vitest';
import { ORG_KEY_SQL } from '../candidates/org-keys.js';
import { DRIVE_INVITATIONS_SQL } from '../drives/backend.js';
import { RECORD_SQL } from '../webhooks/ses.js';
import snapshotText from './sql-statements.snapshot.json?raw';
import { SQL } from './store.js';

interface Snapshot {
  statements: Record<string, string>;
  notCopied: Record<string, string>;
}
const snapshot = JSON.parse(snapshotText) as Snapshot;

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
});

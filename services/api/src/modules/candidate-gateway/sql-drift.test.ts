// Half one of the drift check for the candidate gateway's statements (specs/m3a-session-authority.md A-16, AT-M3a-20,
// §1.8 W1-16). The Workers test pool has no file system, so the check is split on sql-statements.snapshot.json:
// - here: the snapshot equals the TS record `SQL`, name by name and text byte for byte;
// - scripts/test/gateway-sql-drift.test.mjs: rls_m3a_gateway.test.sql runs the snapshot's statements verbatim as
//   trace_candidate.
// To refresh after changing a statement: copy the `received` object this test prints into `statements` and update the
// pgTAP file's copy, or the second test fails.
import { expect, it } from 'vitest';
import snapshotText from './sql-statements.snapshot.json?raw';
import { SQL } from './sql.js';

it('the pgTAP snapshot equals the statements the gateway runs, none missing and none extra', () => {
  const { statements } = JSON.parse(snapshotText) as { statements: Record<string, string> };
  const received = Object.fromEntries(Object.entries(SQL).map(([k, v]) => [`SQL.${k}`, v]));
  expect(statements, `received: ${JSON.stringify(received, null, 2)}`).toEqual(received);
});

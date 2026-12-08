// W2M-2: half two of the drift check between the trace_api statements services/api exports and their copies in
// supabase/tests/rls_m2_api_statements.test.sql (run as trace_api, DB-B2-8). Half one is
// services/api/src/modules/candidate/sql-drift.test.ts: it keeps services/api/src/modules/candidate/
// sql-statements.snapshot.json equal to the TS exports. This test keeps the pgTAP file equal to the snapshot. Scripts
// import no workspace code (check-boundaries), so the snapshot is the bridge.
//
// How the pgTAP file writes a statement: the TS text with each `$n` replaced by a parenthesised expression
// (`$1` -> `(pg_temp.id('A'))`, `$4::text[]` -> `('{otp}')::text[]`), inside the case as `from (<stmt>) as x`,
// `(select <stmt>)` or, for a statement run through pg_temp.try(), as `try('<stmt>')` with every `'` doubled.
//
// Normalisation (and nothing else): runs of whitespace collapse to one space, in the statement and in the SQL line.
// A pgTAP case names its statement in its label (`'SQL.invitation: ...'`). It matches when the statement text appears
// whole, character for character, with each `$n` bound to one balanced parenthesised group (the same group at every
// use of one `$n`), directly after `(` or `'` and directly before `)` or `'`. A try() case is also read with `''`
// undone. Any other difference (a changed column, clause, cast or cap) fails the test.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (rel) => readFileSync(`${root}${rel}`, 'utf8');

const { statements, notCopied } = JSON.parse(
  read('services/api/src/modules/candidate/sql-statements.snapshot.json'),
);
const sqlText = read('supabase/tests/rls_m2_api_statements.test.sql');

const collapse = (s) => s.replace(/\s+/g, ' ').trim();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// One parenthesised group, nested up to three deep (`(pg_temp.id('A'))::uuid` is two).
const GROUP = String.raw`\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`;

/** The regex a SQL line must match for `statement`. Repeats of one `$n` must be the same group. */
const statementRe = (statement) => {
  const parts = collapse(statement).split(/(\$\d+)(?!\d)/);
  const seen = new Set();
  let src = '';
  for (const part of parts) {
    const m = /^\$(\d+)$/.exec(part);
    if (m === null) {
      src += escapeRe(part);
    } else {
      const n = m[1];
      src += seen.has(n) ? `\\k<p${n}>` : `(?<p${n}>${GROUP})`;
      seen.add(n);
    }
  }
  return new RegExp(`(?<=[('])${src}(?=[)'])`);
};

/** Whether a SQL line copies `statement` (read as is, and with `''` undone for a try() case). */
const copies = (line, statement) => {
  const re = statementRe(statement);
  const raw = collapse(line);
  return re.test(raw) || re.test(raw.replaceAll("''", "'"));
};

const bodyStart = sqlText.indexOf('select plan(');
const caseLines = sqlText
  .slice(Math.max(bodyStart, 0))
  .split('\n')
  .filter((l) => /^select (?:is|isnt|matches|ok)\(/.test(l));
const LABEL = /, '([A-Za-z_]+(?:\.[A-Za-z]+)?): [^']*'\);$/;
const statementCases = caseLines.flatMap((line) => {
  const m = LABEL.exec(line);
  return m !== null && /^(?:SQL\.|ORG_KEY_SQL\.|\w+_SQL$)/.test(m[1]) ? [{ name: m[1], line }] : [];
});

describe('rls_m2_api_statements.test.sql copies of the trace_api statements', () => {
  it('has cases to check', () => {
    expect(bodyStart).toBeGreaterThan(0);
    expect(statementCases.length).toBeGreaterThan(0);
  });

  it('the file header names the two drift tests and the snapshot (W2D-6)', () => {
    const header = sqlText.slice(0, sqlText.indexOf('\nbegin;'));
    expect(header).toContain('scripts/test/api-sql-drift.test.mjs');
    expect(header).toContain('services/api/src/modules/candidate/sql-drift.test.ts');
    expect(header).toContain('sql-statements.snapshot.json');
    expect(header).not.toContain('NOT_COPIED');
  });

  it('plan(N) equals the number of assertions in the file', () => {
    const plan = /select plan\((\d+)\);/.exec(sqlText);
    expect(Number(plan?.[1])).toBe(caseLines.length);
  });

  it('every labelled statement is a statement the api exports (a copy of a removed one fails)', () => {
    const unknown = [...new Set(statementCases.map((c) => c.name))].filter(
      (n) => !(n in statements),
    );
    expect(unknown).toEqual([]);
  });

  it('every statement has a case, or is listed as not yet copied (and then has none)', () => {
    const covered = new Set(statementCases.map((c) => c.name));
    expect(Object.keys(statements).filter((n) => !covered.has(n))).toEqual([]);
    expect(Object.keys(notCopied).filter((n) => covered.has(n))).toEqual([]);
  });

  // W2D-1: an owed case is a visible test title (`--reporter=verbose`), not a silent list entry.
  it.each(
    Object.entries(notCopied)
      .filter(([, v]) => v.status === 'owed')
      .map(([name, v]) => [name, v.reason]),
  )('owed pgTAP case for %s: %s', (name) => {
    expect(statementCases.filter((c) => c.name === name)).toEqual([]);
  });

  it('every notCopied entry is owed or excluded, with a reason and its text', () => {
    for (const [name, v] of Object.entries(notCopied)) {
      expect(['owed', 'excluded'], name).toContain(v.status);
      expect(typeof v.reason === 'string' && typeof v.text === 'string', name).toBe(true);
    }
  });

  describe.each(Object.entries(statements))('%s', (name, statement) => {
    it('every case copies the statement (whitespace-normalised)', () => {
      const mine = statementCases.filter((c) => c.name === name);
      expect(mine.length).toBeGreaterThan(0);
      expect(
        mine.filter((c) => !copies(c.line, statement)).map((c) => c.line.slice(0, 160)),
      ).toEqual([]);
    });
  });

  it('the matcher rejects a drifted statement, and a repeat of $n bound to two values', () => {
    const stmt = statements['SQL.markExpired'];
    const good = `select is(pg_temp.try('${stmt
      .replaceAll("'", "''")
      .replace('$1', "(pg_temp.id(''A''))")
      .replace('$2', "(pg_temp.id(''i6''))")}'), 'OK 1', 'x');`;
    expect(copies(good, stmt)).toBe(true);
    expect(copies(good.replace("''created'', ", ''), stmt)).toBe(false);
    expect(copies(good.replace('returning id', 'returning id, status'), stmt)).toBe(false);
    const twice = statements['SQL.moveGrantExp'];
    expect(
      copies(
        `(${twice.replaceAll('$3', '(now())').replace('$1', '(1)').replace('$2', '(2)')})`,
        twice,
      ),
    ).toBe(true);
    const twoValues = twice
      .replace('$3', '(now())')
      .replace('$3', '(then())')
      .replace('$1', '(1)')
      .replace('$2', '(2)');
    expect(copies(`(${twoValues})`, twice)).toBe(false);
  });
});

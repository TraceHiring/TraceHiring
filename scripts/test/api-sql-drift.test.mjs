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
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');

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
const bodyLines = sqlText.slice(Math.max(bodyStart, 0)).split('\n');

// W2D-2: the case-to-statement link is checked both ways, not only by label.
// - Every assertion line ends with `, '<name>: <text>');` (a label on one line). <name> is a copied statement, or one
//   of OTHER_LABELS (frozen: a case that runs no exported statement). Anything else is unparsable and fails.
// - A statement's head (its first five words, or less: the text before its first `$n`) found on a body line means the
//   line copies that statement: it must be an assertion labelled with that statement (or another whose head is on the
//   line, e.g. the three org_keys reads), never with a notCopied name, and never outside an assertion.
// - A label naming a statement whose head is not on the line fails (the full copy rule below fails it too).
const ASSERTION =
  /^select (?:is|isnt|matches|doesnt_match|imatches|ok|cmp_ok|throws_ok|lives_ok|results_eq|set_eq|bag_eq|pass|fail)\(/;
const LABEL_TAIL = /, '((?:[^']|'')*)'\);$/;
const OTHER_LABELS = ['readback of setSessionId', 'RLS proof', 'guard'];
const headOf = (statement) => {
  const c = collapse(statement);
  const beforeParam = c.split(/\$\d/)[0].trim();
  const fiveWords = c.split(' ').slice(0, 5).join(' ');
  return beforeParam.length < fiveWords.length ? beforeParam : fiveWords;
};
const heads = Object.entries({
  ...statements,
  ...Object.fromEntries(Object.entries(notCopied).map(([k, v]) => [k, v.text])),
}).map(([name, text]) => ({ name, head: headOf(text) }));

/** The label name of an assertion line, or null when the label cannot be read. */
const labelName = (line) => {
  const m = LABEL_TAIL.exec(line);
  if (m === null) return null;
  const i = m[1].indexOf(': ');
  return i > 0 && m[1].length > i + 2 ? m[1].slice(0, i) : null;
};

/** Every rule break of the given body lines, as readable strings (empty when the lines pass). */
const bodyProblems = (lines) =>
  lines
    .flatMap((l) => l.split('\n'))
    .flatMap((line) => {
      const raw = collapse(line);
      const undone = raw.replaceAll("''", "'");
      const found = heads
        .filter(({ head }) => raw.includes(head) || undone.includes(head))
        .map(({ name }) => name);
      const at = line.slice(0, 120);
      if (!ASSERTION.test(line)) {
        return found.length > 0 ? [`head of ${found.join('|')} outside an assertion: ${at}`] : [];
      }
      const name = labelName(line);
      if (name === null) return [`unparsable label: ${at}`];
      const out = [];
      if (name in notCopied) out.push(`${name} is listed in notCopied but has a case: ${at}`);
      else if (!(name in statements) && !OTHER_LABELS.includes(name)) {
        out.push(`unknown label name ${name}: ${at}`);
      }
      if (found.length > 0 && !found.includes(name)) {
        out.push(`copies ${found.join('|')} but is labelled ${name}: ${at}`);
      }
      if (name in statements && !found.includes(name)) {
        out.push(`labelled ${name} without its head: ${at}`);
      }
      return out;
    });

const caseLines = bodyLines.filter((l) => ASSERTION.test(l));
const statementCases = caseLines.flatMap((line) => {
  const name = labelName(line);
  return name !== null && name in statements ? [{ name, line }] : [];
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

  it('every line of the body passes the label and head rules (W2D-2)', () => {
    expect(bodyProblems(bodyLines)).toEqual([]);
  });

  it('the label and head rules catch a mislabelled, unlabelled or stray copy (W2D-2)', () => {
    const expire = statements['SQL.markExpired'];
    const bind = (s, ...v) => v.reduce((acc, x, i) => acc.replaceAll(`$${i + 1}`, x), s);
    const tryOf = (s) => `pg_temp.try('${s.replaceAll("'", "''")}')`;
    const exp = bind(expire, "(pg_temp.id('A'))", "(pg_temp.id('i6'))");
    const ok = `select is(${tryOf(exp)}, 'OK 1', 'SQL.markExpired: allowed');`;
    expect(bodyProblems([ok])).toEqual([]);
    // A copy labelled as something else (or as a non-statement label) is caught by its head.
    expect(
      bodyProblems([`select is(${tryOf(exp)}, 'OK 1', 'readback of setSessionId: x');`]),
    ).toHaveLength(1);
    expect(
      bodyProblems([`select is(${tryOf(exp)}, 'OK 1', 'SQL.setSessionId: x');`]).length,
    ).toBeGreaterThan(0);
    // No label, a label without `name: text`, an unknown or lowercase name: unparsable or unknown.
    expect(bodyProblems([`select is(${tryOf(exp)}, 'OK 1');`])).toHaveLength(1);
    expect(bodyProblems([`select is(${tryOf(exp)}, 'OK 1', 'SQL.markExpired');`])).toHaveLength(1);
    // (a copy under an unknown name breaks two rules: the name, and the head without its label)
    expect(bodyProblems([`select is(${tryOf(exp)}, 'OK 1', 'sql.markExpired: x');`])).toHaveLength(
      2,
    );
    expect(bodyProblems([`select is(1, 1, 'sql.markExpired: x');`])).toHaveLength(1);
    expect(bodyProblems([`select is(1, 1,\n  'SQL.markExpired: x');`])).toHaveLength(1);
    // A label naming a statement whose head is not on the line (vice versa).
    expect(bodyProblems([`select is(1, 1, 'SQL.markExpired: x');`])).toHaveLength(1);
    // A copy outside an assertion.
    expect(bodyProblems([`select ${tryOf(exp)};`])).toHaveLength(1);
    // A copy of an uncopied (notCopied) statement under its own name.
    const started = bind(notCopied['SQL.markStarted'].text, '(1)', '(2)', '(3)', '(now())');
    expect(
      bodyProblems([`select is(${tryOf(started)}, 'OK 1', 'SQL.markStarted: x');`]).length,
    ).toBeGreaterThan(0);
  });
});

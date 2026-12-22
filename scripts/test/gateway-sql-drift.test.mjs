// Half two of the drift check for the candidate gateway's statements (specs/m3a-session-authority.md A-16, AT-M3a-20;
// C2 review M2). Half one, services/api/src/modules/candidate-gateway/sql-drift.test.ts, keeps
// sql-statements.snapshot.json equal to the TS record `SQL`. This test keeps the gateway section of
// supabase/tests/rls_m3a_gateway.test.sql equal to the snapshot, so the statements Postgres runs there as
// trace_candidate are the ones the api sends. Scripts import no workspace code, so the snapshot is the bridge.
//
// The section copies each statement whole, `$n` included, as `prepare "<name>" as <statement>;` on one line (no
// normalisation at all), and SQL.setRole as a line of its own.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8').replaceAll('\r\n', '\n');

const { statements } = JSON.parse(
  read('services/api/src/modules/candidate-gateway/sql-statements.snapshot.json'),
);
const START = "-- ===== The candidate gateway's own statements";
const SET_ROLE = 'SQL.setRole';

/** The gateway section: from its heading to the next `-- =====` heading. */
const sectionOf = (sql) => {
  const start = sql.indexOf(START);
  if (start < 0) return '';
  const end = sql.indexOf('\n-- =====', start + START.length);
  return end < 0 ? sql.slice(start) : sql.slice(start, end);
};

/** Every rule break of a section, as readable strings (empty when it matches the statements). */
const problems = (section, wanted) => {
  const lines = section.split('\n');
  const out = [];
  const prepared = lines.filter((l) => /^\s*prepare\b/i.test(l));
  const expected = Object.entries(wanted)
    .filter(([name]) => name !== SET_ROLE)
    .map(([name, text]) => ({ name, line: `prepare "${name}" as ${text};` }));
  for (const { name, line } of expected) {
    if (prepared.filter((l) => l === line).length !== 1) out.push(`${name}: not prepared verbatim`);
  }
  for (const l of prepared) {
    if (!expected.some((e) => e.line === l)) out.push(`unknown prepare: ${l.slice(0, 80)}`);
  }
  // Each statement runs: the claims by EXECUTE, right after the verbatim SET ROLE; the others inside an assertion.
  const claims = lines.flatMap((l, i) => (l.startsWith('execute "SQL.setClaims"(') ? [i] : []));
  if (claims.length === 0) out.push('SQL.setClaims: never executed');
  for (const i of claims) {
    if (lines[i - 1] !== `${wanted[SET_ROLE]};`) out.push(`line ${i}: no verbatim SQL.setRole`);
  }
  // Nothing else may change the role, drop a statement or prepare one out of sight (mid-line or indented).
  const code = lines.filter((l) => !l.startsWith('--'));
  const otherRole = (l) =>
    /\b(reset\s+(role|all)|discard\b|set\s+(local\s+|session\s+)?(role|session\s+authorization))\b/i.test(
      l,
    ) && l !== `${wanted[SET_ROLE]};`;
  if (code.some(otherRole)) out.push('another SET ROLE');
  if (code.some((l) => /\bdeallocate\b/i.test(l))) out.push('a DEALLOCATE');
  if (code.some((l) => /\S.*\bprepare\s+"/i.test(l))) out.push('a prepare inside a line');
  for (const { name } of expected) {
    if (name === 'SQL.setClaims') continue;
    const run = lines.some(
      (l) => l.startsWith('select is(') && new RegExp(`pg_temp\\.gj?\\('${name}'`).test(l),
    );
    if (!run) out.push(`${name}: no assertion runs it`);
  }
  return out;
};

const section = sectionOf(read('supabase/tests/rls_m3a_gateway.test.sql'));

describe('the gateway statements in rls_m3a_gateway.test.sql', () => {
  it('are the snapshot, verbatim, and every one runs', () => {
    expect(Object.keys(statements)).toContain(SET_ROLE);
    expect(section).not.toBe('');
    expect(problems(section, statements)).toEqual([]);
  });

  it.each(Object.keys(statements))('a changed %s fails', (name) => {
    const changed = { ...statements, [name]: `${statements[name]} ` };
    expect(problems(section, changed).length).toBeGreaterThan(0);
  });

  it('a new, a removed, an uncalled or a stray statement fails', () => {
    expect(problems(section, { ...statements, 'SQL.extra': 'select 1' })).toEqual([
      'SQL.extra: not prepared verbatim',
      'SQL.extra: no assertion runs it',
    ]);
    const rest = Object.fromEntries(Object.entries(statements).filter(([n]) => n !== 'SQL.lobby'));
    expect(problems(section, rest)).toHaveLength(1);
    const uncalled = section
      .split('\n')
      .filter((l) => !l.includes("'SQL.declareAge'"))
      .join('\n');
    expect(problems(uncalled, statements)).toEqual(['SQL.declareAge: no assertion runs it']);
  });

  it.each([
    'set local role trace_api;',
    '  set local role trace_api;',
    'set role trace_api;',
    'reset role;',
    'select 1; RESET ROLE;',
    'set session authorization trace_api;',
  ])('another role change fails: %s', (line) => {
    expect(problems(`${section}\n${line}`, statements)).toEqual(['another SET ROLE']);
  });

  it('a statement swapped under its name fails', () => {
    const swap = 'deallocate "SQL.lobby"; prepare "SQL.lobby" as select 1;';
    expect(problems(`${section}\n${swap}`, statements)).toEqual([
      'a DEALLOCATE',
      'a prepare inside a line',
    ]);
  });
});

// C2 re-review N-4: steps.ts tells one guard refusal apart by its exact text, so that text must be the migrations' own.
describe('the guard message the gateway matches on', () => {
  it('is raised, word for word, by the last definition of the grant function in the migrations', () => {
    const steps = read('services/api/src/modules/candidate-gateway/steps.ts');
    const [, message] = /const NO_START_WINDOW = '([^']+)';/.exec(steps) ?? [];
    expect(message).toMatch(/^TRACE_GUARD: /);
    const dir = path.join(root, 'supabase', 'migrations');
    const bodies = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .map((f) => read(`supabase/migrations/${f}`))
      .filter((sql) => sql.includes('v_last_start is null'));
    expect(bodies.length).toBeGreaterThan(0);
    expect(bodies.at(-1)).toContain(`raise exception '${message}'`);
  });
});

// The candidate gateway runs constant SQL only (specs/m3a-session-authority.md §4.4 (a), SEC-4, AT-M3a-20): the first
// argument of query() is `SQL.<name>` of the frozen record. The module does not exist yet: virtual files.
import { describe, expect, it } from 'vitest';
import { ruleMessages } from './helpers.js';

const RULE = 'trace/gateway-constant-sql';
const GATEWAY = 'services/api/src/modules/candidate-gateway';
const FILE = `${GATEWAY}/index.ts`;

const HEAD = [
  "import { SQL } from './sql.js';",
  'declare const tx: any;',
  'declare const query: any;',
  'declare const other: any;',
  'declare const sql: any;',
  'declare const name: string;',
  'declare const args: any[];',
  'type Row = any;',
].join('\n');

const violations = (body: string, file = FILE): number =>
  ruleMessages(file, `${HEAD}\nexport async function f(this: any) {\n${body}\n}`, RULE).length;
const violationsIn = (code: string, file = FILE): number => ruleMessages(file, code, RULE).length;

describe('gateway-constant-sql: allowed', () => {
  it.each([
    'await tx.query(SQL.lobby);',
    'await tx.query<Row>(SQL.lobby, [name]);',
    'await query(SQL.lobby, [name]);',
    'await tx?.query(SQL.lobby);',
    'await tx!.query(SQL.lobby);',
    'await this.tx.query(SQL.lobby);',
    "await tx['query'](SQL.lobby);",
    "throw new Error('no query');",
    'return `a constant`;',
    "const statement = 'select 1'; return statement;",
    'const { rows } = await tx.query(SQL.lobby); return rows;',
  ])('%s', (body) => {
    expect(violations(body)).toBe(0);
  });

  it('a frozen record of plain strings, in its own file or beside the calls', () => {
    const record = "const SQL = Object.freeze({ lobby: 'select 1', age: `select $1` });";
    expect(violationsIn(`export ${record}`, `${GATEWAY}/sql.ts`)).toBe(0);
    expect(violationsIn(`${record}\nexport const f = (tx: any) => tx.query(SQL.age, [1]);`)).toBe(
      0,
    );
    expect(
      violationsIn("export const SQL = Object.freeze({ a: 'x' } as const);", `${GATEWAY}/sql.ts`),
    ).toBe(0);
  });

  it('an imported binding renamed to SQL', () => {
    const code =
      "import { GATEWAY_SQL as SQL } from './sql.js';\nexport const f = (tx: any) => tx.query(SQL.a);";
    expect(violationsIn(code)).toBe(0);
  });

  it('the driver call in db.ts passes the text of its caller through', () => {
    const code =
      'export const open = (sql: any) => ({ query: (text: string, p: any[]) => sql.unsafe(text, p) });';
    expect(violationsIn(code, `${GATEWAY}/db.ts`)).toBe(0);
  });

  it('only the gateway: other modules and its tests are not checked', () => {
    const code = 'export const f = (tx: any, x: string) => tx.query(`select ${x}`);';
    expect(violationsIn(code, 'services/api/src/modules/candidate/store.ts')).toBe(0);
    expect(violationsIn(code, `${GATEWAY}/sql.test.ts`)).toBe(0);
    expect(violationsIn(code, `${GATEWAY}/pg.test-helpers.ts`)).toBe(0);
    expect(violationsIn(code, `${GATEWAY}/nested/a.ts`)).toBeGreaterThan(0);
  });
});

describe('gateway-constant-sql: reported', () => {
  it.each([
    // anything but SQL.<name>
    "await tx.query('select 1');",
    'await tx.query(`select 1`);',
    'await tx.query(`select ${name}`);',
    'await tx.query(name);',
    'await tx.query(SQL);',
    'await tx.query(SQL[name]);',
    "await tx.query(SQL['lobby']);",
    'await tx.query(SQL.lobby + name);',
    'await tx.query(name ? SQL.a : SQL.b);',
    'await tx.query(SQL.lobby.trim());',
    'await tx.query(SQL.a.b);',
    'await tx.query(other.SQL.a);',
    'await tx.query(sql.lobby);',
    'await tx.query(SQL?.lobby);',
    'await tx.query(...args);',
    'await tx.query();',
    'await query(name);',
    'await query(`select ${name}`);',
    'await tx?.query(name);',
    'await tx!.query(name);',
    'await (tx.query as any)(name);',
    "await tx['query'](name);",
    'await tx[name](SQL.lobby);',
    // the method leaves the checked call
    'const q = tx.query; await q(name);',
    'const { query: q } = tx; await q(name);',
    'await tx.query.call(tx, name);',
    'await tx.query.bind(tx)(name);',
    '[name].map(query);',
    'return { run: query };',
    // a template literal with an expression, anywhere; a tagged template
    'return `x ${name}`;',
    'await tx`select 1`;',
    // the raw driver
    "await tx.unsafe('select 1');",
    'await tx.unsafe(name + name);',
    'await tx.unsafe(args[0]);',
    'const u = tx.unsafe; await u(name);',
  ])('%s', (body) => {
    expect(violations(body)).toBeGreaterThan(0);
  });

  it.each([
    'export const f = (tx: any, SQL: any) => tx.query(SQL.a);',
    "export const f = (tx: any) => { const SQL = { a: 'x' }; return tx.query(SQL.a); };",
    "let SQL = Object.freeze({ a: 'x' }); export const f = (tx: any) => tx.query(SQL.a); SQL = SQL;",
    "import { SQL } from '@trace/shared'; export const f = (tx: any) => tx.query(SQL.a);",
    "import * as SQL from './sql.js'; export const f = (tx: any) => tx.query(SQL.a);",
  ])('an SQL that is not the record: %s', (code) => {
    expect(violationsIn(code)).toBeGreaterThan(0);
  });

  it.each([
    "export const SQL = { a: 'select 1' };",
    "export const SQL = Object.freeze({ a: 'select ' + name });",
    'export const SQL = Object.freeze({ a: `select ${name}` });',
    'export const SQL = Object.freeze({ a: name });',
    'export const SQL = Object.freeze({ ...other });',
    "export const SQL = Object.freeze({ [name]: 'x' });",
    'export const SQL = Object.freeze({ a() { return name; } });',
    "export const SQL = Object.freeze({ get a() { return 'x'; } });",
    'export const SQL = Object.freeze(other);',
    'export const SQL = build();',
    "export let SQL = Object.freeze({ a: 'x' });",
  ])('a record that is not frozen constant text: %s', (code) => {
    const full = `declare const name: string; declare const other: any; declare const build: any;\n${code}`;
    expect(violationsIn(full, `${GATEWAY}/sql.ts`)).toBeGreaterThan(0);
  });
});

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

  it.each([
    'export const open = (sql: any) => ({ query: (text: string, p: any[]) => sql.unsafe(text, p) });',
    'export const open = (sql: any) => ({ query(text: string, p: any[]) { return sql.unsafe(text, p); } });',
    'export const open = (sql: any) => ({ query: (async (t: string) => sql.unsafe(t)) as any });',
    'export const open = (sql: any) => ({ query: (t: string) => sql.begin((x: any) => x.unsafe(t)) });',
    'export async function query(text: string, tx: any) { return tx.unsafe(text); }',
    'export const query = (text: string, tx: any) => tx.unsafe(text);',
    'export class Tx { constructor(private sql: any) {} query(text: string) { return this.sql.unsafe(text); } }',
  ])('the driver call in db.ts passes the text of its `query` through: %s', (code) => {
    expect(violationsIn(code, `${GATEWAY}/db.ts`)).toBe(0);
    // nowhere else
    for (const file of ['index.ts', 'sql.ts', 'nested/db.ts']) {
      expect(violationsIn(code, `${GATEWAY}/${file}`), file).toBeGreaterThan(0);
    }
  });

  it.each([
    "import { query } from './db.js';\nexport const f = () => query(SQL.a);\nimport { SQL } from './sql.js';",
    "export { query } from './db.js';",
    "export { SQL } from './sql.js';",
    "export * from './claims.js';",
  ])('names that keep their name: %s', (code) => {
    expect(violationsIn(code)).toBe(0);
  });

  it('a literal index and a literal key', () => {
    expect(violations("return [args[0], other['a']];")).toBe(0);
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

  // The driver's raw call: only db.ts, only the first parameter of the function named `query`.
  it.each([
    "const t = 'select ' + x; tx.unsafe(t);",
    'return (sql: any, text: string) => sql.unsafe(text);',
    'const run = (text: string) => tx.unsafe(text);',
    'return { run: (text: string) => tx.unsafe(text) };',
    'return { run: function query(text: string) { return tx.unsafe(text); } };',
    'const run = function query(text: string) { return tx.unsafe(text); };',
    'return { query: (p: any, text: string) => tx.unsafe(text) };',
    'return { query: (text: string) => { text += x; return tx.unsafe(text); } };',
    'return { query: (text: string) => [x].map((text) => tx.unsafe(text)) };',
    'return { query: (text: string = x) => tx.unsafe(text) };',
    'return { query: ({ text }: any) => tx.unsafe(text) };',
    "return { query: (text: string) => tx.unsafe(text + '') };",
    'return { query: (text: string) => { const t = text; return tx.unsafe(t); } };',
    'return { [x]: (text: string) => tx.unsafe(text) };',
    "return { query: (text: string) => tx.unsafe('select 1') };",
  ])('a raw call in any gateway file, db.ts included: %s', (body) => {
    const code = `export function f(tx: any, x: string): any {\n${body}\n}`;
    for (const file of ['db.ts', 'index.ts', 'claims.ts']) {
      expect(violationsIn(code, `${GATEWAY}/${file}`), file).toBeGreaterThan(0);
    }
  });

  it('a default export named query, which an importer may call anything', () => {
    const code = 'export default function query(text: string, tx: any) { return tx.unsafe(text); }';
    expect(violationsIn(code, `${GATEWAY}/db.ts`)).toBeGreaterThan(0);
  });

  it.each([
    "import { query as run } from './db.js'; export const f = (x: string) => run('select ' + x);",
    "import { run as query } from './db.js'; export const f = () => query;",
    "import { 'query' as run } from './db.js'; export const f = run;",
    "export { query as run } from './db.js';",
    "export { run as query } from './db.js';",
    "export * as query from './db.js';",
    "import { query } from './db.js'; export { query as run };",
    "import { unsafe as run } from './db.js'; export const f = run;",
  ])('a specifier that renames the call: %s', (code) => {
    expect(violationsIn(code)).toBeGreaterThan(0);
  });

  it.each([
    "import { GATEWAY_SQL as SQL } from './claims.js'; export const f = (tx: any) => tx.query(SQL.a);",
    "import { GATEWAY_SQL as SQL } from './sql.js'; export const f = (tx: any) => tx.query(SQL.a);",
    "import { dyn as SQL } from './helper.js'; export const f = (tx: any) => tx.query(SQL.a);",
    "import { SQL } from './helper.js'; export const f = (tx: any) => tx.query(SQL.a);",
    "import { SQL } from '../sql.js'; export const f = (tx: any) => tx.query(SQL.a);",
    "import SQL from './sql.js'; export const f = (tx: any) => tx.query(SQL.a);",
  ])('an SQL that is not the SQL of ./sql.js: %s', (code) => {
    expect(violationsIn(code)).toBeGreaterThan(0);
  });

  // What ./sql.js itself may export as SQL.
  it.each([
    "const dyn = { a: 'x' }; export { dyn as SQL };",
    "export { dyn as SQL } from './helper.js';",
    "export { SQL } from '@trace/shared';",
    "export * as SQL from './helper.js';",
    "export * from '@trace/shared';",
    "import { SQL } from '@trace/shared'; export { SQL };",
    'export const { SQL } = globalThis as any;',
    "export class SQL { static a = 'x'; }",
    'export function SQL() {}',
  ])('an SQL that is not the record, exported: %s', (code) => {
    expect(violationsIn(code, `${GATEWAY}/sql.ts`)).toBeGreaterThan(0);
  });

  it.each([
    "const { ['query']: q } = tx; await q(name);",
    'const { [name]: q } = tx; await q(name);',
    'const q = tx[name]; await q(name);',
    "const q = tx[`query`]; await q('select ' + name);",
    'const q = other[name];',
    'return (this.env as any)[name];',
    "return other['API_' + name];",
    'return other[`A_${name}`];',
  ])('a computed name: %s', (body) => {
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

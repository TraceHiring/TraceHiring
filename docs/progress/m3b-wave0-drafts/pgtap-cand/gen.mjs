// Assemble Writer C's supabase/tests/rls_m3b_*.test.sql: the M3a preamble, then preamble.sql, then bodies/<name>.sql, with
// the assertions counted for the plan (as docs/progress/m3a-wave0-drafts/pgtap/gen.mjs).
// Usage, from the repo root: node docs/progress/m3b-wave0-drafts/pgtap-cand/gen.mjs [name ...]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '../../../..');
const only = process.argv.slice(2);
const read = (...p) => readFileSync(path.join(...p), 'utf8').replace(/\r\n/g, '\n').trimEnd();
const preamble = `${read(here, '../../m3a-wave0-drafts/pgtap/preamble.sql')}\n\n${read(here, 'preamble.sql')}`;
const ASSERT = /^select (is|isnt|ok|matches|doesnt_match)\(/;
for (const f of readdirSync(path.join(here, 'bodies')).filter((n) => n.endsWith('.sql'))) {
  const name = f.replace(/\.sql$/, '');
  if (only.length && !only.includes(name)) continue;
  const [header, ...rest] = read(here, 'bodies', f).split('\n');
  const n = rest.filter((l) => ASSERT.test(l)).length;
  const out = `${header}\n${preamble}\nselect plan(${n});\n${rest.join('\n')}\nselect * from finish();\nrollback;\n`;
  writeFileSync(path.join(repo, 'supabase', 'tests', `${name}.test.sql`), out);
  console.log(`${name}: ${n}`);
}

// Scratch Postgres servers for M3b Wave 0. The local Supabase stack is shared by every chat, so nobody tests a
// draft migration in it: each name here is a throwaway server of its own (same image, no network, no port).
//   node scratch.mjs base <name> [port]       lead only: (re)create server m3b_<name>; only the `auth`
//                                             and `storage` schemas are copied from the shared database (read only, no rows);
//                                             with a port it also listens on 127.0.0.1:<port>, for the jobs db-tests
//                                             (JOBS_TEST_DB_URL, database `work`, user postgres, password scratch)
//   node scratch.mjs reset <name>             fresh database, then every migration of this checkout and the seed file
//   node scratch.mjs test <name[,name]> [file ...]   run pgTAP files (all of supabase/tests by default),
//                                             one at a time per server: two servers take about half the time
//   node scratch.mjs psql <name>              run stdin as postgres
//   node scratch.mjs drop <name>              remove the server
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const SHARED = 'supabase_db_trace';
const MIGRATIONS = 'supabase/migrations';
const TESTS = 'supabase/tests';
const DB = 'work';
const BASE = 'base';
const [cmd, name, ...rest] = process.argv.slice(2);

const fail = (m) => {
  console.error(m);
  process.exit(1);
};
const names = (name ?? '').split(',');
if (!names.every((n) => /^[a-z][a-z0-9]{0,15}$/.test(n)) || (names.length > 1 && cmd !== 'test')) {
  fail('usage: base|reset|test|psql|drop <name> [file ...], name: [a-z][a-z0-9]{0,15}');
}
const CONTAINER = `m3b_${names[0]}`;
const psqlArgs = (db = DB, user = 'postgres') => [
  ...['exec', '-i', CONTAINER, 'psql', '-U', user, '-d', db, '-X', '-q', '-v', 'ON_ERROR_STOP=1'],
];
const docker = (args, input) =>
  spawnSync('docker', args, { input, encoding: 'utf8', maxBuffer: 1 << 28 });
const run = (args, input) => {
  const r = docker(args, input);
  if (r.status !== 0) fail(`failed: ${(r.stderr || r.stdout).slice(0, 4000)}`);
  return r.stdout;
};
const admin = (sql, db = 'template1') => run(psqlArgs(db, 'supabase_admin'), sql);
// Database-level settings are not part of a dump: PUBLIC has no TEMP (M3a DB-S-1).
const access = (db) =>
  `revoke all on database ${db} from public; grant connect on database ${db} to public;`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (cmd === 'base') {
  const port = rest[0];
  if (port !== undefined && !/^544\d\d$/.test(port)) fail('the port is 544xx');
  const net = port === undefined ? ['--network', 'none'] : ['-p', `127.0.0.1:${port}:5432`];
  docker(['rm', '-f', CONTAINER]);
  const image = 'public.ecr.aws/supabase/postgres:17.11.0.004'; // the CLI's, as supabase_db_trace runs it
  run([
    ...['run', '-d', '--name', CONTAINER, ...net, '--memory', '700m'],
    ...['-e', 'POSTGRES_PASSWORD=scratch', '-e', 'POSTGRES_HOST=/var/run/postgresql', image],
    ...['postgres', '-D', '/etc/postgresql', '-c', 'fsync=off', '-c', 'full_page_writes=off'],
  ]);
  // The image starts a first server for its init scripts and then the real one: wait for the second.
  for (let i = 0; ; i += 1) {
    if (i > 90) fail(`${CONTAINER} did not start`);
    const logs = docker(['logs', CONTAINER]);
    const ready = `${logs.stdout}${logs.stderr}`.match(/ready to accept connections/g) ?? [];
    if (ready.length >= 2 && docker(psqlArgs('template1', 'supabase_admin'), 'select 1').status === 0) break;
    await sleep(500);
  }
  // Like a reset database: the image's own schemas, the stack's `auth` schema (gotrue's), then every migration.
  // Background workers (pg_net, pg_cron) hold a connection to `postgres`, which a template may not have.
  admin(`alter database postgres allow_connections false;
select count(pg_terminate_backend(pid)) from pg_stat_activity where datname = 'postgres';`);
  await sleep(500);
  admin(`create database ${BASE} template postgres owner postgres;`);
  // Kept in the OS temp folder: another chat's `db reset` removes the shared container for a while.
  const cache = path.join(tmpdir(), 'trace-m3b-scratch-auth-storage.sql');
  if (!existsSync(cache)) {
    const dump = run([
      ...['exec', SHARED, 'pg_dump', '-U', 'supabase_admin', '-d', 'postgres'],
      ...['--schema-only', '--schema=auth', '--schema=storage'],
    ]);
    if (!dump.includes('auth.jwt()')) fail('the shared stack is not ready: try again');
    writeFileSync(cache, dump);
  }
  const auth = readFileSync(cache, 'utf8');
  const r = docker(
    ['exec', '-i', CONTAINER, 'psql', '-U', 'supabase_admin', '-d', BASE, '-X', '-q'],
    `drop schema if exists auth cascade; drop schema if exists storage cascade;\n${auth}`,
  );
  console.log((r.stderr.match(/ERROR.*/g) ?? ['auth copied without an error']).join('\n'));
  admin(access(BASE));
  run(psqlArgs(BASE), 'create extension if not exists pgtap with schema extensions;');
} else if (cmd === 'reset') {
  admin(`drop database if exists ${DB} with (force);`);
  admin(`create database ${DB} template ${BASE} owner postgres;`);
  admin(access(DB));
  for (const f of readdirSync(MIGRATIONS).sort()) {
    const m = /^(\d{14})_([a-z0-9_]+)\.sql$/.exec(f);
    if (!m) continue;
    // One transaction per file, like `supabase db reset`.
    run([...psqlArgs(), '-1'], readFileSync(path.join(MIGRATIONS, f), 'utf8'));
  }
  // The CLI's own table (the catalog checks name its schema).
  run(
    psqlArgs(),
    `create schema supabase_migrations; create schema if not exists _realtime;
create table supabase_migrations.schema_migrations (version text primary key, statements text[], name text);`,
  );
  console.log('migrations applied');
} else if (cmd === 'test') {
  const files = rest.length ? rest.map((f) => path.basename(f)) : readdirSync(TESTS).filter((f) => f.endsWith('.sql'));
  let passed = 0;
  let bad = 0;
  const one = (f, server) =>
    new Promise((done) => {
      const p = spawn('docker', [...psqlArgs().map((a) => (a === CONTAINER ? `m3b_${server}` : a)), '-At'], { stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (out += d));
      p.on('close', (code) => {
        const plan = Number(/^1\.\.(\d+)/m.exec(out)?.[1] ?? 0);
        const ok = (out.match(/^ok \d+/gm) ?? []).length;
        const notOk = (out.match(/^not ok \d+/gm) ?? []).length;
        passed += ok;
        if (code !== 0 || notOk > 0 || plan === 0 || ok !== plan) {
          bad += 1;
          const lines = out.split('\n').filter((l) => l && !/^ok \d+|^1\.\./.test(l));
          console.log(`FAIL ${f}: ${ok}/${plan} ok, ${notOk} not ok\n${lines.join('\n').slice(0, 6000)}\n`);
        } else if (rest.length) console.log(`ok   ${f}: ${ok}`);
        done();
      });
      p.stdin.on('error', () => {});
      p.stdin.end(readFileSync(path.join(TESTS, f), 'utf8'));
    });
  // One at a time: the files grant roles and truncate tables, and block each other on one server.
  const queue = [...files];
  await Promise.all(
    names.map(async (server) => {
      for (let f = queue.shift(); f; f = queue.shift()) await one(f, server);
    }),
  );
  console.log(`${files.length} files, ${passed} assertions passed, ${bad} files failed`);
  process.exit(bad ? 1 : 0);
} else if (cmd === 'psql') {
  process.stdout.write(run([...psqlArgs(), '-At'], readFileSync(0, 'utf8')));
} else if (cmd === 'drop') {
  run(['rm', '-f', CONTAINER]);
} else fail('usage: base|reset|test|psql|drop <name> [file ...]');

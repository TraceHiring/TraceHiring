#!/usr/bin/env node
// Coverage of the critical modules, on request only (ADR-043, M3A-REV-10, gate G12).
//   pnpm coverage           every target, one after the other
//   pnpm coverage <name>    one target: edge, api, jobs, band-engine, item-delivery
// It prints, file by file, the statements and the branches that no test runs, and writes the merged data to
// coverage/<name>/coverage-final.json (ignored by git). There is no threshold: what is printed belongs in
// docs/progress/m3b-coverage.md, with a test or a reason. Statements count too, because Istanbul counts no `catch`
// as a branch. It exits 1 when a run fails, or when the measured files are not exactly the listed ones: a file that
// silently drops out of the result would look like a covered one.
// `jobs` also runs its database tests, on the server that JOBS_TEST_DB_URL names (never the shared local stack).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntryPoint } from './lib/cli.mjs';

/**
 * `files`: a folder below `dir` and which of its files count. `noCode`: files of types and re-exports only; Istanbul
 * leaves them out of its result. `runs`: the vitest configs whose data are merged (null: the default one).
 */
export const TARGETS = Object.freeze([
  {
    name: 'edge',
    dir: 'workers/edge',
    files: [
      { in: 'src', match: /^(session-.*|token|routes-session|routes-voice|otp-.*|lobby-.*)$/ },
    ],
    noCode: [],
    runs: [{ name: 'unit', config: null }],
  },
  {
    name: 'api',
    dir: 'services/api',
    files: [{ in: 'src/modules/candidate' }, { in: 'src/modules/candidate-gateway' }],
    noCode: ['src/modules/candidate/env.ts'],
    runs: [{ name: 'unit', config: null }],
  },
  {
    name: 'jobs',
    dir: 'workers/jobs',
    files: [{ in: 'src/quality' }, { in: 'src/integrity' }, { in: 'src/mirror' }],
    noCode: [],
    runs: [
      { name: 'unit', config: null },
      { name: 'db', config: 'vitest.db.config.ts', env: 'JOBS_TEST_DB_URL' },
    ],
  },
  {
    name: 'band-engine',
    dir: 'packages/band-engine',
    // src/oracle is the older engine that the property tests compare with; no product code imports it.
    // Each engine has a folder of its own; stream S1 of M4 adds engines/v3.
    files: [{ in: 'src' }, { in: 'src/engines/v2' }, { in: 'src/engines/v2/rules' }],
    noCode: ['src/index.ts', 'src/engines/v2/types.ts'],
    runs: [{ name: 'unit', config: null }],
  },
  {
    name: 'item-delivery',
    dir: 'packages/item-delivery',
    files: [{ in: 'src' }],
    noCode: [],
    runs: [{ name: 'unit', config: null }],
  },
]);

const TEST_FILE = /\.(test|test-helpers|d)\.ts$|^test-fixtures\.ts$/;

/** The source files of a target, relative to its folder, sorted. An entry that names no file is an error. */
export function sourceFiles(root, target) {
  const found = target.files.flatMap(({ in: folder, match = /./ }) => {
    const names = readdirSync(path.join(root, target.dir, folder), { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.ts') && !TEST_FILE.test(e.name))
      .map((e) => e.name)
      .filter((name) => match.test(name.slice(0, -'.ts'.length)));
    if (names.length === 0) throw new Error(`${target.name}: no source file in ${folder}`);
    return names.map((name) => `${folder}/${name}`);
  });
  return found.sort();
}

/** Arguments of one vitest run. Every file is named, so a file that no test loads is in the result too. */
export function vitestArgs(run, files, reportsDirectory) {
  return [
    'run',
    ...(run.config ? ['-c', run.config] : []),
    '--coverage.enabled',
    '--coverage.provider=istanbul',
    '--coverage.reporter=json',
    `--coverage.reportsDirectory=${reportsDirectory}`,
    ...files.map((f) => `--coverage.include=${f}`),
  ];
}

/** The run's environment: without the switch that lets the database tests use the shared local stack. */
export function runEnv(run, env) {
  if (run.env && !env[run.env]) {
    throw new Error(`the ${run.name} run needs ${run.env}, the address of your own scratch server`);
  }
  const own = { ...env };
  delete own.JOBS_TEST_DB_SHARED;
  return own;
}

/** What differs between the measured files and the listed ones, as readable lines. */
export function fileProblems(files, noCode, measured) {
  const out = [];
  for (const f of files) {
    if (!measured.includes(f) && !noCode.includes(f)) out.push(`${f}: not in the result`);
  }
  for (const f of measured) {
    if (!files.includes(f)) out.push(`${f}: measured, but not listed`);
    if (noCode.includes(f)) out.push(`${f}: listed as a file without code, but it has some`);
  }
  for (const f of noCode) {
    if (!files.includes(f)) out.push(`${f}: listed as a file without code, but it does not exist`);
  }
  return out;
}

const ARM = { if: ['then', 'else'], 'cond-expr': ['?', ':'] };

/** The uncovered statements and branch arms of one file's Istanbul data, in source order. */
export function uncovered(data) {
  const out = [];
  for (const [id, hits] of Object.entries(data.s)) {
    if (hits === 0) out.push({ ...data.statementMap[id].start, what: 'statement' });
  }
  for (const [id, arms] of Object.entries(data.b)) {
    const { type, loc, locations } = data.branchMap[id];
    arms.forEach((hits, i) => {
      if (hits !== 0) return;
      // An `else` that is not written has no place of its own.
      const at = locations[i]?.start?.line === undefined ? loc.start : locations[i].start;
      out.push({ ...at, what: `${type} ${ARM[type]?.[i] ?? i + 1}` });
    });
  }
  return out.sort((a, b) => a.line - b.line || a.column - b.column);
}

const share = (hits) => `${hits.filter((h) => h > 0).length}/${hits.length}`;

/** The printed list of one file: its numbers, then one line for each place, with the source line. */
export function fileReport(file, data, source) {
  const lines = source.split(/\r?\n/);
  const head = `${file}: statements ${share(Object.values(data.s))}, branches ${share(Object.values(data.b).flat())}`;
  const places = uncovered(data).map(
    ({ line, column, what }) =>
      `  ${line}:${column} ${what} | ${(lines[line - 1] ?? '').trim().slice(0, 100)}`,
  );
  return [head, ...places].join('\n');
}

/** Istanbul's own merge, from the provider's dependencies (it is no dependency of the root). */
function coverageLib(root, dir) {
  const provider = createRequire(path.join(root, dir, 'package.json')).resolve(
    '@vitest/coverage-istanbul',
  );
  return createRequire(provider)('istanbul-lib-coverage');
}

const posix = (p) => p.split(path.sep).join('/');

function spawnVitest(cwd, args, env) {
  const require = createRequire(path.join(cwd, 'package.json'));
  const bin = path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs');
  return spawnSync(process.execPath, [bin, ...args], { cwd, env, stdio: 'inherit' }).status ?? 1;
}

/** Runs and reports one target; returns its problems (none: the list above is complete). */
export function measure(root, target, { env, runVitest = spawnVitest, print = console.log }) {
  const cwd = path.join(root, target.dir);
  const out = path.join(root, 'coverage', target.name);
  const files = sourceFiles(root, target);
  // Every address is checked before the first run, and no result of an earlier run is left to be read as this one's.
  const envs = target.runs.map((run) => runEnv(run, env));
  rmSync(out, { recursive: true, force: true });

  const map = coverageLib(root, target.dir).createCoverageMap({});
  for (const [i, run] of target.runs.entries()) {
    const status = runVitest(cwd, vitestArgs(run, files, posix(path.join(out, run.name))), envs[i]);
    if (status !== 0) return [`the ${run.name} run failed (exit ${status})`];
    const json = path.join(out, run.name, 'coverage-final.json');
    if (!existsSync(json)) return [`the ${run.name} run wrote no result`];
    map.merge(JSON.parse(readFileSync(json, 'utf8')));
  }
  writeFileSync(path.join(out, 'coverage-final.json'), JSON.stringify(map));

  const byFile = new Map(
    map.files().map((f) => [posix(path.relative(cwd, f)), map.fileCoverageFor(f).data]),
  );
  const total = { s: [], b: [] };
  print(`\n== ${target.name} (${target.dir})`);
  for (const [file, data] of [...byFile].sort(([a], [b]) => (a < b ? -1 : 1))) {
    print(fileReport(file, data, readFileSync(path.join(cwd, file), 'utf8')));
    total.s.push(...Object.values(data.s));
    total.b.push(...Object.values(data.b).flat());
  }
  print(`== ${target.name}: statements ${share(total.s)}, branches ${share(total.b)}`);
  return fileProblems(files, target.noCode, [...byFile.keys()]);
}

export function main(root, argv, options) {
  const { print = console.log } = options;
  const known = TARGETS.map((t) => t.name);
  if (argv.length > 1 || (argv.length === 1 && !known.includes(argv[0]))) {
    print(`usage: pnpm coverage [${known.join('|')}]`);
    return 2;
  }
  const failed = [];
  for (const target of TARGETS.filter((t) => argv.length === 0 || t.name === argv[0])) {
    try {
      failed.push(...measure(root, target, options).map((p) => `${target.name}: ${p}`));
    } catch (err) {
      failed.push(`${target.name}: ${err.message}`);
    }
  }
  for (const p of failed) print(`coverage: FAILED ${p}`);
  return failed.length > 0 ? 1 : 0;
}

if (isEntryPoint(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  process.exitCode = main(root, process.argv.slice(2), { env: process.env });
}

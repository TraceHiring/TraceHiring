// scripts/coverage.mjs (ADR-043, M3A-REV-10): the list of what no test runs is only worth something when nothing can
// drop out of it unseen. So a failed run, a missing file and a missing database address must each fail the command.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  TARGETS,
  fileProblems,
  fileReport,
  main,
  runEnv,
  sourceFiles,
  uncovered,
  vitestArgs,
} from '../coverage.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const target = (name) => TARGETS.find((t) => t.name === name);

const at = (line, column) => ({ start: { line, column }, end: { line, column: null } });
/** Istanbul data of a file with one `if` without `else` (line 1) and one conditional (line 3). */
const fileData = (
  file,
  {
    s = [1, 1],
    b = [
      [1, 1],
      [1, 1],
    ],
  } = {},
) => ({
  path: file,
  statementMap: { 0: at(1, 2), 1: at(3, 0) },
  s: Object.fromEntries(s.entries()),
  branchMap: {
    0: { type: 'if', loc: at(1, 0), locations: [at(1, 0), { start: {}, end: {} }] },
    1: { type: 'cond-expr', loc: at(3, 4), locations: [at(3, 8), at(3, 12)] },
  },
  b: Object.fromEntries(b.entries()),
  fnMap: {},
  f: {},
});

describe('targets', () => {
  it('names the critical modules of ADR-043 and nothing that only tests use', () => {
    expect(TARGETS.map((t) => t.name)).toEqual([
      'edge',
      'api',
      'jobs',
      'band-engine',
      'item-delivery',
    ]);
    const all = TARGETS.flatMap((t) => sourceFiles(repoRoot, t).map((f) => `${t.dir}/${f}`));
    for (const file of [
      'workers/edge/src/session-core.ts',
      'workers/edge/src/session-do.ts',
      'workers/edge/src/token.ts',
      'workers/edge/src/routes-session.ts',
      'workers/edge/src/routes-voice.ts',
      'workers/edge/src/otp-core.ts',
      'workers/edge/src/lobby-core.ts',
      'services/api/src/modules/candidate/service.ts',
      'services/api/src/modules/candidate-gateway/steps.ts',
      'workers/jobs/src/quality/score.ts',
      'workers/jobs/src/integrity/band-call.ts',
      'workers/jobs/src/mirror/withdrawn.ts',
      'packages/band-engine/src/engines/v2/rules/parse.ts',
      'packages/item-delivery/src/draw.ts',
    ]) {
      expect(all).toContain(file);
    }
    expect(all.filter((f) => /\.test|test-helpers|test-fixtures|\.d\.ts|oracle/.test(f))).toEqual(
      [],
    );
  });

  it('merges the database tests of the jobs into their unit tests', () => {
    expect(target('jobs').runs.map((r) => r.config)).toEqual([null, 'vitest.db.config.ts']);
    expect(existsSync(path.join(repoRoot, 'workers/jobs/vitest.db.config.ts'))).toBe(true);
  });

  it('refuses a folder entry that no longer names a file', () => {
    const gone = { ...target('edge'), files: [{ in: 'src', match: /^no-such-file$/ }] };
    expect(() => sourceFiles(repoRoot, gone)).toThrow('edge: no source file in src');
  });
});

describe('runs', () => {
  it('names every file to vitest, so one that no test loads is measured too', () => {
    expect(vitestArgs({ config: 'x.config.ts' }, ['src/a.ts', 'src/b.ts'], 'out')).toEqual([
      'run',
      '-c',
      'x.config.ts',
      '--coverage.enabled',
      '--coverage.provider=istanbul',
      '--coverage.reporter=json',
      '--coverage.reportsDirectory=out',
      '--coverage.include=src/a.ts',
      '--coverage.include=src/b.ts',
    ]);
  });

  it('never passes on the switch that opens the shared local database', () => {
    const run = { name: 'db', env: 'JOBS_TEST_DB_URL' };
    const env = { JOBS_TEST_DB_SHARED: '1', JOBS_TEST_DB_URL: 'own-server', PATH: 'p' };
    expect(runEnv(run, env)).toEqual({ JOBS_TEST_DB_URL: 'own-server', PATH: 'p' });
    expect(() => runEnv(run, { JOBS_TEST_DB_SHARED: '1' })).toThrow('needs JOBS_TEST_DB_URL');
  });
});

describe('the list', () => {
  it('holds uncovered statements and both arms of a branch, in source order', () => {
    const data = fileData('a.ts', {
      s: [1, 0],
      b: [
        [3, 0],
        [0, 2],
      ],
    });
    expect(uncovered(data)).toEqual([
      { line: 1, column: 0, what: 'if else' },
      { line: 3, column: 0, what: 'statement' },
      { line: 3, column: 8, what: 'cond-expr ?' },
    ]);
    expect(fileReport('a.ts', data, 'if (x) y();\r\n\r\n  z(q ? 1 : 2);\r\n')).toBe(
      [
        'a.ts: statements 1/2, branches 2/4',
        '  1:0 if else | if (x) y();',
        '  3:0 statement | z(q ? 1 : 2);',
        '  3:8 cond-expr ? | z(q ? 1 : 2);',
      ].join('\n'),
    );
  });

  it('says which files are missing, new, or wrongly listed as files without code', () => {
    expect(fileProblems(['a.ts', 'b.ts', 'types.ts'], ['types.ts'], ['a.ts', 'b.ts'])).toEqual([]);
    expect(fileProblems(['a.ts', 'b.ts'], [], ['a.ts'])).toEqual(['b.ts: not in the result']);
    expect(fileProblems(['a.ts'], [], ['a.ts', 'c.ts'])).toEqual([
      'c.ts: measured, but not listed',
    ]);
    expect(fileProblems(['a.ts'], ['a.ts'], ['a.ts'])).toEqual([
      'a.ts: listed as a file without code, but it has some',
    ]);
    expect(fileProblems(['a.ts'], ['old.ts'], ['a.ts'])).toEqual([
      'old.ts: listed as a file without code, but it does not exist',
    ]);
  });
});

describe('the command', () => {
  let root;
  let calls;
  let printed;
  const JOBS = 'workers/jobs';
  const FILES = ['src/integrity/i.ts', 'src/mirror/m.ts', 'src/quality/q.ts'];
  const env = { JOBS_TEST_DB_URL: 'own-server' };

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'trace-coverage-'));
    calls = [];
    printed = [];
    // The merge library is found from the workspace, as in the repo.
    const lib = path.join(root, JOBS, 'node_modules', '@vitest', 'coverage-istanbul');
    mkdirSync(lib, { recursive: true });
    const real = path.join(repoRoot, JOBS, 'node_modules', '@vitest', 'coverage-istanbul');
    writeFileSync(path.join(lib, 'package.json'), '{"main":"index.cjs"}');
    writeFileSync(path.join(lib, 'index.cjs'), '');
    mkdirSync(path.join(lib, 'node_modules', 'istanbul-lib-coverage'), { recursive: true });
    writeFileSync(
      path.join(lib, 'node_modules', 'istanbul-lib-coverage', 'index.js'),
      `const { createRequire } = require('node:module');
const provider = createRequire(${JSON.stringify(path.join(real, 'package.json'))});
module.exports = provider('istanbul-lib-coverage');`,
    );
    for (const f of FILES) {
      mkdirSync(path.dirname(path.join(root, JOBS, f)), { recursive: true });
      writeFileSync(path.join(root, JOBS, f), 'if (x) y();\n\nz(q ? 1 : 2);\n');
    }
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  /** A vitest that writes `results[n]` in its n-th run: a file name → its data, or an exit code. */
  const run = (results, argv = ['jobs'], environment = env) =>
    main(root, argv, {
      env: environment,
      print: (line) => printed.push(line),
      runVitest: (cwd, args) => {
        const result = results[calls.length];
        calls.push(args);
        if (typeof result === 'number') return result;
        if (result === undefined) return 0;
        const dir = args
          .find((a) => a.startsWith('--coverage.reportsDirectory='))
          .slice('--coverage.reportsDirectory='.length);
        mkdirSync(dir, { recursive: true });
        const data = Object.fromEntries(
          Object.entries(result).map(([file, hits]) => {
            const full = path.join(cwd, file);
            return [full, fileData(full, hits)];
          }),
        );
        writeFileSync(path.join(dir, 'coverage-final.json'), JSON.stringify(data));
        return 0;
      },
    });
  const all = (hits) => Object.fromEntries(FILES.map((f) => [f, hits]));

  it('counts what either run covers, and writes the merged data', () => {
    const unit = {
      s: [1, 0],
      b: [
        [1, 0],
        [0, 0],
      ],
    };
    const db = {
      s: [0, 1],
      b: [
        [0, 0],
        [1, 0],
      ],
    };
    expect(run([all(unit), all(db)])).toBe(0);
    const list = printed.join('\n');
    expect(list).toContain('src/quality/q.ts: statements 2/2, branches 2/4');
    expect(list).toContain('== jobs: statements 6/6, branches 6/12');
    const merged = JSON.parse(
      readFileSync(path.join(root, 'coverage/jobs/coverage-final.json'), 'utf8'),
    );
    expect(Object.values(merged).map((f) => f.s)).toEqual(FILES.map(() => ({ 0: 1, 1: 1 })));
  });

  it('fails when a run fails, writes nothing, or leaves out a listed file', () => {
    expect(run([1])).toBe(1);
    expect(printed.at(-1)).toBe('coverage: FAILED jobs: the unit run failed (exit 1)');
    calls = [];
    expect(run([all(), 3])).toBe(1);
    expect(printed.at(-1)).toBe('coverage: FAILED jobs: the db run failed (exit 3)');
    calls = [];
    expect(run([all(), undefined])).toBe(1);
    expect(printed.at(-1)).toBe('coverage: FAILED jobs: the db run wrote no result');
    calls = [];
    const rest = all();
    delete rest['src/quality/q.ts'];
    expect(run([rest, rest])).toBe(1);
    expect(printed.at(-1)).toBe('coverage: FAILED jobs: src/quality/q.ts: not in the result');
  });

  it('never reads the result of an earlier run', () => {
    expect(run([all(), all()])).toBe(0);
    calls = [];
    expect(run([undefined])).toBe(1);
    expect(printed.at(-1)).toBe('coverage: FAILED jobs: the unit run wrote no result');
  });

  it('starts nothing without the address of a database of your own', () => {
    expect(run([], ['jobs'], { JOBS_TEST_DB_SHARED: '1' })).toBe(1);
    expect(calls).toEqual([]);
    expect(printed.at(-1)).toContain('the db run needs JOBS_TEST_DB_URL');
  });

  it('refuses an unknown name', () => {
    expect(run([], ['job'])).toBe(2);
    expect(run([], ['jobs', 'edge'])).toBe(2);
    expect(calls).toEqual([]);
  });
});

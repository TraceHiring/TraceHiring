// DC-D9 (specs/d1-demo-slice.md §7.1, §8): scripts/e2e-local.mjs starts the local stack, runs
// Playwright and always tears down. Every process, the network, Docker, the database, the operator
// scripts and the clock are fakes; nothing starts a real server. Synthetic data only; the
// secret-shaped values are made at run time, so nothing credential-shaped is committed.
// Spec review r3a #1: the run also sets local-only login-role passwords, generates the
// candidate-token keys and the media-link key, hands them to the Workers through files in the
// temporary state folder, and creates the synthetic users and org the real-flow spec signs in with.
import { randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { headersTemplatePlugin } from '../../packages/config/vite/headers-template.js';
import { runCheck } from '../check-no-demo-outbox.mjs';
import {
  BUILD_ARGS,
  BULK_MEASUREMENT,
  BULK_SPEC,
  E2E_ENV,
  BULK_LIMIT_MS,
  CHAOS_ENV_OFF,
  CHAOS_GATE_SPECS,
  CHAOS_LIMIT_MS,
  CHAOS_PROJECT,
  CHAOS_REPORT,
  JOBS_SCHEDULED_PATH,
  LIMIT_MS,
  LOG_DIR,
  MANIFEST,
  READY_TIMEOUT_MS,
  USERS,
  WRANGLER_CHILD_ENV,
  buildEnv,
  chaosReportProblem,
  configPaths,
  faultProxyProblem,
  main,
  PHONE_LIMIT_MS,
  playwrightRun,
  readStack,
  runInherit,
  stackProcesses,
} from '../e2e-local.mjs';
import { JOBS_LOCAL_VARS, LOGIN_ROLES, dropLoginRolesSql } from '../lib/e2e-local-secrets.mjs';
import { CHECKED_DIR } from '../lib/report-secrets.mjs';
import { cleanupTempDirs, makeTempDir, writeFiles } from './fixtures/checks/temp-repo.mjs';

afterEach(cleanupTempDirs);

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const ok = { status: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), error: null };
const STATE = '/tmp/trace-e2e-state';
const CONFIG = configPaths(STATE);
const hex = (n) => randomBytes(n).toString('hex');
/** What `supabase status -o env` prints on the local stack; secret-shaped values are made here. */
const fakeStack = () => {
  const db = new URL(`${['postgres', 'ql'].join('')}://127.0.0.1:54322/postgres`);
  db.username = 'postgres';
  db.password = hex(4);
  return {
    API_URL: 'http://127.0.0.1:54321',
    DB_URL: db.toString(),
    PUBLISHABLE_KEY: `sb_publishable_${hex(8)}`,
    SERVICE_ROLE_KEY: `service${hex(16)}`,
    JWT_SECRET: hex(20),
  };
};
const JOBS_CONFIG =
  '{\n  "name": "trace-jobs",\n  "main": "src/index.ts",\n  "env": { "dev": { "vars": { "MESSAGING_EMAIL_PROVIDER": "outbox" } } },\n}\n';
/** Parses one env file written by the run (NAME='value' lines). */
const envFile = (text) =>
  Object.fromEntries(
    text
      .trim()
      .split('\n')
      .map((line) => {
        const m = /^([A-Z][A-Z0-9_]*)='(.*)'$/.exec(line);
        if (!m) throw new Error('not an env-file line');
        return [m[1], m[2]];
      }),
  );

const PROXY_PORT = 45_432;
const PROXY_CONTROL = 'http://127.0.0.1:45433';
/** The database URLs of one generated env file (one per login role). */
const dbUrls = (vars) => Object.entries(vars).filter(([name]) => name.endsWith('_DB_URL'));
const notDbUrls = (vars) => Object.keys(vars).filter((name) => !name.endsWith('_DB_URL'));

/** A fake stack. `ready(url)` says whether a URL answers 200; `exitEarly[name]` makes a process die. */
function harness({
  argv = ['--ci'],
  answer = () => ok,
  ready = () => true,
  outputs = {},
  exitEarly = {},
  playwright = 0,
  occupied = [],
  onPlaywright = () => {},
  stack = fakeStack(),
  sqlAnswer = () => ({ ok: true, out: '' }),
  operatorCode = () => 0,
  parentEnv = {},
  writeFileFails = () => false,
  removeDirFails = false,
  // Writes the run's own logs and manifest to the (temporary) root as well.
  realFiles = false,
  // Replaces the check of the reports.
  publishReports,
  // --pg-fault-proxy: what starting the proxy does (a throw is a failed start).
  proxyStart = () => {},
  proxyStopFails = false,
  // What the proxy counted by the end of the run: by default a real outage.
  proxyState = { mode: 'pass', live: 0, accepted: 4, refused: 6, dropped: 2 },
  // What scripts/e2e-local.mjs finds at e2e/test-results/m2-at01.json after Playwright (null: no file).
  measurement = (state) => ({
    mtimeMs: state.clock + 1,
    text: JSON.stringify({ spec: 'm2-at01', finished: true }),
  }),
} = {}) {
  const root = makeTempDir('trace-e2e-root-');
  writeFiles(root, {
    'supabase/config.toml': 'project_id = "trace-e2e-test"\n',
    'workers/jobs/wrangler.jsonc': JOBS_CONFIG,
  });
  const h = {
    clock: 0,
    calls: [],
    runOpts: [],
    events: [],
    sql: [],
    operators: [],
    secrets: {},
    started: [],
    stopped: [],
    written: {},
    removed: [],
    killed: [],
    lines: [],
    pw: null,
    exitAt: null,
    root,
    proxy: null,
    proxyStarts: [],
  };
  h.deps = {
    argv,
    root,
    lockDir: makeTempDir('trace-e2e-lock-'),
    tmpDir: makeTempDir('trace-e2e-tmp-'),
    run: async (cmd, args, opts) => {
      h.calls.push([cmd, ...args].join(' '));
      h.runOpts.push(opts);
      h.events.push(args.includes('build') ? 'build' : `run ${cmd}`);
      return answer(cmd, args, h);
    },
    stackEnv: () => stack,
    runSql: ({ url, sql, vars }) => {
      h.sql.push({ url, sql, vars });
      h.events.push(sql.includes('create role') ? 'sql create' : 'sql drop');
      return sqlAnswer(sql);
    },
    operators: Object.fromEntries(
      ['enrolSmokeUser', 'createOrg', 'addMember'].map((name) => [
        name,
        async ({ argv: args, deps }) => {
          h.operators.push({
            name,
            argv: args,
            password: deps.env.SMOKE_PASSWORD,
            operatorUrl: deps.env.TRACE_OPERATOR_DB_URL,
          });
          h.events.push(`operator ${name}`);
          const code = operatorCode(name, args);
          if (code === 0) deps.stdout.write(`${randomUUID()}\n`);
          else deps.stderr.write(`${name}: the database call failed (SQLSTATE 42501)\n`);
          return code;
        },
      ]),
    ),
    opsDeps: { env: { PATH: 'x', ...parentEnv } },
    readText: (file) => {
      h.events.push(`read ${path.relative(root, file).split(path.sep).join('/')}`);
      return JOBS_CONFIG;
    },
    readMeasurement: (file) => {
      h.events.push(`measurement ${path.relative(root, file).split(path.sep).join('/')}`);
      return measurement(h);
    },
    writeSecret: (file, text) => {
      h.secrets[file.split(path.sep).join('/')] = text;
      h.events.push(`secret ${path.basename(file)}`);
    },
    now: () => h.clock,
    sleep: async (ms) => {
      h.clock += ms;
    },
    isPidAlive: () => false,
    pid: 4242,
    proc: new EventEmitter(),
    // The lock's signal handler calls exit(); record what was already cleaned up at that moment.
    exit: (code) => {
      h.exitAt = {
        code,
        killed: [...h.killed],
        removed: [...h.removed],
        drops: h.sql.filter((q) => !q.sql.includes('create role')).map((q) => q.sql),
      };
    },
    log: (m) => h.lines.push(m),
    warn: (m) => h.lines.push(m),
    error: (m) => h.lines.push(m),
    start: (spec) => {
      h.started.push(spec);
      h.events.push(`start ${spec.name}`);
      const code = exitEarly[spec.name] ?? null;
      return {
        name: spec.name,
        // An output may be a function of the run's state (to print a value generated during the run).
        output: () => {
          const o = outputs[spec.name];
          if (typeof o === 'function') return o(h);
          return o ?? `${spec.names.join('\n')}\nReady`;
        },
        exitCode: () => code,
        exited: Promise.resolve(code),
        stop: async () => {
          h.stopped.push(spec.name);
          h.events.push(`stop ${spec.name}`);
        },
        killNow: () => {
          h.killed.push(spec.name);
        },
      };
    },
    startPgFaultProxy: async (target) => {
      h.proxyStarts.push(target);
      h.events.push('start proxy');
      proxyStart();
      h.proxy = { stopped: 0, killed: 0 };
      return {
        host: '127.0.0.1',
        port: PROXY_PORT,
        controlUrl: PROXY_CONTROL,
        state: () => {
          h.events.push('proxy state');
          return proxyState;
        },
        stop: async () => {
          h.proxy.stopped += 1;
          h.events.push('stop proxy');
          if (proxyStopFails) throw Object.assign(new Error('x'), { code: 'EBUSY' });
        },
        killNow: () => {
          h.proxy.killed += 1;
          h.killed.push('proxy');
        },
      };
    },
    // A URL answers once its process has started (or when something else already holds the port).
    fetch: async (url) => ({
      status:
        occupied.includes(url) || (ready(url) && h.started.some((s) => s.ready === url))
          ? 200
          : 503,
    }),
    runInherit: async (cmd, args, opts) => {
      h.calls.push(`playwright ${args.slice(1).join(' ')}`);
      h.events.push('playwright');
      h.pw = { cmd, args, opts };
      onPlaywright(h);
      return playwright;
    },
    makeStateDir: () => STATE,
    removeDir: (dir) => {
      h.removed.push(dir);
      h.events.push('remove state');
      if (removeDirFails) throw new Error(`EBUSY: resource busy or locked, rmdir '${dir}'`);
    },
    writeFile: (file, text) => {
      const rel = path.relative(root, file).split(path.sep).join('/');
      if (writeFileFails(rel)) throw new Error(`ENOSPC: no space left, write '${rel}'`);
      h.written[rel] = text;
      if (realFiles) writeFiles(root, { [rel]: text });
      h.events.push(`write ${rel}`);
    },
    env: { GITHUB_SHA: 'a'.repeat(40), ...parentEnv },
    ...(publishReports === undefined ? {} : { publishReports }),
  };
  return h;
}

const manifestOf = (h) => JSON.parse(h.written[MANIFEST]);
const secretOf = (h, file) => h.secrets[file];

describe('stackProcesses', () => {
  it('runs api alone, then edge with jobs, under wrangler dev --env dev with one shared state folder', () => {
    const [api, edge, candidate, recruiter] = stackProcesses(STATE, CONFIG);
    const wrangler = 'node_modules/wrangler/bin/wrangler.js';
    expect(api).toMatchObject({
      name: 'api',
      cwd: '.',
      script: wrangler,
      // A one-config session prints "Your Worker has access to…", not its name (seen on wrangler
      // 4.149), so only the multi-config session is checked by name; api's /health names it.
      names: [],
    });
    expect(api.args).toEqual([
      'dev',
      '-c',
      'services/api/wrangler.jsonc',
      '--env',
      'dev',
      '--ip',
      '127.0.0.1',
      '--persist-to',
      STATE,
      '--port',
      '8788',
      '--inspector-port',
      '9231',
      // The api's local-only values: a file in the state folder, not .dev.vars in the repository.
      '--env-file',
      CONFIG.apiEnvFile,
    ]);
    // edge first, so the edge is the session's HTTP Worker; jobs consumes the mirror Queue in-process.
    // wrangler 4 gives --env-file to the first Worker only, so jobs runs from a copy of its config in
    // the state folder, whose .dev.vars holds the jobs logins.
    expect(edge.args).toEqual([
      'dev',
      '-c',
      'workers/edge/wrangler.jsonc',
      '-c',
      CONFIG.jobsConfig,
      '--env',
      'dev',
      '--ip',
      '127.0.0.1',
      '--persist-to',
      STATE,
      '--port',
      '8787',
      '--inspector-port',
      '9230',
      '--env-file',
      CONFIG.edgeEnvFile,
    ]);
    expect(edge.names).toEqual(['trace-edge-dev', 'trace-jobs-dev']);
    expect(candidate).toMatchObject({
      cwd: 'apps/candidate',
      script: 'apps/candidate/node_modules/vite/bin/vite.js',
      args: ['preview'],
      ready: 'http://localhost:5173/version.json',
    });
    expect(recruiter).toMatchObject({
      cwd: 'apps/recruiter',
      args: ['preview'],
      ready: 'http://localhost:5174/version.json',
    });
    expect(api.ready).toBe('http://127.0.0.1:8788/health');
    expect(edge.ready).toBe('http://127.0.0.1:8787/health');
  });

  // M2 R5-28: --test-scheduled adds wrangler's flag to the edge+jobs session only (the jobs cron runs there).
  it('with testScheduled adds --test-scheduled to the edge+jobs session and nowhere else', () => {
    const plain = stackProcesses(STATE, CONFIG);
    const sched = stackProcesses(STATE, CONFIG, { testScheduled: true });
    expect(sched[1].args).toEqual([...plain[1].args, '--test-scheduled']);
    for (const i of [0, 2, 3]) expect(sched[i]).toEqual(plain[i]);
    expect(plain.some((p) => p.args.includes('--test-scheduled'))).toBe(false);
  });

  // DC-M2-6 (2026-10-31, wrangler 4.149.0, Windows): in the multi-config session the plain /__scheduled route
  // reaches only the first Worker (edge); this explorer route invokes the jobs Worker's scheduled handler by name.
  it('names the explorer route that reaches the jobs Worker scheduled handler (DC-M2-6)', () => {
    expect(JOBS_SCHEDULED_PATH).toBe(
      '/cdn-cgi/local/explorer/api/local/scheduled?worker=trace-jobs-dev',
    );
    expect(stackProcesses(STATE, CONFIG)[1].names).toContain('trace-jobs-dev');
  });

  it('keeps every generated file inside the state folder', () => {
    for (const file of Object.values(CONFIG))
      expect(file.startsWith(`${STATE}/config/`)).toBe(true);
    expect(CONFIG.jobsDevVars).toBe(`${path.posix.dirname(CONFIG.jobsConfig)}/.dev.vars`);
  });

  it('gives Playwright only local origins (no secret, no staging host)', () => {
    expect(E2E_ENV).toEqual({
      E2E_LOCAL: '1',
      E2E_CANDIDATE_URL: 'http://localhost:5173',
      E2E_RECRUITER_URL: 'http://localhost:5174',
      E2E_EDGE_URL: 'http://127.0.0.1:8787',
      E2E_API_URL: 'http://127.0.0.1:8788',
    });
  });

  it('starts wrangler with .env loading on and process.env kept out of the bindings', () => {
    // CLOUDFLARE_INCLUDE_PROCESS_ENV would turn every variable of the parent into a binding of the
    // edge; CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false would make wrangler ignore --env-file.
    expect(WRANGLER_CHILD_ENV).toEqual({
      WRANGLER_SEND_METRICS: 'false',
      DO_NOT_TRACK: '1',
      CLOUDFLARE_INCLUDE_PROCESS_ENV: 'false',
      CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'true',
    });
  });
});

describe('readStack and buildEnv', () => {
  it('reads the local API URL, publishable key and database URL', () => {
    const s = fakeStack();
    expect(readStack(s)).toEqual({
      ok: true,
      stack: { apiUrl: s.API_URL, publishableKey: s.PUBLISHABLE_KEY, dbUrl: s.DB_URL },
    });
  });

  it('does not fall back to ANON_KEY: the recruiter headers plugin accepts only an sb_publishable_ key (SR-E-3)', () => {
    const s = fakeStack();
    const anon = { ...s, PUBLISHABLE_KEY: '', ANON_KEY: `anon_${hex(4)}` };
    expect(readStack(anon)).toMatchObject({ ok: false });
    expect(readStack({ ...s, PUBLISHABLE_KEY: undefined, ANON_KEY: anon.ANON_KEY }).ok).toBe(false);
    // The key is also not taken from ANON_KEY when the publishable one is present.
    expect(readStack({ ...s, ANON_KEY: anon.ANON_KEY }).stack.publishableKey).toBe(
      s.PUBLISHABLE_KEY,
    );
  });

  it('refuses a stack that is not running, not on 127.0.0.1 or missing a value', () => {
    expect(readStack(null).ok).toBe(false);
    expect(readStack({ ...fakeStack(), API_URL: 'https://x.supabase.co' }).ok).toBe(false);
    expect(readStack({ ...fakeStack(), PUBLISHABLE_KEY: '' }).ok).toBe(false);
    expect(readStack({ ...fakeStack(), DB_URL: '' }).ok).toBe(false);
  });

  it("builds with the demo outbox on, a local flavour, the local edge and api origins and the stack's Supabase values", () => {
    const { stack } = readStack(fakeStack());
    expect(buildEnv(stack)).toEqual({
      // spec rev 4f: the recruiter registers the outbox route only for VITE_DEMO_OUTBOX=1 and a
      // VITE_TRACE_ENV other than production (set explicitly, so a parent value cannot win).
      VITE_DEMO_OUTBOX: '1',
      VITE_TRACE_ENV: 'dev',
      // The candidate app reads the edge origin; it has no headers plugin.
      VITE_EDGE_ORIGIN: 'http://127.0.0.1:8787',
      // Spec rev 4i: the recruiter's headers plugin accepts loopback origins for VITE_TRACE_ENV=dev, so
      // the local recruiter UI can sign in (stack API URL and publishable key) and reach the api Worker.
      VITE_SUPABASE_URL: stack.apiUrl,
      VITE_SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
      VITE_API_ORIGIN: 'http://127.0.0.1:8788',
    });
  });

  it('takes the Supabase values from the stack it is given and nothing else (nothing generated)', () => {
    const a = buildEnv({ apiUrl: 'http://127.0.0.1:54399', publishableKey: 'pk-one' });
    const b = buildEnv({ apiUrl: 'http://127.0.0.1:54399', publishableKey: 'pk-one' });
    expect(a).toEqual(b);
    expect(a.VITE_SUPABASE_URL).toBe('http://127.0.0.1:54399');
    expect(a.VITE_SUPABASE_PUBLISHABLE_KEY).toBe('pk-one');
    // The service-role key, the database URL and the operator values never reach a build.
    expect(Object.keys(a).sort()).toEqual([
      'VITE_API_ORIGIN',
      'VITE_DEMO_OUTBOX',
      'VITE_EDGE_ORIGIN',
      'VITE_SUPABASE_PUBLISHABLE_KEY',
      'VITE_SUPABASE_URL',
      'VITE_TRACE_ENV',
    ]);
  });

  it('the api origin is the local api Worker that stackProcesses serves, and the Supabase URL is loopback', () => {
    const { stack } = readStack(fakeStack());
    const env = buildEnv(stack);
    expect(env.VITE_API_ORIGIN).toBe(E2E_ENV.E2E_API_URL);
    expect(new URL(env.VITE_SUPABASE_URL).hostname).toBe('127.0.0.1');
  });

  it('the build env passes the recruiter headers plugin (a dev build with loopback origins)', () => {
    const { stack } = readStack(fakeStack());
    const env = buildEnv(stack);
    // Real plugin, real template: the publishable-key shape is checked in configResolved too, so the
    // synthetic key is made here with a valid prefix and length.
    const key = ['sb', 'publishable', 'a'.repeat(30)].join('_');
    const plugin = headersTemplatePlugin();
    // configResolved only validates the env; it reads no file.
    expect(() =>
      plugin.configResolved({ root: '.', env: { ...env, VITE_SUPABASE_PUBLISHABLE_KEY: key } }),
    ).not.toThrow();
  });
});

describe('main', () => {
  it('rejects unknown arguments', async () => {
    const h = harness({ argv: ['--yes'] });
    expect(await main(h.deps)).toBe(2);
    expect(h.calls).toEqual([]);
  });

  it('starts Supabase, resets, builds, prepares, starts the stack, runs Playwright, then stops everything', async () => {
    const h = harness();
    expect(await main(h.deps)).toBe(0);
    expect(h.calls[0]).toBe('docker info');
    expect(h.calls[1]).toMatch(/^pnpm exec supabase start -x /);
    expect(h.calls[2]).toBe('pnpm exec supabase db reset --local');
    expect(h.calls[3]).toBe(`pnpm ${BUILD_ARGS.join(' ')}`);
    expect(h.started.map((s) => s.name)).toEqual(['api', 'edge+jobs', 'candidate', 'recruiter']);
    expect(h.calls[4]).toMatch(/^playwright test$/);
    expect(h.pw.opts.cwd).toBe(path.join(h.root, 'e2e'));
    expect(h.stopped.sort()).toEqual(['api', 'candidate', 'edge+jobs', 'recruiter']);
    expect(h.removed).toEqual([STATE]);
    // No supabase stop without --stop.
    expect(h.calls.some((c) => /supabase stop/.test(c))).toBe(false);
  });

  it('runs the logins, keys and users after the reset and before any Worker, and cleans up after the stop', async () => {
    const h = harness();
    expect(await main(h.deps)).toBe(0);
    const e = h.events;
    const at = (name) => e.indexOf(name);
    expect(at('build')).toBeLessThan(at('sql create'));
    expect(at('sql create')).toBeLessThan(at('secret api.env'));
    expect(at('secret .dev.vars')).toBeLessThan(at('operator enrolSmokeUser'));
    expect(e.filter((x) => x.startsWith('operator ')).at(-1)).toBe('operator addMember');
    expect(e.lastIndexOf('operator addMember')).toBeLessThan(at('start api'));
    // Teardown: every process stops, then the login roles go, then the state folder (and its files).
    // SEC-E3: the state folder (with the env files) goes first, right after the stop, then the
    // roles, then the process logs.
    expect(e.lastIndexOf('stop recruiter')).toBeLessThan(at('remove state'));
    expect(at('remove state')).toBeLessThan(at('sql drop'));
    expect(at('sql drop')).toBeLessThan(e.findIndex((x) => x.startsWith(`write ${LOG_DIR}`)));
    expect(h.sql.at(-1).sql).toBe(dropLoginRolesSql());
    expect(h.sql.every((q) => q.url === h.deps.stackEnv().DB_URL)).toBe(true);
  });

  it('builds both apps with exactly the demo-outbox and local-origin env, on that one call only', async () => {
    const h = harness();
    const before = process.env.VITE_DEMO_OUTBOX;
    expect(await main(h.deps)).toBe(0);
    const i = h.calls.indexOf(`pnpm ${BUILD_ARGS.join(' ')}`);
    const stack = h.deps.stackEnv();
    expect(h.runOpts[i]).toEqual({
      cwd: h.root,
      env: {
        VITE_DEMO_OUTBOX: '1',
        VITE_TRACE_ENV: 'dev',
        VITE_EDGE_ORIGIN: 'http://127.0.0.1:8787',
        VITE_SUPABASE_URL: stack.API_URL,
        VITE_SUPABASE_PUBLISHABLE_KEY: stack.PUBLISHABLE_KEY,
        VITE_API_ORIGIN: 'http://127.0.0.1:8788',
      },
    });
    // The Supabase steps run without it; this process's own environment is not changed.
    h.runOpts.forEach((opts, k) => {
      if (k !== i) expect(opts?.env).toBeUndefined();
    });
    expect(process.env.VITE_DEMO_OUTBOX).toBe(before);
  });

  it("leaves the root build's check-no-demo-outbox as it is (a different command and environment)", async () => {
    const h = harness();
    await main(h.deps);
    // The run builds only the two apps, through --filter, never the root `build` script whose last
    // steps include check-no-demo-outbox.
    expect(BUILD_ARGS).toEqual([
      '--filter',
      '@trace/candidate',
      '--filter',
      '@trace/recruiter',
      'build',
    ]);
    expect(h.calls.filter((c) => /^pnpm (-r )?(run )?build\b/.test(c))).toEqual([]);
    // The check still fails a demo build when its own environment does not say VITE_DEMO_OUTBOX=1,
    // as in `pnpm build` after an e2e-local run left a demo dist behind.
    const repo = makeTempDir('trace-e2e-dist-');
    writeFiles(repo, { 'apps/recruiter/dist/assets/app.js': 'route("/demo-outbox")' });
    expect(runCheck({ root: repo, env: {} })).toMatchObject({ ok: false, skipped: false });
  });

  it('recreates every login role with fresh hex passwords as postgres on the local stack', async () => {
    const h = harness();
    await main(h.deps);
    const create = h.sql[0];
    expect(create.vars).toEqual({});
    for (const { login, role } of LOGIN_ROLES) {
      expect(create.sql).toMatch(
        new RegExp(`create role ${login} login noinherit password '[0-9a-f]{48}';`),
      );
      expect(create.sql).toContain(`grant ${role} to ${login} with inherit false, set true;`);
    }
    const again = harness();
    await main(again.deps);
    expect(again.sql[0].sql).not.toBe(create.sql);
  });

  it('hands each Worker its values through files in the state folder (api, edge, jobs)', async () => {
    const h = harness();
    await main(h.deps);
    expect(Object.keys(h.secrets).sort()).toEqual(
      [CONFIG.apiEnvFile, CONFIG.edgeEnvFile, CONFIG.jobsConfig, CONFIG.jobsDevVars].sort(),
    );
    const api = envFile(secretOf(h, CONFIG.apiEnvFile));
    const edge = envFile(secretOf(h, CONFIG.edgeEnvFile));
    const jobs = envFile(secretOf(h, CONFIG.jobsDevVars));
    expect(notDbUrls(api).sort()).toEqual([
      'CANDIDATE_TOKEN_KID',
      'CANDIDATE_TOKEN_PRIVATE_JWK',
      'CANDIDATE_TOKEN_PUBLIC_JWK',
      'KEY_MANAGER_DEV_KEK',
      'MEDIA_LINK_HMAC_KEY',
      'SUPABASE_PUBLISHABLE_KEY',
      'SUPABASE_URL',
    ]);
    expect(api.CANDIDATE_TOKEN_KID).toMatch(/^d1-\d{4}-\d{2}$/);
    expect(api.SUPABASE_URL).toBe('http://127.0.0.1:54321');
    expect(new URL(api.API_DB_URL).username).toBe('api_login');
    // The edge gets the public list only, the same one the api verifies with.
    expect(edge).toEqual({ CANDIDATE_TOKEN_PUBLIC_JWK: api.CANDIDATE_TOKEN_PUBLIC_JWK });
    expect(JSON.parse(edge.CANDIDATE_TOKEN_PUBLIC_JWK)[0]).not.toHaveProperty('d');
    expect(notDbUrls(jobs).sort()).toEqual([
      'KEY_MANAGER_DEV_KEK',
      'MESSAGING_EMAIL_PROVIDER',
      'MESSAGING_LOADSIM_PROFILE',
    ]);
    expect(
      dbUrls(jobs)
        .map(([name]) => name)
        .sort(),
    ).toEqual([
      'JOBS_ADMIN_DB_URL',
      'JOBS_AUTHORING_DB_URL',
      'JOBS_INTEGRITY_DB_URL',
      'JOBS_MESSAGING_DB_URL',
      'JOBS_MIRROR_DB_URL',
      'JOBS_QUALITY_DB_URL',
    ]);
    // The api's own logins: D1's, and from M3a the candidate gateway's and the link path's (A-16, A-21).
    for (const [name] of dbUrls(api)) {
      expect(['API_DB_URL', 'API_CANDIDATE_DB_URL', 'API_LINK_DB_URL']).toContain(name);
    }
    // Exactly one database URL per login role: every LOGIN_ROLES entry once, the jobs_* ones on jobs only.
    const logins = (vars) => dbUrls(vars).map(([, url]) => new URL(url).username);
    expect([...logins(api), ...logins(jobs)]).toHaveLength(LOGIN_ROLES.length);
    expect([...logins(api), ...logins(jobs)].sort()).toEqual(
      LOGIN_ROLES.map((r) => r.login).sort(),
    );
    expect(logins(jobs).every((login) => login.startsWith('jobs_'))).toBe(true);
    expect(logins(api).some((login) => login.startsWith('jobs_'))).toBe(false);
    for (const [, url] of [...dbUrls(api), ...dbUrls(jobs)]) {
      const u = new URL(url);
      expect(h.sql[0].sql).toContain(
        `create role ${u.username} login noinherit password '${u.password}';`,
      );
    }
    // Each login's password is the one the SQL set.
    for (const [file, name, login] of [
      [api, 'API_DB_URL', 'api_login'],
      [jobs, 'JOBS_MIRROR_DB_URL', 'jobs_mirror_login'],
      [jobs, 'JOBS_QUALITY_DB_URL', 'jobs_quality_login'],
      [jobs, 'JOBS_INTEGRITY_DB_URL', 'jobs_integrity_login'],
      [jobs, 'JOBS_AUTHORING_DB_URL', 'jobs_authoring_login'],
      [jobs, 'JOBS_ADMIN_DB_URL', 'jobs_admin_login'],
      [jobs, 'JOBS_MESSAGING_DB_URL', 'jobs_messaging_login'],
    ]) {
      const u = new URL(file[name]);
      expect(u.username).toBe(login);
      expect(h.sql[0].sql).toContain(
        `create role ${login} login noinherit password '${u.password}';`,
      );
    }
    // The jobs copy of the config points at the real entry file.
    const main_ = path.join(h.root, 'workers', 'jobs', 'src', 'index.ts').split(path.sep).join('/');
    expect(secretOf(h, CONFIG.jobsConfig)).toContain(`"main": ${JSON.stringify(main_)}`);
    expect(h.events).toContain('read workers/jobs/wrangler.jsonc');
  });

  // M2 BUILD 4 lead decision L1: the api encrypts invite contacts and the jobs consumer decrypts them under the org
  // DEK, so both get the same DevKeyManager KEK; a new one every run, 32 random bytes as standard base64.
  it('gives api and jobs the same fresh KEY_MANAGER_DEV_KEK, and the edge none (L1)', async () => {
    const h = harness();
    await main(h.deps);
    const api = envFile(secretOf(h, CONFIG.apiEnvFile));
    const jobs = envFile(secretOf(h, CONFIG.jobsDevVars));
    const edge = envFile(secretOf(h, CONFIG.edgeEnvFile));
    expect(api.KEY_MANAGER_DEV_KEK).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(Buffer.from(api.KEY_MANAGER_DEV_KEK, 'base64')).toHaveLength(32);
    expect(jobs.KEY_MANAGER_DEV_KEK).toBe(api.KEY_MANAGER_DEV_KEK);
    expect(edge).not.toHaveProperty('KEY_MANAGER_DEV_KEK');
    const again = harness();
    await main(again.deps);
    expect(envFile(secretOf(again, CONFIG.apiEnvFile)).KEY_MANAGER_DEV_KEK).not.toBe(
      api.KEY_MANAGER_DEV_KEK,
    );
    // Only inside the state folder: never in a written file, a log line or the Playwright env.
    const printed = [...h.lines, ...Object.values(h.written), JSON.stringify(h.pw.opts.env)].join(
      '\n',
    );
    expect(printed).not.toContain(api.KEY_MANAGER_DEV_KEK);
  });

  // L2, L3: the jobs Worker sends through the load-sim, transient failures only, through its .dev.vars; the copy of
  // its config keeps the repository's `outbox`, so the .dev.vars entry must win.
  it('switches jobs to the transient-only load-sim through its .dev.vars, not its config (L2, L3)', async () => {
    const h = harness();
    await main(h.deps);
    const jobs = envFile(secretOf(h, CONFIG.jobsDevVars));
    expect(jobs).toMatchObject(JOBS_LOCAL_VARS);
    expect(jobs.MESSAGING_EMAIL_PROVIDER).toBe('loadsim');
    expect(jobs.MESSAGING_LOADSIM_PROFILE).toBe('transient_only');
    expect(secretOf(h, CONFIG.jobsConfig)).toContain('"MESSAGING_EMAIL_PROVIDER": "outbox"');
    // The api's values are untouched (its own outbox stays for D1).
    const api = envFile(secretOf(h, CONFIG.apiEnvFile));
    expect(api).not.toHaveProperty('MESSAGING_EMAIL_PROVIDER');
    expect(api).not.toHaveProperty('MESSAGING_LOADSIM_PROFILE');
  });

  // L2 "prove which one wins": wrangler (the installed 4.149) builds a dev Worker's bindings in getVarsForDev: first
  // every config var, then, with no `secrets` block in the config, every .dev.vars entry overwrites the binding of the
  // same name. This pins that source, so a wrangler upgrade that changes it fails here instead of in the e2e run.
  it('wrangler lets a .dev.vars entry override the config var of the same name (L2 proof)', () => {
    const pkg = JSON.parse(
      readFileSync(path.join(REPO, 'node_modules/wrangler/package.json'), 'utf8'),
    );
    expect(pkg.version).toBe('4.149.0');
    const cli = readFileSync(path.join(REPO, 'node_modules/wrangler/wrangler-dist/cli.js'), 'utf8');
    const start = cli.indexOf('function getVarsForDev(');
    expect(start).toBeGreaterThan(-1);
    const end = cli.indexOf('\nfunction ', start + 1);
    const body = cli.slice(start, end);
    const configVars = body.indexOf('result[key] = toVarBinding(value);');
    const devVars = body.indexOf('".dev.vars"');
    const noSecretsBlock = body.indexOf('} else if (loadedSecrets !== void 0) {');
    const override = body.indexOf('result[key] = { type: "secret_text", value };', noSecretsBlock);
    expect(configVars).toBeGreaterThan(-1);
    expect(devVars).toBeGreaterThan(configVars);
    expect(noSecretsBlock).toBeGreaterThan(devVars);
    expect(override).toBeGreaterThan(noSecretsBlock);
    // The jobs config has no `secrets` block (that branch would override only declared names).
    const jobsConfig = readFileSync(path.join(REPO, 'workers/jobs/wrangler.jsonc'), 'utf8');
    expect(jobsConfig).not.toMatch(/"secrets"\s*:/);
  });

  it('creates the synthetic users, the org and the members through the operator scripts', async () => {
    const h = harness();
    await main(h.deps);
    const enrol = h.operators.filter((o) => o.name === 'enrolSmokeUser');
    expect(enrol.map((o) => o.argv)).toEqual(
      USERS.map((u) => ['--env', 'local', '--email', u.email]),
    );
    // One generated password for every user, from SMOKE_PASSWORD only (never an argument).
    const pw = enrol[0].password;
    expect(pw).toMatch(/^E2e[0-9a-f]{24}9$/);
    expect(enrol.every((o) => o.password === pw)).toBe(true);
    expect(h.operators.flatMap((o) => o.argv).includes(pw)).toBe(false);
    for (const u of USERS) expect(u.email).toMatch(/^e2e-[a-z0-9-]+@example\.test$/);
    expect(USERS.map((u) => u.key)).toEqual([
      'OWNER',
      'RECRUITER',
      'REVIEWER',
      'STORE_RECRUITER',
      'UI_RECRUITER',
      'M1_TEMPLATE',
      'M1_IMPORT',
      'M2_BULK',
      'M3A_POWER_CUT',
      'M3A_SECOND_DEVICE',
      'M3A_DEADLINE',
      'M3A_LINKS',
      'M3A_SECTION_END',
      'M3A_CHAOS_NETWORK',
      'M3A_CHAOS_POSTGRES',
      'M3B_AXE',
      'M3B_VOICE_UPLOAD',
      'M3B_VOICE_HOLD',
      'M3B_VOICE_GATE',
      'M3B_CONSENT_GATE',
      'M3B_WITHDRAWAL',
      'M3B_KEYBOARD',
      'M3B_PRACTICE',
      'M3B_ALLOWLIST',
      'M3B_STATUS',
    ]);
    const org = h.operators.find((o) => o.name === 'createOrg');
    expect(org.argv).toEqual(expect.arrayContaining(['--slug', 'e2e-local', '--kind', 'customer']));
    const members = h.operators.filter((o) => o.name === 'addMember');
    const rolesOf = (o) => o.argv[o.argv.indexOf('--roles') + 1];
    expect(members.map(rolesOf)).toEqual([
      'recruiter',
      'reviewer',
      // Every spec's own recruiter.
      ...Array.from({ length: USERS.length - 3 }, () => 'recruiter'),
    ]);
  });

  // M2 BUILD 4 lead decision L6: AT-M2-01's own recruiter (e2e/tests/m2-bulk-2000.spec.ts enrols its TOTP factor).
  it('creates the M2 bulk recruiter, a member of the e2e org with its own TOTP factor (L6)', async () => {
    const h = harness();
    await main(h.deps);
    expect(USERS.find((u) => u.key === 'M2_BULK')).toEqual({
      key: 'M2_BULK',
      email: 'e2e-bulk-recruiter@example.test',
      roles: 'recruiter',
      name: 'E2E bulk recruiter',
    });
    expect(h.pw.opts.env.E2E_M2_BULK_EMAIL).toBe('e2e-bulk-recruiter@example.test');
    const enrolled = h.operators.find(
      (o) => o.name === 'enrolSmokeUser' && o.argv.includes('e2e-bulk-recruiter@example.test'),
    );
    expect(enrolled.password).toBe(h.pw.opts.env.E2E_USER_PASSWORD);
    const member = h.operators.find(
      (o) => o.name === 'addMember' && o.argv.includes('E2E bulk recruiter'),
    );
    expect(member.argv[member.argv.indexOf('--display-name') + 1]).toBe('E2E bulk recruiter');
    expect(member.argv[member.argv.indexOf('--org-id') + 1]).toBe(h.pw.opts.env.E2E_ORG_ID);
  });

  it('creates one recruiter per M1 spec (AT-M1-01/30 and AT-M1-10), each with its own TOTP factor', async () => {
    const h = harness();
    await main(h.deps);
    const env = h.pw.opts.env;
    expect(env.E2E_M1_TEMPLATE_EMAIL).toBe('e2e-template-recruiter@example.test');
    expect(env.E2E_M1_IMPORT_EMAIL).toBe('e2e-import-recruiter@example.test');
    for (const email of [env.E2E_M1_TEMPLATE_EMAIL, env.E2E_M1_IMPORT_EMAIL]) {
      expect(h.operators.some((o) => o.name === 'enrolSmokeUser' && o.argv.includes(email))).toBe(
        true,
      );
    }
  });

  it('creates a separate recruiter for the candidate-UI spec, a member like the store recruiter', async () => {
    // Each spec enrols its own TOTP factor; GoTrue needs aal2 to enrol a second one (422), so the
    // candidate-UI spec (e2e/tests/candidate-ui.spec.ts) cannot reuse the store recruiter.
    const h = harness();
    await main(h.deps);
    expect(USERS.find((u) => u.key === 'UI_RECRUITER')).toMatchObject({
      email: 'e2e-ui-recruiter@example.test',
      roles: 'recruiter',
    });
    const enrolled = h.operators.find(
      (o) => o.name === 'enrolSmokeUser' && o.argv.includes('e2e-ui-recruiter@example.test'),
    );
    expect(enrolled.password).toBe(h.pw.opts.env.E2E_USER_PASSWORD);
    const member = h.operators.filter((o) => o.name === 'addMember').at(-1);
    expect(member.argv[member.argv.indexOf('--roles') + 1]).toBe('recruiter');
    const orgId = h.pw.opts.env.E2E_ORG_ID;
    expect(member.argv[member.argv.indexOf('--org-id') + 1]).toBe(orgId);
    expect(h.pw.opts.env.E2E_UI_RECRUITER_EMAIL).toBe('e2e-ui-recruiter@example.test');
  });

  // Security review SEC-E1: TRACE_OPERATOR_DB_URL is the staging operator variable; the operator
  // scripts prefer it over the local stack (scripts/ops/lib.mjs resolveDbUrl).
  const operatorUrl = (host) => {
    const u = new URL(`${['postgres', 'ql'].join('')}://${host}:5432/postgres`);
    u.username = 'operator';
    u.password = hex(4);
    return u.toString();
  };

  it('refuses to run, before any role SQL or operator, when TRACE_OPERATOR_DB_URL is not local', async () => {
    for (const host of ['db.example.test', '10.0.0.5']) {
      const h = harness({ parentEnv: { TRACE_OPERATOR_DB_URL: operatorUrl(host) } });
      expect(await main(h.deps)).toBe(1);
      expect(h.sql).toEqual([]);
      expect(h.operators).toEqual([]);
      expect(h.started).toEqual([]);
      expect(h.calls).toEqual([]);
      const text = h.lines.join('\n');
      expect(text).toMatch(/TRACE_OPERATOR_DB_URL .*not a local/);
      expect(text).not.toContain(host);
    }
    const garbled = harness({ parentEnv: { TRACE_OPERATOR_DB_URL: 'not a url' } });
    expect(await main(garbled.deps)).toBe(1);
    expect(garbled.operators).toEqual([]);
  });

  it('never hands TRACE_OPERATOR_DB_URL to an operator: each one uses the local stack', async () => {
    // Even a loopback value (it can be a tunnel to another database, B0-SEC2) is not passed on;
    // the operator then reads the local stack's own database URL from `supabase status`.
    const h = harness({ parentEnv: { TRACE_OPERATOR_DB_URL: operatorUrl('127.0.0.1') } });
    expect(await main(h.deps)).toBe(0);
    expect(h.operators.length).toBeGreaterThan(0);
    expect(h.operators.every((o) => o.operatorUrl === undefined)).toBe(true);
    expect(h.sql.every((q) => q.url === h.deps.stackEnv().DB_URL)).toBe(true);
  });

  it('gives Playwright the local origins, the user emails, the password and the org, and no Worker secret', async () => {
    const h = harness();
    await main(h.deps);
    const env = h.pw.opts.env;
    const stack = h.deps.stackEnv();
    expect(env).toMatchObject(E2E_ENV);
    expect(env).toMatchObject({
      E2E_SUPABASE_URL: stack.API_URL,
      E2E_SUPABASE_PUBLISHABLE_KEY: stack.PUBLISHABLE_KEY,
      E2E_DB_CONTAINER: 'supabase_db_trace',
      E2E_USER_PASSWORD: h.operators[0].password,
    });
    for (const u of USERS) expect(env[`E2E_${u.key}_EMAIL`]).toBe(u.email);
    expect(env.E2E_OBJECTS_DIR).toMatch(/[\\/]v3[\\/]do$/);
    expect(env.E2E_ORG_ID).toMatch(/^[0-9a-f-]{36}$/);
    expect(Object.keys(env).sort()).toEqual(
      [
        ...Object.keys(E2E_ENV),
        'E2E_SUPABASE_URL',
        'E2E_SUPABASE_PUBLISHABLE_KEY',
        'E2E_DB_CONTAINER',
        'E2E_ORG_ID',
        'E2E_OBJECTS_DIR',
        'E2E_USER_PASSWORD',
        ...USERS.map((u) => `E2E_${u.key}_EMAIL`),
        // Blanked, so an inherited value cannot turn the chaos project on (CH-SR-5).
        'E2E_M3A_CHAOS',
        'E2E_PG_FAULT_URL',
        'E2E_M3A_OUTAGE_MINUTES',
        'E2E_M3A_CHAOS_TRY',
        'E2E_PHONE',
      ].sort(),
    );
    // No login URL, private key or HMAC key reaches the browser-test process.
    const api = envFile(secretOf(h, CONFIG.apiEnvFile));
    const all = JSON.stringify(env);
    for (const name of ['API_DB_URL', 'CANDIDATE_TOKEN_PRIVATE_JWK', 'MEDIA_LINK_HMAC_KEY']) {
      expect(all).not.toContain(api[name]);
    }
  });

  it('prints no generated value', async () => {
    const h = harness();
    await main(h.deps);
    const printed = [...h.lines, ...Object.values(h.written)].join('\n');
    const api = envFile(secretOf(h, CONFIG.apiEnvFile));
    const jobs = envFile(secretOf(h, CONFIG.jobsDevVars));
    const values = [
      h.operators[0].password,
      api.MEDIA_LINK_HMAC_KEY,
      api.KEY_MANAGER_DEV_KEK,
      JSON.parse(api.CANDIDATE_TOKEN_PRIVATE_JWK).d,
      ...[...dbUrls(api), ...dbUrls(jobs)].map(([, u]) => new URL(u).password),
    ];
    for (const v of values) expect(printed).not.toContain(v);
  });

  it('writes the DC-D9 manifest with the per-phase timings and the limit', async () => {
    const h = harness();
    await main(h.deps);
    const m = manifestOf(h);
    expect(m).toMatchObject({
      check: 'DC-D9',
      ci: true,
      sha: 'a'.repeat(40),
      limit_ms: LIMIT_MS,
      within_limit: true,
      playwright_exit: 0,
      result: 'pass',
    });
    expect(Object.keys(m.phases)).toEqual([
      'supabase_ms',
      'build_ms',
      'setup_ms',
      'stack_ms',
      'playwright_ms',
    ]);
  });

  it('writes each process log, redacted, under the test results', async () => {
    const h = harness({
      outputs: { api: `trace-api-dev\nkey: sb_secret_${hex(8)}\nReady` },
    });
    expect(await main(h.deps)).toBe(0);
    const log = h.written[`${LOG_DIR}/api.log`];
    expect(log).toContain('trace-api-dev');
    expect(log).not.toMatch(/sb_secret_[0-9a-f]{16}/);
    expect(Object.keys(h.written).filter((k) => k.startsWith(LOG_DIR))).toHaveLength(4);
  });

  // L1: the KEK is base64, which the pattern redaction does not catch; the run redacts every generated value by value
  // in each process log and in the failure tail it prints.
  it('redacts the generated values (the KEK, a login password) from the process logs and the printed tail', async () => {
    const leak = (state) => {
      const api = envFile(state.secrets[CONFIG.apiEnvFile]);
      const pw = new URL(api.API_DB_URL).password;
      return `kek ${api.KEY_MANAGER_DEV_KEK}\nlogin ${pw}\nReady`;
    };
    const good = harness({ outputs: { api: leak } });
    expect(await main(good.deps)).toBe(0);
    const api = envFile(secretOf(good, CONFIG.apiEnvFile));
    const log = good.written[`${LOG_DIR}/api.log`];
    expect(log).toContain('kek [REDACTED]');
    expect(log).not.toContain(api.KEY_MANAGER_DEV_KEK);
    expect(log).not.toContain(new URL(api.API_DB_URL).password);
    // A failing start prints the tail of that process's output: redacted the same way.
    const bad = harness({ outputs: { api: leak }, ready: (url) => !url.includes(':8788') });
    expect(await main(bad.deps)).toBe(1);
    const badApi = envFile(secretOf(bad, CONFIG.apiEnvFile));
    const printed = bad.lines.join('\n');
    expect(printed).toContain('kek [REDACTED]');
    expect(printed).not.toContain(badApi.KEY_MANAGER_DEV_KEK);
  });

  it('runs supabase stop at the end with --stop', async () => {
    const h = harness({ argv: ['--stop'] });
    expect(await main(h.deps)).toBe(0);
    expect(h.calls.at(-1)).toBe('pnpm exec supabase stop');
    expect(manifestOf(h).ci).toBe(false);
  });

  it('fails without starting anything when Docker is not running', async () => {
    const h = harness({
      answer: (cmd) => (cmd === 'docker' ? { ...ok, status: 1 } : ok),
    });
    expect(await main(h.deps)).toBe(1);
    expect(h.started).toEqual([]);
    expect(h.lines.join('\n')).toMatch(/Docker is not running/);
    expect(manifestOf(h).result).toBe('fail');
  });

  it('builds nothing when the local stack status cannot be read', async () => {
    const h = harness({ stack: null });
    expect(await main(h.deps)).toBe(1);
    expect(h.events).not.toContain('build');
    expect(h.started).toEqual([]);
    expect(h.lines.join('\n')).toMatch(/supabase status/);
  });

  it('starts no process when the app build fails', async () => {
    const h = harness({
      answer: (cmd, args) =>
        args.includes('build') ? { ...ok, status: 1, stderr: Buffer.from('boom') } : ok,
    });
    expect(await main(h.deps)).toBe(1);
    expect(h.started).toEqual([]);
    expect(h.lines.join('\n')).toMatch(/the app build exited 1/);
  });

  it('starts no process and still removes the roles and the state folder when the login SQL fails', async () => {
    const h = harness({
      sqlAnswer: (sql) =>
        sql.includes('create role')
          ? { ok: false, why: 'the database call failed', sqlstate: '42501' }
          : { ok: true, out: '' },
    });
    expect(await main(h.deps)).toBe(1);
    expect(h.started).toEqual([]);
    expect(h.operators).toEqual([]);
    expect(h.lines.join('\n')).toMatch(/login roles .*SQLSTATE 42501/);
    expect(h.sql.at(-1).sql).toBe(dropLoginRolesSql());
    expect(h.removed).toEqual([STATE]);
  });

  it('starts no process when an operator script fails, and names the step', async () => {
    const h = harness({ operatorCode: (name) => (name === 'createOrg' ? 1 : 0) });
    expect(await main(h.deps)).toBe(1);
    expect(h.started).toEqual([]);
    expect(h.lines.join('\n')).toMatch(
      /create-org failed \(exit 1; create[Oo]rg: the database call failed/,
    );
    expect(h.sql.at(-1).sql).toBe(dropLoginRolesSql());
  });

  it('warns but does not fail a green run when the roles cannot be dropped afterwards', async () => {
    const h = harness({
      sqlAnswer: (sql) =>
        sql.includes('create role') ? { ok: true, out: '' } : { ok: false, sqlstate: '2BP01' },
    });
    expect(await main(h.deps)).toBe(0);
    expect(h.lines.join('\n')).toMatch(/warning: .*login roles.*2BP01/);
  });

  it('fails, names the process and still stops everything when one never answers', async () => {
    const h = harness({ ready: (url) => !url.includes(':8787') });
    expect(await main(h.deps)).toBe(1);
    const text = h.lines.join('\n');
    expect(text).toMatch(
      new RegExp(`edge\\+jobs did not answer 200 .*${READY_TIMEOUT_MS / 1000} s`),
    );
    expect(h.calls.some((c) => c.startsWith('playwright'))).toBe(false);
    expect(h.stopped).toHaveLength(4);
    expect(h.removed).toEqual([STATE]);
  });

  it('starts edge+jobs only once the api answers: two wrangler sessions starting together on one state folder can hit SQLITE_BUSY (run 40328678565)', async () => {
    const h = harness({ ready: (url) => !url.includes(':8788') });
    expect(await main(h.deps)).toBe(1);
    expect(h.lines.join('\n')).toMatch(/api did not answer 200/);
    expect(h.started.map((s) => s.name)).toEqual(['api']);
    expect(h.stopped).toEqual(['api']);
    expect(h.calls.some((c) => c.startsWith('playwright'))).toBe(false);
    expect(h.removed).toEqual([STATE]);
  });

  it('fails when a process exits before it is ready', async () => {
    const h = harness({ exitEarly: { recruiter: 1 }, ready: (url) => !url.includes(':5174') });
    expect(await main(h.deps)).toBe(1);
    expect(h.lines.join('\n')).toMatch(/recruiter exited \(1\) before/);
    expect(h.stopped).toHaveLength(4);
  });

  it('fails when a wrangler session does not report one of its Workers', async () => {
    const h = harness({ outputs: { 'edge+jobs': 'trace-edge-dev\nReady' } });
    expect(await main(h.deps)).toBe(1);
    expect(h.lines.join('\n')).toMatch(/edge\+jobs did not report starting trace-jobs-dev/);
  });

  it('fails when Playwright fails, and still tears down', async () => {
    const h = harness({ playwright: 1 });
    expect(await main(h.deps)).toBe(1);
    expect(h.lines.join('\n')).toMatch(/Playwright exited 1/);
    expect(h.stopped).toHaveLength(4);
    expect(h.sql.at(-1).sql).toBe(dropLoginRolesSql());
    expect(manifestOf(h)).toMatchObject({ playwright_exit: 1, result: 'fail' });
  });

  // Security review 2026-10-17 L2: an orphaned stack from an interrupted run must not be tested.
  it('refuses to start when a port already answers (an earlier stack is still running)', async () => {
    const h = harness({ occupied: ['http://127.0.0.1:8787/health'] });
    expect(await main(h.deps)).toBe(1);
    expect(h.started).toEqual([]);
    expect(h.lines.join('\n')).toMatch(
      /http:\/\/127\.0\.0\.1:8787\/health already answers before edge\+jobs started/,
    );
  });

  it('on a signal, kills every process tree and removes the state folder before the lock handler exits', async () => {
    const h = harness({ onPlaywright: (state) => state.deps.proc.emit('SIGINT') });
    await main(h.deps);
    expect(h.exitAt.code).toBe(130);
    expect(h.exitAt.killed.sort()).toEqual(['api', 'candidate', 'edge+jobs', 'recruiter']);
    expect(h.exitAt.removed).toEqual([STATE]);
  });

  // Security review SEC-E3: a failing log write cannot leave the env files behind.
  it('removes the state folder and drops the roles even when writing a process log throws', async () => {
    const h = harness({ writeFileFails: (rel) => rel.startsWith(LOG_DIR) });
    // A lost log is a warning; the run's own result stands.
    expect(await main(h.deps)).toBe(0);
    expect(h.removed).toEqual([STATE]);
    expect(h.sql.at(-1).sql).toBe(dropLoginRolesSql());
    expect(h.lines.join('\n')).toMatch(/warning: could not write the api process log/);
    // The manifest is still written.
    expect(h.written[MANIFEST]).toBeDefined();
  });

  it('warns without the folder path when the state folder cannot be removed, and still cleans up', async () => {
    const h = harness({ removeDirFails: true });
    expect(await main(h.deps)).toBe(0);
    const text = h.lines.join('\n');
    expect(text).toMatch(/warning: could not remove the temporary state folder/);
    expect(text).not.toContain(STATE);
    expect(h.sql.at(-1).sql).toBe(dropLoginRolesSql());
    expect(Object.keys(h.written).filter((k) => k.startsWith(LOG_DIR))).toHaveLength(4);
  });

  // Security review SEC-E2: a Ctrl+C after the roles were set drops them too (best effort, sync).
  it('on a signal after the role setup, drops the login roles before the lock handler exits', async () => {
    const h = harness({ onPlaywright: (state) => state.deps.proc.emit('SIGINT') });
    await main(h.deps);
    expect(h.exitAt.drops).toEqual([dropLoginRolesSql()]);
    expect(h.sql.find((q) => q.sql === dropLoginRolesSql()).url).toBe(h.deps.stackEnv().DB_URL);
  });

  it('on a signal before the role setup, drops nothing', async () => {
    const h = harness({
      answer: (cmd, args, state) => {
        if (args.includes('build')) state.deps.proc.emit('SIGINT');
        return ok;
      },
    });
    await main(h.deps);
    expect(h.exitAt.code).toBe(130);
    expect(h.exitAt.drops).toEqual([]);
  });

  it('on a signal, a failing role drop does not stop the rest of the clean-up', async () => {
    const h = harness({
      onPlaywright: (state) => state.deps.proc.emit('SIGINT'),
      sqlAnswer: (sql) => {
        if (!sql.includes('create role')) throw new Error('spawn docker ENOENT');
        return { ok: true, out: '' };
      },
    });
    await main(h.deps);
    expect(h.exitAt.code).toBe(130);
    expect(h.exitAt.killed).toHaveLength(4);
    expect(h.exitAt.removed).toEqual([STATE]);
  });

  it('leaves no signal handler behind', async () => {
    const h = harness();
    await main(h.deps);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK', 'exit']) {
      expect(h.deps.proc.listenerCount(signal), signal).toBe(0);
    }
  });

  it('fails when the whole run is over the 25-minute CI job limit', async () => {
    const h = harness({
      answer: (cmd, args, state) => {
        if (args.includes('build')) state.clock += LIMIT_MS + 1;
        return ok;
      },
    });
    expect(await main(h.deps)).toBe(1);
    expect(h.lines.join('\n')).toMatch(/over the 25-minute CI job limit/);
    expect(manifestOf(h).within_limit).toBe(false);
    expect(manifestOf(h).test_scheduled).toBe(false);
  });

  // M2 R5-28: the e2e-m2-bulk job runs the stack with --test-scheduled inside its own 40-minute limit.
  it('with --test-scheduled allows the 40-minute e2e-m2-bulk limit and records it', async () => {
    expect(BULK_LIMIT_MS).toBe(40 * 60 * 1000);
    const within = harness({
      argv: ['--ci', '--test-scheduled'],
      answer: (cmd, args, state) => {
        if (args.includes('build')) state.clock += LIMIT_MS + 1;
        return ok;
      },
    });
    expect(await main(within.deps)).toBe(0);
    expect(manifestOf(within)).toMatchObject({
      test_scheduled: true,
      limit_ms: BULK_LIMIT_MS,
      within_limit: true,
    });
    const over = harness({
      argv: ['--ci', '--test-scheduled'],
      answer: (cmd, args, state) => {
        if (args.includes('build')) state.clock += BULK_LIMIT_MS + 1;
        return ok;
      },
    });
    expect(await main(over.deps)).toBe(1);
    expect(over.lines.join('\n')).toMatch(/over the 40-minute CI job limit \(e2e-m2-bulk\)/);
  });

  // M2 BUILD 4 lead decision L5: with --test-scheduled Playwright runs ONLY the AT-M2-01 spec and gets the scheduled
  // route; without it every D1/M1 spec runs as before (AT-M2-28) and the bulk spec skips itself.
  it('without --test-scheduled runs every spec and passes no scheduled-route variable (L5)', async () => {
    const h = harness();
    expect(await main(h.deps)).toBe(0);
    expect(h.pw.args.slice(1)).toEqual(['test']);
    expect(h.pw.opts.env).not.toHaveProperty('E2E_TEST_SCHEDULED');
    expect(h.pw.opts.env).not.toHaveProperty('E2E_JOBS_SCHEDULED_URL');
  });

  it('with --test-scheduled runs only the bulk spec and gives it the jobs scheduled route (L5)', async () => {
    expect(BULK_SPEC).toBe('tests/m2-bulk-2000.spec.ts');
    const h = harness({ argv: ['--ci', '--test-scheduled'] });
    expect(await main(h.deps)).toBe(0);
    expect(h.pw.args.slice(1)).toEqual(['test', BULK_SPEC]);
    expect(h.calls).toContain(`playwright test ${BULK_SPEC}`);
    expect(h.pw.opts.env).toMatchObject({
      E2E_TEST_SCHEDULED: '1',
      E2E_JOBS_SCHEDULED_URL:
        'http://127.0.0.1:8787/cdn-cgi/local/explorer/api/local/scheduled?worker=trace-jobs-dev',
    });
    // Only those two over the default run's variables (no Worker secret, no other route).
    const plain = harness();
    await main(plain.deps);
    expect(Object.keys(h.pw.opts.env).sort()).toEqual(
      [...Object.keys(plain.pw.opts.env), 'E2E_TEST_SCHEDULED', 'E2E_JOBS_SCHEDULED_URL'].sort(),
    );
    expect(new URL(h.pw.opts.env.E2E_JOBS_SCHEDULED_URL).hostname).toBe('127.0.0.1');
  });

  // SPEC-H-4: a green Playwright exit is not enough for the e2e-m2-bulk job; the AT-M2-01 record of THIS run must exist
  // and say the run finished (a skipped spec writes none).
  it('with --test-scheduled reads e2e/test-results/m2-at01.json after Playwright and passes when it finished', async () => {
    expect(BULK_MEASUREMENT).toBe('e2e/test-results/m2-at01.json');
    const h = harness({ argv: ['--ci', '--test-scheduled'] });
    expect(await main(h.deps)).toBe(0);
    const at = h.events.indexOf(`measurement ${BULK_MEASUREMENT}`);
    expect(at).toBeGreaterThan(h.events.indexOf('playwright'));
  });

  it('without --test-scheduled does not look for the AT-M2-01 record', async () => {
    const h = harness({ measurement: () => null });
    expect(await main(h.deps)).toBe(0);
    expect(h.events.some((e) => e.startsWith('measurement '))).toBe(false);
  });

  it.each([
    ['there is none', () => null, /wrote no e2e\/test-results\/m2-at01\.json/],
    [
      'it is older than the run',
      () => ({ mtimeMs: -1, text: JSON.stringify({ finished: true }) }),
      /m2-at01\.json is older than this run/,
    ],
    [
      'it says finished: false',
      (s) => ({ mtimeMs: s.clock + 1, text: JSON.stringify({ finished: false }) }),
      /m2-at01\.json does not say finished: true/,
    ],
    [
      'it has no finished field',
      (s) => ({ mtimeMs: s.clock + 1, text: JSON.stringify({ spec: 'm2-at01' }) }),
      /m2-at01\.json does not say finished: true/,
    ],
    [
      'it is not JSON',
      (s) => ({ mtimeMs: s.clock + 1, text: '{' }),
      /m2-at01\.json does not say finished: true/,
    ],
  ])(
    'with --test-scheduled fails when %s, even after a green Playwright',
    async (_, m, message) => {
      const h = harness({ argv: ['--ci', '--test-scheduled'], measurement: m });
      expect(await main(h.deps)).toBe(1);
      expect(h.lines.join('\n')).toMatch(message);
      expect(manifestOf(h).result).toBe('fail');
    },
  );

  it('playwrightRun is the pure form of that choice (L5)', () => {
    expect(playwrightRun(false)).toEqual({ args: ['test'], env: {} });
    expect(playwrightRun(true)).toEqual({
      args: ['test', BULK_SPEC],
      env: {
        E2E_TEST_SCHEDULED: '1',
        E2E_JOBS_SCHEDULED_URL: `${E2E_ENV.E2E_EDGE_URL}${JOBS_SCHEDULED_PATH}`,
      },
    });
  });

  // M3a A-25: --pg-fault-proxy (the e2e-m3a-chaos job) puts the fault proxy between the api and jobs Workers and the
  // local Postgres, and runs the chaos project only.
  describe('--pg-fault-proxy', () => {
    const argv = ['--ci', '--pg-fault-proxy'];
    /** A Playwright JSON report; each test is [status, expectedStatus, file]. */
    const report = (...tests) => ({
      suites: tests.map(
        ([status, expectedStatus = 'passed', file = 'm3a-chaos-network.spec.ts']) => ({
          file,
          specs: [{ file, tests: [{ status, expectedStatus }] }],
        }),
      ),
    });
    const found = (body) => (state) => ({
      mtimeMs: state.clock + 1,
      text: typeof body === 'string' ? body : JSON.stringify(body),
    });
    const PG = 'm3a-chaos-postgres.spec.ts';
    /** Both exit-gate specs ran and passed. */
    const both = () => report(['expected'], ['expected', 'passed', PG]);
    const chaos = (over = {}) => harness({ argv, measurement: found(both()), ...over });

    it('is off by default: no proxy, the direct database URL, no control URL', async () => {
      for (const args of [['--ci'], ['--ci', '--test-scheduled']]) {
        const h = harness({ argv: args });
        expect(await main(h.deps)).toBe(0);
        expect(h.proxyStarts).toEqual([]);
        // Set to nothing rather than left out: runInherit passes this shell's own environment on (CH-SR-5).
        expect(h.pw.opts.env.E2E_PG_FAULT_URL).toBe('');
        expect(h.pw.opts.env.E2E_M3A_CHAOS).toBe('');
        expect(h.events).not.toContain('proxy state');
        expect(manifestOf(h)).not.toHaveProperty('pg_fault_proxy');
        const direct = new URL(h.deps.stackEnv().DB_URL).host;
        for (const file of [CONFIG.apiEnvFile, CONFIG.jobsDevVars]) {
          for (const [name, url] of dbUrls(envFile(secretOf(h, file)))) {
            expect(new URL(url).host, name).toBe(direct);
          }
        }
      }
    });

    it.each([
      [['--pg-fault-proxy', '--test-scheduled']],
      [['--test-scheduled', '--ci', '--pg-fault-proxy']],
      [['--pg-fault-proxy=1']],
      [['--pg-fault']],
    ])('rejects %j (the argument list stays strict)', async (args) => {
      const h = harness({ argv: args });
      expect(await main(h.deps)).toBe(2);
      expect(h.calls).toEqual([]);
      expect(h.lines.join('\n')).toMatch(/usage: .*\[--test-scheduled \| --pg-fault-proxy\]/);
    });

    it('starts one proxy in front of the local Postgres before the Workers, and stops it after them', async () => {
      const h = chaos();
      expect(await main(h.deps)).toBe(0);
      expect(h.proxyStarts).toEqual([{ targetHost: '127.0.0.1', targetPort: 54322 }]);
      const at = (name) => h.events.indexOf(name);
      expect(at('start proxy')).toBeGreaterThan(at('build'));
      expect(at('start proxy')).toBeLessThan(at('secret api.env'));
      expect(at('start proxy')).toBeLessThan(at('start api'));
      expect(at('stop proxy')).toBeGreaterThan(h.events.lastIndexOf('stop recruiter'));
      expect(h.proxy).toEqual({ stopped: 1, killed: 0 });
    });

    it('points every api and jobs database URL at the proxy', async () => {
      const h = chaos();
      await main(h.deps);
      const urls = [CONFIG.apiEnvFile, CONFIG.jobsDevVars].flatMap((file) =>
        dbUrls(envFile(secretOf(h, file))),
      );
      expect(urls).toHaveLength(LOGIN_ROLES.length);
      for (const [name, url] of urls) {
        expect(new URL(url).host, name).toBe(`127.0.0.1:${PROXY_PORT}`);
        expect(new URL(url).search, name).toBe('');
      }
      // Nothing else reaches it: not the Supabase URL, not the edge.
      const api = envFile(secretOf(h, CONFIG.apiEnvFile));
      expect(api.SUPABASE_URL).toBe('http://127.0.0.1:54321');
      expect(secretOf(h, CONFIG.edgeEnvFile)).not.toContain(String(PROXY_PORT));
    });

    it('keeps the direct URL for the role SQL, the operators and Playwright own database reads', async () => {
      const h = chaos();
      await main(h.deps);
      const direct = h.deps.stackEnv().DB_URL;
      expect(h.sql.length).toBeGreaterThan(1);
      expect(h.sql.every((q) => q.url === direct)).toBe(true);
      expect(h.operators.every((o) => o.operatorUrl === undefined)).toBe(true);
      expect(h.pw.opts.env.E2E_DB_CONTAINER).toBe('supabase_db_trace');
      expect(JSON.stringify(h.operators)).not.toContain(String(PROXY_PORT));
    });

    it('runs only the chaos project and gives Playwright the loopback control URL, nothing more', async () => {
      const h = chaos();
      expect(await main(h.deps)).toBe(0);
      expect(CHAOS_PROJECT).toBe('m3a-chaos');
      expect(h.pw.args.slice(1)).toEqual(['test', '--project', CHAOS_PROJECT]);
      expect(h.pw.opts.env).toMatchObject({
        E2E_LOCAL: '1',
        E2E_M3A_CHAOS: '1',
        E2E_PG_FAULT_URL: PROXY_CONTROL,
      });
      const plain = harness();
      await main(plain.deps);
      expect(Object.keys(h.pw.opts.env).sort()).toEqual(Object.keys(plain.pw.opts.env).sort());
      expect(playwrightRun(false, PROXY_CONTROL)).toEqual({
        args: ['test', '--project', CHAOS_PROJECT],
        env: { E2E_M3A_CHAOS: '1', E2E_PG_FAULT_URL: PROXY_CONTROL },
      });
    });

    it('allows the 120-minute e2e-m3a-chaos limit and records it', async () => {
      expect(CHAOS_LIMIT_MS).toBe(120 * 60 * 1000);
      const slow = (ms) => (cmd, args, state) => {
        if (args.includes('build')) state.clock += ms;
        return ok;
      };
      const within = chaos({ answer: slow(BULK_LIMIT_MS + 1) });
      expect(await main(within.deps)).toBe(0);
      expect(manifestOf(within)).toMatchObject({
        pg_fault_proxy: true,
        test_scheduled: false,
        limit_ms: CHAOS_LIMIT_MS,
        within_limit: true,
      });
      const over = chaos({ answer: slow(CHAOS_LIMIT_MS + 1) });
      expect(await main(over.deps)).toBe(1);
      expect(over.lines.join('\n')).toMatch(/over the 120-minute CI job limit \(e2e-m3a-chaos\)/);
    });

    it('fails, starting no Worker, when the proxy cannot start; prints the code only', async () => {
      const h = chaos({
        proxyStart: () => {
          throw Object.assign(new Error('listen EADDRINUSE: secret detail'), {
            code: 'EADDRINUSE',
          });
        },
      });
      expect(await main(h.deps)).toBe(1);
      expect(h.started).toEqual([]);
      expect(h.sql).toEqual([]);
      const text = h.lines.join('\n');
      expect(text).toMatch(/could not start the Postgres fault proxy \(EADDRINUSE\)/);
      expect(text).not.toContain('secret detail');
      expect(h.removed).toEqual([STATE]);
    });

    it('stops the proxy when a later step fails', async () => {
      const h = chaos({ ready: (url) => !url.includes(':8787') });
      expect(await main(h.deps)).toBe(1);
      expect(h.proxy.stopped).toBe(1);
      const early = chaos({ operatorCode: () => 1 });
      expect(await main(early.deps)).toBe(1);
      expect(early.proxy.stopped).toBe(1);
    });

    it('a proxy that cannot be stopped is a warning; the clean-up goes on', async () => {
      const h = chaos({ proxyStopFails: true });
      expect(await main(h.deps)).toBe(0);
      expect(h.lines.join('\n')).toMatch(
        /warning: could not stop the Postgres fault proxy \(EBUSY\)/,
      );
      expect(h.removed).toEqual([STATE]);
      expect(h.sql.at(-1).sql).toBe(dropLoginRolesSql());
    });

    it('on a signal, kills the proxy with the processes', async () => {
      const h = chaos({ onPlaywright: (state) => state.deps.proc.emit('SIGINT') });
      await main(h.deps);
      expect(h.exitAt.code).toBe(130);
      expect(h.exitAt.killed.sort()).toEqual([
        'api',
        'candidate',
        'edge+jobs',
        'proxy',
        'recruiter',
      ]);
    });

    it('reads the Playwright JSON report of the chaos project after the run', async () => {
      expect(CHAOS_REPORT).toBe('e2e/test-results/m3a-chaos.json');
      const h = chaos();
      expect(await main(h.deps)).toBe(0);
      expect(h.events.indexOf(`measurement ${CHAOS_REPORT}`)).toBeGreaterThan(
        h.events.indexOf('playwright'),
      );
      expect(h.events).not.toContain(`measurement ${BULK_MEASUREMENT}`);
    });

    // The job must not pass by running nothing: a green Playwright exit needs a chaos test that really passed.
    it.each([
      ['there is no report', () => null, /wrote no e2e\/test-results\/m3a-chaos\.json/],
      [
        'the report is older than the run',
        () => ({ mtimeMs: -1, text: JSON.stringify(both()) }),
        /m3a-chaos\.json is older than this run/,
      ],
      ['the report is not JSON', found('{'), /no chaos spec ran/],
      ['the report has no suite', found({ suites: [] }), /no chaos spec ran/],
      ['every chaos test was skipped', found(report(['skipped'])), /no chaos spec ran/],
      [
        'one chaos test was skipped',
        found(report(['expected'], ['skipped', 'passed', PG])),
        /1 chaos test was skipped/,
      ],
      // CH-SR-2: each of the two exit-gate files needs its own passed test.
      [
        'the Postgres spec is missing',
        found(report(['expected'])),
        /no test passed in m3a-chaos-postgres\.spec\.ts \(AT-M3a-13\)/,
      ],
      [
        'the network spec is missing',
        found(report(['expected', 'passed', PG])),
        /no test passed in m3a-chaos-network\.spec\.ts \(AT-M3a-01\)/,
      ],
      [
        'a third chaos spec passed in place of a gate spec',
        found(report(['expected'], ['expected', 'passed', 'm3a-chaos-other.spec.ts'])),
        /no test passed in m3a-chaos-postgres\.spec\.ts/,
      ],
      [
        'every test of one gate spec was skipped',
        found(report(['expected'], ['skipped', 'passed', PG], ['skipped', 'skipped', PG])),
        /2 chaos tests were skipped/,
      ],
      [
        'one gate spec passed only on a retry',
        found(report(['expected'], ['flaky', 'passed', PG])),
        /1 chaos test did not pass/,
      ],
      [
        'one more test of a passed gate spec failed as expected',
        found(report(['expected'], ['expected', 'passed', PG], ['expected', 'failed', PG])),
        /1 chaos test did not pass/,
      ],
      [
        'one more test of a passed gate spec failed',
        found(report(['expected'], ['expected', 'passed', PG], ['unexpected', 'passed', PG])),
        /1 chaos test did not pass/,
      ],
      [
        'only another spec ran',
        found(report(['expected', 'passed', 'smoke.spec.ts'])),
        /no chaos spec ran/,
      ],
      [
        'the only chaos test is expected to fail',
        found(report(['expected', 'failed'])),
        /no chaos spec ran/,
      ],
    ])('fails when %s, even after a green Playwright', async (_, measurement, message) => {
      const h = chaos({ measurement });
      expect(await main(h.deps)).toBe(1);
      expect(h.lines.join('\n')).toMatch(message);
      expect(manifestOf(h).result).toBe('fail');
    });

    it('still fails when Playwright fails with a full report', async () => {
      const h = chaos({ playwright: 1 });
      expect(await main(h.deps)).toBe(1);
      expect(h.lines.join('\n')).toMatch(/Playwright exited 1/);
    });

    it('chaosReportProblem reads nested suites (describe blocks)', () => {
      const [inner, other] = both().suites;
      const nested = (...suites) =>
        JSON.stringify({
          suites: [{ file: inner.file, specs: [], suites: [{ ...inner, suites }] }],
        });
      expect(chaosReportProblem({ mtimeMs: 2, text: nested(inner, other) }, 1)).toBeNull();
      expect(chaosReportProblem({ mtimeMs: 2, text: nested(inner) }, 1)).toMatch(/AT-M3a-13/);
    });

    it('names the two exit-gate specs of the M3a spec (CH-SR-2)', () => {
      expect(CHAOS_GATE_SPECS).toEqual({
        'm3a-chaos-network.spec.ts': 'AT-M3a-01',
        'm3a-chaos-postgres.spec.ts': 'AT-M3a-13',
      });
    });

    // CH-SR-1: a run in which the Workers never lost their database proves nothing about losing it.
    const counted = (over) => ({
      mode: 'pass',
      live: 0,
      accepted: 0,
      refused: 0,
      dropped: 0,
      ...over,
    });
    const CUT = /the Postgres fault proxy never cut a connection/;
    const UNUSED = /no Worker connected through the Postgres fault proxy/;
    it.each([
      ['nothing went through the proxy', counted({}), UNUSED],
      ['connections went through and none was cut', counted({ accepted: 5 }), CUT],
      ['connections were refused and none ever went through', counted({ refused: 5 }), UNUSED],
    ])(
      'fails when %s, even after a green Playwright and a full report',
      async (_, state, message) => {
        expect(faultProxyProblem(state)).toMatch(message);
        const h = chaos({ proxyState: state });
        expect(await main(h.deps)).toBe(1);
        expect(h.lines.join('\n')).toMatch(message);
        expect(manifestOf(h).result).toBe('fail');
      },
    );

    it.each([
      ['refused', counted({ accepted: 1, refused: 1 })],
      ['dropped', counted({ accepted: 1, dropped: 1 })],
      ['refused and dropped', counted({ accepted: 3, refused: 2, dropped: 1 })],
    ])('passes when connections went through and some were %s', async (_, state) => {
      expect(faultProxyProblem(state)).toBeNull();
      expect(await main(chaos({ proxyState: state }).deps)).toBe(0);
    });

    it('reads what the proxy counted after Playwright and before the clean-up', async () => {
      const h = chaos();
      expect(await main(h.deps)).toBe(0);
      const at = h.events.indexOf('proxy state');
      expect(at).toBeGreaterThan(h.events.indexOf('playwright'));
      expect(at).toBeLessThan(h.events.indexOf('stop recruiter'));
      expect(at).toBeLessThan(h.events.indexOf('stop proxy'));
    });

    it('reports an uncut run with the other problems', async () => {
      const h = chaos({ playwright: 1, proxyState: counted({}) });
      expect(await main(h.deps)).toBe(1);
      expect(h.lines.join('\n')).toMatch(/Playwright exited 1/);
      expect(h.lines.join('\n')).toMatch(UNUSED);
    });

    // CH-SR-5: the blank value must reach the child over an inherited one.
    it('an inherited chaos variable does not reach the child of a default run', async () => {
      expect(CHAOS_ENV_OFF).toEqual({
        E2E_M3A_CHAOS: '',
        E2E_PG_FAULT_URL: '',
        E2E_M3A_OUTAGE_MINUTES: '',
        E2E_M3A_CHAOS_TRY: '',
        E2E_PHONE: '',
      });
      const names = Object.keys(CHAOS_ENV_OFF);
      const before = names.map((name) => process.env[name]);
      const probe = `process.exit(${JSON.stringify(names)}.some((n) => process.env[n]) ? 3 : 0)`;
      const run = (env) => runInherit(process.execPath, ['-e', probe], { cwd: REPO, env });
      try {
        for (const name of names) process.env[name] = '1';
        expect(await run({})).toBe(3);
        expect(await run({ ...CHAOS_ENV_OFF })).toBe(0);
      } finally {
        names.forEach((name, i) => {
          if (before[i] === undefined) delete process.env[name];
          else process.env[name] = before[i];
        });
      }
    });
  });

  // M3a BUILD 4: a local try of single specs, or of a shortened outage. Never a gate: the manifest says so, and --ci
  // (the CI jobs) refuses both.
  // M3b DC-M3b-3, DC-M3b-8: a person takes the test on a real phone against the local stack.
  describe('--phone', () => {
    it('runs only the phone project, for up to two hours, and proves no gate by itself', async () => {
      expect(PHONE_LIMIT_MS).toBe(120 * 60 * 1000);
      const h = harness({ argv: ['--phone'] });
      expect(await main(h.deps)).toBe(0);
      expect(h.pw.args.slice(1)).toEqual(['test', '--project', 'phone']);
      expect(h.pw.opts.env).toMatchObject({ E2E_LOCAL: '1', E2E_PHONE: '1' });
      expect(manifestOf(h)).toMatchObject({
        phone: true,
        result: 'partial-pass',
        limit_ms: PHONE_LIMIT_MS,
      });
      const plain = harness();
      await main(plain.deps);
      expect(plain.pw.opts.env['E2E_PHONE']).toBe('');
      expect(manifestOf(plain)).not.toHaveProperty('phone');
    });

    it.each([
      [['--phone', '--ci']],
      [['--phone', '--test-scheduled']],
      [['--phone', '--pg-fault-proxy']],
      [['--phone', '--spec=m3a-deadline.spec.ts']],
    ])('is a run of its own: %j is refused and starts nothing', async (argv) => {
      const h = harness({ argv });
      expect(await main(h.deps)).toBe(2);
      expect(h.started).toEqual([]);
    });
  });

  describe('--spec and --outage-minutes (local tries only)', () => {
    const NET = 'm3a-chaos-network.spec.ts';
    const PGS = 'm3a-chaos-postgres.spec.ts';
    const chaosReport =
      (...files) =>
      (state) => ({
        mtimeMs: state.clock + 1,
        text: JSON.stringify({
          suites: files.map((file) => ({
            file,
            specs: [{ file, tests: [{ status: 'expected', expectedStatus: 'passed' }] }],
          })),
        }),
      });

    it('runs only the named specs, without the projects they depend on, and marks the run partial', async () => {
      const h = harness({ argv: ['--spec=m3a-deadline.spec.ts', '--spec=m3a-power-cut.spec.ts'] });
      expect(await main(h.deps)).toBe(0);
      expect(h.pw.args.slice(1)).toEqual([
        'test',
        '--no-deps',
        'tests/m3a-deadline.spec.ts',
        'tests/m3a-power-cut.spec.ts',
      ]);
      expect(manifestOf(h)).toMatchObject({
        result: 'partial-pass',
        partial: { specs: ['m3a-deadline.spec.ts', 'm3a-power-cut.spec.ts'], outage_minutes: null },
      });
    });

    it('a full run stays a pass and has no partial field', async () => {
      const h = harness();
      expect(await main(h.deps)).toBe(0);
      expect(manifestOf(h).result).toBe('pass');
      expect(manifestOf(h)).not.toHaveProperty('partial');
      expect(h.pw.opts.env.E2E_M3A_OUTAGE_MINUTES).toBe('');
    });

    it('a failing partial run fails', async () => {
      const h = harness({ argv: ['--spec=m3a-deadline.spec.ts'], playwright: 1 });
      expect(await main(h.deps)).toBe(1);
      expect(manifestOf(h).result).toBe('fail');
    });

    it('a chaos try needs only the gate spec it names, and a cut only for the Postgres one', async () => {
      const uncut = { mode: 'pass', live: 0, accepted: 3, refused: 0, dropped: 0 };
      const net = harness({
        argv: ['--pg-fault-proxy', `--spec=${NET}`, '--outage-minutes=3'],
        measurement: chaosReport(NET),
        proxyState: uncut,
      });
      expect(await main(net.deps)).toBe(0);
      // The files come first: `--project` takes every word after it as one more project.
      expect(net.pw.args.slice(1)).toEqual(['test', `tests/${NET}`, '--project', CHAOS_PROJECT]);
      expect(net.pw.opts.env.E2E_M3A_OUTAGE_MINUTES).toBe('3');
      expect(manifestOf(net)).toMatchObject({
        result: 'partial-pass',
        partial: { specs: [NET], outage_minutes: 3 },
      });
      const pg = harness({
        argv: ['--pg-fault-proxy', `--spec=${PGS}`],
        measurement: chaosReport(PGS),
        proxyState: uncut,
      });
      expect(await main(pg.deps)).toBe(1);
      expect(pg.lines.join('\n')).toMatch(/never cut a connection/);
      const other = harness({
        argv: ['--pg-fault-proxy', `--spec=${PGS}`],
        measurement: chaosReport(NET),
      });
      expect(await main(other.deps)).toBe(1);
      expect(other.lines.join('\n')).toMatch(/no test passed in m3a-chaos-postgres/);
    });

    it('a shortened outage of both chaos specs is partial too', async () => {
      const h = harness({
        argv: ['--pg-fault-proxy', '--outage-minutes=4'],
        measurement: chaosReport(NET, PGS),
      });
      expect(await main(h.deps)).toBe(0);
      // Its report has a name of its own, so it can never be read as the gate's (security review F6).
      expect(h.pw.opts.env.E2E_M3A_CHAOS_TRY).toBe('1');
      expect(h.events).toContain('measurement e2e/test-results/m3a-chaos-try.json');
      expect(h.events).not.toContain(`measurement ${CHAOS_REPORT}`);
      expect(manifestOf(h)).toMatchObject({
        result: 'partial-pass',
        partial: { specs: [], outage_minutes: 4 },
      });
    });

    it.each([
      [['--ci', '--spec=m3a-deadline.spec.ts']],
      [['--ci', '--pg-fault-proxy', '--outage-minutes=3']],
      [['--test-scheduled', '--spec=m3a-deadline.spec.ts']],
      [['--outage-minutes=3']],
      [['--pg-fault-proxy', '--outage-minutes=2']],
      [['--pg-fault-proxy', '--outage-minutes=30']],
      [['--pg-fault-proxy', '--outage-minutes=3', '--outage-minutes=4']],
      [['--pg-fault-proxy', '--outage-minutes=x']],
      [['--spec=../x.spec.ts']],
      [['--spec=--config=x.spec.ts']],
      [['--spec=']],
      [['--spec', 'm3a-deadline.spec.ts']],
    ])('refuses %j', async (args) => {
      const h = harness({ argv: args });
      expect(await main(h.deps)).toBe(2);
      expect(h.calls).toEqual([]);
      expect(h.lines.join('\n')).toMatch(/usage: /);
    });
  });

  it('the filtered spec exists, skips without the flag and reads the scheduled URL (L5, AT-M2-28)', () => {
    const spec = readFileSync(path.join(REPO, 'e2e', BULK_SPEC), 'utf8');
    expect(spec).toContain("process.env['E2E_TEST_SCHEDULED'] !== '1'");
    expect(spec).toContain("env('E2E_JOBS_SCHEDULED_URL')");
    expect(spec).toContain("'E2E_M2_BULK_EMAIL'");
    expect(spec).toMatch(/recordMeasurement\(\s*testInfo,\s*'m2-at01',/);
  });
});

// D1-SEC-3 (d), A-D1-14: with --ci the job uploads e2e/checked-reports only, and only this check fills it.
describe('the reports that leave CI', () => {
  const NOTE = 'e2e/test-results/a test/error-context.md';
  const checked = (h) => {
    const dir = path.join(h.root, ...CHECKED_DIR.split('/'));
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
      .sort();
  };
  const OWN = [
    'test-results/dc-d9.json',
    ...['api', 'candidate', 'edge-jobs', 'recruiter'].map(
      (n) => `test-results/stack-logs/${n}.log`,
    ),
  ];
  /** Every secret value of a run, by the name the check gives it. */
  const secretsOf = (h) => {
    const api = envFile(secretOf(h, CONFIG.apiEnvFile));
    const jobs = envFile(secretOf(h, CONFIG.jobsDevVars));
    const stack = h.deps.stackEnv();
    return {
      E2E_USER_PASSWORD: h.operators[0].password,
      MEDIA_LINK_HMAC_KEY: api.MEDIA_LINK_HMAC_KEY,
      KEY_MANAGER_DEV_KEK: api.KEY_MANAGER_DEV_KEK,
      CANDIDATE_TOKEN_PRIVATE_JWK: JSON.parse(api.CANDIDATE_TOKEN_PRIVATE_JWK).d,
      ...Object.fromEntries(
        [...dbUrls(api), ...dbUrls(jobs)].map(([, u]) => {
          const { username, password } = new URL(u);
          return [`the password of ${username}`, password];
        }),
      ),
      SERVICE_ROLE_KEY: stack.SERVICE_ROLE_KEY,
      JWT_SECRET: stack.JWT_SECRET,
      DB_URL: stack.DB_URL,
    };
  };

  it('a clean run: copies the reports, its own logs and the manifest, and says what it cannot see', async () => {
    const h = harness({
      realFiles: true,
      onPlaywright: ({ root }) =>
        writeFiles(root, { [NOTE]: 'clean', 'e2e/test-results/a test/video.webm': 'x' }),
    });
    expect(await main(h.deps)).toBe(0);
    expect(checked(h)).toEqual(
      ['test-results/a test/error-context.md', 'test-results/a test/video.webm', ...OWN].sort(),
    );
    expect(h.lines.join('\n')).toMatch(
      /1 video or picture is in the upload; what it shows was not checked/,
    );
  });

  it.each([0, 1])(
    'Playwright exit %i: a file with any secret of the run stays out and fails it',
    async (exit) => {
      let count = 0;
      const h = harness({
        realFiles: true,
        playwright: exit,
        onPlaywright: (state) => {
          const files = Object.entries(secretsOf(state)).map(([, value], i) => [
            `e2e/test-results/t${i}/error-context.md`,
            JSON.stringify({ text: `- textbox: ${value}` }),
          ]);
          count = files.length;
          writeFiles(state.root, { [NOTE]: 'clean', ...Object.fromEntries(files) });
        },
      });
      expect(await main(h.deps)).toBe(1);
      expect(count).toBe(7 + LOGIN_ROLES.length);
      const printed = h.lines.join('\n');
      Object.entries(secretsOf(h)).forEach(([name, value], i) => {
        expect(printed).toContain(
          `e2e/test-results/t${i}/error-context.md holds the value of ${name}: not uploaded`,
        );
        expect(printed).not.toContain(value);
      });
      // The rest of the report is there, and the manifest says that the run failed.
      expect(checked(h)).toEqual(['test-results/a test/error-context.md', ...OWN].sort());
      const copy = path.join(h.root, ...CHECKED_DIR.split('/'), 'test-results', 'dc-d9.json');
      expect(JSON.parse(readFileSync(copy, 'utf8'))).toMatchObject({
        playwright_exit: exit,
        result: 'fail',
      });
    },
  );

  it('nothing is uploaded and the run fails when the check itself fails', async () => {
    const h = harness({
      realFiles: true,
      publishReports: ({ root }) => {
        writeFiles(root, { [`${CHECKED_DIR}/half.txt`]: 'x' });
        throw new Error(`cannot read ${hex(8)}`);
      },
    });
    expect(await main(h.deps)).toBe(1);
    expect(checked(h)).toEqual([]);
    const printed = h.lines.join('\n');
    expect(printed).toMatch(/could not check the reports \(error\): nothing is uploaded/);
    expect(printed).not.toMatch(/cannot read/);
  });

  it('an earlier copy is gone before anything starts', async () => {
    const seen = [];
    const h = harness({
      answer: (cmd, _args, state) => {
        seen.push(checked(state));
        return cmd === 'docker' ? { ...ok, status: 1 } : ok;
      },
    });
    writeFiles(h.root, { [`${CHECKED_DIR}/test-results/old.txt`]: 'x' });
    expect(await main(h.deps)).toBe(1);
    expect(seen[0]).toEqual([]);
  });

  it('what something else laid there during the run is gone when the check fills the folder', async () => {
    const h = harness({
      realFiles: true,
      onPlaywright: ({ root }) =>
        writeFiles(root, { [`${CHECKED_DIR}/test-results/unchecked.txt`]: 'x', [NOTE]: 'clean' }),
    });
    expect(await main(h.deps)).toBe(0);
    expect(checked(h)).toEqual(['test-results/a test/error-context.md', ...OWN].sort());
  });

  it('a run on a computer of ours copies nothing: nothing leaves it', async () => {
    const h = harness({
      argv: [],
      realFiles: true,
      onPlaywright: ({ root }) => writeFiles(root, { [NOTE]: 'x' }),
    });
    expect(await main(h.deps)).toBe(0);
    expect(checked(h)).toEqual([]);
  });
});

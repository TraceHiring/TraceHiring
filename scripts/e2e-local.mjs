#!/usr/bin/env node
// The local E2E stack (specs/d1-demo-slice.md §7.1, §7.2; day-one checks DC-D9 and the Linux half
// of DC-D6, §8). Lead-only: it starts and resets the shared local Supabase stack.
//   node scripts/e2e-local.mjs [--ci] [--stop] [--test-scheduled | --pg-fault-proxy]
//                              [--spec=<file>.spec.ts]... [--outage-minutes=<3..29>]
//   node scripts/e2e-local.mjs --phone
// 1. Docker check, the test-rls lock, `supabase start -x …` and `supabase db reset` (withLocalStack).
// 2. Reads the local stack's URLs and publishable key (`supabase status`) and builds both apps
//    (`pnpm --filter @trace/candidate --filter @trace/recruiter build`) with the demo outbox on
//    (VITE_DEMO_OUTBOX=1, VITE_TRACE_ENV=dev; spec rev 4f) and the local edge origin for the
//    candidate app (VITE_EDGE_ORIGIN). For the recruiter app it also passes the stack's API URL
//    (VITE_SUPABASE_URL), its publishable key (VITE_SUPABASE_PUBLISHABLE_KEY) and the local api
//    Worker origin (VITE_API_ORIGIN, port 8788); the recruiter's headers plugin accepts those
//    loopback origins because VITE_TRACE_ENV is exactly dev (spec rev 4i). Only that call carries
//    these; the root `pnpm build` (check-no-demo-outbox) is not run.
// 2b. Local-only values for the real flow (spec review r3a #1), generated now, never in git, never
//    printed: random passwords for the operator logins api_login and jobs_{mirror,quality,
//    integrity}_login (recreated as postgres, one `inherit false, set true` grant each), a fresh
//    ES256 candidate-token pair (kid d1-YYYY-MM) and a media-link HMAC key. They reach the Workers
//    through files in the temporary state folder: `--env-file` for api and for edge (the public
//    key list only), and `.dev.vars` beside a copy of the jobs config there, because wrangler 4
//    hands --env-file only to a session's first Worker. Then the synthetic users
//    (e2e-*@example.test, one generated password), the org and its members through the operator
//    scripts; Playwright gets the emails, the password and the org id in its env only.
// 3. Starts two `wrangler dev` sessions with one shared --persist-to folder (R2, Queue, DO state):
//    services/api alone on 8788, and workers/edge with workers/jobs on 8787. One multi-config
//    session serves only its first Worker on the port, so it cannot give both the candidate app
//    (edge) and the recruiter app (api) an HTTP origin; edge and jobs share a session because the
//    mirror Queue's producer and consumer must, and edge reaches api's CandidateRpc through the
//    local dev registry (lead, 2026-10-17; spec §8 DC-D9). Then `vite preview` for the candidate
//    app (5173) and the recruiter app (5174), the ports the Workers' dev origins name.
// 4. Waits for each /health or /version.json, checks that each session started its Workers, and
//    runs Playwright (`e2e/`, E2E_LOCAL=1) against the stack.
// 5. Always stops every process it started, drops the six login roles and removes the state
//    folder (with the generated files); writes the per-phase
//    timings to e2e/test-results/dc-d9.json and the redacted process logs next to it. Fails when a
//    step fails or the whole run takes longer than the 25-minute CI job limit.
// Every value is local and synthetic; nothing reads a repository secret. Child output is redacted
// before it is printed or written (it can hold the local stack's keys or a connection URL).
// --ci marks the run as the CI job's in the manifest; --stop runs `supabase stop` at the end. With --ci the last step
// copies every report that holds no secret value of the run to e2e/checked-reports, the only folder the job uploads
// (scripts/lib/report-secrets.mjs, D1-SEC-3); a report that holds one stays out and fails the run.
// --test-scheduled (M2 R5-28, the e2e-m2-bulk CI job) starts the edge+jobs session with wrangler's
// --test-scheduled and allows that job's 40-minute limit. DC-M2-6 (2026-10-31, wrangler 4.149.0): in the
// multi-config session the plain /__scheduled route reaches only edge, the session's first Worker; the jobs
// Worker's scheduled handler is invoked by name through JOBS_SCHEDULED_PATH, so jobs needs no process of its own.
// M2 BUILD 4 lead decisions (docs/build-notes.md): L1 a fresh DevKeyManager KEK per run, the same value for api and
// jobs (KEY_MANAGER_DEV_KEK; redacted by value from every log); L2/L3 the jobs .dev.vars switches the jobs Worker to
// the load-sim with transient failures only (JOBS_LOCAL_VARS); L5 with --test-scheduled Playwright runs ONLY
// e2e/tests/m2-bulk-2000.spec.ts (AT-M2-01) and gets E2E_TEST_SCHEDULED=1 and E2E_JOBS_SCHEDULED_URL, without it every
// spec runs as before and the bulk spec skips itself (AT-M2-28); L6 the bulk spec's own recruiter (USERS M2_BULK).
// SPEC-H-4: with --test-scheduled the run also fails unless e2e/test-results/m2-at01.json exists, is newer than the
// run's start and says `finished: true` (a skipped or cut-off spec can exit Playwright green).
// --pg-fault-proxy (M3a A-25, the e2e-m3a-chaos CI job, 120 minutes) starts scripts/lib/pg-fault-proxy.mjs in front of
// the local Postgres and points ONLY the api and jobs Workers' database URLs at it: the role SQL, the operator scripts
// and Playwright's own database reads keep the direct URL. Playwright runs only its m3a-chaos project
// (tests/m3a-chaos-*.spec.ts, which every other run leaves out) with E2E_M3A_CHAOS=1 and the proxy's loopback control
// URL in E2E_PG_FAULT_URL; every other run blanks both variables. The run also fails unless
// e2e/test-results/m3a-chaos.json, the project's JSON report, shows a passed test in each exit-gate spec
// (CHAOS_GATE_SPECS) and no chaos test that was skipped or did not pass, and unless the proxy forwarded and then cut
// Worker connections. Not together with --test-scheduled.
// --spec=<file> (repeatable) and --outage-minutes=<n> (with --pg-fault-proxy) are for a local try while a spec is being
// written (M3a BUILD 4): only the named e2e/tests files, or a chaos outage shorter than the exit gates ask for. Both
// are refused with --ci, and the manifest then says `partial-pass`, never `pass`: such a run proves no gate.
// --phone (M3b DC-M3b-3, DC-M3b-8; docs/progress/m3b-phone-test.md) runs only e2e/phone: a person takes a test on a real
// phone on the USB cable while the stack stays up, for at most two hours. A run of its own, never in CI.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntryPoint } from './lib/cli.mjs';
import {
  JOBS_LOCAL_VARS,
  LOGIN_ROLES,
  candidateTokenKeys,
  dotenvText,
  dropLoginRolesSql,
  jobsDevConfig,
  kidFor,
  loginRolesSql,
  redactValues,
  workerSecrets,
} from './lib/e2e-local-secrets.mjs';
import { main as addMember } from './ops/add-member.mjs';
import { main as createOrg } from './ops/create-org.mjs';
import { main as enrolSmokeUser } from './ops/enrol-smoke-user.mjs';
import {
  DB_URL_ENV,
  LOCAL_DB_CONTAINER,
  isUuid,
  localStackEnv,
  realDeps,
  runSql,
} from './ops/lib.mjs';
import { proxiedDbUrl, startPgFaultProxy } from './lib/pg-fault-proxy.mjs';
import { CHECKED_DIR, REPORT_DIRS, publishReports } from './lib/report-secrets.mjs';
import { defaultDeps as stackDefaults, redact, withLocalStack } from './test-rls.mjs';

export const LIMIT_MS = 25 * 60 * 1000;
/** The e2e-m2-bulk job's limit (M2 R5-28), used with --test-scheduled. */
export const BULK_LIMIT_MS = 40 * 60 * 1000;
/** The e2e-m3a-chaos job's limit (M3a A-25: the chaos runs in real time), used with --pg-fault-proxy. */
export const CHAOS_LIMIT_MS = 120 * 60 * 1000;
/** How long the stack stays up for a person with a phone (--phone). */
export const PHONE_LIMIT_MS = 120 * 60 * 1000;
/** The Playwright project of the chaos specs (e2e/playwright.config.ts), the only one --pg-fault-proxy runs. */
export const CHAOS_PROJECT = 'm3a-chaos';
/** That project's Playwright JSON report (e2e/playwright.config.ts writes it), read after the run. */
export const CHAOS_REPORT = 'e2e/test-results/m3a-chaos.json';
/** The same of a local try (--spec, --outage-minutes), so that it is never read as the gate's. */
export const CHAOS_TRY_REPORT = 'e2e/test-results/m3a-chaos-try.json';
/** A chaos spec's file name in that report. */
const CHAOS_FILE = /(?:^|\/)(m3a-chaos-[^/]*\.spec\.ts)$/;
/** The two chaos specs the M3a exit gates name (specs/m3a-session-authority.md §9): each must run and pass. */
export const CHAOS_GATE_SPECS = Object.freeze({
  'm3a-chaos-network.spec.ts': 'AT-M3a-01',
  'm3a-chaos-postgres.spec.ts': 'AT-M3a-13',
});
/** The gate spec that cuts Postgres. */
const CHAOS_PG_SPEC = 'm3a-chaos-postgres.spec.ts';
/** Blanks the chaos and phone variables a developer's shell may hold: runInherit passes its own environment on. */
export const CHAOS_ENV_OFF = Object.freeze({
  E2E_M3A_CHAOS: '',
  E2E_PG_FAULT_URL: '',
  E2E_M3A_OUTAGE_MINUTES: '',
  E2E_M3A_CHAOS_TRY: '',
  E2E_PHONE: '',
});
/** `--spec=`: a bare file name of e2e/tests, never a path or an option. */
const SPEC_FLAG = /^--spec=([a-z0-9][a-z0-9-]*\.spec\.ts)$/;
/**
 * `--outage-minutes=`: over the 2-minute pause and under the 30 minutes a session can be given back, so a shortened
 * outage takes the same path as the real one (packages/shared/src/connectivity-policy.ts).
 */
const OUTAGE_FLAG = /^--outage-minutes=([3-9]|1\d|2\d)$/;
/** The local tries among the arguments, and what is left of them; null when they do not fit together. */
export function localTry(argv) {
  const specs = argv.flatMap((a) => SPEC_FLAG.exec(a)?.[1] ?? []);
  const minutes = argv.flatMap((a) => OUTAGE_FLAG.exec(a)?.[1] ?? []).map(Number);
  const rest = argv.filter((a) => !SPEC_FLAG.test(a) && !OUTAGE_FLAG.test(a));
  const partial = specs.length > 0 || minutes.length > 0;
  if (minutes.length > 1 || (minutes.length === 1 && !rest.includes('--pg-fault-proxy')))
    return null;
  if (partial && (rest.includes('--ci') || rest.includes('--test-scheduled'))) return null;
  return { rest, partial, specs, outageMinutes: minutes[0] ?? null };
}
/**
 * DC-M2-6: POST here (JSON body with `cron`) on the edge+jobs session's origin runs the jobs Worker's scheduled
 * handler; the plain /__scheduled route would reach the edge Worker only.
 */
export const JOBS_SCHEDULED_PATH =
  '/cdn-cgi/local/explorer/api/local/scheduled?worker=trace-jobs-dev';
/** L5: the one spec Playwright runs with --test-scheduled (AT-M2-01), relative to e2e/. */
export const BULK_SPEC = 'tests/m2-bulk-2000.spec.ts';
/** SPEC-H-4: the AT-M2-01 record (support/m1-pace.ts recordMeasurement into the project output dir). */
export const BULK_MEASUREMENT = 'e2e/test-results/m2-at01.json';
/** L1: bytes of the DevKeyManager key-encryption key generated per run (DEV_KEK_MIN_BYTES). */
export const DEV_KEK_BYTES = 32;
export const READY_TIMEOUT_MS = 3 * 60 * 1000;
export const POLL_MS = 500;
export const STOP_GRACE_MS = 10 * 1000;
export const MANIFEST = 'e2e/test-results/dc-d9.json';
export const LOG_DIR = 'e2e/test-results/stack-logs';
export const BUILD_ARGS = Object.freeze([
  '--filter',
  '@trace/candidate',
  '--filter',
  '@trace/recruiter',
  'build',
]);
export const PLAYWRIGHT_CLI = 'e2e/node_modules/@playwright/test/cli.js';
/** What the Playwright specs read (e2e/tests/*.spec.ts); all local origins. */
export const E2E_ENV = Object.freeze({
  E2E_LOCAL: '1',
  E2E_CANDIDATE_URL: 'http://localhost:5173',
  E2E_RECRUITER_URL: 'http://localhost:5174',
  E2E_EDGE_URL: 'http://127.0.0.1:8787',
  E2E_API_URL: 'http://127.0.0.1:8788',
});
/**
 * The synthetic users of the local stack (`key` names their E2E_<key>_EMAIL variable). The owner
 * owns the org; the others are members. STORE_RECRUITER is the real-flow spec's own recruiter
 * (e2e/tests/candidate-store.spec.ts enrols its TOTP), so the slice spec's recruiter stays new;
 * UI_RECRUITER is e2e/tests/candidate-ui.spec.ts's own, because GoTrue refuses a second TOTP
 * enrolment below aal2 (422).
 */
export const USERS = Object.freeze(
  [
    { key: 'OWNER', email: 'e2e-owner@example.test', roles: null, name: 'E2E owner' },
    {
      key: 'RECRUITER',
      email: 'e2e-recruiter@example.test',
      roles: 'recruiter',
      name: 'E2E recruiter',
    },
    {
      key: 'REVIEWER',
      email: 'e2e-reviewer@example.test',
      roles: 'reviewer',
      name: 'E2E reviewer',
    },
    {
      key: 'STORE_RECRUITER',
      email: 'e2e-store-recruiter@example.test',
      roles: 'recruiter',
      name: 'E2E store recruiter',
    },
    {
      key: 'UI_RECRUITER',
      email: 'e2e-ui-recruiter@example.test',
      roles: 'recruiter',
      name: 'E2E UI recruiter',
    },
    // The M1 specs' own recruiters (each enrols its TOTP): AT-M1-01/30 and AT-M1-10.
    {
      key: 'M1_TEMPLATE',
      email: 'e2e-template-recruiter@example.test',
      roles: 'recruiter',
      name: 'E2E template recruiter',
    },
    {
      key: 'M1_IMPORT',
      email: 'e2e-import-recruiter@example.test',
      roles: 'recruiter',
      name: 'E2E import recruiter',
    },
    // M2 BUILD 4 lead decision L6: AT-M2-01's own recruiter (e2e/tests/m2-bulk-2000.spec.ts enrols its TOTP).
    {
      key: 'M2_BULK',
      email: 'e2e-bulk-recruiter@example.test',
      roles: 'recruiter',
      name: 'E2E bulk recruiter',
    },
    // M3a BUILD 4: one recruiter per spec file, so the files can run at the same time.
    ...[
      'power-cut',
      'second-device',
      'deadline',
      'links',
      'section-end',
      'chaos-network',
      'chaos-postgres',
    ].map((spec) => ({
      key: `M3A_${spec.replace('-', '_').toUpperCase()}`,
      email: `e2e-m3a-${spec}@example.test`,
      roles: 'recruiter',
      name: `E2E M3a ${spec} recruiter`,
    })),
    // M3b: the same, one per spec file.
    ...[
      'axe',
      'voice-upload',
      'voice-hold',
      'voice-gate',
      'consent-gate',
      'withdrawal',
      'keyboard',
      'practice',
      'allowlist',
      'status',
    ].map((spec) => ({
      key: `M3B_${spec.replace('-', '_').toUpperCase()}`,
      email: `e2e-m3b-${spec}@example.test`,
      roles: 'recruiter',
      name: `E2E M3b ${spec} recruiter`,
    })),
  ].map((u) => Object.freeze(u)),
);
/**
 * Every wrangler and vite child gets these over the parent environment: no telemetry; .env loading
 * on (else --env-file is ignored); process.env never copied into the bindings (it would give the
 * edge every variable of this process).
 */
export const WRANGLER_CHILD_ENV = Object.freeze({
  WRANGLER_SEND_METRICS: 'false',
  DO_NOT_TRACK: '1',
  CLOUDFLARE_INCLUDE_PROCESS_ENV: 'false',
  CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'true',
});
const WRANGLER = 'node_modules/wrangler/bin/wrangler.js';
const VITE = (app) => `apps/${app}/node_modules/vite/bin/vite.js`;
const USAGE =
  'usage: node scripts/e2e-local.mjs [--ci] [--stop] [--test-scheduled | --pg-fault-proxy] ' +
  '[--spec=<file>.spec.ts]... [--outage-minutes=<3..29>] (the last two: local tries, not with --ci)\n' +
  '       node scripts/e2e-local.mjs --phone';
const TAIL_LINES = 20;
const TOOL = 'e2e-local';

const toPosix = (p) => String(p).split(path.sep).join('/');

/** The generated files of one run, all under `<state folder>/config/` (removed with it). */
export function configPaths(stateDir) {
  const base = `${toPosix(stateDir)}/config`;
  return {
    apiEnvFile: `${base}/api.env`,
    edgeEnvFile: `${base}/edge.env`,
    jobsConfig: `${base}/jobs/wrangler.jsonc`,
    jobsDevVars: `${base}/jobs/.dev.vars`,
  };
}

/**
 * The long-running processes, in start order. `script` is repo-relative and runs under the current
 * node (no shell, so stopping the process stops what it started). `names` are the Worker names a
 * wrangler session must report starting. `config` is configPaths() of the run. `testScheduled` adds wrangler's
 * --test-scheduled to the edge+jobs session (M2 R5-28).
 */
export function stackProcesses(persistDir, config, { testScheduled = false } = {}) {
  const common = ['--env', 'dev', '--ip', '127.0.0.1', '--persist-to', persistDir];
  return [
    {
      name: 'api',
      cwd: '.',
      script: WRANGLER,
      args: ['dev', '-c', 'services/api/wrangler.jsonc', ...common].concat([
        '--port',
        '8788',
        '--inspector-port',
        '9231',
        '--env-file',
        config.apiEnvFile,
      ]),
      ready: `${E2E_ENV.E2E_API_URL}/health`,
      // A one-config session prints "Your Worker has access to…", not the name (wrangler 4.149).
      names: [],
    },
    {
      name: 'edge+jobs',
      cwd: '.',
      script: WRANGLER,
      args: ['dev', '-c', 'workers/edge/wrangler.jsonc', '-c', config.jobsConfig]
        .concat(common)
        .concat(['--port', '8787', '--inspector-port', '9230', '--env-file', config.edgeEnvFile])
        .concat(testScheduled ? ['--test-scheduled'] : []),
      ready: `${E2E_ENV.E2E_EDGE_URL}/health`,
      names: ['trace-edge-dev', 'trace-jobs-dev'],
    },
    {
      name: 'candidate',
      cwd: 'apps/candidate',
      script: VITE('candidate'),
      args: ['preview'],
      ready: `${E2E_ENV.E2E_CANDIDATE_URL}/version.json`,
      names: [],
    },
    {
      name: 'recruiter',
      cwd: 'apps/recruiter',
      script: VITE('recruiter'),
      args: ['preview'],
      ready: `${E2E_ENV.E2E_RECRUITER_URL}/version.json`,
      names: [],
    },
  ];
}

/** Pattern redaction (test-rls.mjs) and then, L1, every generated value of the run by value (the KEK is base64). */
const scrub = (text, secrets = []) =>
  redactValues(
    redact(String(text)),
    secrets.map(({ value }) => value),
  );

/** The secrets of the local stack itself, by the name `supabase status` gives them. */
const stackSecrets = (raw) =>
  Object.entries(raw ?? {})
    .filter(([name, value]) => /SECRET|SERVICE_ROLE|DB_URL/.test(name) && value !== '')
    .map(([name, value]) => ({ name, value }));

const tail = (text, values = []) =>
  String(text)
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .slice(-TAIL_LINES)
    .map((l) => `  | ${scrub(l, values)}`);

/**
 * L5: what Playwright runs. With --test-scheduled only the AT-M2-01 spec, with the flag and the jobs scheduled route
 * (E2E_EDGE_URL + JOBS_SCHEDULED_PATH, a local origin). With the fault proxy's control URL (M3a A-25) only the chaos
 * project, with its flag and that URL. Otherwise every spec of the local projects and none of those variables. A local
 * try (localTry) names its specs; `--no-deps` keeps Playwright from running the projects theirs waits for.
 */
export function playwrightRun(
  testScheduled,
  pgFaultUrl = null,
  { specs = [], outageMinutes = null } = {},
) {
  const files = specs.map((spec) => `tests/${spec}`);
  if (pgFaultUrl !== null) {
    return {
      // The files first: `--project` takes every word after it as one more project.
      args: ['test', ...files, '--project', CHAOS_PROJECT],
      env: {
        E2E_M3A_CHAOS: '1',
        E2E_PG_FAULT_URL: pgFaultUrl,
        ...(files.length === 0 && outageMinutes === null ? {} : { E2E_M3A_CHAOS_TRY: '1' }),
        ...(outageMinutes === null ? {} : { E2E_M3A_OUTAGE_MINUTES: String(outageMinutes) }),
      },
    };
  }
  if (!testScheduled) {
    return { args: files.length === 0 ? ['test'] : ['test', '--no-deps', ...files], env: {} };
  }
  return {
    args: ['test', BULK_SPEC],
    env: {
      E2E_TEST_SCHEDULED: '1',
      E2E_JOBS_SCHEDULED_URL: `${E2E_ENV.E2E_EDGE_URL}${JOBS_SCHEDULED_PATH}`,
    },
  };
}

/**
 * Starts one process; returns a handle: `output()` (all output so far), `exited` (resolves to the
 * exit code or signal name) and `stop()` (stops the whole process tree).
 */
export function startProcess(spec, root) {
  let output = '';
  let exitedWith = null;
  const child = spawn(process.execPath, [path.join(root, spec.script), ...spec.args], {
    cwd: path.join(root, spec.cwd),
    env: { ...process.env, ...WRANGLER_CHILD_ENV },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    // Its own process group on POSIX, so stop() reaches workerd and esbuild too.
    detached: process.platform !== 'win32',
  });
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  const exited = new Promise((resolve) => {
    child.on('error', (e) => resolve((exitedWith = `error ${e.code ?? 'spawn'}`)));
    child.on('exit', (code, signal) => resolve((exitedWith = code ?? signal ?? 'unknown')));
  });
  const stop = async () => {
    if (exitedWith !== null || child.pid === undefined) return;
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } else {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        // already gone
      }
      const late = setTimeout(() => {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          // already gone
        }
      }, STOP_GRACE_MS);
      await exited;
      clearTimeout(late);
      return;
    }
    await exited;
  };
  /** Synchronous kill of the whole tree, for a signal handler that exits right after it. */
  const killNow = () => {
    if (exitedWith !== null || child.pid === undefined) return;
    try {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      } else {
        process.kill(-child.pid, 'SIGKILL');
      }
    } catch {
      // already gone
    }
  };
  return {
    name: spec.name,
    output: () => output,
    exited,
    stop,
    killNow,
    exitCode: () => exitedWith,
  };
}

/**
 * SPEC-H-4: why the AT-M2-01 record does not show a finished run of THIS invocation, or null when it does. `found` is
 * `{ mtimeMs, text }` of BULK_MEASUREMENT (null: no file); `runStartMs` is when main() started. A skipped or
 * interrupted spec writes no record or `finished: false`, so a green Playwright exit alone does not pass the job.
 */
export function bulkMeasurementProblem(found, runStartMs) {
  if (found === null) return `AT-M2-01 wrote no ${BULK_MEASUREMENT}`;
  if (!(found.mtimeMs > runStartMs)) return `${BULK_MEASUREMENT} is older than this run`;
  let record = null;
  try {
    record = JSON.parse(found.text);
  } catch {
    // reported below
  }
  if (record?.finished !== true) return `${BULK_MEASUREMENT} does not say finished: true`;
  return null;
}

/**
 * M3a A-25: why the chaos project's JSON report does not show a real chaos run of THIS invocation, or null when it
 * does: each exit-gate spec (CHAOS_GATE_SPECS) has a test that passed as a plain test, and no chaos test was skipped or
 * ended any other way (a skipped or flaky test exits Playwright green). Same arguments as bulkMeasurementProblem; a
 * local try passes the specs it named, and only the gate specs among them are asked for.
 */
export function chaosReportProblem(found, runStartMs, only = []) {
  if (found === null) return `Playwright wrote no ${CHAOS_REPORT}`;
  if (!(found.mtimeMs > runStartMs)) return `${CHAOS_REPORT} is older than this run`;
  const passed = new Set();
  let skipped = 0;
  let other = 0;
  const walk = (suite) => {
    for (const spec of suite?.specs ?? []) {
      const file = CHAOS_FILE.exec(String(spec?.file ?? ''))?.[1];
      if (file === undefined) continue;
      for (const test of spec?.tests ?? []) {
        if (test?.status === 'skipped') skipped += 1;
        else if (test?.status === 'expected' && test?.expectedStatus === 'passed') passed.add(file);
        else other += 1;
      }
    }
    for (const inner of suite?.suites ?? []) walk(inner);
  };
  try {
    for (const suite of JSON.parse(found.text)?.suites ?? []) walk(suite);
  } catch {
    passed.clear();
  }
  if (passed.size === 0) return `no chaos spec ran and passed (${CHAOS_REPORT})`;
  if (skipped > 0) {
    return `${skipped} chaos ${skipped === 1 ? 'test was' : 'tests were'} skipped (${CHAOS_REPORT})`;
  }
  if (other > 0) {
    return `${other} chaos ${other === 1 ? 'test' : 'tests'} did not pass (${CHAOS_REPORT})`;
  }
  for (const [file, gate] of Object.entries(CHAOS_GATE_SPECS)) {
    if (only.length > 0 && !only.includes(file)) continue;
    if (!passed.has(file)) return `no test passed in ${file} (${gate}) (${CHAOS_REPORT})`;
  }
  return null;
}

/**
 * M3a A-25: why the fault proxy's counters (its `state()` after Playwright) do not show a Postgres outage, or null when
 * they do: the Workers connected through it, and it then cut or refused connections. Without this a chaos run in which
 * the database never went away could pass.
 */
export function faultProxyProblem({ accepted, refused, dropped }) {
  if (!(accepted > 0)) return 'no Worker connected through the Postgres fault proxy';
  if (!(refused + dropped > 0)) return 'the Postgres fault proxy never cut a connection';
  return null;
}

/** The record's modification time and text, or null when there is no file. */
export function readMeasurement(file) {
  try {
    return { mtimeMs: statSync(file).mtimeMs, text: readFileSync(file, 'utf8') };
  } catch (e) {
    if (e?.code === 'ENOENT') return null;
    throw e;
  }
}

/** Runs a command with inherited output (Playwright's progress shows in the CI log). */
export function runInherit(cmd, args, { cwd, env }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: 'inherit',
      windowsHide: true,
    });
    child.on('error', () => resolve(null));
    child.on('exit', (code) => resolve(code));
  });
}

/** True when `url` answers 200 now (one try, short timeout). */
async function answers(fetch, url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2000) })).status === 200;
  } catch {
    return false;
  }
}

/** Polls `url` until it answers 200, the process exits, or the time runs out; returns '' or a problem. */
export async function waitReady(handle, url, { fetch, now, sleep, timeoutMs = READY_TIMEOUT_MS }) {
  const start = now();
  for (;;) {
    if (handle.exitCode() !== null) {
      return `${handle.name} exited (${handle.exitCode()}) before ${url} answered`;
    }
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (res.status === 200) return '';
    } catch {
      // not listening yet
    }
    if (now() - start >= timeoutMs) {
      return `${handle.name} did not answer 200 on ${url} within ${Math.round(timeoutMs / 1000)} s`;
    }
    await sleep(POLL_MS);
  }
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/**
 * The local stack's values from `supabase status -o env` (localStackEnv), or a problem: the API URL
 * must be on 127.0.0.1 and the publishable key and database URL present. No value is printed.
 * @returns {{ ok: true, stack: { apiUrl: string, publishableKey: string, dbUrl: string } } | { ok: false, problem: string }}
 */
export function readStack(raw) {
  const bad = {
    ok: false,
    problem:
      'could not read `supabase status` of the local stack (an API URL on 127.0.0.1, the publishable key and the database URL)',
  };
  if (raw === null || typeof raw !== 'object') return bad;
  const apiUrl = String(raw.API_URL ?? '').replace(/\/+$/, '');
  const publishableKey = String(raw.PUBLISHABLE_KEY ?? '');
  const dbUrl = String(raw.DB_URL ?? '');
  let host = '';
  let dbHost = '';
  try {
    host = new URL(apiUrl).hostname;
    dbHost = new URL(dbUrl).hostname;
  } catch {
    return bad;
  }
  if (host !== '127.0.0.1' || !LOCAL_HOSTS.has(dbHost) || publishableKey === '') return bad;
  return { ok: true, stack: { apiUrl, publishableKey, dbUrl } };
}

/**
 * The environment of the one app-build call (spec §7.1, rev 4f, rev 4i): the recruiter registers the
 * demo outbox route only with VITE_DEMO_OUTBOX=1 and a VITE_TRACE_ENV other than production (set
 * here, so a parent value cannot turn it off); the candidate app reaches the local edge. The
 * recruiter app gets the local stack's API URL (VITE_SUPABASE_URL), its publishable key
 * (VITE_SUPABASE_PUBLISHABLE_KEY) and the local api Worker origin (VITE_API_ORIGIN), so its UI can
 * sign in and call the api locally. The recruiter's headers plugin
 * (packages/config/vite/headers-template.js) accepts those loopback origins only because
 * VITE_TRACE_ENV is exactly `dev`. `stack` is readStack()'s checked result; nothing here is
 * generated, written or printed.
 * @param {{ apiUrl: string, publishableKey: string }} stack
 */
export function buildEnv(stack) {
  return {
    VITE_DEMO_OUTBOX: '1',
    VITE_TRACE_ENV: 'dev',
    VITE_EDGE_ORIGIN: E2E_ENV.E2E_EDGE_URL,
    VITE_SUPABASE_URL: stack.apiUrl,
    VITE_SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
    VITE_API_ORIGIN: E2E_ENV.E2E_API_URL,
  };
}

class StepFailure extends Error {}

/** A file-system error code, safe to print; a message (which can hold a path) is never used. */
const codeOf = (e) =>
  typeof e?.code === 'string' && /^[A-Z0-9_]{2,20}$/.test(e.code) ? e.code : 'error';

/**
 * Security review SEC-E1: the operator scripts prefer TRACE_OPERATOR_DB_URL (the staging operator
 * variable) over the local stack (scripts/ops/lib.mjs resolveDbUrl). A non-local value in the
 * parent environment stops the run before anything touches a database; the message names the
 * variable only, never the value.
 */
export function operatorUrlProblem(...envs) {
  for (const env of envs) {
    const raw = env?.[DB_URL_ENV];
    if (raw === undefined || String(raw).trim() === '') continue;
    let host = '';
    try {
      host = new URL(String(raw).trim()).hostname.toLowerCase();
    } catch {
      // reported below
    }
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) {
      return `${DB_URL_ENV} is set to a database that is not a local one; unset it before running the local stack (it would point the operator scripts away from the local stack)`;
    }
  }
  return null;
}

/**
 * The environment without TRACE_OPERATOR_DB_URL: an operator script then reads the local stack's
 * own database URL from `supabase status` (the same URL readStack checked). Even a loopback value
 * is dropped (it can be a tunnel to another database, B0-SEC2), and the docker-exec fallback of
 * scripts/ops/lib.mjs runSql (no psql installed) works only without it.
 */
export const withoutOperatorUrl = (env) => {
  const copy = { ...env };
  delete copy[DB_URL_ENV];
  return copy;
};

/**
 * Runs an operator script's main() with captured output; returns the one id it prints. A failure
 * names the step, the exit code and the script's first stderr line (fixed messages and a SQLSTATE
 * or HTTP status only, never a value), redacted.
 */
async function operator(deps, step, run, argv, extraEnv = {}) {
  const out = [];
  const err = [];
  const code = await run({
    argv,
    deps: {
      ...deps.opsDeps,
      env: { ...withoutOperatorUrl(deps.opsDeps.env), ...extraEnv },
      stdout: { write: (s) => out.push(String(s)) },
      stderr: { write: (s) => err.push(String(s)) },
    },
  });
  const id = out.join('').trim();
  if (code !== 0 || !isUuid(id)) {
    const why = err.join('').trim().split(/\r?\n/)[0] ?? '';
    throw new StepFailure(`${step} failed (exit ${code}${why ? `; ${redact(why)}` : ''})`);
  }
  return id.toLowerCase();
}

/**
 * Step 2b: the login-role passwords, the keys, the Worker files and the synthetic users and org.
 * Writes only into the state folder (`config`, configPaths()). Returns the extra Playwright env. Every generated
 * value goes into `generated` (when given; `{ name, value }`) as soon as it exists, so the caller can redact it from
 * logs (L1) and look for it in the reports (D1-SEC-3).
 * `workerDbUrl` is the database URL the api and jobs Workers get their logins on (the fault proxy's with
 * --pg-fault-proxy); everything else here uses the stack's own.
 * @returns {Promise<{ ok: true, playwrightEnv: Record<string, string> } | { ok: false, problems: string[] }>}
 */
export async function prepareLocal(
  deps,
  { stack, config, root, generated = [], workerDbUrl = stack.dbUrl },
) {
  try {
    const passwords = Object.fromEntries(
      LOGIN_ROLES.map(({ login }) => [login, deps.randomHex(24)]),
    );
    for (const [login, value] of Object.entries(passwords)) {
      generated.push({ name: `the password of ${login}`, value });
    }
    const roles = deps.runSql({ url: stack.dbUrl, sql: loginRolesSql(passwords), vars: {} });
    if (!roles.ok) {
      throw new StepFailure(
        `setting up the local login roles failed (${roles.sqlstate ? `SQLSTATE ${roles.sqlstate}` : 'no SQLSTATE'})`,
      );
    }
    const keys = await candidateTokenKeys(deps.subtle, kidFor(deps.now()));
    const hmacKey = deps.randomHex(32);
    // L1: one KEK per run for both the api and jobs; it lives only in the two files of the state folder.
    const devKek = deps.randomBase64(DEV_KEK_BYTES);
    generated.push(
      { name: 'MEDIA_LINK_HMAC_KEY', value: hmacKey },
      { name: 'KEY_MANAGER_DEV_KEK', value: devKek },
      { name: 'CANDIDATE_TOKEN_PRIVATE_JWK', value: keys.privateJwk },
      { name: 'CANDIDATE_TOKEN_PRIVATE_JWK', value: JSON.parse(keys.privateJwk).d },
    );
    const secrets = workerSecrets({
      stack: { ...stack, dbUrl: workerDbUrl },
      passwords,
      keys,
      hmacKey,
      devKek,
    });
    const jobsDir = path.join(root, 'workers', 'jobs');
    const jobsConfig = jobsDevConfig(
      deps.readText(path.join(jobsDir, 'wrangler.jsonc')),
      path.join(jobsDir, 'src', 'index.ts'),
    );
    deps.writeSecret(config.apiEnvFile, dotenvText(secrets.api));
    deps.writeSecret(config.edgeEnvFile, dotenvText(secrets.edge));
    deps.writeSecret(config.jobsConfig, jobsConfig);
    // L2, L3: the load-sim provider and the transient-only profile override the config's vars (wrangler 4.149
    // getVarsForDev: a .dev.vars entry replaces the config var of the same name).
    deps.writeSecret(config.jobsDevVars, dotenvText({ ...secrets.jobs, ...JOBS_LOCAL_VARS }));

    // The synthetic users, the org and its members (prior art: scripts/test-auth-local.mjs).
    const password = `E2e${deps.randomHex(12)}9`;
    generated.push({ name: 'E2E_USER_PASSWORD', value: password });
    const { enrolSmokeUser: enrol, createOrg: create, addMember: add } = deps.operators;
    const ids = {};
    for (const u of USERS) {
      ids[u.key] = await operator(
        deps,
        `enrol-smoke-user (${u.email})`,
        enrol,
        ['--env', 'local', '--email', u.email],
        { SMOKE_PASSWORD: password },
      );
    }
    const owner = USERS.find((u) => u.roles === null);
    const orgId = await operator(deps, 'create-org', create, [
      '--name',
      'E2E local',
      '--slug',
      'e2e-local',
      '--kind',
      'customer',
      '--owner-user-id',
      ids[owner.key],
      '--display-name',
      owner.name,
      '--request-id',
      randomUUID(),
      '--grievance-contact',
      'grievance@example.test',
    ]);
    for (const u of USERS.filter((x) => x.roles !== null)) {
      await operator(deps, `add-member (${u.email})`, add, [
        '--org-id',
        orgId,
        '--user-id',
        ids[u.key],
        '--roles',
        u.roles,
        '--display-name',
        u.name,
        '--request-id',
        randomUUID(),
      ]);
    }
    return {
      ok: true,
      playwrightEnv: {
        E2E_SUPABASE_URL: stack.apiUrl,
        E2E_SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
        E2E_DB_CONTAINER: LOCAL_DB_CONTAINER,
        E2E_ORG_ID: orgId,
        E2E_USER_PASSWORD: password,
        ...Object.fromEntries(USERS.map((u) => [`E2E_${u.key}_EMAIL`, u.email])),
      },
    };
  } catch (e) {
    // The helpers' own messages name a step or a variable, never a value; anything else is redacted.
    return { ok: false, problems: [redact(String(e?.message ?? e))] };
  }
}

/** Every dependency, with the real ones as defaults (tests inject all of them). */
export function defaultDeps(overrides) {
  return {
    ...stackDefaults({}),
    start: startProcess,
    runInherit,
    fetch: globalThis.fetch,
    makeStateDir: () => mkdtempSync(path.join(tmpdir(), 'trace-e2e-')),
    removeDir: (dir) => rmSync(dir, { recursive: true, force: true }),
    writeFile: (file, text) => {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    },
    env: process.env,
    stackEnv: () => localStackEnv(realDeps()),
    // The URL is always the checked local one; without TRACE_OPERATOR_DB_URL the docker-exec
    // fallback (no psql installed) is allowed too (SEC-E1).
    runSql: (args) => runSql(args, { ...realDeps(), env: withoutOperatorUrl(process.env) }),
    operators: { enrolSmokeUser, createOrg, addMember },
    opsDeps: realDeps(),
    subtle: globalThis.crypto.subtle,
    randomHex: (bytes) => randomBytes(bytes).toString('hex'),
    randomBase64: (bytes) => randomBytes(bytes).toString('base64'),
    readText: (file) => readFileSync(file, 'utf8'),
    readMeasurement,
    startPgFaultProxy,
    publishReports,
    // Owner-only on POSIX; never overwrites (the state folder is new for every run).
    writeSecret: (file, text) => {
      mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
    },
    ...overrides,
  };
}

/** CLI body; resolves to the exit code. */
export async function main(options) {
  const deps = { ...defaultDeps(options), tool: TOOL };
  const { argv = [], root, run, now, sleep, log, error, start, fetch, env } = deps;
  const FLAGS = ['--ci', '--stop', '--test-scheduled', '--pg-fault-proxy'];
  // The bulk run and the chaos run are two different runs (L5, A-25), never one.
  const both = argv.includes('--test-scheduled') && argv.includes('--pg-fault-proxy');
  const attempt = localTry(argv);
  const phone = argv.length === 1 && argv[0] === '--phone';
  if (both || attempt === null || !(phone || attempt.rest.every((a) => FLAGS.includes(a)))) {
    error(USAGE);
    return 2;
  }
  // SEC-E1: nothing runs (no Docker check, no role SQL, no operator) with a non-local operator URL.
  const urlProblem = operatorUrlProblem(env, deps.opsDeps?.env);
  if (urlProblem !== null) {
    error(`${TOOL}: ${urlProblem}`);
    error(`${TOOL}: FAILED`);
    return 1;
  }
  const ci = argv.includes('--ci');
  const testScheduled = argv.includes('--test-scheduled');
  const pgFaultProxy = argv.includes('--pg-fault-proxy');
  const limitMs = testScheduled
    ? BULK_LIMIT_MS
    : pgFaultProxy
      ? CHAOS_LIMIT_MS
      : phone
        ? PHONE_LIMIT_MS
        : LIMIT_MS;
  const t0 = now();
  const phases = {};
  let playwright = null;
  // Security review 2026-10-17 L2: the lock's signal handler exits at once, so the finally below
  // never runs on Ctrl+C, and on POSIX the detached process groups would survive. This handler is
  // registered first, so it runs first: it kills every process tree, removes the state folder and
  // (security review SEC-E2) drops the login roles once they were set, best effort and synchronous.
  const live = { handles: [], proxy: null, stateDir: null, rolesDbUrl: null };
  /**
   * L1: every secret value of this run (`{ name, value }`), redacted by value from each printed tail and process log, and
   * looked for in the reports that leave CI.
   */
  const generated = [];
  // D1-SEC-3 (d): the job uploads CHECKED_DIR only, so nothing of an earlier run may lie there.
  const checkedDir = path.join(root, ...CHECKED_DIR.split('/'));
  if (ci) rmSync(checkedDir, { recursive: true, force: true });
  const onSignal = () => {
    for (const h of live.handles) h.killNow();
    live.proxy?.killNow();
    if (live.stateDir !== null) deps.removeDir(live.stateDir);
    if (live.rolesDbUrl !== null) {
      try {
        deps.runSql({ url: live.rolesDbUrl, sql: dropLoginRolesSql(), vars: {} });
      } catch {
        // best effort: the next run recreates the roles
      }
    }
  };
  const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'];
  for (const s of SIGNALS) deps.proc.on(s, onSignal);

  const result = await withLocalStack(deps, { stop: argv.includes('--stop') }, async () => {
    phases.supabase_ms = now() - t0;
    const stackEnv = deps.stackEnv();
    const read = readStack(stackEnv);
    if (!read.ok) return [read.problem];
    generated.push(...stackSecrets(stackEnv));
    const { stack } = read;
    log(`${TOOL}: building the candidate and recruiter apps (demo outbox on, local edge origin)`);
    const tb = now();
    const built = await run('pnpm', BUILD_ARGS, { cwd: root, env: buildEnv(stack) });
    phases.build_ms = now() - tb;
    if (built.error || built.status !== 0) {
      return [
        `the app build exited ${built.status}; last output, redacted:`,
        ...tail(`${built.stdout}\n${built.stderr}`),
      ];
    }

    const stateDir = deps.makeStateDir();
    live.stateDir = stateDir;
    const handles = live.handles;
    const problems = [];
    const config = configPaths(stateDir);
    let rolesTouched = false;
    try {
      const specs = stackProcesses(toPosix(stateDir), config, { testScheduled });
      // An earlier, interrupted run may still hold a port: then the new process (strictPort)
      // would fail while the old one answers, and the run would test a stale build (L2).
      for (const spec of specs) {
        if (await answers(fetch, spec.ready)) {
          problems.push(
            `${spec.ready} already answers before ${spec.name} started (an earlier stack may still be running; stop it first)`,
          );
        }
      }
      if (problems.length > 0) return problems;

      // M3a A-25: the Workers' way to Postgres, before any value names it.
      let workerDbUrl = stack.dbUrl;
      if (pgFaultProxy) {
        log(`${TOOL}: starting the Postgres fault proxy (api and jobs Workers only)`);
        try {
          const db = new URL(stack.dbUrl);
          live.proxy = await deps.startPgFaultProxy({
            targetHost: db.hostname,
            targetPort: Number(db.port || '5432'),
          });
        } catch (e) {
          return [`could not start the Postgres fault proxy (${codeOf(e)})`];
        }
        workerDbUrl = proxiedDbUrl(stack.dbUrl, live.proxy);
      }

      log(`${TOOL}: setting up the local logins, keys, users and org`);
      const tl = now();
      rolesTouched = true;
      live.rolesDbUrl = stack.dbUrl;
      const local = await prepareLocal(deps, { stack, config, root, generated, workerDbUrl });
      phases.setup_ms = now() - tl;
      if (!local.ok) return local.problems;

      const ts = now();
      // The api first and alone: two wrangler sessions opening the one --persist-to folder at the
      // same moment can fail with SQLITE_BUSY (dispatch run 40328678565, attempt 1).
      const [first, ...rest] = specs;
      log(`${TOOL}: starting ${first.name}`);
      handles.push(start(first, root));
      const waits = [await waitReady(handles[0], first.ready, { fetch, now, sleep })];
      if (waits[0] === '') {
        for (const spec of rest) {
          log(`${TOOL}: starting ${spec.name}`);
          handles.push(start(spec, root));
        }
        waits.push(
          ...(await Promise.all(
            rest.map((spec, i) => waitReady(handles[i + 1], spec.ready, { fetch, now, sleep })),
          )),
        );
      }
      specs.slice(0, handles.length).forEach((spec, i) => {
        const out = handles[i].output();
        const missing = spec.names.filter((n) => !out.includes(n));
        if (waits[i] !== '') problems.push(waits[i], ...tail(out, generated));
        else if (missing.length > 0) {
          problems.push(
            `${spec.name} did not report starting ${missing.join(', ')}`,
            ...tail(out, generated),
          );
        }
      });
      phases.stack_ms = now() - ts;
      if (problems.length > 0) return problems;

      const run_ = phone
        ? { args: ['test', '--project', 'phone'], env: { E2E_PHONE: '1' } }
        : playwrightRun(testScheduled, live.proxy?.controlUrl ?? null, attempt);
      const only = attempt.partial
        ? run_.args.slice(1).join(' ')
        : testScheduled
          ? BULK_SPEC
          : pgFaultProxy
            ? `project ${CHAOS_PROJECT}`
            : phone
              ? 'the phone run'
              : null;
      log(`${TOOL}: the stack is up; running Playwright${only === null ? '' : ` (${only} only)`}`);
      const tp = now();
      playwright = await deps.runInherit(
        process.execPath,
        [path.join(root, PLAYWRIGHT_CLI), ...run_.args],
        {
          cwd: path.join(root, 'e2e'),
          // The objects' files only: a spec reads what no other place holds (e2e/support/session-object.ts).
          env: {
            ...E2E_ENV,
            ...local.playwrightEnv,
            E2E_OBJECTS_DIR: path.join(stateDir, 'v3', 'do'),
            ...CHAOS_ENV_OFF,
            ...run_.env,
          },
        },
      );
      phases.playwright_ms = now() - tp;
      if (playwright !== 0) problems.push(`Playwright exited ${playwright}`);
      // Read now: the clean-up below stops the proxy.
      // Only the Postgres spec cuts it; a local try of another spec leaves it alone.
      const cuts = attempt.specs.length === 0 || attempt.specs.includes(CHAOS_PG_SPEC);
      const uncut = live.proxy === null || !cuts ? null : faultProxyProblem(live.proxy.state());
      if (uncut !== null) problems.push(uncut);
      // SPEC-H-4: the e2e-m2-bulk job passes only on a finished AT-M2-01 record written by this run; A-25: the
      // e2e-m3a-chaos job only on both exit-gate specs.
      const chaosReport = attempt.partial ? CHAOS_TRY_REPORT : CHAOS_REPORT;
      const record = testScheduled ? BULK_MEASUREMENT : pgFaultProxy ? chaosReport : null;
      if (record !== null) {
        const problemOf = testScheduled ? bulkMeasurementProblem : chaosReportProblem;
        try {
          const problem = problemOf(
            deps.readMeasurement(path.join(root, ...record.split('/'))),
            t0,
            attempt.specs,
          );
          if (problem !== null) problems.push(problem);
        } catch (e) {
          problems.push(`could not read ${record} (${codeOf(e)})`);
        }
      }
      return problems;
    } finally {
      await Promise.all(handles.map((h) => h.stop()));
      // After the Workers that use it; its own try, so the state folder below always goes.
      try {
        await live.proxy?.stop();
      } catch (e) {
        deps.warn(`${TOOL}: warning: could not stop the Postgres fault proxy (${codeOf(e)})`);
      }
      live.proxy = null;
      // Security review SEC-E3: the state folder (with the generated env files) goes first, in its
      // own try, so nothing after it can leave those files behind. The warning has no path.
      try {
        deps.removeDir(stateDir);
      } catch (e) {
        deps.warn(
          `${TOOL}: warning: could not remove the temporary state folder (${codeOf(e)}); delete the trace-e2e-* folder in the OS temp directory by hand`,
        );
      }
      live.stateDir = null;
      // The Workers are stopped, so nothing uses the logins any more; a later run recreates them.
      if (rolesTouched) {
        let dropped;
        try {
          dropped = deps.runSql({ url: stack.dbUrl, sql: dropLoginRolesSql(), vars: {} });
        } catch {
          dropped = { ok: false, sqlstate: null };
        }
        if (!dropped.ok) {
          const why = dropped.sqlstate ? `SQLSTATE ${dropped.sqlstate}` : 'no SQLSTATE';
          deps.warn(
            `${TOOL}: warning: could not drop the local login roles (${why}); the next run recreates them`,
          );
        }
        live.rolesDbUrl = null;
      }
      for (const h of handles) {
        const file = path.join(root, ...LOG_DIR.split('/'), `${h.name.replace(/\W/g, '-')}.log`);
        try {
          deps.writeFile(file, scrub(h.output(), generated));
        } catch (e) {
          deps.warn(`${TOOL}: warning: could not write the ${h.name} process log (${codeOf(e)})`);
        }
      }
    }
  });
  for (const s of SIGNALS) deps.proc.off(s, onSignal);

  const totalMs = now() - t0;
  const problems = [...result.problems];
  if (!result.docker)
    problems.unshift(
      'Docker is not running: the local E2E stack cannot start. Start Docker Desktop.',
    );
  if (totalMs > limitMs) {
    const job = testScheduled ? 'e2e-m2-bulk' : pgFaultProxy ? 'e2e-m3a-chaos' : 'DC-D9';
    problems.push(
      `the run took ${Math.round(totalMs / 1000)} s, over the ${limitMs / 60000}-minute CI job limit (${job})`,
    );
  }
  /** Copies what is clean to the folder the job uploads (with --ci); the rest is a problem of the run. */
  const publish = (from) => {
    if (!ci) return;
    try {
      const { problems: kept, unseen } = deps.publishReports({ root, from, secrets: generated });
      problems.push(...kept);
      if (unseen > 0) {
        const what = unseen === 1 ? 'video or picture is' : 'videos and pictures are';
        const show = unseen === 1 ? 'it shows' : 'they show';
        log(`${TOOL}: ${unseen} ${what} in the upload; what ${show} was not checked`);
      }
    } catch (e) {
      problems.push(`could not check the reports (${codeOf(e)}): nothing is uploaded`);
      rmSync(checkedDir, { recursive: true, force: true });
    }
  };
  // Also after a failed Playwright, and after the Workers stopped: their logs are part of the reports. Only what the check
  // itself puts there may lie in the folder.
  if (ci) rmSync(checkedDir, { recursive: true, force: true });
  publish(REPORT_DIRS);
  const manifest = {
    check: 'DC-D9',
    ci,
    test_scheduled: testScheduled,
    ...(pgFaultProxy ? { pg_fault_proxy: true } : {}),
    ...(phone ? { phone: true } : {}),
    sha: env.GITHUB_SHA ?? null,
    platform: process.platform,
    node: process.version,
    phases,
    total_ms: totalMs,
    limit_ms: limitMs,
    within_limit: totalMs <= limitMs,
    playwright_exit: playwright,
    ...(attempt.partial
      ? { partial: { specs: attempt.specs, outage_minutes: attempt.outageMinutes } }
      : {}),
    result: problems.length > 0 ? 'fail' : attempt.partial || phone ? 'partial-pass' : 'pass',
  };
  deps.writeFile(path.join(root, ...MANIFEST.split('/')), `${JSON.stringify(manifest, null, 2)}\n`);
  publish([MANIFEST]);
  log(`${TOOL}: ${JSON.stringify(manifest)}`);
  if (problems.length > 0) {
    for (const p of problems) error(p.startsWith('  | ') ? p : `${TOOL}: ${p}`);
    error(`${TOOL}: FAILED`);
    return 1;
  }
  const what = attempt.partial || phone ? 'OK (a local try: it proves no gate)' : 'OK';
  log(`${TOOL}: ${what} in ${Math.round(totalMs / 1000)} s`);
  return 0;
}

if (isEntryPoint(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  main({ argv: process.argv.slice(2), root }).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(`${TOOL}: ${redact(String(e?.message ?? e))}`);
      process.exitCode = 1;
    },
  );
}

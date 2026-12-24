// e2e/playwright.config.ts (specs/d1-demo-slice.md §7.2, §7.3; review D1-SEC-3 (b), SEC-W5-1): a staging run keeps no
// trace, turns off Playwright's copy-prompt snapshot (which would write input values into error-context.md) and runs
// the slice spec only. Fakes only: the config is re-evaluated under an in-memory environment; no browser starts.
// M3a A-25: the long m3a-chaos-*.spec.ts files run only in their own project (E2E_M3A_CHAOS=1, which
// scripts/e2e-local.mjs --pg-fault-proxy sets), so they never enter the 25-minute e2e-local run.
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAOS_PROJECT, CHAOS_REPORT, CHAOS_TRY_REPORT } from '../e2e-local.mjs';
import { playwrightProject } from './fixtures/playwright-run.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const KEYS = [
  'E2E_STAGING',
  'E2E_LOCAL',
  'E2E_RECORD',
  'E2E_TRACE',
  'E2E_M3A_CHAOS',
  'E2E_M3A_CHAOS_TRY',
  'E2E_PHONE',
  'PLAYWRIGHT_NO_COPY_PROMPT',
];
const CHAOS_SPECS = ['m3a-chaos-network.spec.ts', 'm3a-chaos-postgres.spec.ts'];
const OTHER_SPECS = [
  'candidate-ui.spec.ts',
  'd1-slice.spec.ts',
  'm2-bulk-2000.spec.ts',
  'not-m3a-chaos-like.ts',
];
/** The M3a specs that are not chaos: the local-m3a project. */
const M3A_SPECS = ['m3a-second-device.spec.ts', 'm3a-power-cut.spec.ts', 'm3b-axe.spec.ts'];

describe('e2e/playwright.config.ts', () => {
  let saved;
  beforeEach(() => {
    saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
    for (const key of KEYS) delete process.env[key];
    vi.resetModules();
  });
  afterEach(() => {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    vi.resetModules();
  });

  /** Re-evaluates the config module under the current environment. */
  const load = async () => (await import('../../e2e/playwright.config.ts')).default;

  it('staging: one project, no trace, the slice spec only, copy prompt off', async () => {
    process.env['E2E_STAGING'] = '1';
    process.env['E2E_TRACE'] = '1'; // a staging run ignores it
    const config = await load();
    expect(process.env['PLAYWRIGHT_NO_COPY_PROMPT']).toBe('1');
    expect(config.projects).toHaveLength(1);
    const [project] = config.projects;
    expect(project.name).toBe('staging');
    expect(project.use.trace).toBe('off');
    expect(project.testMatch).toBeInstanceOf(RegExp);
    expect(project.testMatch.test('/repo/e2e/tests/d1-slice.spec.ts')).toBe(true);
    for (const other of [
      'candidate-ui.spec.ts',
      'candidate-store.spec.ts',
      'dc-d6.spec.ts',
      'smoke.spec.ts',
      'stack.spec.ts',
    ]) {
      expect(project.testMatch.test(`/repo/e2e/tests/${other}`), other).toBe(false);
    }
  });

  it('local: the local project, then local-m3a, and the copy prompt switch is left alone', async () => {
    process.env['E2E_LOCAL'] = '1';
    const config = await load();
    expect(config.projects.map((p) => p.name)).toEqual(['local', 'local-m3a']);
    // The older specs run one at a time and alone; then the M3a and M3b files, up to five at once.
    expect(config.fullyParallel).toBe(false);
    expect(config.projects.map((p) => [p.workers, p.dependencies])).toEqual([
      [1, undefined],
      [5, ['local']],
    ]);
    expect(config.workers).toBe(5);
    expect(config.projects[1].use.trace).toBe('off');
    expect(config.projects[0].use.trace).toBe('off');
    expect(process.env['PLAYWRIGHT_NO_COPY_PROMPT']).toBeUndefined();
  });

  // M3b DC-M3b-2: the fake microphone plays a file with loud and quiet parts, so a recording has the size of speech.
  it('local-m3a: a fake camera, and a fake microphone that plays a real WAV file', async () => {
    process.env['E2E_LOCAL'] = '1';
    const { args } = (await load()).projects[1].use.launchOptions;
    expect(args).toEqual([
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      expect.stringMatching(/^--use-file-for-fake-audio-capture=.+\.wav$/),
    ]);
    const wav = readFileSync(args[2].slice(args[2].indexOf('=') + 1));
    expect(wav.toString('latin1', 0, 4) + wav.toString('latin1', 8, 12)).toBe('RIFFWAVE');
    // 16-bit mono at 48 kHz, at least 20 s before it repeats.
    expect([wav.readUInt16LE(22), wav.readUInt32LE(24), wav.readUInt16LE(34)]).toEqual([
      1, 48_000, 16,
    ]);
    expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
    expect(wav.length).toBeGreaterThan(20 * 96_000);
  });

  // e2e-staging run 39762460219: a candidate request from the US runner to the Mumbai database takes 5-9 s, so the
  // default 5 s assertion timeout failed steps 5-6 with no server fault. Only the staging project waits longer.
  it('staging: assertions wait at least 30 s (the candidate app request timeout)', async () => {
    process.env['E2E_STAGING'] = '1';
    const config = await load();
    expect(config.projects[0].expect?.timeout).toBeGreaterThanOrEqual(30_000);
    expect(config.expect?.timeout).toBeUndefined();
  });

  it('local: the assertion timeout stays at the Playwright default', async () => {
    process.env['E2E_LOCAL'] = '1';
    const config = await load();
    expect(config.projects[0].expect?.timeout).toBeUndefined();
    expect(config.expect?.timeout).toBeUndefined();
  });

  it('unset: the local projects (the default for a developer run)', async () => {
    const config = await load();
    expect(config.projects.map((p) => p.name)).toEqual(['local', 'local-m3a']);
  });

  it.each([undefined, '1'])('local (E2E_LOCAL %s): never runs a chaos spec', async (flag) => {
    if (flag !== undefined) process.env['E2E_LOCAL'] = flag;
    const [project, m3a] = (await load()).projects;
    expect(project.testMatch).toBeUndefined();
    const ignored = (file) => project.testIgnore.some((re) => re.test(file));
    expect(m3a.testIgnore).toBeUndefined();
    // Every spec is in exactly one of the two projects, and a chaos spec in neither.
    for (const dir of ['/repo/e2e/tests', 'C:\\repo\\e2e\\tests']) {
      const at = (spec) => `${dir}${dir.startsWith('/') ? '/' : '\\'}${spec}`;
      const where = (spec) => [!ignored(at(spec)), m3a.testMatch.test(at(spec))];
      for (const spec of CHAOS_SPECS) expect(where(spec), spec).toEqual([false, false]);
      for (const spec of OTHER_SPECS) expect(where(spec), spec).toEqual([true, false]);
      for (const spec of M3A_SPECS) expect(where(spec), spec).toEqual([false, true]);
    }
    // A folder of that name (a worktree) hides nothing.
    expect(ignored('/repo/m3a-chaos-x.spec.ts/e2e/tests/smoke.spec.ts')).toBe(false);
    expect(ignored('/repo/m3a-x.spec.ts/e2e/tests/smoke.spec.ts')).toBe(false);
  });

  it('chaos: one project with the chaos specs only, and the JSON report e2e-local.mjs reads', async () => {
    process.env['E2E_LOCAL'] = '1';
    process.env['E2E_M3A_CHAOS'] = '1';
    const config = await load();
    expect(config.projects.map((p) => p.name)).toEqual([CHAOS_PROJECT]);
    const [project] = config.projects;
    expect(project.testIgnore).toBeUndefined();
    expect(project.use.trace).toBe('off');
    for (const spec of CHAOS_SPECS)
      expect(project.testMatch.test(`/repo/e2e/tests/${spec}`), spec).toBe(true);
    for (const spec of [...OTHER_SPECS, ...M3A_SPECS])
      expect(project.testMatch.test(`/repo/e2e/tests/${spec}`), spec).toBe(false);
    expect(config.workers).toBe(1);
    const json = config.reporter.find(([name]) => name === 'json');
    expect(path.resolve(REPO, 'e2e', json[1].outputFile)).toBe(path.resolve(REPO, CHAOS_REPORT));
    // A local try (a shortened outage, or one spec) writes another file.
    process.env['E2E_M3A_CHAOS_TRY'] = '1';
    vi.resetModules();
    const tried = (await load()).reporter.find(([name]) => name === 'json');
    expect(path.resolve(REPO, 'e2e', tried[1].outputFile)).toBe(
      path.resolve(REPO, CHAOS_TRY_REPORT),
    );
  });

  // M3b DC-M3b-3: the run a person follows on a phone lies outside `tests`, so no other run ever picks it up.
  it('phone: one project with a folder of its own, no browser video and no trace', async () => {
    process.env['E2E_LOCAL'] = '1';
    process.env['E2E_PHONE'] = '1';
    const config = await load();
    expect(config.testDir).toBe('./tests');
    expect(config.projects.map((p) => [p.name, p.testDir])).toEqual([['phone', './phone']]);
    expect(config.projects[0].use).toMatchObject({ trace: 'off', video: 'off' });
    expect(config.workers).toBe(1);
    delete process.env['E2E_LOCAL'];
    vi.resetModules();
    await expect(load()).rejects.toThrow('E2E_PHONE=1 needs E2E_LOCAL=1');
  });

  it('every other run writes no JSON report', async () => {
    const config = await load();
    expect(config.reporter.map(([name]) => name)).toEqual(['list', 'html']);
  });

  it('refuses the chaos project outside the local stack', async () => {
    process.env['E2E_M3A_CHAOS'] = '1';
    await expect(load()).rejects.toThrow('E2E_M3A_CHAOS=1 needs E2E_LOCAL=1');
    process.env['E2E_STAGING'] = '1';
    vi.resetModules();
    await expect(load()).rejects.toThrow('E2E_M3A_CHAOS=1 needs E2E_LOCAL=1');
  });

  it('refuses staging and local together', async () => {
    process.env['E2E_STAGING'] = '1';
    process.env['E2E_LOCAL'] = '1';
    await expect(load()).rejects.toThrow('not both');
  });
});

// D1-SEC-3 (c): PLAYWRIGHT_NO_COPY_PROMPT is an internal of Playwright that no documentation promises. The installed
// Playwright itself runs here, without a browser: a spec that fails while a page is open (a stand-in, whose accessibility
// snapshot holds a filled value), as a failing sign-in would. An upgrade that drops the switch fails the second case, one
// that takes the snapshot another way fails the first.
describe('the installed Playwright and PLAYWRIGHT_NO_COPY_PROMPT', () => {
  const FILLED = randomBytes(16).toString('hex');
  let project;
  beforeAll(() => {
    // As e2e/playwright.config.ts does it: set in the config, before a worker starts.
    const config = (line) =>
      `${line}\nexport default { testDir: '.', outputDir: './results', reporter: 'null' };`;
    const spec = `import { test } from '@playwright/test';
      const call = (run) => run();
      const page = { _wrapApiCall: call, ariaSnapshot: async () => '- textbox: ' + process.env.FILLED };
      const context = {
        _wrapApiCall: call, tracing: {}, pages: () => [page],
        request: { _wrapApiCall: call, tracing: {} },
      };
      test('fails', async ({ playwright }) => {
        playwright._allContexts = () => [context];
        throw new Error('on purpose');
      });`;
    project = playwrightProject({
      'off/playwright.config.mjs': config("process.env['PLAYWRIGHT_NO_COPY_PROMPT'] = '1';"),
      'off/a.spec.mjs': spec,
      'on/playwright.config.mjs': config(''),
      'on/a.spec.mjs': spec,
    });
  });
  afterAll(() => project.remove());

  /** Everything the failed run of this folder wrote. */
  const written = (folder) => {
    const env = { FILLED, PLAYWRIGHT_NO_COPY_PROMPT: '' };
    expect(project.run(['--config', `${folder}/playwright.config.mjs`], env)).toBe(1);
    const results = path.join(project.dir, folder, 'results');
    return readdirSync(results, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => readFileSync(path.join(e.parentPath, e.name), 'utf8'))
      .join('\n');
  };

  it('without it, a failed test writes the snapshot of the page into its results', () => {
    const text = written('on');
    expect(text).toContain('# Page snapshot');
    expect(text).toContain(FILLED);
  }, 60_000);

  it('with it, the results tell the failure and hold no snapshot', () => {
    const text = written('off');
    expect(text).toContain('on purpose');
    expect(text).not.toContain(FILLED);
    expect(text).not.toContain('# Page snapshot');
  }, 60_000);
});

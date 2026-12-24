// Test helper: runs the installed Playwright in a process of its own over a few specs written for the test. No browser is
// started. Not a test file itself.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFiles } from './checks/temp-repo.mjs';

const E2E = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'e2e');

/**
 * A folder with `files` (a playwright.config.mjs and its specs) inside e2e/test-results, which git ignores: only below e2e
 * does a spec find @playwright/test.
 */
export function playwrightProject(files) {
  const results = path.join(E2E, 'test-results');
  mkdirSync(results, { recursive: true });
  const dir = mkdtempSync(path.join(results, 'fixture-'));
  writeFiles(dir, files);
  return {
    dir,
    remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }),
    /** `playwright test <args>` with these variables added; the exit code. */
    run: (args, extra = {}) => {
      const env = { ...process.env, ...extra };
      // The caller runs inside a test runner of its own.
      for (const key of Object.keys(env)) if (/^(?:VITEST|NODE_OPTIONS)/.test(key)) delete env[key];
      const cli = path.join(E2E, 'node_modules', '@playwright', 'test', 'cli.js');
      return spawnSync(process.execPath, [cli, 'test', ...args], { cwd: dir, env }).status;
    },
  };
}

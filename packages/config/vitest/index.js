// Shared Vitest settings (spec §4). Workspaces spread these into their own vitest.config.ts.
/** @type {import('vitest/config').ViteUserConfig['test']} */
export const baseTest = {
  include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx,mjs}'],
  exclude: ['**/node_modules/**', '**/dist/**', '.claude/worktrees/**'],
  passWithNoTests: false,
  // A limit for a test that hangs, not a measure of speed. A CI runner tests several packages at once and is 5 to 15
  // times slower than a free machine: property tests and tests that walk a fake clock through half an hour met the
  // default 5 s there three times on 2026-12-22 (CI runs 51072890743 and 51087465558). A test that is about time
  // measures it itself.
  testTimeout: 30_000,
};

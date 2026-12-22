import { baseTest } from '@trace/config/vitest';
import { defineConfig } from 'vitest/config';

// Some tests here walk a fake clock through half an hour of outage, step by step. That is under half a second on a free
// machine and came to 4.7 s on a CI runner that tests several packages at once: over the default limit of 5 s, one of
// them once took the rest of its file down with it (CI run 51072890743). The limit is about the machine, not the app.
export default defineConfig({
  test: { ...baseTest, environment: 'node', testTimeout: 30_000 },
});

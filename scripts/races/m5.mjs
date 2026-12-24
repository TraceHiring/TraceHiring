// The database races of M5, run by scripts/test-concurrency-local.mjs after those of M3b (specs/m4-capture-integrity.md §12.2). Owned by
// M5. The helpers are handed in, so nothing here imports that script. A scenario is { name, run, ok }: `run` resolves with null
// or the step that failed, in constant words; `ok` says what was proved. Never SQL text, server output or an id.
/** @param {typeof import('../test-concurrency-local.mjs').RACE_HELPERS} _helpers */
export const scenarios = (_helpers) => [];

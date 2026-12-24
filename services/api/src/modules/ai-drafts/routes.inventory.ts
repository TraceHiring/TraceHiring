// The routes of this module, parameters written `:p` (AT-D13; route-inventory.test.ts joins the lists and compares them with the app).
// Owned by M5 (specs/m4-capture-integrity.md §12.3).
export const ROUTES: readonly string[] = [
  'POST /v1/orgs/:p/bank/ai-drafts',
  'GET /v1/orgs/:p/bank/ai-drafts/:p',
];

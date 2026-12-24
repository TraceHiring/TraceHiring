// The routes of this module, parameters written `:p` (AT-D13; route-inventory.test.ts joins the lists and compares them with the app).
// Owned by M5 (specs/m4-capture-integrity.md §12.3).
export const ROUTES: readonly string[] = [
  'GET /v1/orgs/:p/tests',
  'POST /v1/orgs/:p/tests',
  'GET /v1/orgs/:p/tests/:p',
  'PUT /v1/orgs/:p/tests/:p',
  'POST /v1/orgs/:p/tests/:p/publish',
  'PUT /v1/orgs/:p/tests/:p/draft',
  'POST /v1/orgs/:p/tests/:p/versions',
];

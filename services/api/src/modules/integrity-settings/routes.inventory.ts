// The routes of this module, parameters written `:p` (AT-D13; route-inventory.test.ts joins the lists and compares them with the app).
// Owned by M4 (specs/m4-capture-integrity.md §12.3).
export const ROUTES: readonly string[] = [
  'GET /v1/orgs/:p/tests/:p/integrity',
  'PUT /v1/orgs/:p/tests/:p/integrity',
  'GET /v1/orgs/:p/settings/integrity-locks',
  'POST /v1/orgs/:p/settings/integrity-locks',
  'DELETE /v1/orgs/:p/settings/integrity-locks/:p',
];

// The routes of this module, parameters written `:p` (AT-D13; route-inventory.test.ts joins the lists and compares them with the app).
// Owned by M4 (specs/m4-capture-integrity.md §12.3).
export const ROUTES: readonly string[] = [
  'POST /v1/orgs/:p/reports/:p/start-photo-link',
  'ALL /media/:p',
];

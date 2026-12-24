// The routes of this module, parameters written `:p` (AT-D13; route-inventory.test.ts joins the lists and compares them with the app).
// Owned by M5 (specs/m4-capture-integrity.md §12.3).
export const ROUTES: readonly string[] = [
  'GET /v1/orgs/:p/bank/items',
  'POST /v1/orgs/:p/bank/items',
  'GET /v1/orgs/:p/bank/items/:p',
  'PUT /v1/orgs/:p/bank/items/:p',
  'POST /v1/orgs/:p/bank/items/:p/versions',
  'POST /v1/orgs/:p/bank/item-versions/:p/submit',
  'POST /v1/orgs/:p/bank/item-versions/:p/review',
  'POST /v1/orgs/:p/bank/item-versions/:p/retire',
  'POST /v1/orgs/:p/bank/item-versions/:p/key-review',
  'GET /v1/orgs/:p/bank/stats',
];

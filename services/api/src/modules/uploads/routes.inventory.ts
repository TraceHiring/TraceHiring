// The routes of this module, parameters written `:p` (AT-D13; route-inventory.test.ts joins the lists and compares them with the app).
export const ROUTES: readonly string[] = [
  'POST /v1/orgs/:p/drives/:p/uploads',
  'POST /v1/orgs/:p/drives/:p/uploads/:p/rows',
  'POST /v1/orgs/:p/drives/:p/uploads/:p/complete',
  'POST /v1/orgs/:p/drives/:p/uploads/:p/cancel',
];

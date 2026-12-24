// The routes of this module, parameters written `:p` (AT-D13; route-inventory.test.ts joins the lists and compares them with the app).
export const ROUTES: readonly string[] = [
  'GET /v1/orgs/:p/tests/:p/invitations',
  'POST /v1/orgs/:p/tests/:p/invitations',
  'POST /v1/orgs/:p/tests/:p/invitations/:p/revoke',
];

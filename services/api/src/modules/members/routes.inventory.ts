// The routes of this module, parameters written `:p` (AT-D13; route-inventory.test.ts joins the lists and compares them with the app).
export const ROUTES: readonly string[] = [
  'POST /v1/orgs/:p/members/invites',
  'GET /v1/orgs/:p/members/invites',
  'DELETE /v1/orgs/:p/members/invites/:p',
];

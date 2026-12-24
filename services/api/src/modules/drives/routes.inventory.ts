// The routes of this module, parameters written `:p` (AT-D13; route-inventory.test.ts joins the lists and compares them with the app).
export const ROUTES: readonly string[] = [
  'GET /v1/orgs/:p/drives',
  'POST /v1/orgs/:p/drives',
  'GET /v1/orgs/:p/drives/:p',
  'POST /v1/orgs/:p/drives/:p/publish',
  'POST /v1/orgs/:p/drives/:p/close',
  'POST /v1/orgs/:p/drives/:p/cancel',
  'GET /v1/orgs/:p/drives/:p/invitations',
  'POST /v1/orgs/:p/drives/:p/invitations/:p/move',
  'POST /v1/orgs/:p/drives/:p/invitations/:p/resend',
  'POST /v1/orgs/:p/drives/:p/invitations/:p/revoke',
  'POST /v1/orgs/:p/drives/:p/revoke-not-started',
];

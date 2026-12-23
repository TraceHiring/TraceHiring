// What the candidate notice and the help panel say about the employer, and the extra time that needs no decision
// (specs/m3b-candidate-experience.md B-11, B-25, B-31, §5.2 org_policies). As the caller through PostgREST: staff read,
// owners and admins change; the database counts the versions, keeps their history and audits the change.
//   GET /v1/orgs/:orgId/policies                        → OrgPoliciesRes
//   PUT /v1/orgs/:orgId/policies  OrgPoliciesUpdateReq  → OrgPoliciesRes (409 when `version` is no longer the stored one)
// The addresses are the org's own business contacts, never a candidate's.
import {
  OrgPoliciesRes,
  OrgPoliciesUpdateReq,
  type OrgPoliciesRes as OrgPolicies,
} from '@trace/shared/contracts/m3b';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireStaff } from '../drives/common.js';
import { parseRows } from '../tests/authoring.js';
import { answer, parseBody, readJson } from '../tests/http.js';
import { requireRole } from '../tests/membership.js';
import { eq, handleOrg, orgFail, pathId, type OrgDeps } from '../tests/org-context.js';

export const ORG_POLICIES_PATH = '/v1/orgs/:orgId/policies';

const Row = z.object({
  extra_time_auto_approve_max_pct: z.int(),
  fiduciary_legal_name: z.string(),
  grievance_contact: z.string().nullable(),
  support_email: z.string().nullable(),
  support_whatsapp: z.string().nullable(),
  version: z.int(),
});
const COLUMNS =
  'extra_time_auto_approve_max_pct,fiduciary_legal_name,grievance_contact,support_email,support_whatsapp,version';

const view = (r: z.infer<typeof Row>): OrgPolicies => ({
  extraTimeAutoMaxPct: r.extra_time_auto_approve_max_pct,
  fiduciaryName: r.fiduciary_legal_name,
  grievanceContact: r.grievance_contact,
  supportEmail: r.support_email,
  supportWhatsapp: r.support_whatsapp,
  version: r.version,
});

export const createOrgPoliciesRoutes = (deps: { org: OrgDeps }): Hono<{ Bindings: Env }> => {
  const app = new Hono<{ Bindings: Env }>();

  app.get(ORG_POLICIES_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const { rest, caller } = await deps.org.context(c.req.raw, c.env);
      await requireStaff({ rest, caller }, orgId);
      const [row] = parseRows(
        Row,
        await rest.select('org_policies', { select: COLUMNS, org_id: eq(orgId) }),
      );
      return row === undefined ? orgFail('not_found') : answer(OrgPoliciesRes, view(row));
    }),
  );

  app.put(ORG_POLICIES_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const { rest, caller } = await deps.org.context(c.req.raw, c.env);
      const req = parseBody(OrgPoliciesUpdateReq, await readJson(c.req.raw));
      await requireRole(rest, caller, orgId, ['org_owner', 'admin']);
      const [row] = parseRows(
        Row,
        await rest.update(
          'org_policies',
          { org_id: eq(orgId), version: eq(req.version), select: COLUMNS },
          {
            extra_time_auto_approve_max_pct: req.extraTimeAutoMaxPct,
            fiduciary_legal_name: req.fiduciaryName,
            grievance_contact: req.grievanceContact,
            support_email: req.supportEmail,
            support_whatsapp: req.supportWhatsapp,
          },
        ),
      );
      // Every org has the row (private.seed_org), so nothing updated means that the version has moved on.
      return row === undefined ? orgFail('conflict') : answer(OrgPoliciesRes, view(row));
    }),
  );

  return app;
};

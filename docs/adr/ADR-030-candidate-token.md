# ADR-030: Candidate token (Trace-issued ES256, RLS through a gateway role)

- **Status:** **Accepted (autopilot), 2026-10-14, in part: the token format, signing and edge verification (decisions 1, 2, 6 and 7, as narrowed for D1 below).** **Decisions 3 to 5 (the candidate gateway, `trace_candidate` RLS and the claims GUC): Accepted (autopilot), 2026-12-11, as rewritten by amendment 2 (M3a).** Amendment 2 also answers part of the "Open for the M3a SPEC" list; two items stay open: the connection chain on hosted Supabase (DC-M3a-2) and the route-to-`typ` table. History: Proposed 2026-10-12; amendment 1 2026-10-27 (M2); amendment 2 2026-12-11 (M3a).
- **D1 acceptance (spec `specs/d1-demo-slice.md` D1-3, §4.2, §4.3; evidence DC-D4 in §8):** `services/api` signs with `CANDIDATE_TOKEN_PRIVATE_JWK` (a Worker secret, `kid` form `d1-YYYY-MM`); `workers/edge` verifies with `CANDIDATE_TOKEN_PUBLIC_JWK` (a var; one key, or two during rotation) and holds no secret. Verification order: `alg = ES256` before the signature, known `kid`, signature, the strict claim shape of decision 7, `typ` for the route, `exp - iat` within the `typ` cap, `exp > now`, `iat <= now + 60 s`, then the nonce hash (`InviteOtpDO` for `lobby`, `SessionDO` for `session`). D1 uses `lobby` (30 min cap) and `session` (`durationSeconds + 3600`, cap 10 800 s, **not re-issued**: D1 has no deadline moves, so the "DO asks the issuer" re-issue of decision 6 is deferred to M3a with extra time). `portal` is not minted and is rejected everywhere. **In D1 the candidate never reaches Postgres**: there is no `trace_candidate` connection or policy path; api re-verifies the raw token on every `CandidateRpc` call after `lobbyMint`. DC-D4 (2026-10-14, local) passed: ES256 sign/verify and JWK import in Node 22 and workerd, Node-signed and workerd-verified, raw P1363 signatures, plus HMAC-SHA-256 with a constant-time compare.
- **Source:** `docs/build-notes.md` Q6 and Q7 (both "Can-default", accepted) and risk 5; `specs/m0b-tenancy.md` section 8 and 2.3; refines ADR-017 (candidate auth: invite + OTP, Trace-issued token). Evidence: `docs/spikes/m0b-candidate-token/README.md`.

## Context
ADR-017 fixed the shape: a candidate proves control of an invitation with an OTP and receives a Trace-issued token. It left two questions that build-notes Q6 and Q7 answer by default:

- **Who signs it and how RLS understands it (Q6).** If the token were signed with the Supabase project JWT secret, that secret could also mint `service_role` tokens, so it could not live in a candidate-facing Worker (CLAUDE.md, Tenancy). Candidates also must never call PostgREST: the candidate CSP names no Supabase origin (M0b spec 2.7), and candidate reads and writes go through server code.
- **Lifetime (Q7).** Plan section 12's "test duration + 1 h" is overrun by extra time, a lobby and credited outage minutes, and the status page, report and 72-hour response flow happen days later with no token type.

Build-notes risk 5 records that the token and RLS mechanism was unproven. M0b therefore ships only this decision record and a local spike; nothing in the product consumes a candidate token until M3a.

## Decision
1. **Signing.** Tokens are signed with **ES256** (ECDSA, P-256, SHA-256) by a Trace key held **only by a server worker**. Candidate-facing Workers and Durable Objects never hold the private key. The header carries `kid` so keys can rotate.
2. **Verification at the edge** uses the **public** key (JWK) only. The verifier pins `alg = ES256`, checks the signature before reading any claim, then the claim shape, the token type for the route, `exp`, and `iat` with a small clock-skew allowance. `alg: none`, other algorithms, other keys and unknown claims are rejected.
3. **Candidates never call PostgREST** and never use Supabase Auth (ADR-017). All candidate reads and writes go through a dedicated server worker, the **candidate gateway**.
4. **The gateway connects as a dedicated login role `trace_candidate_gateway`**: `NOINHERIT`, `NOBYPASSRLS`, its **only membership `trace_candidate`**, granted `with inherit false, set true` (Q6; M0b creates `trace_candidate_gateway` as NOLOGIN, the login role with a password is created per environment by an operator runbook when the Worker first connects, M0b spec 2.3). It never uses the `postgres` or `service_role` connection and holds no other credentials.
5. **Per request**, inside one transaction, the gateway runs `SET LOCAL ROLE trace_candidate`, then `set_config('request.jwt.claims', <verified claims JSON>, true)` with the claims as a **bound parameter**, then the statements. Candidate RLS policies are real and pgTAP-testable, in the form `to trace_candidate using (candidate_id = ((select auth.jwt()) ->> 'candidate_id')::uuid)`. Anything that needs a claim inside a function body uses a `SECURITY DEFINER` `private` reader (`cand_*()`, `search_path = ''`), not a direct `auth.jwt()` call by the role (a direct call by `trace_candidate` fails with 42501 because it has no USAGE on schema `auth`; the B3 security review's probe shows `postgres` holds that USAGE without grant option, so no migration can grant it) [B3-P3].
6. **Three token types (Q7)**, carried in the `typ` claim and checked per route:

   | `typ` | Purpose | Lifetime |
   | --- | --- | --- |
   | `lobby` | OTP to lobby | set in the M3a SPEC (not fixed by Q7) |
   | `session` | the test itself | current server deadline + 1 h, re-issued whenever the deadline moves: the session Durable Object **asks the issuer worker** over a service binding, passing only the session id and the new deadline; the issuer derives every claim from its own store and signs. The Durable Object never holds the key and never chooses claims (decision 1) [B3-S1, B3-P1] |
   | `portal` | status page, report, 72-hour response: read own data and respond only | 30 minutes; invite link + OTP |

7. **Claim shape** (contract in `@trace/shared`, written in M3a; shown here as the shape the spike enforces, zod 4):

   ```ts
   const CandidateTokenClaims = z
     .strictObject({
       sub: z.uuid(), // = candidate_id
       candidate_id: z.uuid(),
       invitation_id: z.uuid(),
       org_id: z.uuid(),
       typ: z.enum(['lobby', 'session', 'portal']),
       nonce: z.string().min(16),
       iat: z.number().int(),
       exp: z.number().int(),
     })
     .refine((c) => c.sub === c.candidate_id);
   ```

   Spec section 8 gives `{ sub, candidate_id, invitation_id, org_id, typ, nonce, iat, exp }`. The strict object, `nonce` of at least 16 characters, integer times and `sub === candidate_id` are tightenings the spike applies; M3a may adjust them in its SPEC.

No new vendor or library: Web Crypto (built into Workers and Node), Postgres roles and RLS, and zod (ADR-028).

## Rejected alternatives, and why
- **Sign with the Supabase project JWT secret, and let candidates call PostgREST:** the same secret mints `service_role` tokens; it would have to sit in a candidate-facing Worker (Q6).
- **Supabase Auth for candidates:** limits behind shared networks, per-user billing (ADR-017).
- **Gateway on the `postgres` or `service_role` connection:** both bypass RLS, so candidate isolation would depend on application code alone. Rule: candidate policies must be real policies.
- **One long-lived "test duration + 1 h" token:** overruns with extra time, lobby and credited minutes, and has no answer for the after-test pages (Q7).

## Consequences
- Candidate isolation rests on Postgres RLS evaluated for `trace_candidate`, with claims set only after the edge has verified the signature. Postgres itself does not check the token.
- The claims GUC is not protected from the role that reads it: `trace_candidate` can overwrite `request.jwt.claims` both with `set_config` **and** with a plain `SET LOCAL request.jwt.claims = …` (B3 security review probe), so revoking `set_config` cannot close it. Any SQL that runs as `trace_candidate` with attacker-influenced text could forge another candidate's claims (it would need that candidate's UUID): the gateway's statements, and equally a SECURITY INVOKER function, trigger or view reachable by the role that builds SQL with `execute` [B3-S2]. **M3a acceptance tests:** (a) the gateway's DB layer accepts constant SQL text only (claims and values as bound parameters), enforced by a lint rule and a test; (b) a catalog check that no function, trigger or view reachable by `trace_candidate` uses `execute` or `set_config`, with an explicit allow-list; (c) candidate ids are random v4 UUIDs.
- The policy path needs no extra grant for `trace_candidate` beyond the table `SELECT` on the local stack, but it depends on Supabase's PUBLIC `EXECUTE` on `auth.jwt()`, which a migration cannot grant or revoke. M3a's candidate-role pgTAP tests are the guard.
- Rules 1 to 9 are unaffected. The gateway is read and write on candidate data only; no integrity decision is made here (rule 2), and the candidate projection stays a separate view (rule 5).
- Key custody and rotation are a new operational duty, specified in M3a.

## Evidence
`docs/spikes/m0b-candidate-token/README.md` records the run (2026-10-12, local stack, PostgreSQL 17.11): the ES256 token verifies with the public JWK and tampered, expired, `alg=none`, foreign-key and wrong-type tokens are rejected; under `SET LOCAL ROLE trace_candidate` with the verified claims, one row is allowed and one is denied, no claims give zero rows, and swapped claims follow the claims; the grants discovered; and the eight M0b tables reported as skipped because their migrations did not exist yet. Re-run on 2026-10-13 after the B0 migrations (M0b FIX, review finding M0B-SP-1), with the table probe tightened first so that only a refusal passes: `trace_candidate` is refused (`42501`) on all eight M0b tables; 27 passed, 0 failed, 0 skipped. `supabase/tests/rls_roles.test.sql` pins the same property in CI. Command: `node docs/spikes/m0b-candidate-token/spike.mjs`.

## M3a requirements from the B3 review [B3-S3, B3-S4]
- **`nonce`:** random per issuance, held by the session Durable Object, compared on every request, rotated on re-issue, invalidated on submit.
- **Durable Object id** comes from verified claims only, never from the URL.
- **`kid`:** the verifier looks the key up by `kid`; an unknown `kid` is rejected. Each `typ` has a lifetime cap checked as `exp - iat`.
- **`typ` below the edge:** write-path policies (or the `cand_*()` readers they call) assert `typ`, so a route-table bug cannot let a lobby or portal token reach session writes; every policy names its role (`to …`), because `auth.uid()` returns `sub` = `candidate_id` and a role-less policy would evaluate for candidates; allowed and denied pgTAP cases per `typ`.

## Done in M0b (after stream B0's migrations landed) [B3-P5, B3-P4]
- Done 2026-10-13 (M0b FIX, M0B-SP-1): the spike's M0b-table check was tightened (an empty table no longer passes on `rows=0`; only `42501` passes), then the spike was re-run; the README output block is replaced and the Evidence paragraph above updated, and the eight M0b-table lines read PASS (refused).

## Open for the M3a SPEC (nothing here is decided)
_Kept as written for the record. Amendment 2 (2026-12-11) answers direct RLS evaluation, the private key's custody and
rotation, and the **local** half of the connection chain (DC-M3a-1); amendment 1 answers the lobby lifetime. **Still
open:** the connection chain through Hyperdrive on hosted Supabase (DC-M3a-2, after F-M3a-4), and the exact
route-to-`typ` table, which no amendment gives._

- **Direct RLS evaluation.** Whether Supabase's third-party or asymmetric JWT support makes it possible to evaluate Trace-issued tokens directly, without the gateway and `SET LOCAL ROLE`. To be checked against the Supabase docs current at the M3a SPEC; this ADR does not answer it.
- The real connection chain from a Worker: login role as `session_user`, `SET LOCAL ROLE` and `set_config(..., true)` through any pooler, and hosted Supabase behaviour (the spike used `postgres` as a stand-in on the local stack).
- Where the private key lives and how it rotates (`kid`, overlap window).
- The lobby token's lifetime, and the exact route-to-`typ` table.

## Amendment 1 (M2, Accepted (autopilot), 2026-10-27)
From `specs/m2-scheduling-invites.md` revision 5, R5-21 as narrowed by R5-63 and R5-66 (e, f). It changes caps and the
`portal` type only; the start path stays D1's.
- **`lobby` verifier cap: 5,460 s** in both verifiers (`workers/edge/src/token.ts`, `services/api/src/modules/candidate/token.ts`):
  lobby up to 60 min early + start window up to 30 min + 60 s. The tighter limits are **mint-side** rules in api
  `lobbyMint`: a drive row not yet started gets `exp <= min(iat + 5,460 s, na + 60 s)`, so a candidate who verified in the
  lobby needs no second OTP at the start; D1 rows and resumes keep D1's **1,800 s** (`LOBBY_TTL_SECONDS`). No claim tells
  a verifier the row kind.
- **`portal`: minted and accepted, 1,800 s**, only on `GET /v1/portal/slots` and `POST /v1/portal/reschedule` (R5-24),
  reached by invite link + OTP with purpose `manage` (R5-19). This replaces "not minted and rejected everywhere"; the
  M3a portal routes extend the same list.
- **No `sw` claim and no new claim at all:** `CandidateTokenClaims` is unchanged; the start window travels in the api's
  session grant (`sw { nb, na }`, drive rows, first start) and `SessionDO.start` re-checks it by its own clock.
- **`session` unchanged:** minted at start, `exp = iat + min(duration + 3,600 s, 10,800 s)`; the `kid` overlap on rotation
  stays D1's; the kid pattern `^d1-\d{4}-(0[1-9]|1[0-2])$` stays.

## Amendment 2 (M3a, Accepted (autopilot), 2026-12-11)
From `specs/m3a-session-authority.md` A-9, A-16, A-17, A-19, A-20 and §4.4, as narrowed by §1.7 (SEC2-3, SEC2-4). It
accepts decisions 3 and 5, rewrites decision 4, and settles key custody and the session re-issue.
- **Decision 3 accepted.** Candidates never call PostgREST; the edge reaches Postgres only through `services/api`.
- **Decision 4 rewritten: the gateway is a module of `services/api`** (`modules/candidate-gateway/`, ADR-027), not a Worker
  of its own.
  - `trace_candidate_gateway` stays NOLOGIN and the only member of `trace_candidate` (MT-14 unchanged). A generated login,
    `candidate_gateway_login`, is granted it `with inherit false, set true`. The login comes from the operator scripts,
    never a migration.
  - Its own binding: `API_CANDIDATE_DB` (Hyperdrive, staging; ADR-031 amendment 2) or `API_CANDIDATE_DB_URL` (loopback
    only, local).
  - "Holds no other credentials" becomes a module boundary, because the Worker also holds `trace_api`'s login and the
    signing key: one file of the gateway reads its binding; the gateway imports the token **verifier** but never the
    signer, the api's database module or the private key; no other module imports the gateway's database module. ESLint
    rules and tests enforce it.
- **Decision 5 accepted**, with the statement order fixed: `begin; set local role trace_candidate; select
  set_config('request.jwt.claims', $1, true); <constant statements>; commit`. The claims are a bound parameter and hold
  exactly `sub`, `org_id`, `invitation_id`, `candidate_id` and `typ`, from the gateway's own verification of the raw token.
  - **The four claim readers are SECURITY INVOKER**, not DEFINER as decision 5 said: `cand_org_id()`, `cand_invitation_id()`,
    `cand_candidate_id()` and `cand_typ()` read only the GUC, so they need no privilege. Each returns null for a missing or
    malformed claim, and every policy then refuses. Policies name these readers, not `auth.jwt()`. `private.cand_lobby()`,
    which reads the caller's own invitation across tables the role holds no grant on, is the one DEFINER function **the
    role may EXECUTE**; `private.consent_mints_session()` (a trigger) and `private.consent_grant_exp()` are DEFINER too,
    with no EXECUTE for any app role.
  - The claims-forgery tests of "Consequences" become: a frozen `SQL` record plus a lint rule (constant SQL only), the
    catalog check MT-16, and v4 candidate ids.
  - **DC-M3a-1 result (2026-12-11, local, PostgreSQL 17.11): PASS.** A throwaway login granted only
    `trace_candidate_gateway` (`inherit false, set true`), over `postgres` 3.4.9 with `prepare: false`: `set local role
    trace_candidate` and the bound `set_config` work in one transaction; role and claims are gone after commit; `set role
    trace_api` is refused (42501); without `set role` no table is readable (42501). The recorded fallback
    (`trace_candidate_gateway` itself as the login) is not needed.
  - The same chain through Hyperdrive on staging (DC-M3a-2) is **founder-gated**: it needs F-M3a-4.
- **Scope in M3a (A-17):** only the candidate's own declarations and reads (`ageDeclare`, `noticeGet`, `consentRecord`)
  run on the gateway. The other `CandidateRpc` methods and the portal stay on `trace_api`, with api code checks and its
  org binding. `trace_api` **keeps** its D1 age and consent grants in M3a, because existing tests build sessions with
  them; a test pins that the api's production code no longer issues those statements, and M3b revokes the grants.
- **Direct RLS evaluation of Trace tokens is not pursued (A-19):** candidates never call PostgREST, so it would change
  only how the api connects. Nothing here relies on a Supabase feature.
- **No session-token re-issue in M3a (A-9).** Decision 6's re-issue moves to M3b with extra time. A start is refused when
  it comes more than 60 s after its grant, so with credit of at most 1,800 s and a test of at most 7,200 s the token still
  outlives the last possible deadline plus 60 s by at least 1,680 s. A resume mints a fresh token anyway.
- **Key custody (A-20):** the private JWK is a Worker secret of `services/api` only; the public list (one or two keys) is a
  var of edge and api. The kid pattern widens to `^d1-\d{4}-(0[1-9]|1[0-2])(-[a-z])?$` in both verifiers, for a second key
  in one month; this replaces amendment 1's "stays". Steps: `docs/infra/candidate-token-keys.md`.
  - **Planned rotation:** generate the pair and pipe the private half straight to the secret store (no file); deploy
    `[old, new]` to edge and api; put the new private key on api; at least **10,860 s** after that reached 100 % (the
    10,800 s session cap + 60 s skew), deploy `[new]`.
  - **Emergency (key exposed, SEC2-3):** `[old, new]` to edge and api → the new private key on api → `[new]` to edge and
    api **at once**, each step passing `check-deploy-vars`. It ends every live token, so every candidate logs in again.
    The edge var `RELOGIN_AMNESTY_UNTIL` (epoch seconds, at most 3 h ahead) keeps those forced logins from using up
    credited resumes; each such login is recorded in the session's chain (SEC2-4).
  - **Guards:** `check-deploy-vars` refuses a deploy whose signing `kid` and public list disagree, in either direction. A
    dashboard rollback bypasses it, so `scripts/ops/candidate-key-probe.mjs` compares the public `kids` both Workers report
    on `/health` after every deploy.
  - Putting the keys and variables on staging is the founder's step.

## Amendment 3 (M3b, Accepted (autopilot), 2026-12-22)
From `specs/m3b-candidate-experience.md` B-14 and W0-14. It settles decision 6's open question (what happens to the session
token when the deadline moves) and says how a withdrawal gets through an outage.
- **No re-issue is built.** Extra time is fixed before the start, so api mints the session token with
  `exp = iat + min(duration + extraTimeSeconds + 3,600, 18,000)`. Only M3a's credit moves a deadline later, and the hour of
  slack covers it: `exp − (D_max + 60 + 900) ≥ 780 s` for every duration up to 7,200 s and every grant up to 100 %.
- **The session cap rises from 10,800 s to 18,000 s in both verifiers together** (edge `token.ts`, api
  `modules/candidate/token.ts`), each with a test at 18,000 and 18,001. The database's cap on `session_grant_exp` becomes
  `now() + 18,300 s`, 300 s for a Worker clock that runs ahead. The constants change with streams D1 and D2.
- **Key rotation waits at least 18,060 s** (amendment 2, step 4) before the old key leaves the list:
  `scripts/check-deploy-vars.mjs` and `docs/infra/candidate-token-keys.md` follow with the constants. Accepted for Phase 0
  (OPEN-M3b-5); the emergency order is unchanged.
- **No expired token is ever accepted, not even for a withdrawal.** When the database cannot take a withdrawal at once, the
  edge object repeats it later with a **fresh** portal token: it asks `portalMint` (purpose `status`), as after any OTP, with a
  random nonce that it does not keep, so that token is good for `consentWithdraw` over the service binding and for nothing at
  the edge. A stored token would have died with its 30 minutes or with a key rotation (security review M1).
- **Portal tokens get no purpose claim.** The edge keeps the purpose (`manage` or `status`) in the invitation's nonce record,
  and `private.cand_status()` returns only the caller's own row.
- **The portal token has two purposes** (B-29): `manage` for the change of the test time, `status` for the status page. Both are good
  for `GET /v1/portal/status` and `POST /v1/portal/withdraw`; slots and reschedule need `manage`. The purpose comes from the code
  that was asked for and is kept in the InviteOtpDO, not in the token.

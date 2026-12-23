# ADR-032: Coarse rate limit on the edge link routes

- **Status:** Accepted (autopilot, 2026-10-19); amended 2026-12-11 (amendment 1, M3a: the limit of Decision 1 and the guard behind api). A new Cloudflare product feature on an existing vendor; recorded under AUTOPILOT §4. Closes `specs/d1-demo-slice.md` §11 OPEN-13 (C1a security review SEC-2, `docs/reviews/D1-review-c1a.md`).
- **Source:** spec revision 4d (OPEN-13), revision 4k; stream branch `d1/open13-edge-limit`.

## Context
`POST /v1/invite/resolve`, `/v1/otp/request` and `/v1/otp/verify` take a raw link token and no Bearer. Every well-formed token reaches api's `CandidateRpc`, which opens a Postgres connection (ADR-031) before it can say the token is unknown. A loop of random tokens can therefore use up database connection slots. The edge holds no secret (spec L-10), so it cannot tell a forged token from a real one without asking api. OTP limits stay keyed by invitation in `InviteOtpDO` (Q47); they only start once a token resolves.

## Decision
1. **Workers Rate Limiting binding** `LINK_LIMITER` on `workers/edge`, in the `dev` and `staging` env blocks (`ratelimits`, `simple`, **300 calls per 10 s**; `namespace_id` 1101 for dev and 1102 for staging, so the envs never share counters). The top-level config binds nothing, as before.
2. **Key: a constant per route** (`link:resolve`, `link:otp_request`, `link:otp_verify`). Never an IP, header, token, invitation id or any request-derived value: no personal data is processed for it, IP/ASN is never a signal in India (rule 7), and Indian mobile CGNAT and campus NATs put many honest candidates behind one IP. It is a database-protection cap, never an integrity signal: nothing is recorded per candidate and nothing reaches api, the database or a report.
3. **Order:** body cap and strict parse first (a malformed body is 400 and does not count), then `limit()`, then the existing api calls.
4. **Refusal:** 429 `rate_limited` with `Retry-After: 10`, no api call. **Fail closed:** a missing binding, a thrown call or a malformed answer is 503 `unavailable`, no api call.
5. **Logs:** `edge.rate_limited` (warn) and `edge.rate_limiter_error` (error) carry only `{ route }`, at most one line per route per 10 s per isolate, so a flood does not flood Workers Logs.

## Consequences
- Counts are per Cloudflare location and eventually consistent (Cloudflare docs), so the cap is roughly 300 per 10 s per route **per location**, not global. It bounds a single-location flood; a distributed flood is bounded per location only.
- **Availability trade-off (security review SEC-W1-1, Medium, accepted for D1, owner M3a):** one key per route and location means a single cheap client (about 31 requests/s of random tokens) uses up a location's budget and every honest candidate served there gets 429 on resolve and OTP for as long as the flood lasts; a large drive told to open its links at the same minute can also pass 300 per 10 s through a few Indian locations on its own. D1 has no drives and only synthetic staging users. The candidate app shows the wait copy and holds Retry for `Retry-After` (SEC-W1-2). **Before pilot (M3a):** size the limit from real drive sizes, and put the real database guard behind api (a concurrency cap in api and a short negative cache for unknown token hashes, or Hyperdrive per the ADR-031 fallback, through an ADR-031 amendment).
- It is a speed bump, not a connection cap. ADR-031 opens one TLS connection to the session pooler per api request; at 30 requests/s per route (about 90/s per location over the three routes) and 50-200 ms per resolve, that is about 5-18 concurrent connections from one location (security review opinion), already near a small project's session-pool size, and a flood spread over several locations multiplies it. The other half of OPEN-13 (the guard behind api above) stays open until M3a.
- Plan availability and the API-token permission for `ratelimits` are confirmed by the first staging `workflow_dispatch`, not by documentation (the Cloudflare page does not state them).

## Rejected alternatives, and why
- **Key on the client IP:** personal data, wrong for shared Indian IPs, and Cloudflare advises against it.
- **A Durable Object counter:** exact, but adds a DO round-trip to every link call and a new hot object.
- **A zone WAF rate-limiting rule:** the staging Workers run on `workers.dev`, which has no zone of ours; it would also move the rule outside the repo.
- **Signing link tokens so the edge can reject forgeries:** the edge holds no secret (L-10); a public-key scheme for links is a larger change for M3a, not D1.

## Amendment 1 (M3a, Accepted (autopilot), 2026-12-11): the link guard
From `specs/m3a-session-authority.md` A-21, as narrowed by §1.7 (SEC2-6, the SEC-13 nit). It is the "before pilot (M3a)"
work of "Consequences": a limit sized from real drives, and a database guard behind api.
1. **`LINK_LIMITER`: 1,000 calls per 10 s** per route per Cloudflare location (was 300). Sizing: a 20k drive arriving
   mostly in the lobby's last 5 minutes is about 67 resolves/s nationally; one location carrying 60 % of it sees about
   400 per 10 s; times 2.5. The constant per-route keys, the order for every other case, and failing closed are unchanged.
2. **The database guard is a separate login.** The link RPCs (`inviteResolve`, `lobbyMint`, `messagingSend` and
   `portalMint`) use `api_link_login` with its own Hyperdrive config (ADR-031 amendment 2; `origin_connection_limit` 5, the
   smallest Cloudflare allows, where SEC2-6 asked for 3). A flood of link calls exhausts its own pool first; `sessionGrant`,
   `sessionStarted` and the lobby steps have theirs. That is not a hard wall: the limit is soft, and whether the Supabase
   pooler carries every pool at once is unchecked (ADR-031 amendment 2, item 4). Only the link opener in `candidate-rpc.ts` reads the binding.
3. **A per-isolate cap of 8 calls in flight** around the link RPCs is a cheap first stop. Isolates multiply it, so it is
   **not** a database guard.
4. **Negative cache at the edge.** For `invite/resolve` only, the edge keeps `inviteResolve`'s `invalid_link` answer for
   300 s in the Cache API, keyed by the token's SHA-256, and looks it up **before** `LINK_LIMITER`. Nothing else is cached.
   It cannot hide a good link: a token's hash is stored before the token is sent (M2 R2-4), so an unknown token never
   becomes valid later. A cache error falls through. The cache may be a no-op on `*.workers.dev`, which is accepted
   (DC-M3a-6; its staging half is founder-gated).

**Residual risk (recorded and accepted for M3a):** `LINK_LIMITER` is a per-location circuit breaker, not a global one, and
the negative cache does not help against tokens that differ on every call. A cheap flood can still make the link routes of
one location answer 429 or 503 to honest candidates for as long as it lasts. **Session start and running tests are not
affected, with one exception:** a candidate who must log in again in the middle of a test (a lost page or device, or an
emergency key rotation) comes back through these link routes, so a flood can delay that return. Signed link tokens the edge could verify (the rejected alternative above) are left to M8, if the load test
needs them.

The two staging pieces, the link config (F-M3a-4) and the deployed limit, are not proven until a staging run.

# Spec — M7 · Commercial & compliance

- **Revision 1 (2026-12-22, docs-only SPEC chat C, branch `m7/spec`, base `ec7a7c7` = `m3a/integration` @ `83f42a1` + `m3b/spec` @ `9b9c5cc`).** Status: draft, in review.
- **[M3b]**, **[M4]**, **[M5]**, **[M6]** mark what is relied on from a milestone that is not built yet. M4 and M5 are specs on `m4/spec` and `m5/spec`; M6 has no spec, so §14 lists what M7 needs from it. Everything marked is re-derived from merged code in M7 BUILD 1, as is every SQL body this spec changes.
- **New** marks what does not exist yet.

## 0. Sources and precedence
CLAUDE.md rules 1–9 > founder answers (`docs/build-notes.md` §0 and Q2, Q9, Q11, Q42, Q44, Q50, Q51, Q53 at `trace/m1/integration` = `d74a5cf`) > `docs/plan-conflicts.md` (#7, #8, #11, #12, #16) > ADRs (006, 007, 023, 025, 027, 029, 031, 034) > `docs/plan.md` (§2, §3.1 step 9, §3.4, §5 modules I, K, L, M, §8.2, §9.1, §9.2, §10, §11 #13, #14, #34–#37, #43, #45, §12, §13). Specs: `m0b-tenancy.md` (partitions, E9, M0B-DB-1), `m2-scheduling-invites.md`, `m3a` A-32, `m3b` §3.6, B-31, B-35. Audit: A-026, A-044, A-045, A-060, A-067, A-097, A-106.

**Outside facts, checked 2026-12-22.** This is not legal or tax advice. Items marked † come from secondary sources and must be confirmed by counsel (ABH-89) or the accountant before real customers.
| Fact | Source |
| --- | --- |
| DPDP Rules 2025 are G.S.R. 846(E) of 13 November 2025; the substantive duties apply 18 months later (13 May 2027)†. No 2026 amendment was found; ABH-82 checks again | https://ssrana.in/articles/meity-notifies-final-digital-personal-data-protection-rules-2025/, https://www.dpo-india.com/ (table) |
| **Rule 8(3)**†: a fiduciary, or its processor, must keep personal data, traffic data and logs for **at least one year from the processing**, for the Seventh Schedule purposes, then erase them; the official example keeps data for a year even after the person deletes the account | https://dpdpa.com/dpdparules/rule8.html (the MeitY PDF refused automated reading) |
| Rule 8(1)–(2)†: fixed erasure periods and the 48-hour warning apply to the classes in the Third Schedule (large platforms), not to Trace | same |
| Rule 6†: logs kept one year; security clauses in processor contracts. Rule 7†: tell affected people without delay, the Board without delay and in detail within 72 hours. Rule 14†: publish how to exercise rights; grievances answered within at most 90 days; nomination | https://dpdpa.com/dpdparules/rule6.html, rule7.html, rule14.html |
| Act s.6 and s.8(7)†: withdrawing must be as easy as consenting; the fiduciary erases and makes its processor erase | https://www.indiacode.nic.in/bitstream/123456789/22037/2/a2023-22.pdf (not read in full) |
| Razorpay webhooks: `X-Razorpay-Signature` = HMAC-SHA256 over the **raw** body; `x-razorpay-event-id` is unique per event; the same event can arrive twice; order is not guaranteed | https://razorpay.com/docs/webhooks/validate-test/ |
| CGST Rule 46†: consecutive number of at most 16 characters, unique in the financial year; supplier and buyer GSTIN, name, address; place of supply with State name and code; SAC; taxable value; rates and amounts; signature. Books kept 72 months from the due date of the annual return (s.36)†. E-invoicing only above ₹5 crore turnover† | https://taxinformation.cbic.gov.in/ (rule 46, section 36; certificate error on automated reading), secondary guides |
| Standard Webhooks: headers `webhook-id`, `webhook-timestamp`, `webhook-signature`; `v1` = HMAC-SHA256 of `id.timestamp.body`; secret `whsec_`, 24–64 bytes; back-off over about 75 hours; no redirects; `410` disables | https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md |
| R2 bucket locks: per prefix, for days, until a date or for ever; a lock beats a lifecycle rule | https://developers.cloudflare.com/r2/buckets/bucket-locks/ |
| SQLite Durable Objects can be restored to any point of the last 30 days; the docs found do not say whether `deleteAll()` ends that | https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/ |
| Workers Logs are kept 7 days (paid), 3 days (free) | https://developers.cloudflare.com/workers/observability/logs/workers-logs/ |
| Supabase point-in-time recovery: worst case 2 minutes lost; window 7 days by default, more is configurable; pages disagree on 7 or 14 | https://supabase.com/docs/guides/platform/backups, …/manage-your-usage/point-in-time-recovery |

## 1. Scope

### 1.1 Build-order text
ABH-74 consent ledger, retention engine, deletion pipeline + receipts, DSR flow · ABH-77 credits, Razorpay, GST invoices, bill on started attempts · ABH-62 white-label client pack · ABH-68 REST API + signed, idempotent webhooks (OpenAPI published) · ABH-80 status page, backups, DR runbook · admin settings (users, teams, roles; locked retention, report-release rule, response window and accommodation policy) · candidate sees who viewed their evidence (by role and organisation). H: Razorpay test keys, GSTIN details, Better Stack.

### 1.2 Exit gate and "Done when" → proof
| Item | Source | Proof (§12) |
| --- | --- | --- |
| Deletion removes a seeded attempt from Postgres, R2, logs and vendor stores (scan proves it) and writes a receipt | build-order | AT-M7-01, 02, 03 |
| "Deletion ≤ 30 days including backups" | plan §5 L, §12 | AT-M7-04; restore replay drill deferred → M8 |
| Razorpay webhook signature verified; replayed webhook is a no-op | build-order | AT-M7-05 |
| Credit rule: standard 1, +1 voice/video, +1 code, unstarted 0 | build-order; plan §13 | AT-M7-06 |
| Packs have no auto-renew | build-order | AT-M7-07 |
| Invoice carries the buyer's GSTIN | build-order; plan §5 M | AT-M7-08 |
| System-caused failure auto-refunds | build-order; plan-conflicts #11 | AT-M7-09 |
| Client pack masks contacts, links expire; "50-candidate PDF zip in one click" | build-order; plan §5 I | AT-M7-10, 11 |
| API keys scoped per workspace and rotatable | build-order | AT-M7-12 |
| "Signed webhooks, idempotent"; OpenAPI published | plan §5 K | AT-M7-13, 14 |
| Consent ledger; retention engine; DSR | plan §5 L | AT-M7-15, 16, 17 |
| Who viewed, by role and organisation | build-order; plan §2 | AT-M7-18 |
| Roles, teams, locked defaults, audit log | plan §5 L | AT-M7-19 |
| ABH-80 status page, backups, DR runbook | build-order; plan-conflicts #16 | AT-M7-20 (artefacts); drill and phone alert deferred → M8 |
| Withdrawal requests of M3b reach `done` | m3b §3.6, B-27 | AT-M7-03 |
| Carried: daily chain roots, retention classes, partition horizon, consent IP, `idempotency_keys` expiry, dead-letter handling | m3a A-32; Q50, Q51, Q53; m0b; A-060, A-106 | AT-M7-16, 21, 22 |

### 1.3 Out of scope (owner)
Report, decisions, notices, appeals, PDF renderer, candidate report view (**M6**) · live payments, production, real customers, restore and incident drills (**M8**, founder) · client workspaces with their own credits, re-billing report, Zoho/Naukri (**M12**) · security pack, VAPT (**M13**) · SSO, sender domains, more languages, identity add-on (**Phase 2**) · subscriptions for Staffing and Enterprise plans: set by an operator command, invoiced like a pack.

### 1.4 Lead decisions
| # | Decision | Why / source |
| --- | --- | --- |
| M7-1 | **One inventory of personal data.** `private.data_inventory` names every table, R2 prefix, Durable Object class and vendor store with class, subject path and delete method. A catalog test fails when a table with `org_id` or a new R2 prefix is missing. This replaces a `retention_class` column on every table. | Q51 aim ("no backfill"), F-M3a-6 |
| M7-2 | **Retention classes and defaults** (§4.1) are data with a version. An org may only shorten them. | plan §10.2; plan-conflicts #7 |
| M7-3 | **Erasing means deleting rows and objects**, not flagging them. What stays: the receipt, audit rows (ids only) and billing lines (opaque attempt id). | plan §5 L |
| M7-4 | **Deletion runs in its own role** `trace_privacy_worker` with its own login (the last of ten Hyperdrive configurations on the free plan). It has no table DELETE grant; it may only call `private.erase_*`. | MT-14; ADR-031 am. 2 |
| M7-5 | **Append-only stays true for everybody else.** The append-only trigger functions gain one exception: DELETE by the owner role inside `private.erase_*` while a transaction marker names a `running` deletion job for exactly that row's session. UPDATE stays refused for all. `audit_log` has no exception. | m0b; audit A-045 |
| M7-6 | **Order: outside first, database last.** Durable Objects → R2 → vendors → Postgres → scan → receipt. The database rows are the map to the rest, so they go last; each step is idempotent and restartable. | failure safety |
| M7-7 | **Due dates count the backups.** Primary data must be gone by day `30 − longest backup window`; with a 7-day database window that is day 23, and the job starts at once. If DC-M7-2 shows that a purged Durable Object can still be restored for 30 days, the session object encrypts its content with a key held in Postgres that the job destroys first. | plan §12; outside facts |
| M7-8 | **A restore must not bring people back.** Each finished deletion writes a line (opaque ids only) to the locked ledger bucket; the restore runbook replays the ledger before the database serves traffic. | plan §12 |
| M7-9 | **Holds:** an open appeal, or a legal hold set by an owner with a reason and an end date of at most 90 days, renewable, pauses the media and evidence classes of that session. The candidate sees "kept because your appeal is open" or "kept for a legal reason". | plan §10.2 |
| M7-10 | **No decision recorded** → media 90 days after submission. | plan §10.2 "90 days at most"; F-M7-2 |
| M7-11 | **The one-year rule** (DPDP Rule 8(3)) conflicts with early erasure once it applies. Build both: the plan's rule is active; a switch `statutory_hold` would move data of erased people to a store no org user can read until the year is over. Counsel decides before 13 May 2027 and before real customers. | F-M7-1 |
| M7-12 | **Trace is the processor.** A request from a candidate is executed by Trace and shown to the employer; the employer can add a hold (M7-9) but has no "refuse" button. Requests about data that a decision still needs wait for the decision, at most 90 days after submission. | plan §10.2 "after the decision", §10.3 |
| M7-13 | **Withdrawal is not a wait-for-decision case:** processing stopped in M3b; M7 deletes at once. | m3b F-M3b-4 (approved) |
| M7-14 | **Credits are an append-only ledger** with lots that expire after 12 months, oldest first. One charge per attempt group, at the first mirrored start. | plan §13; ADR-023; Q42 |
| M7-15 | **Billing never touches a running test.** A start with no credit is allowed and makes the balance negative; new invites and drive scheduling stop at a balance of 0 or below, with a warning at 20 % left. | ADR-016; register #39 |
| M7-16 | **System-caused** is a closed list (§4.4). Everything else is a manual adjustment by an operator. | plan-conflicts #11 |
| M7-17 | **`Payments` interface** without any subscription, mandate or token method, so auto-renew cannot be built by accident. Razorpay adapter with test keys only: a key not starting with `rzp_test_` is refused until M8. | build-order; AUTOPILOT §3 |
| M7-18 | **A webhook is a hint, the API is the truth:** after a valid signature the job fetches the payment from Razorpay and credits only `captured` with the right amount, currency and order. | Razorpay: order not guaranteed |
| M7-19 | **Invoice = immutable record + HTML page** (print to PDF in the browser). Numbers come from a gapless series per financial year. A signed or electronic invoice needs the accountant's word (F-M7-5). | CGST Rule 46 |
| M7-20 | **Client pack** (§4.5): only candidates whose integrity review is finished or was not needed; shows name, both results, one-line summary; no contact, no media, no flag detail, no counterpart. No CV: Trace does not store CVs. | plan §2, §5 I; rules 1, 2, 5; F-M7-3 |
| M7-21 | **Public API** = a separate route group with its own auth, on the same Worker; keys are random 256-bit secrets stored as SHA-256, bound to one workspace, with scopes, expiry and overlap rotation. It can never reject, shortlist, decide or read media. | plan §9.2; rule 2 |
| M7-22 | **OpenAPI 3.1 is generated** from the zod contracts with zod's own JSON Schema export; no new dependency. CI fails when the published file differs. | ADR rule |
| M7-23 | **Webhooks carry ids and states, no personal data**, signed by Standard Webhooks, from a transactional outbox. | plan §9.2; data minimisation |
| M7-24 | **Chain roots:** each night one hash over the final chain heads of the day goes to the locked bucket for 12 months. A head is a hash of hashes; the root names no session. | Q50 |
| M7-25 | **Daily copy** of reports and decisions, encrypted, from Supabase to R2 (a second provider), kept 14 days, so it never breaks the 30-day promise. | plan §10.1 "daily copy" |
| M7-26 | **ADR-040** records Better Stack (status page, uptime, on-call) as sub-processor: it receives only health results. **ADR-041** records Razorpay. | CLAUDE.md stack rule; ADR-027 |
| M7-27 | **Self-serve sign-up** (Q9) is built behind a flag that stays off until M8: business email domain or a valid GSTIN, email OTP, one free grant per GSTIN or domain. | Q9; plan §13 |

### 1.5 Conflicts between sources
| # | Conflict | Resolution |
| --- | --- | --- |
| K-1 | Media deleted 30 days after the decision, erasure on request (plan §10.2) vs DPDP Rule 8(3), one year at least | M7-11, F-M7-1 |
| K-2 | Plan §10.2 "decisions and audit 12 months" vs GST 72 months | Billing is its own class; it holds no candidate data |
| K-3 | Q51 tags "now" vs M3a A-32 | M7-1 |
| K-4 | Plan §2 Client Viewer sees "CV" vs no CV in the product | M7-20 |
| K-5 | Plan §9.2 `integrity.review_needed` to outside systems vs rule 2 | Sent as a task for a person: event type and report id, no band |
| K-6 | Plan §12 RTO 4 h vs plan-conflicts #16 | RPO ≤ 2 min, RTO ≤ 2 h |
| K-7 | Api route guard forbids words such as `decision`, `appeal`, `reject` vs plan §9.2 "read decisions" | Public paths use `outcomes`; event names are data, not routes |

## 2. Users and permissions
Owner: billing, plans, legal hold, delete org request, all admin rights below. Admin: users, teams, roles, locked defaults, retention (shorter only), API keys, webhooks, requests from candidates, audit log. Recruiter: client packs for their workspace; read credits left. Reviewer, hiring manager: nothing new. Client viewer: a link, never an account. Candidate (portal token **[M3b]**, purpose `status`): own data export, deletion and correction request, grievance, who viewed. Operator (Trace): price lists, manual adjustments, plan changes, each audited and shown to the tenant. API key: one workspace, listed scopes, never an owner function.

## 3. Screens
- **Candidate status page:** "Your data" with what is stored and until when, "Download my data", "Ask for a correction", "Delete my data" (dialog with consequences, confirmation as in M3b's withdrawal), request state, "Who looked at your report" (role, organisation, date; never a name), grievance contact and Trace as processor. EN and HI.
- **Recruiter app:** Settings → Users and teams · Candidate policies (locked defaults) · Data requests · API and webhooks · Audit log · Billing (credits, buy, invoices, GST details, usage) · Holds. Drive page → "Client pack".
- **Client pack page** (`/p/<token>`, no account, no index, no third-party request): title, the sending firm's logo and name, expiry date, candidate list.

## 4. Behaviour

### 4.1 Retention classes (`retention-v1`)
| Class | Holds | Kept until |
| --- | --- | --- |
| `media` | start photo, stills, clips | decision + 30 days; no decision: submission + 90 |
| `voice` | voice, follow-up and probe recordings, transcripts | same; never more than 90 days after submission unless a hold |
| `events` | event and edit logs, chain, signals, timeline | 12 months |
| `results` | answers, scores, cards, reports, decisions, appeals, consents, sessions, accommodations | 12 months |
| `contacts` | candidate contacts, message records | 12 months after the last activity in the org; key destroyed with the row |
| `blocked` | under-18 invitation records | 30 days |
| `audit` | `audit_log` | 12 months, dropped by whole monthly partition |
| `billing` | ledger, payments, invoices | 8 years† (covers the 72-month rule) |
| `ops` | idempotency keys, message events, webhook deliveries, dead letters | 30–90 days per row type |
Extended only while a hold is open. The nightly job writes due sessions into `deletion_jobs` with cause `retention`; it uses the same pipeline as a request, limited to the classes that are due.

### 4.2 Deletion pipeline
`queued → running(step) → scanning → done`, or `blocked(hold)`, or `failed` (alert after 3 tries; never silently closed). Steps for one session:
1. **Freeze:** lock the session row, check state (not `in_progress`), holds and scope; set the marker; stop pending jobs (every job of M3a–M5 re-checks).
2. **Durable Objects** through an internal edge route with a service binding: `SessionDO.purge(jobId)` (`deleteAll()`, alarm removed, a tombstone without content so that a late request gets 410), `InviteOtpDO.purge`, `MediaLinkDO.purge(session)`.
3. **R2:** list and delete by prefix, never from the database list alone: `media/{org}/{session}/`, `voice-parts/{org}/{session}/`, `sessions/{org}/{session}/`. This also catches orphans such as `start_photo.upload.jpg` (A-044).
4. **Vendors:** per adapter `forget(ref)`: STT job copies, message provider records where the provider offers it; otherwise the receipt names the provider's own period.
5. **Postgres:** `private.erase_session(job, session)` deletes children before parents from the inventory's order, across `public`, `quality` and `integrity`; pair facts and fingerprints of the session go too. The contact row goes when no other session of the person in that org is left, and its data key with it.
6. **Scan:** a second, independent pass (§4.3).
7. **Receipt and ledger line.**
Exactly one job per session runs at a time (unique partial index); a retention job and a request merge.

### 4.3 Scan and receipt
The scan looks for the session id, invitation id, candidate id and the three blind indexes in: every inventoried table (generated query), the three R2 prefixes, the DO tombstones, the last 7 days of Workers Logs through the observability API (staging and later production; locally a captured log file), and vendor stubs. Any hit → `failed`.
`deletion_receipts` (**no personal data**): receipt number, cause, classes, counts per store, requested, finished, backup end date, policy version, what was kept and why. The candidate can see and download it with the portal token for as long as the invitation link works, and gets it by email if the address was still held when the request was made (sent before step 5).

### 4.4 Credits
Ledger entries: `purchase, grant, consume, refund, expire, adjust`. Balance = sum; a lot has `expires_at`. Price of an attempt = 1 + 1 if the version has a voice or video section + 1 if it has a code section, computed once from the pinned test version. Charged by a trigger-free job `billing_charge` after the first `start` mirror of the attempt group: `(org, attempt_group, 'consume')` is unique, so re-mirrors, resumes and a new attempt after a hold (Q42) cost nothing more. Practice, blocked and never-started invitations never reach a start.
**Refund by the system** (`refund`, full, once): (a) the session ended without a single served item; (b) Trace's evidence is damaged (M4's failure state) or scoring is still `needs_attention` after 7 days **[M4, M5]**; (c) an incident window declared by the operator overlapped the session and it was not completed. A candidate's own connection, camera or withdrawal is not system-caused. Every refund is audited and listed in Billing.
Free plan: 50 credits a month, lot expires at the month's end, granted by the nightly job, 1 seat.

### 4.5 Client pack
Create: choose up to 50 candidates of one workspace who are shortlisted **[M6]**. Refused for a candidate whose integrity review is open or whose notice window runs. The line for integrity reads "Integrity: nothing needs explaining", "Integrity: reviewed, no confirmed concern", "Integrity: not assessed", or "Integrity: reviewed, see the sender" when a flag was confirmed: a client never sees a band word that invites a cut. Summary: one sentence built from section names and scores, no model text.
Link: 128-bit token, only its hash stored; 7 days by default, at most 30; revocable; 60 requests a minute; `noindex`, `no-store`, no referrer. The page re-reads permission, expiry and deletion state on every view: a deleted candidate disappears. Each view is an audit row (`client_pack.viewed`), so the candidate sees "Client of <organisation>". Zip: one PDF per candidate through M6's renderer, built by a job, stored for 24 hours, same link.

### 4.6 Public API and webhooks
Base `/public/v1`. Key format `trk_<env>_<8-char id>_<43-char secret>`; header `Authorization: Bearer`. Scopes: `tests:read`, `invitations:write`, `invitations:read`, `results:read`, `outcomes:read`, `contacts:read`. Rotation: a new secret, the old one works 24 hours more (0 on "revoke now"). Limits: 120 requests a minute per key; page size 100, cursor paging; `Idempotency-Key` required on every write.
Endpoints: `GET /tests`, `GET /tests/{id}`, `POST /invitations` (≤ 100 rows, the M2 rules), `GET /invitations/{id}`, `GET /results`, `GET /results/{id}`, `GET /outcomes`. A result holds Answer Quality with sections, and integrity as `{ state: 'reviewed'|'in_review'|'not_used'|'not_assessed', confirmedFlags: n }` in a separate object; a band only when the review is finished. No unconfirmed flag, no raw band of a below-cutoff candidate, no media. The docs page says: "Do not reject a person on integrity data. Trace has no such function."
Webhooks: the eight events of plan §9.2; body `{type, timestamp, data: {ids, state}}` under 2 KB; attempts at 0 s, 5 s, 5 min, 30 min, 2 h, 5 h, 10 h, 14 h, 20 h, 24 h with jitter; timeouts 10 s; no redirects; after three days of failures the endpoint is disabled and the admin is mailed. Targets: `https` only, port 443, a public DNS name (no IP literal, no `localhost`, `.internal`, `.local`, no Trace host), checked at save and before each send.

### 4.7 Consent ledger
`consents` stays append-only. New: `ip_ct` (encrypted with the org key, purpose `consent_ip`, written by the gateway, readable by no role except the export function for the candidate and the audited admin export), a ledger export per candidate and per drive (notice text rebuilt from versions **[M3b B-31]**, hash checked, CSV and HTML), and a page listing versions of the notice.

### 4.8 Admin settings
`org_policies` **[M3b]** gains `response_window_hours` (72–336), `report_release_days` (0–7), `media_days_after_decision` (7–30), `default_preset`, `locks` (which of these recruiters cannot change per test). Extra time above the automatic amount always needs a member's yes (founder, F-M3b-2): there is no setting for it. Users, teams, roles: screens over M0b and M1 functions; the last owner and self-elevation rules stay in the database.

### 4.9 Operations (ABH-80)
- **Nightly jobs** (one cron, claimed like the sweep): retention, partition horizon (12 months ahead, alert under 6), audit partition drop, ledger and roots, free grants, lot expiry, expired keys, idempotency and delivery cleanup.
- **Dead letters:** one consumer stores id, queue, constant code and age in `ops_dead_letters` without the body, alerts, and an operator command replays from R2 or drops; the admin queue's messages lose plaintext addresses (they carry an id instead).
- **Backups:** Supabase point-in-time recovery (paid plan, founder), daily copy (M7-25), `scripts/ops/restore-check.mjs` that compares counts and replays the deletion ledger.
- **Runbooks** in `docs/runbooks/`: `restore.md` (with replica mode and M0B-DB-1 warnings), `incident.md`, `breach.md` (tenant within 24 h, facts for the Board within 72 h, message texts), `key-rotation.md`, `drive-day.md`.
- **Status page:** Better Stack checks `/health` of the four Workers and both apps every minute; components Test-taking, Recruiter app, Reports, API.

## 5. Data model (lead only; `m7` prefix; timestamps provisional)
| Migration | Content |
| --- | --- |
| M7-a `<ts>_m7_privacy.sql` | role `trace_privacy_worker`; `private.data_inventory`; `retention_policies`; `holds`; `dsr_requests`; `deletion_jobs`; `deletion_receipts`; `private.erase_session`, `erase_invitation`, `erase_candidate`; append-only functions re-derived; `consents.ip_ct`; `ops_dead_letters`; partition functions; `idempotency_keys` cleanup |
| M7-b `<ts>_m7_billing.sql` | `price_lists`, `credit_lots`, `credit_ledger`, `payment_orders`, `payment_events`, `billing_profiles`, `invoices`, `invoice_series`, `plans` |
| M7-c `<ts>_m7_api.sql` | `api_keys`, `webhook_endpoints`, `event_outbox`, `webhook_deliveries` |
| M7-d `<ts>_m7_packs_admin.sql` | `client_packs`, `client_pack_items`, `org_policies` columns, `private.cand_viewers()`, admin functions |

**Key columns**
- `holds`: session, `kind in ('appeal','legal')`, reason category, `ends_at`, `created_by`, `released_at`.
- `dsr_requests`: `kind in ('access','correction','erasure','grievance')`, invitation, candidate, `status in ('open','waiting_decision','running','done','closed')`, `due_at` (30 days; grievance 30, never above 90), note ≤ 1,000 characters encrypted.
- `deletion_jobs`: session or invitation, `cause in ('retention','request','withdrawal','org_close')`, classes, state, step, attempts, `due_at`; unique where state is not final.
- `deletion_receipts`: as §4.3; insert-only; no foreign key to erased rows; opaque `subject_ref` = HMAC of the invitation id.
- `credit_ledger`: `kind`, `credits` (signed integer), `lot_id`, `attempt_group`, `payment_order_id`, `reason_code`, `idempotency_key` unique, insert-only. `attempt_group` = the first session id of the chain **[M6 for later attempts]**.
- `payment_orders`: amount in paise, currency `INR`, `status in ('created','paid','failed','refunded')`, provider ids. `payment_events`: provider event id unique, type, received, processed; **no** payer data stored from the body.
- `invoices`: number ≤ 16 characters `TR/27-28/000123`, seller and buyer blocks as frozen JSON, SAC, place of supply, taxable value, CGST/SGST/IGST in paise, `kind in ('invoice','credit_note')`, references; insert-only.
- `api_keys`: workspace, name, `key_id`, `secret_sha256`, `previous_sha256`, `previous_until`, scopes, `expires_at` (≤ 365 days), `last_used_on` (date only), `revoked_at`.
- `event_outbox`: event id, type, ids, `created_at`; written in the same transaction as the change, by triggers in `private`.
- `client_packs`: workspace, `token_sha256`, `expires_at`, `revoked_at`, branding; items: report id, position, frozen summary.

**RLS matrix** (allowed + denied per role, cross-org, cross-workspace, AAL1)
| Table | S | I | U | D |
| --- | --- | --- | --- | --- |
| `retention_policies`, `org_policies` | owner, admin, recruiter | through functions | owner, admin (guard: only shorter) | ✗ |
| `holds` | owner, admin | owner, admin (AAL2); `trace_worker` for appeals | release only | ✗ |
| `dsr_requests` | owner, admin; candidate own through `cand_*` | `trace_candidate` own | `trace_privacy_worker`; admin only the answer to correction and grievance | ✗ |
| `deletion_jobs` | owner, admin (no ids of erased people after `done`) | privacy worker, definer functions | privacy worker | ✗ |
| `deletion_receipts` | owner, admin; candidate own | privacy worker | ✗ | ✗ |
| billing tables | owner; admin read; recruiter only `credit_balance()` | `trace_admin_worker` (jobs), operator functions | status columns by `trace_admin_worker` | ✗ |
| `invoice_series` | ✗ | function only | function only | ✗ |
| `api_keys`, `webhook_*` | admin, owner (no hash columns) | admin, owner (AAL2) | revoke, rotate, disable | ✗ |
| `event_outbox` | `trace_messaging_worker` | triggers | delivered mark | nightly function |
| `client_packs*` | staff of the workspace | recruiter, admin, owner of the workspace | revoke | ✗ |
| `ops_dead_letters` | ✗ app roles | workers | operator | nightly function |
| all of them for `trace_quality_worker`, `trace_integrity_worker`, hiring manager, client viewer, anon | ✗ | ✗ | ✗ | ✗ |

**Functions.** `private.erase_session(p_job uuid)` takes only the job id and reads the target from it. It is SECURITY DEFINER with `search_path = ''`, EXECUTE only for `trace_privacy_worker`. It reaches both `quality` and `integrity`, which the MT-5b check forbids for one function: so it calls `quality.erase_session` and `integrity.erase_session`, one per schema, from the job as **three separate statements** in one transaction; no function body names both. `private.cand_viewers()` returns role label, organisation, day.

**Invariants.** I-M7-1 No deletion without a job, no `done` without a clean scan and a receipt. I-M7-2 A running or suspended-with-tail session is never erased. I-M7-3 `sum(credits)` per lot is never above the lot; a charge exists at most once per attempt group. I-M7-4 Invoice numbers have no gap and no reuse within a financial year. I-M7-5 No public API or webhook payload holds a contact without `contacts:read`, or an unconfirmed flag ever. I-M7-6 No table of M7 has a column named for a rejection. I-M7-7 A hold never outlives `ends_at`.

## 6. Contracts
**New** `packages/shared/src/contracts-m7.ts` (billing, DSR, keys, packs, webhook events) and `contracts-public-v1.ts` (public API; changes only by adding). `Payments` in `packages/vendors/src/payments.ts`:
```ts
createOrder(req: { amountPaise: number; receipt: string }): Promise<{ orderRef: string }>
verifyWebhook(rawBody: ArrayBuffer, headers: Headers): Promise<{ eventId: string; type: string; paymentRef: string | null } | null>
getPayment(paymentRef: string): Promise<{ orderRef: string; amountPaise: number; currency: 'INR'; state: 'authorized' | 'captured' | 'failed' | 'refunded' }>
refund(paymentRef: string, amountPaise: number, key: string): Promise<{ refundRef: string }>
```
Checkout uses Razorpay's own page (redirect), so no card field and no third-party script runs in our app. Jobs: `billing_charge`, `billing_payment`, `webhook_deliver`, `pack_zip`, `privacy_step`, `nightly`. Webhook route `POST /webhooks/razorpay` next to the existing `/webhooks/ses`: raw body, limit 64 KB, constant-time compare, stores the event id, answers 200, then queues.

## 7. State machines
Deletion job §4.2. DSR: `open → waiting_decision → running → done`; correction and grievance `open → done` with an answer to the candidate. Order: `created → paid → refunded | failed`; late or repeated events never move it back. Webhook delivery: `pending → delivered | failed`, endpoint `active → disabled`. Key: `active → rotating → active`, `revoked`. Pack: `active → expired | revoked`.

## 8. Edge cases
| # | Case (register) | Behaviour |
| --- | --- | --- |
| E1 | Deletion asked during a running test | Offer withdrawal (M3b); no job until the session ends |
| E2 | Asked while a decision or the 72 h window is open | `waiting_decision`, reason and latest date shown |
| E3 | Appeal open at the media date (#13) | Hold; job re-queued at release |
| E4 | Job dies between steps | Restart at the step; every step repeatable |
| E5 | Late queue message or a page still open after the purge | DO tombstone 410; mirror and scoring refuse a session with a deletion job; nothing is re-created |
| E6 | Same person in two orgs or two drives | Per org; contact stays until the last session of the org is gone |
| E7 | Counterpart of a similarity match deleted | §4.2 step 5; the other candidate's stored flag stays without any trace of the counterpart |
| E8 | Restore of a backup taken before a deletion | Ledger replay (M7-8) |
| E9 | Candidate lost the link or email | Employer or grievance contact starts the request; identity check is OTP to a contact on file, else the employer's written request |
| E10 | Webhook twice, out of order, wrong signature, for another org's order | One credit; fetch decides; 401; refused |
| E11 | Paid but the browser closed | The webhook, or the hourly check of `created` orders younger than 24 h |
| E12 | Buyer without GSTIN | Invoice "unregistered", address and State required |
| E13 | Two invoices at the same moment | Row lock on the series |
| E14 | Balance reaches 0 mid-drive (#35) | Drive goes on, balance negative, next invites blocked, owner mailed |
| E15 | Test version with voice, candidate skipped it | Price follows the version, not the answers |
| E16 | Refund after the credits of the lot were used | Only unused credits can be refunded in money; credit note for that part |
| E17 | Pack link forwarded | Same limits; watermark line with the sender; revoke |
| E18 | Candidate asks deletion while a pack is live | Disappears at the next view; the zip is rebuilt or removed |
| E19 | API key leaked | Revoke now; audit shows use by day; keys never logged |
| E20 | Webhook target resolves to an internal address later | Checked at each send; Workers have no private network |
| E21 | Under-18 record (rule 9) | 30-day class; no DSR needed |
| E22 | Org closes | Owner asks, 30-day grace, then `org_close` jobs for all sessions; billing class stays |
| E23 | Clock at the financial-year change | IST date decides the series |

## 9. Day-one checks (BUILD 1)
| # | Check | Pass when | Otherwise |
| --- | --- | --- | --- |
| DC-M7-1 | Generated inventory against the merged schema of M3b–M5 (and M6 when merged) | no missing table, FK order found | extend §4.2 |
| DC-M7-2 | After `deleteAll()`, can the 30-day restore bring data back? (staging, synthetic; Cloudflare docs or support) | no, or answered in writing | M7-7: key destruction |
| DC-M7-3 | Observability API can search Workers Logs for an id | yes | scan the Logpush or tail capture; note in the receipt |
| DC-M7-4 | Real Supabase recovery window and price; Better Stack and Razorpay test accounts | recorded | founder rows |
| DC-M7-5 | Official text of DPDP Rules 6, 7, 8, 14 and CGST Rules 46, 53 read by a person (counsel, accountant) | §0 rows confirmed | change §4.1, §4.4 before code |
| DC-M7-6 | zod's JSON Schema export gives valid OpenAPI 3.1 for the public contracts | validator green | hand-written file with a contract test |
| DC-M7-7 | Tenth Hyperdrive configuration still free | yes | Workers Paid (founder) |

## 10. Security and privacy notes
- **Erase functions are the most dangerous code in the product:** they take a job id only; the job row can be created only by listed paths; tests try to erase another org, a running session, a held session, an audit row.
- **Export** contains only the person's own data: own answers, own recordings, consents, own report projection **[M6]**, viewer roles. It is built on demand, stored 24 h under a random key, and fetched with the portal token. No item keys, no other names, no staff names.
- **IP address** of the consent is encrypted, never used by integrity code (import and grant tests), and part of the export.
- **Webhooks in and out**, payment bodies and keys are never logged.
- **Client pack** counts as disclosure to a third party: listed in the notice's "who sees it" line (template v4, counsel).
- **Rule 1:** API and pack keep the two results in two objects; a schema test forbids a combined field. **Rule 2:** route inventory for `/public/v1` and packs has no write except invitations; bulk functions of M6 are not exposed.
- **Sub-processor list** `docs/legal/subprocessors.md`: Supabase, Cloudflare, AWS, Sentry, Razorpay, Better Stack, the STT vendor later; with data, place and purpose.
- **Service keys** stay in server Workers; the edge purge route accepts only the service binding.

## 11. BUILD plan
**Order.** M7 may run beside M6 where files do not overlap (build-order). **Wave A** needs only M5: privacy core, billing, keys. **Wave B** starts after M6's data model is merged: holds from appeals, decision dates, outcomes in the API, client pack, viewers, export of the report.
| Stream | Owns | Wave | Model | Reviews |
| --- | --- | --- | --- | --- |
| P1 privacy jobs | `workers/jobs/src/privacy/**`, `workers/edge/src/purge*.ts` | A | **Opus** | spec, security, database |
| P2 billing | `packages/vendors/src/payments*`, `workers/jobs/src/billing/**`, `services/api/src/modules/{billing,webhooks-razorpay}/**` | A | **Opus** | spec, security, database |
| P3 public API and webhooks | `services/api/src/modules/{public-api,api-keys}/**`, `workers/jobs/src/webhooks-out/**`, `docs/api/openapi.json` | A, events in B | **Opus** | spec, security |
| P4 recruiter screens | `apps/recruiter/src/{billing,settings/**,data-requests,api-access}/**` | A | Sonnet writer, Opus review | spec, security |
| P5 candidate data page | `apps/candidate/src/status/data/**`, gateway functions | B | **Opus** | spec, security |
| P6 client pack | `services/api/src/modules/client-packs/**`, `apps/recruiter/src/client-packs/**`, public page | B | **Opus** | spec, security |
| P7 operations | `scripts/ops/**` new files, `docs/runbooks/**`, `workers/jobs/src/nightly/**` | A | Sonnet writer, Opus review | spec, security |
**Lead before writers:** migrations with red pgTAP, contracts, role and login, inventory generator, ADR-040, ADR-041, route inventory files, guard tests, simulated Razorpay server in `scripts/lib/`. **Shared with M6 and therefore lead-only, one lead at a time:** `supabase/**`, `packages/shared/**`, route inventories, `apps/recruiter/src/routes.tsx`, `apps/candidate/src/{flow.ts,api.ts}`, wrangler files. M6 owns `services/api/src/modules/{reports,review,decisions}/**` and `apps/recruiter/src/{reports,review}/**`; M7 never edits them.
**Chats:** BUILD 1 = Wave 0 + P1, P2 · BUILD 2 = P3, P4, P7 · BUILD 3 (after M6) = P5, P6, events · BUILD 4 = E2E, scan proof, summary. Then REVIEW, FIX, CLOSE.

## 12. Acceptance tests (in `pnpm verify` unless marked)
| AT | Proves | Where |
| --- | --- | --- |
| 01 | A seeded attempt with every kind of row, object and DO state is erased; the independent scan finds nothing; the receipt's counts are right; another attempt of the same drive is untouched | `workers/jobs/db-test/erase.db.test.ts`, E2E `m7-deletion.spec.ts` |
| 02 | Inventory complete: every table with `org_id`, every FK path from sessions, every R2 key pattern in code, every DO class | catalog `MT-17`, `scripts/test/data-inventory.test.mjs` |
| 03 | Crash after each step, double run, late messages, withdrawal requests `recorded → processing → done`, merge of two causes | `workers/jobs/src/privacy/*.test.ts` |
| 04 | Due dates include the backup window; overdue alert; ledger line written; replay on a restored copy erases again | `privacy/due.test.ts`, `scripts/test/restore-check.test.mjs` |
| 05 | Razorpay: raw-body signature, one changed byte, wrong secret, replay, order of events, amount or currency or order mismatch → at most one credit | `billing/webhook.test.ts`, `rls_m7_billing` |
| 06 | Credit table for all format mixes; unstarted, blocked, practice 0; resume, re-mirror, second attempt 0 more | `billing/charge.test.ts`, `workers/jobs/db-test/billing.db.test.ts` |
| 07 | No subscription, mandate or token word in the interface or adapter; expiry without renewal; live key refused | `vendors/src/payments.test.ts` |
| 08 | Invoice fields of §0, GSTIN checksum, CGST+SGST vs IGST, rounding in paise, gapless numbers under 50 parallel inserts, credit note | `billing/invoice.test.ts`, `test-concurrency-local.mjs` |
| 09 | Each system cause refunds once; candidate causes do not; audited | `billing/refund.test.ts` |
| 10 | Pack: contacts, media, bands, flags, ids and counterpart absent (key-name and seeded-marker search); open review refused; expiry, revoke, deleted candidate; view audited | `client-packs/*.test.ts`, `rls_m7_packs` |
| 11 | MEASURE: 50 PDFs in one zip from one click | E2E `m7-client-pack.spec.ts` |
| 12 | Keys: other workspace refused, scopes, expiry, rotation overlap, revoke now, hash only, limit | `public-api/auth.test.ts`, `rls_m7_api_keys` |
| 13 | Webhooks: signature vectors of the standard, same id on retry, schedule, 410, redirect refused, bad targets refused, no personal data | `webhooks-out/*.test.ts` |
| 14 | OpenAPI valid, equals the code, no route that rejects; unconfirmed flags and unfinished bands never appear | `public-api/openapi.test.ts`, `route-inventory.test.ts` |
| 15 | Consent ledger: export rebuilds the text and hash of an old consent; IP encrypted and unreadable for integrity roles | `rls_m7_consents`, `consent-export.test.ts` |
| 16 | Retention by time travel for each class, holds, no-decision case, org may only shorten | `privacy/retention.time-travel.test.ts` |
| 17 | DSR: access file has all own data and no other person's; correction; grievance dates; waiting for a decision | `rls_m7_dsr`, E2E |
| 18 | Viewers: role, organisation, day; no name, no user id; client pack views included | `rls_m7_viewers` |
| 19 | Admin screens: roles, teams, locked defaults, bounds; no setting can grant extra time silently or shorten 72 h | recruiter tests, `rls_m7_org_policies` |
| 20 | Runbooks exist and their commands run on the local stack; health checks; status components listed | `scripts/test/runbooks.test.mjs` |
| 21 | Partition horizon and drop; roots written once a day and verifiable | `nightly/*.test.ts`, `rls_m7_audit_partitions` |
| 22 | Dead letters stored without body, alert, replay | `nightly/dead-letters.test.ts` |
| 23 | Erase functions: every other role denied; wrong org, running, held, no job → refused; append-only holds for all other paths | `rls_m7_erase` |
| 24 | Accessibility and EN/HI for the candidate data page; earlier suites green | E2E `m7-axe.spec.ts`, whole run |

## 13. Deferred gates and founder rows
| Deferred check | Proxy | Owner |
| --- | --- | --- |
| Restore drill (RPO ≤ 2 min, RTO ≤ 2 h), alert to the phone under 2 min, breach tabletop | AT-M7-04, 20 | M8 |
| Deletion on staging with real R2, DO, logs | AT-M7-01 local | M8 |
| Real payment in test mode end to end | simulated server | founder keys, before M7 CLOSE if given |

| Row | Question | Default |
| --- | --- | --- |
| F-M7-1 | **One-year rule (DPDP Rule 8(3)) against early deletion.** Counsel (ABH-89): does it bind the employer and Trace for test data, and from when? | Plan's periods and deletion within 30 days; the switch for a sealed one-year store is built and off |
| F-M7-2 | **No decision recorded:** media deleted 90 days after submission | 90 days |
| F-M7-3 | **What a client sees about integrity** in a pack | Only finished reviews, neutral sentence, no band, no flag |
| F-M7-4 | **Razorpay test keys, GSTIN, legal name, address, SAC and tax rate** (names of the secrets come with BUILD 1; never in chat) | Simulated payments; invoices marked "TEST" |
| F-M7-5 | **Accountant:** invoice layout, signature on electronic invoices, series, credit notes, 8-year period | As §4, §5 |
| F-M7-6 | **Prices** of plan §13 as price list v1; Staffing and Enterprise by operator only | As the plan; flag off |
| F-M7-7 | **Better Stack account** (status page, phone alert) | Checks written, not connected |
| F-M7-8 | **Supabase paid plan with recovery window** and **Workers Paid** before M8 | Local proof only |
| F-M7-9 | **Self-serve sign-up** stays off until M8 | Off |
| F-M7-10 | **F-M3a-6** (daily roots and retention classes in M7): confirmed by this spec? | Yes |

## 14. What M7 needs from other milestones
M3b: `withdrawal_requests`, status purpose, `org_policies`, notice versions, voice prefixes. M4: list of its R2 keys and tables (its §5), failure state for damaged evidence, `pair_facts` delete rule. M5: transcripts, `needs_attention`, vendor `delete`. **M6:** decision time per session, appeal open/closed, confirmed flags and review state, shortlist state, attempt group for a new attempt, PDF renderer, audit rows for every report view, candidate projection. If M6 names these differently, Wave B adapts; Wave A does not depend on them.

## 15. Open
- OPEN-M7-1: production's second Cloudflare account and database (Q55) change names only; the runbooks use variables.
- OPEN-M7-2: correction of a wrong contact is an erase-and-reinsert, because contact rows are insert-once (A-026). Default: the new row and the deletion of the old one in one function.
- OPEN-M7-3: nomination under DPDP Rule 14 is handled by hand through the grievance contact.

# Spec — M7 · Commercial & compliance

- **Revision 1 (2026-12-22, docs-only SPEC chat C, branch `m7/spec`, base `ec7a7c7` = `m3a/integration` @ `83f42a1` + `m3b/spec` @ `9b9c5cc`).** Status: superseded by revision 2.
- **Revision 2 (2026-12-22, same chat).** Applies the three first reviews of `9039369` (spec-reviewer **SR-n**, database-reviewer **DB-n**, security-reviewer **SEC-n**; all in §1.6). Status: superseded by revision 3.
- **Revision 3 (2026-12-22, same chat).** Applies the confirming re-review of `ca360de` (BLOCK: 3 Blocking, 5 High; **R2-n**). Approved by the founder on 2026-12-22 (last lines). Status: superseded by revision 4.
- **Revision 4 (2026-12-23, branch `m7/spec`).** Takes in the corrected M7-9 (`4fccaa53`) and applies the review of 2026-12-23 against the finished M6 spec, the rulings for M4 and M5 and the merged code of M3b (**B-n, H-n, M-n, L-n, I-n, G-n**, §1.7). New choices: F-M7-15 to F-M7-22. The check DC-M7-8 said BLOCK. Status: superseded by revision 5.
- **Revision 5 (2026-12-24, same branch).** Applies that check of `dde97b19` (1 Blocking, 5 High, 5 Medium, 6 Low: **C-1** to **C-17**, §1.8) with the supervisor's rulings, and M6 at `e9325226`. **Not yet confirmed by a reviewer** (DC-M7-10). New choices: F-M7-23, F-M7-24; changed: F-M7-3 (sentence in the client pack), F-M7-11, F-M7-13, F-M7-16 to F-M7-18, F-M7-20.
- **[M3b]**, **[M4]**, **[M5]**, **[M6]** mark what is relied on from a milestone that is not closed. M4 and M5 are approved specs on `m4/spec` and `m5/spec` with the supervisor's rulings on `m4/prep` and `m5/prep`; M6 is an approved spec on `m6/spec` (read at `e9325226`); M3b is code on `m3b/integration` (read at `1869680a`). Everything marked is re-derived from merged code in M7 BUILD 1, as is every SQL body this spec changes.
- **New** marks what does not exist yet.

## 0. Sources and precedence
CLAUDE.md rules 1–9 > founder answers (`docs/build-notes.md` §0 and Q2, Q9, Q11, Q42, Q44, Q50, Q51, Q53 at `trace/m1/integration` = `d74a5cf`) > `docs/plan-conflicts.md` (#7, #8, #11, #12, #16) > ADRs (006, 007, 023, 025, 027, 029, 031, 034) > `docs/plan.md` (§2, §3.1 step 9, §3.4, §5 modules I, K, L, M, §8.2, §9.1, §9.2, §10, §11 #13, #14, #34–#37, #43, #45, §12, §13). Specs: `m0b-tenancy.md` (partitions, E9, M0B-DB-1), `m2-scheduling-invites.md`, `m3a` A-32, `m3b` §3.6, B-31, B-35; `m6-report-review.md` §4.3–§4.8, §5.2–§5.7, §11, §12.5, §14; `m4-prep` and `m5-prep` `spec-vs-code.md`; `m8-register.md` §7. Audit: A-026, A-044, A-045, A-060, A-067, A-097, A-106.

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
| Deletion removes a seeded attempt from Postgres, R2, logs and vendor stores (scan proves it) and writes a receipt | build-order | AT-M7-01, 02, 03, 28 |
| "Deletion ≤ 30 days including backups" | plan §5 L, §12 | AT-M7-04; restore replay drill deferred → M8 |
| Razorpay webhook signature verified; replayed webhook is a no-op | build-order | AT-M7-05 |
| Credit rule: standard 1, +1 voice/video, +1 code, unstarted 0 | build-order; plan §13 | AT-M7-06 |
| Packs have no auto-renew | build-order | AT-M7-07 |
| Invoice carries the buyer's GSTIN | build-order; plan §5 M | AT-M7-08 |
| System-caused failure auto-refunds | build-order; plan-conflicts #11 | AT-M7-09 |
| Client pack masks contacts, links expire; "50-candidate PDF zip in one click" | build-order; plan §5 I | AT-M7-10, 11; offered to customers only after F-M7-3 is answered |
| API keys scoped per workspace and rotatable | build-order | AT-M7-12 |
| "Signed webhooks, idempotent"; OpenAPI published | plan §5 K | AT-M7-13, 14 |
| Consent ledger; retention engine; DSR | plan §5 L | AT-M7-15, 16, 17 |
| Who viewed, by role and organisation | build-order; plan §2 | AT-M7-18 |
| Roles, teams, locked defaults, audit log | plan §5 L | AT-M7-19 |
| ABH-80 status page, backups, DR runbook | build-order; plan-conflicts #16 | AT-M7-20 (artefacts); drill and phone alert deferred → M8 |
| Withdrawal requests of M3b reach `done` | m3b §3.6, B-27 | AT-M7-03, 28 |
| Carried: daily chain roots, retention classes, partition horizon, consent IP, `idempotency_keys` expiry, dead-letter handling | m3a A-32; Q50, Q51, Q53; m0b; A-060, A-106 | AT-M7-16, 21, 22 |
| From the register of deferred gates (`m8/spec` §7): last owner, stage label of a withdrawal, settings read by M6's jobs, notice v4, calibration set | m8-register §7 | AT-M7-02, 03, 09, 10, 19, 23 |

### 1.3 Out of scope (owner)
Report, decisions, notices, appeals, PDF renderer, candidate report view (**M6**) · live payments, production, real customers, restore and incident drills (**M8**, founder) · client workspaces with their own credits, re-billing report, Zoho/Naukri (**M12**) · security pack, VAPT (**M13**) · SSO, sender domains, more languages, identity add-on (**Phase 2**) · subscriptions for Staffing and Enterprise plans, the campus price, staffing overage and purchase orders: set by an operator command, invoiced like a pack · logo upload and branding defaults beyond the pack's logo (**M12**).

### 1.4 Lead decisions
| # | Decision | Why / source |
| --- | --- | --- |
| M7-1 | **One inventory of personal data.** `private.data_inventory` names every table, R2 prefix, Durable Object class and vendor store with class, subject path and delete method. The list for BUILD is §5.1. A catalog test fails when a table with `org_id` or a new R2 prefix is missing. This replaces a `retention_class` column on every table. | Q51 aim ("no backfill"), F-M3a-6 |
| M7-2 | **Retention classes and defaults** (§4.1) are data with a version. An org may only shorten them. | plan §10.2; plan-conflicts #7 |
| M7-3 | **Erasing means deleting rows and objects**, not flagging them. What stays: the receipt, audit rows (ids only) and billing lines (a random billing id, never the session id). One exception for early class deletion: when pictures or recordings are due before the rest, their bytes go and the `media_objects` row stays with `erased_at` until the `results` class is due, because flags, signals and transcripts point to it. | plan §5 L; DB-4, DB-7 |
| M7-4 | **Three roles, five database steps, no bridge between quality and integrity.** `trace_privacy_worker` (**new**, own login, the last of ten Hyperdrive configurations) erases the neutral rows; the existing quality and integrity workers each erase their own side, the public tables of that side included, through functions that take a job id only (§5 Functions). The two sides alternate in M6's delete order, and no function reaches both lists of MT-18. No role gets a table DELETE grant. | MT-5c, MT-7, MT-14, MT-18; ADR-031 am. 2; DB-1, H-5 |
| M7-5 | **Append-only stays true for everybody else.** A table without any grant, `private.erase_marks (xact_id, org_id, invitation_id, session_id, candidate_ref_id)`, is written only by the erase functions and matched on `pg_current_xact_id()`; each of them deletes its own mark as its last statement, so no mark outlives its transaction; each guard listed in §5, Guards, allows DELETE for exactly the marked subject. Two UPDATEs are allowed under the mark, each once: `media_objects.erased_at` from null, and `withdrawal_requests.status` from `recorded` to `processing`. Every other UPDATE stays refused; `audit_log` has no exception. A role test or a session setting would not do: guards run as their owner, and any role can set a setting. The owner's revoked DELETE right is granted back on the tables that §5.1 marks. | m0b; audit A-045; DB-2, H-4 |
| M7-6 | **Order: outside first, database last.** Durable Objects → R2 → vendors → Postgres → scan → receipt. The database rows are the map to the rest, so they go last; each step is idempotent and restartable. | failure safety |
| M7-7 | **Due dates count the backups.** Primary data is gone by **day 16**; the longest copy (daily copy 14 days, database recovery 7, **at most 14**, M8's `journal/` 14) then ends by day 30. The job starts at once in practice. The daily look into the log files (§4.3) comes after that and lengthens nothing. If DC-M7-2 shows that a purged Durable Object can still be restored for 30 days, the session object encrypts its content with a key held in Postgres that the job destroys first. | plan §12; outside facts; DB-12 |
| M7-8 | **A restore must not bring people back.** Each deletion writes two lines (opaque ids only) to the locked ledger bucket, one when it begins and one when it is finished; the restore runbook replays the ledger before the database serves traffic. | plan §12 |
| M7-9 | **Holds.** **Recourse:** a recourse hold exists exactly while `private.session_recourse(session).open` is true. It is computed at each step and never stored as a row. It covers the check, the notice, the 72 hours, the second reviewer, an upheld flag until the employer has decided, and an appeal, and ends at the latest **12 months after the test**, the plan's longest period: from then on `open` is false, the case closes as `not_used`, and no decision against the person can rest on it any more, so rule 4 is kept in the candidate's favour (F-M7-23). It only stops deletion: it hides nothing and is shown to nobody before a notice has arrived. `outcomes` and `decision.recorded` read only `session_stage`, the client pack only `review_finished` when it is made and `pack_visible` when it is viewed; `session_recourse` serves holds and deletion only. **In `late_review`** (open, although `decided_at` is set) the hold moves no date and stops no request: the plan lengthens a period only while an appeal is open, none is open there, and pictures that stay longer would announce an unchecked flag (F-M7-19). **Legal:** set by an owner, one session at a time, with a reason and an end date of at most 90 days; after 180 days in total only Trace's operator can extend it, on a written ground, each time by at most 90 days. All legal holds of a person together last **at most 12 months**; longer only on a written ground of the founder, which is recorded with the hold (F-M7-23). During a **legal** hold the media are hidden from everyone except the people who decide, and the candidate is told at the start and at each extension, whoever makes it; a recourse hold sends nothing. **Both** pause the classes `media`, `voice`, `events` and `results` of that session. None can be set once erasing has begun; the hold is checked again in the transaction that sets the mark (§4.2). **What the candidate reads:** the status page states the rule of each class in the same words for everybody, never a computed date, because a hold would move it, and shows no picture or recording longer than it would without a hold (§4.1). After a notice has arrived it adds "kept while your reply or appeal is open", for a legal hold "kept for a legal reason". So no unchecked flag is given away. **Stalled review:** 30 days without progress mails the org's admins, 60 days Trace's operator (F-M7-13). No reminder about a stalled review goes to an org's admins while the case is in `late_review`: a mail would announce an unchecked flag. | plan §10.2; DB-13; M6 §14; H-1, H-2 |
| M7-10 | **No decision recorded** → media 90 days after submission, or after the suspension for a session that never ended. A recourse hold beats this limit for the stored files, not for what the candidate is shown (F-M7-11, F-M7-24, K-9). A decision on the newest attempt counts for every attempt of the person. | plan §10.2 "90 days at most"; F-M7-2; SR-1, SR-13 |
| M7-11 | **The one-year rule** (DPDP Rule 8(3)) conflicts with early erasure once it applies. The plan's rule is what M7 builds. A sealed one-year store is **not** built or designed here: it depends on counsel's answer, which is needed before 13 May 2027 and before real customers. | F-M7-1; SR-6 |
| M7-12 | **Trace is the processor.** A request from a candidate is executed by Trace and shown to the employer; the employer can add a legal hold (M7-9) but has no "refuse" button. **When it runs:** it waits only while `decided_at` is null, and at most 90 days after submission (or suspension); after that day it goes on waiting only if a message about an observation has reached the candidate (M6's `candidate_state` is not `none_used`) and the recourse is open, and at most until 12 months after the test. The page then also says: "If you do not want to wait, you can withdraw. Then we delete at once, and no decision can use the observation." Once a decision is recorded it runs, also in `late_review`; the erase mark closes the case as `not_used`. The person's right to deletion wins over evidence that nobody has judged (F-M7-15, F-M7-16). Without a started test there is nothing to wait for. | plan §10.2 "after the decision", §10.3; H-1 |
| M7-13 | **Withdrawal does not wait for a decision:** processing stopped in M3b, and M7 deletes at once. It ends an open recourse, because no decision about the person can follow any more. With a withdrawal request the SessionDO's answer decides whether the test has ended, not the row (§4.2 step 1). Only a legal hold is stronger: then everything is locked away from the org and deleted when the hold ends (F-M7-14). | m3b F-M3b-4 (approved); R2-7; M-1 |
| M7-14 | **Credits are an append-only ledger** with lots that expire after 12 months, oldest first. One charge per attempt group, at the first mirrored start. | plan §13; ADR-023; Q42 |
| M7-15 | **Billing never touches a running test.** A start with no credit is allowed and becomes debt. New invites stop when the balance is 0 or below, or when unstarted invitations exceed twice the balance; warning at 20 % left. (F-M7-12) **A successor attempt [M6] is never blocked:** neither by balance, debt nor the limit on open invitations; it keeps `billing_ref`. | ADR-016; register #39; SR-9; Q42; M-6 |
| M7-16 | **System-caused** is a closed list (§4.4). Everything else is a manual adjustment by an operator. | plan-conflicts #11 |
| M7-17 | **`Payments` interface** without any subscription, mandate or token method, so auto-renew cannot be built by accident. Razorpay adapter with test keys only: a key not starting with `rzp_test_` is refused until M8. | build-order; AUTOPILOT §3 |
| M7-18 | **A webhook is a hint, the API is the truth:** after a valid signature the job fetches the payment from Razorpay and credits only `captured` with the right amount, currency and order. The signature covers the body, not the event-id header, so the protection against double credit is the ledger key `purchase:<payment_order_id>` and a unique payment reference; the event id only saves work. The browser sends a pack id, never an amount. Refunds and chargebacks made at Razorpay are fetched too and reversed in the ledger, into debt if the credits are used. | Razorpay docs; SEC-5, SEC-14 |
| M7-19 | **Invoice = immutable record + HTML page** (print to PDF in the browser). Numbers come from a gapless series per financial year. A signed or electronic invoice needs the accountant's word (F-M7-5). | CGST Rule 46 |
| M7-20 | **Client pack** (§4.5): only candidates for whom M6's `private.review_finished` is true when the pack is made (each view asks `private.pack_visible`, §4.5), and only when their notice names client packs (F-M7-21). **No pack is offered before the founder has answered the sentence of F-M7-3;** it shows name, Answer Quality, a one-line summary, and for integrity the same sentence for everybody. No contact, no media, no flag, no band, no counterpart. No CV: Trace does not store CVs. | plan §2, §5 I; rules 1, 2, 4, 5; F-M7-3; SR-2 |
| M7-21 | **Public API** = a separate route group with its own auth, on the same Worker; keys are random 256-bit secrets stored as SHA-256, bound to one workspace, with scopes, expiry and overlap rotation. It can never reject, shortlist, decide or read media. | plan §9.2; rule 2 |
| M7-22 | **OpenAPI 3.1 is generated** from the zod contracts with zod's own JSON Schema export; no new dependency. CI fails when the published file differs. | ADR rule |
| M7-23 | **Webhooks carry ids and states, no personal data**, signed by Standard Webhooks, from a transactional outbox. | plan §9.2; data minimisation |
| M7-24 | **Chain roots:** each night a Merkle root over the final chain heads of the day goes to the locked bucket for 12 months; every session keeps its own path in `proof.json`. Erasing one session removes its path and leaves the others verifiable. | Q50; SR-12 |
| M7-25 | **Daily copy** of reports and decisions from Supabase to R2 (a second provider), kept 14 days. Quality and integrity go into separate files, written by their own workers with write-only bucket credentials. Each day's data key is wrapped by a KMS public key; only the restore role, used by a person, can unwrap it. | plan §10.1 "daily copy"; rule 1; SEC-7 |
| M7-26 | **ADR-040** records Better Stack (status page, uptime, on-call) as sub-processor: it receives only health results. **ADR-041** records Razorpay. | CLAUDE.md stack rule; ADR-027 |
| M7-27 | **Self-serve sign-up** (Q9 "arrives with billing in M7") is not in the build-order text and is not built: orgs are still created by the operator script. Owner: after the beta, before M13. | SR-6; F-M7-9 |

### 1.5 Conflicts between sources
| # | Conflict | Resolution |
| --- | --- | --- |
| K-1 | Media deleted 30 days after the decision, erasure on request (plan §10.2) vs DPDP Rule 8(3), one year at least | M7-11, F-M7-1 |
| K-2 | Plan §10.2 "decisions and audit 12 months" vs GST 72 months | Billing is its own class; it holds no candidate data |
| K-3 | Q51 tags "now" vs M3a A-32 | M7-1 |
| K-4 | Plan §2 Client Viewer sees "CV" vs no CV in the product | M7-20 |
| K-5 | Plan §9.2 `integrity.review_needed`, `appeal.opened`, `appeal.decided` to outside systems vs rules 2 and 4 | All three are dropped: each tells an outside system that a person was flagged. Five events remain: `invite.delivered`, `session.started`, `session.submitted`, `report.ready`, and `decision.recorded`, sent when `private.session_stage` becomes `advanced` or `not_advanced`; an open recourse neither delays nor stops it. `decision.recorded` is also sent with `state: null` when `session_stage` returns to null, whatever the cause. `report.ready` is sent when the quality card is attached to the report (F-M7-3) |
| K-8 | Deletion within 30 days of a request vs waiting for an open decision or recourse | The 30 days run from the end of the wait (M7-12); the candidate reads the rule, in the same words for everybody (F-M7-11, F-M7-15, F-M7-16) |
| K-9 | Plan §10.2 "extended only while an appeal is open" vs a hold that starts with the first check (rule 4; F-M7-11) | F-M7-11 stands: before a decision the hold covers the whole recourse. It is **longer than the plan** where a check is still open, or an upheld flag has no decision yet, 90 days after the test, and never longer than 12 months after the test (F-M7-23); the candidate's page and download are the same as without a check (§4.1, F-M7-24). After a decision the plan's words hold (M7-9, `late_review`) |
| K-10 | Plan §10.2 "event logs 12 months" vs M4's line "`edits.ndjson` … deleted in the same step as `responses`, `mirror.json`, `chain.ndjson`" | The plan's date wins: the edit log goes with the class `events`, 12 months after the test, even if the decision came later. What M4's line protects stays true: the salts never outlive an answer (§4.1) |
| K-11 | Build-order "who viewed, by role and organisation" vs rules 4 and 5 as M6 reads them | Role only from the moment the candidate can know of a check (§4.11, F-M7-20) |
| K-12 | Register "the data download lists everything that was recorded, unused flags included" vs "nothing announces an unchecked flag" | §4.12, F-M7-18: a flag is listed once it is settled, 30 days after the decision; without a decision nobody gets a list |
| K-13 | Plan §10.2 "the candidate can see every stored image" vs "nothing announces an unchecked flag" | From the day a file would go without a hold nobody is shown it any more, until a notice has arrived (§4.1, F-M7-24) |
| K-6 | Plan §12 RTO 4 h vs plan-conflicts #16 | RPO ≤ 2 min, RTO ≤ 2 h |
| K-7 | Api route guard forbids words such as `decision`, `appeal`, `reject` vs plan §9.2 "read decisions" | Public paths use `outcomes`; event names are data, not routes |

### 1.6 Findings of the first reviews → place
| Finding | Where |
| --- | --- |
| SR-1, DB-13 | M7-9, M7-10, K-8, F-M7-11 |
| SR-2 | M7-20, §4.5, §4.6, K-5, F-M7-3 |
| SR-3, DB-4, DB-10 | §4.3, §5 "Fate of request rows" |
| SR-4, DB-12 | M7-7, K-8 |
| SR-5 | §4.3 |
| SR-6 | M7-11, M7-27, AT-25, AT-26 |
| SR-7, DB-11 | §5 Functions |
| SR-8 | §11, §14 |
| SR-9, DB-8, DB-9 | §4.4, M7-15, F-M7-12 |
| SR-10 to SR-17 | §4.1, §4.2, §4.6, §4.9, §6, §12, §13, M7-24 |
| DB-1, DB-2, DB-3, DB-5, DB-6, DB-7, DB-14, DB-15, DB-22, DB-23 | M7-3 to M7-5, §4.1, §4.2, §5 |
| DB-16 to DB-21 | §4.7, §4.9, §5 |
| SEC-1 | §4.6, K-5, F-M7-3 |
| SEC-2, SEC-12 | §4.10 |
| SEC-3 | §4.2, §10 |
| SEC-4, SEC-9, SEC-13, SEC-15 | §4.6 |
| SEC-5, SEC-14 | M7-18, §4.4, §6 |
| SEC-6 | §4.7 |
| SEC-7 | M7-25 |
| SEC-8 | M7-9 |
| SEC-10, SEC-11 | §4.5, §4.2 |
| SEC-16 | M7-27 (not built) |
| R2-1 | K-5, §4.6, F-M7-3 |
| R2-2, R2-3, R2-4, R2-5, R2-12, R2-13 | §4.2, §4.3, M7-8 |
| R2-6, R2-7, R2-11 | M7-9, M7-13, F-M7-13, F-M7-14 |
| R2-8, R2-9, R2-10, R2-14 | §5, §6, §4.4 |

### 1.7 Findings of the review of 2026-12-23 → place
B, H, M, L = the review's Blocking, High, Medium, Low; I = missing from the deletion inventory; G = sentences of the register of deferred gates (`m8/spec`, `specs/m8-register.md` §7).
| Finding | Where |
| --- | --- |
| B-1 Outsiders can learn of an unchecked flag | M7-9, M7-20, K-5, §4.5, §4.6, AT-10, 13, 14 |
| H-1 `late_review` leaks inside M7 | M7-9, M7-12, K-8, §4.1, RLS matrix, E2, E25, AT-16, 17, F-M7-15, F-M7-16 |
| H-2 The recourse hold ends too early | M7-9, `holds` in §5, I-M7-7, AT-16; its effect after a decision: K-9, F-M7-19 |
| H-3 Early classes delete the wrong files | §4.1, §4.2 step 0, §5.1, K-10 |
| H-4 Media retention cannot run | M7-5, §4.2 step 1 (`private.erase_state`), §5 Guards, RLS matrix, AT-23 |
| H-5 The erase order breaks MT-18 | M7-4, §4.2 step 5, §5 Functions, §5.1, AT-23 |
| H-6 The viewer list announces checks | §3, §4.5, §4.6, §4.11, K-11, `cand_viewers` in §5, AT-18, F-M7-20 |
| H-7 One attempt only | §4.2 "One job per attempt", `deletion_jobs` in §5, §7, E26, AT-03 |
| H-8 The receipt never reaches a person who withdrew | §3, §4.2 steps 1 and 5, §4.3, §5, §6, §11, E27, AT-28 |
| H-9 The log scan fails healthy jobs | §4.3, §7, §10, E28, AT-03 |
| H-10 Never started, no due date | §4.1, §4.9, E29, AT-16, F-M7-17 |
| M-1, G (C-92) | M7-13, §4.2 step 1, I-M7-2, E30, AT-03 |
| M-2 | §4.2 "Causes", §4.9, E31, AT-03 |
| M-3, M-4 | K-5, §4.6, AT-13 |
| M-5 | §4.12, §10, AT-17 |
| M-6 | M7-15, §4.4, AT-06 |
| M-7 | §11, §14 |
| L-1 M6 "has no spec" | head of this file, §14 |
| L-2, L-3 | §11 |
| I-1 to I-5 (M3b, demo outbox, M4, M5, M6) | §5.1 |
| G: viewer list · data download · org settings · every attempt | §4.11 · §4.12, F-M7-18 · §4.8 · §4.2 |
| G: calibration set · notice v4 · last owner · no refund while a person grades · review on day one | §5.1 · §4.5, §4.7, F-M7-21 · §4.8 · §4.4, F-M7-22 · DC-M7-8 |

### 1.8 Findings of the check DC-M7-8 (`dde97b19`, 2026-12-24) → place
| Finding | Where |
| --- | --- |
| C-1 A shortlisted person vanishes from a live pack | M7-9, M7-20, §4.5, §5 Functions, I-M7-8, E34, AT-10, F-M7-3 |
| C-2 The receipt mail is cancelled and the deletion waits for ever | §4.2 steps 1 and 5, §4.3, E27, AT-28 |
| C-3 `erase_only()` stops ordinary deletes | §5 Guards, §5.1, AT-23, §14 |
| C-4 The hold check against MT-18 | M7-9, §4.2 "Causes" and step 0, §5 Functions, AT-23 |
| C-5 A hold without end | M7-9, M7-12, K-9, I-M7-7, `holds` in §5, E35, AT-16, F-M7-11, F-M7-14, F-M7-16, F-M7-23, §14 |
| C-6 Pictures and download on day 91 | M7-9, M7-10, K-9, K-12, K-13, §4.1, §4.12, `class_due` in §5, E33, I-M7-8, AT-17, F-M7-13, F-M7-18, F-M7-24, §14 |
| C-7 Subject path through a result table | §5 Guards, §5.1, §14; `candidate_ref_id` on the mark (M7-5) |
| C-8 The unique index forbids the successor job | §4.2, `deletion_jobs` in §5, §7, AT-03 |
| C-9 `erase_marks` in no inventory row | M7-5, §5.1 |
| C-10 `private.erasing` after the job | `erase_state` and `erased_subjects` in §5, §5.1, E5, AT-03, §14 |
| C-11, C-17 The photo of somebody who never started | §4.1, AT-16, F-M7-17 |
| C-12 | §4.2 step 6 |
| C-13 | M7-7, §4.2 "Causes", §4.3, §4.8, §4.9, §5.1, E22, AT-26, DC-M7-4 |
| C-14, C-15, C-16 | §5.1, M7-a |
| Viewer list after `advanced` (supervisor; M6 S-n) | §4.11, `cand_viewers` in §5, AT-18, F-M7-20 |

## 2. Users and permissions
Owner: billing, plans, legal hold (owner only), delete org request, all admin rights below. Admin: users, teams, roles, locked defaults, retention (shorter only), API keys, webhooks, requests from candidates, audit log. Recruiter: client packs for their workspace; read credits left. Reviewer, hiring manager: nothing new. Client viewer: a link, never an account. Candidate (portal token **[M3b]**, purpose `status`): own data export, deletion and correction request, grievance, who viewed (§4.11). Holder of a receipt link: state and receipt of that deletion, nothing else. Operator (Trace): price lists, manual adjustments, plan changes, an erase after a withdrawal that could not be recorded, each audited and shown to the tenant. API key: one workspace, listed scopes, never an owner function.

## 3. Screens
- **Candidate status page:** "Your data" with what is stored and the rule for how long (§4.1; never a computed date), "Download my data", "Ask for a correction", "Delete my data" (dialog with consequences, confirmation as in M3b's withdrawal), request state, "Who looked at your report" (§4.11; never a name), grievance contact and Trace as processor. EN and HI.
- **Withdrawn screen and receipt page:** the answer to a withdrawal and the withdrawn screen of M3b show "Receipt of your deletion", a link to `/r#<token>` (§4.3). The page shows the state and later the receipt; EN and HI, no account, no index, no third-party request.
- **Recruiter app:** Settings → Users and teams · Candidate policies (locked defaults) · Data requests · API and webhooks · Audit log · Billing (credits, buy, invoices, GST details, usage) · Holds. Drive page → "Client pack".
- **Client pack page** (`/p#<token>`, no account, no index, no third-party request): title, the sending firm's logo and name, expiry date, candidate list.

## 4. Behaviour

### 4.1 Retention classes (`retention-v1`)
The files and rows of each class are listed by name in §5.1.
| Class | Holds | Kept until |
| --- | --- | --- |
| `media` | start photo, stills, clips: every key under `media/{org}/{session}/` that is not under `voice/` | decision + 30 days; no decision: submission + 90 |
| `voice` | voice and follow-up recordings (`media/{org}/{session}/voice/`), their parts (`voice-parts/{org}/{session}/`), transcripts (files under `sessions/{org}/{session}/transcripts/`, and their rows) | same; never more than 90 days after submission unless a hold |
| `events` | event and edit logs, replay files, notes, warm-up and probe files, signals, comparison keys, outages, diary, nudges | 12 months after the session ended |
| `results` | answers, chain and mirror, scores, cards, timeline, reports, calls, notices, decisions, consents, sessions, accommodations | 12 months after the session ended, or after the last decision if that is later |
| `contacts` | candidate contacts | with the last invitation of the person in the workspace; else 12 months after the last activity. The encryption key belongs to the whole org and is not destroyed |
| `blocked` | under-18 invitation records with their contact, unless the person has another invitation | 30 days |
| `audit` | `audit_log` | 12 months, dropped by whole monthly partition |
| `billing` | ledger, payments, invoices | 8 years† (covers the 72-month rule) |
| `ops` | idempotency keys, message events without a match, webhook deliveries, dead letters, preview links | at most 90 days, per row type (§5.1) |
| `none`, `staff` | settings, tests, bank, templates; accounts of members | no candidate data; with the org |

**Why `events` and `results` stay two classes.** Plan §10.2 gives event logs 12 months and decisions 12 months. The first runs from the test, the second from the decision, so event logs are due earlier. What a report or a check still needs (answers, timeline, chain, mirror, final answers, proof) is in `results`. The report then says "The replay was deleted on <date>", as it does for pictures.
**The salts of `edits.ndjson`** never outlive `responses`, `mirror.json` or `chain.ndjson`: a job for the whole person removes all four in one step, and the class `events` removes the edit log, salts included, on the same day or earlier. Without its salt a chain leaf confirms no guess.
**Invitation without a session row** (consented and never started, or never came): `media` 30 days after it expired, was revoked or its drive was closed or cancelled, and never more than 90 days after the last day on which the person could have started; the rest 12 months after the invitation ended. As long as the invitation can still start, nothing is deleted and no class mark is set, so a start late in a long drive finds its photo and can store its files. The nightly job lists invitations, not only sessions; "expired" is read from `expires_at`, because nobody has to set the status (F-M7-17).
**Several attempts:** a decision on the newest one counts for all; an attempt that never ended keeps its own limit of 90 days after the suspension if that is earlier.
Extended only by a hold (M7-9), at most until 12 months after the test for a recourse. "After the last decision" counts the last one that was ever recorded, also when it was taken back. A session whose date a recourse moves gets no job row before the recourse has closed, so no list of jobs shows it. The nightly job writes what is due into `deletion_jobs` with cause `retention`; it uses the same pipeline as a request, limited to the classes that are due.
**What the candidate is shown never depends on a hold.** From the day a class would be due without a hold (`private.class_due`, §5), its pictures, recordings and transcripts are no longer shown to the candidate and are not in the download, until a notice has arrived. The files themselves stay while the hold stands, for the people who check. When a notice arrives they are there again, as long as the recourse is open. The page then says "No longer shown here" to everybody, never "deleted on <date>", because for some the file still exists (F-M7-24).
**What the status page says, the same words for everybody:** "Pictures: shown here until 30 days after the employer's decision, or 90 days after the test if there is none. Voice answers: the same, at most 90 days after the test. Then they are deleted. Event logs: deleted 12 months after the test. Answers, results and decisions: 12 months after the test or the last decision. We keep something longer only while a review or an appeal is open, at most until 12 months after the test, or for a legal reason."

### 4.2 Deletion pipeline
`queued → running(step) → scanning → done`, or `blocked(hold)`, or `failed` (alert after 3 tries; never silently closed), or `superseded` by a job for the whole person.
**Causes.** A job is created only by DEFINER functions from a cause they check themselves: a request, a withdrawal, a due date, an org closure, or an operator's command. The command exists for one case: the api refused a withdrawal for good, so no `withdrawal_requests` row exists (M3b W1-22, alert `withdrawal.unrecorded`). `scripts/ops/erase-invitation.mjs` reads the record in the InviteOtpDO first, needs a ticket number and is audited. It **records the withdrawal before it deletes**, with the same effects as the candidate's own; where the database can hold no such row (no consent was ever stored), the audit row with the ticket stands for it. No role can insert a job. **The hold is read in one place, `private.erase_mark`** (privacy login; reads the legal holds and `session_recourse`, no quality table; a recourse counts only while `decided_at` is null, M7-9), in the transaction that sets the mark, under the locks in M6's order (M6 §5.3). After the mark no legal hold can be set, and for a whole-subject job no case can open, because every insert for the subject is refused. The five erase functions read `deletion_jobs`, `private.erase_state` and their own side only: no mark for this job and class, no delete. So a function of the quality side never asks for a hold (MT-18).
**One job per attempt.** A request or withdrawal creates one job per invitation of the `attempt_group_id` **[M6]**, locked in `invitation_id` order; `done` is shown when all are done. The jobs share a `request_group`. If one attempt has to wait, all wait; step 1 marks all of them in one transaction, and no job begins a step before all have ended the one before, so no session object can still hand its content to a successor. Until M6 has added the column, the group is the one invitation.
Steps:
0. **Early classes** (`media`, `voice`, and `events` when it falls due before `results`) use a smaller path: one mark per class (`media_since`, `voice_since`, `events_since` in `private.erase_state`) that blocks only new writes of that class. The mark is refused while a hold stands. A recourse that opens after the mark does not bring the class back: the files are going already, and M6 E29 says what a flag without its picture may still do. Then, for that class only: files by the prefixes and names of §5.1 (`media` lists `media/{org}/{session}/` and leaves `voice/` out), vendor copies (`voice`), the rows §5.1 names, each deleted by the login of its side, and the scan. `media_objects` rows stay and get `erased_at`. `events` also empties the `SessionDO`, because everything a report needs is in R2 and Postgres by then. Decisions, notices, replies, holds and appeals go on as before. Everything below is for whole-subject jobs.
1. **Mark:** `erasing_since` is set in `private.erase_state` under a lock on the invitation and session rows (session not running, no hold). It is a table of its own because `invitations_guard` refuses every change of an ended invitation and `sessions_guard` every one that is not the mirror's. **Is the test over?** Normally the row says so. With a withdrawal request the SessionDO's answer decides, not the row: the job asks it first, because the row still reads `in_progress` when the last message was lost, and the request's `stage` can be the wrong label (C-92); `stage` is never read. In the same transaction an intent line goes to `private.ledger_outbox`, the outbox of the locked ledger, so a restore during the erase still knows about it; step 2 waits until that line is in R2. The mail with the receipt link is planned when the job is created, **before** this step, because no child row can be added after it. From here BEFORE INSERT guards on every child table (except `message_events` of the receipt mail, which go with it in 5.5), all jobs before they write to R2, and all sweeps refuse this subject; that includes pair facts written by another session's compare job. The mark is durable, so the later steps may run in separate transactions.
2. **Durable Objects** through a named `WorkerEntrypoint` of the edge Worker (the `CandidateRpc` pattern; no HTTP route), which takes only a job id, reads the target from the database through the caller's answer, and whose DO refuses a running session: `SessionDO.purge(jobId)` and `InviteOtpDO.purge` (both objects are addressed by the invitation id, so an invitation without a session has them too): `deleteAll()`, alarm removed, a tombstone without content so that a late request gets 410. `BoardRpc.forget` **[M6]** for every attempt. In dev and staging also `DemoOutboxDO.forget(candidateLabel)`. `MediaLinkDO` lives in the api with one object per link, so it cannot be found by session: each link object deletes itself by alarm one hour after its 5-minute life (A-067).
3. **R2:** list and delete by prefix, never from the database list alone, for **every session of the group** (a successor's prefix holds copied voice files): `media/{org}/{session}/`, `voice-parts/{org}/{session}/`, `sessions/{org}/{session}/`, `exports/{org}/{invitation}/`, and every pack zip that contains the person; no export or zip is built once the mark is set. The session id is `invitations.session_id`, which exists from the consent on, also when no session row does. This also catches orphans such as `start_photo.upload.jpg` (A-044).
4. **Vendors:** per adapter `forget(ref)`: STT job copies (by the quality login, which alone reads M5's `vendor_jobs`), message provider records where the provider offers it; otherwise the receipt names the provider's own period.
5. **Postgres, five idempotent transactions in M6's order** (M6 §14; tables in §5.1): (1) integrity login, `private.erase_review(job)`: redactions, calls, notice flags, replies, resends, notices, submissions, flags, case; (2) privacy login, `private.erase_reports(job)`: pack items, report versions, releases, selections, then selection events, reports; (3) quality login, `private.erase_quality(job)`: reasons, cuts, manual grades, grading items, triage commands, speaking cards, progress, quality cards, `quality.*`; (4) integrity login, `private.erase_integrity(job)`: stage commands, timeline, integrity cards, media checks, `integrity.*`, pair facts and match keys included; (5) privacy login, `private.erase_public(job)`: the rest, with after-test links and attempt requests before the invitation. **Step 5 waits until the receipt mail has a final state** (`sent`, `delivered`, `bounced`, `complained`, `failed`, `cancelled`) or does not exist, because the address goes with it, and never longer than 48 hours after step 4; then it goes on and the receipt says that the mail did not go out. Bulk commands of M6 name nobody and stay. In Wave A the split is built with transaction (1) empty and only `reports` in (2). The order is generated from the foreign keys and checked by AT-02, not kept by hand. The quality and integrity logins delete the `idempotency_keys` rows of their own scopes; (5) deletes the person's rows of every other scope, `session_mirror` included. (5) also gives a booked seat back, adds the erased exposure events to an anonymous count per item, and deletes the `candidates` row and its contacts under a row lock when no invitation refers to it any more. In the same transaction (5) writes the hashes of `private.erased_subjects` (§5).
6. **Scan:** a second, independent pass (§4.3): `private.scan_public`, `scan_quality`, `scan_integrity`, each executable by one login only, each writing a count to the job. `scan_quality` and `scan_integrity` also read the public tables of their side; `scan_public` reads neutral tables only (MT-18).
7. **Receipt and ledger line.**
**One job works on a subject at a time** (two partial unique indexes, §5 `deletion_jobs`). A new cause widens the classes only while the job is `queued`; otherwise it makes one more job in state `queued`, which starts when the other has ended. A whole-subject job takes over a `failed` or `blocked` early-class job of its subject (that one becomes `superseded`). **A withdrawal never fails because a job cannot be made:** the nightly job makes the missing one. A retention job records completion per class, so a session whose media are done is not picked up again for media.

### 4.3 Scan and receipt
The scan looks for the session id, invitation id and candidate id, and for the blind indexes when the candidate row was deleted (ignoring other living candidates with the same phone), in: every inventoried table (generated query), except the columns that the inventory lists as allowed to keep an id (audit log, `deletion_jobs`, `event_outbox` until its own cleanup, `previous_invitation_id` and `attempt_group_id` of a later attempt), all R2 prefixes of step 3, the DO tombstones, M8's prefix `journal/{org}/{invitation}/`, the last 7 days of Workers Logs through the observability API (staging and later production; locally a captured log file), and vendor stubs. A hit in a table, a file, an object or at a vendor → `failed`. The journal is locked for 14 days and nobody can delete in it: there the scan asks only that nothing was written after step 2, and the backup end date on the receipt counts from its last line.
**Logs are different,** because ordinary lines of a healthy test carry the session id (for example `queue.quality_ended`) and live 7 days. A log hit is not a failure: the job stays `scanning`, the log part repeats daily, and it fails only if a hit remains 8 days after step 5. M7's own lines carry the job id only, and a Worker that refuses something because of the mark logs a constant code without an id, so that a late message starts no new count. For an `org_close` the log part runs once for the batch, not once for each person. A job for an early class has no log part: the person's data still lives, and so do its log lines. Meanwhile the receipt page says "Deleted. The last check of our log files ends on <date>."
`deletion_receipts` (**no personal data**): receipt number, cause, classes, counts per store, requested, finished, backup end date, policy version, what was kept and why.
**Receipt link** `/r#<token>`: the token is an HMAC-SHA-256 of the invitation id under a versioned secret of the edge and jobs Workers. So the answer to a withdrawal, the withdrawn screen and the mail show the same link, also while Postgres is down, and nobody stores it: the job keeps only its SHA-256, valid 12 months. It shows the state of the whole `request_group` and later the receipt, and needs no invitation. The page posts it to the edge (`POST /v1/receipt`, `LINK_LIMITER`, `no-store`), which asks `private.receipt_state`. An unknown token reads "Nothing here yet. If you have just asked, look again in a few minutes."
**Mail:** purpose `deletion_receipt` is the one mail allowed after a withdrawal and under an erase mark, in any drive state. M7 re-derives what stops it today: the purpose and key CHECKs of `outbound_messages` and `message_templates`; `withdrawal_requests_apply`, `plan_messages` and `drives_cancel_messages`, which cancel planned messages (each leaves the purpose `deletion_receipt` alone); `plan_one`, which writes nothing after a withdrawal (the job has its own insert, `private.plan_receipt(job)`); `message_send_context` (answers `withdrawn`), `mark_send_started` (drive not scheduled), and the consumer's `invitation_closed`. It never carries the test link. **An invitation without a drive gets no mail:** it has only a test address (`contact_email` accepts `@example.test` alone) and `outbound_messages` needs a drive; its link is on the screen, and step 5 does not wait. A retention job sends no mail.

### 4.4 Credits
Ledger entries: `purchase, grant, consume, refund, expire, adjust`; `credit_allocations (entry, lot, credits)` says which lots an entry touched, so one charge can use two lots, oldest first. `billing_accounts` has one row per org; every entry locks it `FOR UPDATE` and stores the new balance. A start without credit is recorded as **debt** on the account; the next purchase or grant pays the debt first, and expiry never touches paid debt. Price of an attempt = 1 + 1 if the version has a voice or video section + 1 if it has a code section, computed once from the pinned test version. Charged by the job `billing_charge` after the first `start` mirror of the attempt group: `(org, billing_ref, 'consume')` is unique, so re-mirrors, resumes and a new attempt after a hold (Q42) cost nothing more; a sweep finds started attempts without a charge. `billing_ref` is a random id stored on the session. A successor attempt **[M6]** copies the `billing_ref` of the first and passes every credit check (M7-15). Practice, blocked and never-started invitations never reach a start. A refund first lowers an open debt, and only the rest makes a new lot with 90 days of life; there is one refund per `billing_ref`.
**Refund by the system** (`refund`, full, once): (a) no item could be served because of a recorded Trace error (a candidate who leaves or withdraws right after the start is not a refund); (b) Trace's evidence is damaged (M4's failure state) or scoring has failed on Trace's side and nobody can repair it: still `needs_attention` after 7 days without a grading item that a person can work on, or a recording that Trace lost **[M4, M5, M6]**. An attempt that waits for a person to grade is not refunded after 7 days (F-M7-22); (c) an incident window declared by the operator overlapped the session and it was not completed. A candidate's own connection, camera or withdrawal is not system-caused. Every refund is audited and listed in Billing.
Free plan: 50 credits a month, one grant per org and month (unique), lot expires at the month's end, granted by the nightly job, 1 seat. **Existing orgs:** `seed_org` gives every org its account, plan and first lot, and M7-b backfills them; the stop on new invites is a flag per environment that is switched on only after the backfill.

### 4.5 Client pack
Create: choose up to 50 candidates for whom `private.review_finished` **[M6]** is true. Anybody else is refused with one neutral text. The score is shown only where M6's `evidence_quality` would show it (not for a voice test from before M5). A test whose notice does not name client packs offers no pack at all, with a text about the test, not about a person (§4.7, F-M7-21). The line for integrity is the same for everyone in every pack: **"Integrity results are not part of this list. Ask the sender."** This is a proposal that waits for the founder (F-M7-3): the sentence they approved word for word, "Integrity: the sender has completed its review.", is untrue for some people of a pack (advanced without a score, an older test, a check that runs again), and leaving those out would show the check. **Until the founder has answered, no client pack is offered** (flag `CLIENT_PACKS` off in every environment but the tests). The line never differs by result, because any difference marks a person. Summary: one sentence built from section names and scores, no model text.
Link: `/p#<token>`: the token stays in the fragment and is exchanged by a POST, so it is in no server log, and a mail scanner does not count as a view; 128 bits, only its hash stored; 7 days by default, at most 30; revocable; 60 requests a minute; `noindex`, `no-store`, no referrer. The page re-reads permission, expiry, deletion and `private.pack_visible(p_session uuid, p_since timestamptz)` **[M6]**, with the time the pack was made, on every view, and so do the zip job and every zip download; none of them reads `review_finished` or `session_recourse` again. A review that opens again, in either stage, changes nothing in a live pack; the recruiter sees "Being checked" and can revoke it. Who has been deleted, has withdrawn or was not advanced since then is left out without a gap, a count or a reason, and does not come back into that pack. The zipped PDFs are a pack template with the same fields, never M6's full report. Each view is an audit row (`client_pack.viewed`); the candidate reads it by the rule of §4.11 as "Client of <organisation>". Zip downloads are audited per candidate; logos are re-encoded PNG or JPEG. Zip: one PDF per candidate through M6's renderer, built by a job, stored for 24 hours, same link.

### 4.6 Public API and webhooks
Base `/public/v1`. Key format `trk_<env>_<8-char id>_<43-char secret>`; header `Authorization: Bearer`. Scopes: `tests:read`, `invitations:write`, `invitations:read`, `results:read`, `outcomes:read`, `contacts:read`. Rotation: a new secret, the old one works 24 hours more (0 on "revoke now"). **Keys belong to a person:** `created_by` is stored; removing, suspending or demoting that person suspends their keys and webhook endpoints at once until another admin approves them again; the org's status is checked on every call. Limits: an address limit before the key look-up, 120 requests a minute per key, 2,000 invitations a day per key and 10,000 per org (raised for booked drives); page size 100, cursor paging; `Idempotency-Key` required on every write, valid inside the workspace and tied to a hash of the body. No answer key and no invite link is ever returned.
Endpoints: `GET /tests`, `GET /tests/{id}`, `POST /invitations` (≤ 100 rows, the M2 rules), `GET /invitations/{id}`, `GET /results`, `GET /results/{id}`, `GET /outcomes`. A result holds Answer Quality with sections, and in a separate object `integrity: { report: <link to the report in Trace> }`, **identical for every candidate**: no state, band, count or reason, because even "still pending" marks a flagged person. `GET /outcomes` returns exactly the people whose `private.session_stage` is not null. A person in `late_review` reads the same in both as an unflagged one. Every read of a result writes an audit row, which the candidate reads by the rule of §4.11 as "your employer's system". The docs page says: "Do not reject a person on integrity data. Trace has no such function."
Webhooks: five of the eight events of plan §9.2, sent at the moments K-5 names; the triggers sit on neutral tables (`reports`, `candidate_selections`, `withdrawal_requests`) and read neither result list of MT-18; body `{type, timestamp, data: {ids, state}}` under 2 KB; attempts at 0 s, 5 s, 5 min, 30 min, 2 h, 5 h, 10 h, 14 h, 20 h, 24 h with jitter, planned in the database (`next_attempt_at`, picked up by the minute cron, so no queue delay limit matters); timeouts 10 s; no redirects; after three days of failures the endpoint is disabled and the admin is mailed. Endpoints belong to one workspace; the secret is shown once, stored encrypted, and signs next to the old one for 24 hours at rotation. Response bodies are neither stored nor shown; the Worker runs with `global_fetch_strictly_public`, so a changed DNS answer cannot reach an internal address. Targets: `https` only, port 443, a public DNS name (no IP literal, no `localhost`, `.internal`, `.local`, no Trace host), checked at save and before each send.

### 4.7 Consent ledger
`consents` stays append-only. New: `ip_ct` (encrypted with the org key, new purpose `consent_ip` in the `org_keys` CHECK, written by the gateway; today's table-wide SELECT on `consents` becomes a column list without it, and only the candidate's own export function reads it), a ledger export per candidate and per drive (notice text rebuilt from versions **[M3b B-31]**, hash checked, CSV and HTML) **without the IP address**, which only the candidate's own export contains, so no employer can group people by address (rule 7), and a page listing versions of the notice. **Notice version 4 names client packs** ("The employer can show your name, score and a one-line summary to its client."); it also takes the line about the storage region if v3 could not (M4 A4-44). M7-d seeds `notice-v4`, widens `consents.renderer` and re-derives `consents_guard` as M4 does for v3, and re-derives M5's `private.notice_covers(p_org, p_session, p_purpose)`: the purpose `client_pack` is true from version 4 on. Wording: counsel.

### 4.8 Admin settings
`org_policies` **[M3b]** gains `response_window_hours` (72–336), `report_release_days` (0–7, default 7), `media_days_after_decision` (7–30), `default_preset`, `locks` (which of these recruiters cannot change per test). Extra time above the automatic amount always needs a member's yes (founder, F-M3b-2): there is no setting for it. Users, teams, roles: screens over M0b and M1 functions; the last owner and self-elevation rules stay in the database.
**Two settings are read by M6's functions.** `private.reply_window(p_org)` becomes `greatest(interval '72 hours', the org's hours)`, so no value can shorten rule 4; a notice that has already arrived keeps its end. `private.release_due_reports` follows `report_release_days`: `sessions_guard` writes `report_release_due_at` from the org's value when the test is submitted (today always 7 days), so the date the candidate is told is the date that is kept, or an earlier one if the org has shortened it since.
**The last owner cannot be removed by operator access without a refusal** (A-M0b-07). M7-d adds a refusal of DELETE and TRUNCATE on `memberships`, `workspaces` and `staff_access_grants`, for the table owner too, and re-checks the last owner on every path that is left; removing an org's last owner needs a new one first.

### 4.9 Operations (ABH-80)
- **Audit partitions** (Q11: no app role may drop them): the nightly job only measures the horizon and alerts under 6 months; creating and dropping is `scripts/ops/audit-partitions.mjs`, run by the operator with the migration owner, monthly, with a runbook.
- **Nightly jobs** (one cron, claimed like the sweep): retention (over invitations, §4.1), ledger and roots, daily copy, free grants, lot expiry, expired keys, idempotency and delivery cleanup.
- **Dead letters:** one consumer stores id, queue, constant code and age in `ops_dead_letters` without the body, and alerts. An operator command replays session messages from `mirror.json` in R2 or drops them. Admin messages (member invites) hold an address that is stored nowhere else by design, so they are never replayed: the dead letter is dropped without its body and the admin sends the invite again.
- **Backups:** Supabase point-in-time recovery (paid plan, founder; the window is at most 14 days, because M7-7 counts it), daily copy (M7-25), `scripts/ops/restore-check.mjs` that compares counts and replays the deletion ledger.
- **Runbooks** in `docs/runbooks/`: `restore.md` (with a warning for replica mode, which skips guards and foreign keys), `erase-by-operator.md` (the alert `withdrawal.unrecorded`, §4.2), `incident.md`, `breach.md` (tenant within 24 h, facts for the Board within 72 h, message texts), `key-rotation.md`, `drive-day.md`.
- **Status page:** Better Stack checks `/health` of the three Workers and both apps every minute; components Test-taking, Recruiter app, Reports, API.

### 4.10 Who may act for a candidate
- **Export and erasure need a fresh code** to the contact on file, not only the 30-minute status token; the export link works once, for 5 minutes, and is audited.
- **A contact changes only when the candidate asks:** code to the new address, message to the old one, approval by an admin, by two people when a session exists. For 72 hours after a change, export, erasure and replies to a notice are blocked, and a running response window is extended by the same time. An admin alone can never move a candidate's contact.
- **A request that the employer files for a candidate** (E9, E24) can only erase, after the same 72 hours with a message to the contact on file. Its data and receipt go to the candidate, never to the employer.

### 4.11 Who looked: the candidate's list of viewers
**The rule, in M6's words** (M6 §14): "Until a notice has arrived or the person has a stage they can see (`candidate_state` is not `none_used`), the list shows only `evidence.quality` and `voice.play`, both as 'Hiring team of <organisation>', one line per day, without a role and without the kind of action. Every other `evidence.*`, `media.*`, `voice.link_issued` and `results.exported` row stays hidden until then; afterwards the list shows role, organisation and day of all of them, the earlier ones included. A read by Trace's own staff always shows, as 'Trace support'."
**By name, hidden until then:** `evidence.console`, `evidence.integrity`, `evidence.cuts`, `evidence.panel`, `evidence.pack`, `evidence.exported`, `media.link_issued`, `media.view`, `voice.link_issued`, `results.exported`, `client_pack.viewed` and pack downloads (afterwards "Client of <organisation>" with the day), a read through the public API, and **every action not named here**, so a new action is hidden until somebody decides.
**After the person was advanced:** "Every row written after the stage became `advanced`, whoever of the organisation wrote it, reads 'Hiring team of <organisation>', one line per day, without a role, until a notice created after that stage has arrived, so a late check does not show itself." The rule is the same with and without a check, so neither a new line nor a missing one says anything.
Never a name, a user id, a time of day or a number of views (F-M7-20).

### 4.12 The data download
**Two rules meet here.** The register asks that the download lists everything that was recorded, unused flags included; rules 4 and 5 and M6-17 ask that nobody learns of a check that is still open. Both hold like this:
- **What was recorded** is listed by kind, the same list for everybody with the same test settings: answers, voice recordings, pictures, writing events, leaving the page, pastes, outages, diary, help. Pictures are named by number and time, without kind. The file never holds signals, unchecked flags, or `edits.ndjson`.
- **Observations (flags)** are listed only once they are settled: called in the end `overturned` or `upheld`, or `not_used` (never checked, or never decided on, and never to be used). Each says what became of it; an unused one: "Recorded. Nobody has used it in a decision about you." A flag whose evidence Trace itself took back (`dropped`) is no observation any more and is not listed.
- **When:** from the moment `candidate_state` is not `none_used`; for everybody else 30 days after a decision that still stands. **Without a decision nobody gets a list,** flagged or not. Earlier the part would tell people that they had been checked, or that they had not been advanced, which the employer tells them (F-M6-7); and somebody who is shortlisted again would see a line disappear when its check opens again.
- **One fixed sentence stands in every file, with or without flags,** byte for byte the same: "Observations are listed here 30 days after the employer's decision, or once you have had a message about them. Nothing that is still open can count against you before you get a message and at least 72 hours to reply."
- **Pictures, recordings and transcripts** follow §4.1: they are in the file until the day they would go without a hold, and again after a notice has arrived. So two people without a notice and with the same decision, or none, get files of the same form on every day, whether a check is open or not.
The two results come from two functions and stand in two parts of the file (rule 1). After a withdrawal the download holds what is left at that moment.

## 5. Data model (lead only; `m7` prefix; timestamps provisional)
| Migration | Content |
| --- | --- |
| M7-a `<ts>_m7_privacy.sql` | role `trace_privacy_worker`; `private.data_inventory`; `retention_policies`; `holds`; `dsr_requests`; `private.erase_marks`, `private.erase_state`; `deletion_jobs`; `deletion_receipts`; the erase, scan and purge functions of "Functions" below; the guards re-derived; `media_objects.erased_at`; purpose `deletion_receipt` with its template and send rules (§4.3); the stub `private.session_recourse`; `consents.ip_ct`; `ops_dead_letters`; partition functions; `idempotency_keys` cleanup |
| M7-b `<ts>_m7_billing.sql` | `price_lists`, `credit_lots`, `credit_ledger`, `payment_orders`, `payment_events`, `billing_profiles`, `invoices`, `invoice_series`, `plans` |
| M7-c `<ts>_m7_api.sql` | `api_keys`, `webhook_endpoints`, `event_outbox`, `webhook_deliveries` |
| M7-d `<ts>_m7_packs_admin.sql` | `client_packs`, `client_pack_items`, `org_policies` columns, `private.cand_viewers()`, `cand_export_quality()`, `cand_export_integrity()`, `notice-v4`, `reply_window` and `release_due_reports` re-derived, last-owner refusals, admin functions |

**Key columns**
- **Fate of request rows:** `withdrawal_requests`, `dsr_requests`, `holds`, `client_pack_items` refer to the invitation or report and are deleted in step 5; their final state lives on `deletion_jobs` (random subject reference, no foreign key), which the admin list reads.
- **Tables without a customer org** (`data_inventory`, `price_lists`, `invoice_series`, `ops_dead_letters`, unmatched `payment_events`) carry the library org's id, so MT-2 holds without an exemption.
- **Guards that learn the erase mark:** every table that §5.1 gives a deleting step, the **state** tables of M6 included (`candidate_selections`, `review_cases`, `review_flags`, `grading_items`), not only the append-only ones. The way: one BEFORE DELETE trigger per table, `private.erase_only()`, `ENABLE ALWAYS`, which allows the row only when its subject path (trigger argument) leads to the subject marked in this transaction. It reads `private.erase_marks` and the parent on the path, and no result table. The DELETE arm leaves today's guards (§5.1, last column), so that a delete on a neutral table never reaches a body that knows both sides, `reports_set_once` above all (MT-18). Tables that have **no** DELETE trigger today get it too: `sessions`, `session_items`, `responses`, `media_objects`, `invitations`, `candidates`, `candidate_contacts`.
- **Two guards also learn an UPDATE:** `media_objects_guard`, which refuses every UPDATE today, allows `erased_at` from null under the mark; `withdrawal_requests_guard`, which allows only the correction of `stage` today, allows `status` from `recorded` to `processing` under the mark. Nothing else changes in either row.
- `private.erase_state`: `(org_id, invitation_id)` primary key, `session_id null`, `erasing_since`, `media_since`, `voice_since`, `events_since`, each set once; no grant to any role; read by guards, jobs and sweeps through `private.erasing(p_org, p_invitation, p_class)`; its row goes last in step 5.
- `holds`: legal holds only (a recourse hold is computed, M7-9); session, reason category, `ends_at`, `created_by`, `released_at`.
- `dsr_requests`: `kind in ('access','correction','erasure','grievance')`, invitation, candidate, `status in ('open','waiting_decision','running','done','closed')`, `due_at` (30 days; grievance 30, never above 90), note ≤ 1,000 characters encrypted.
- `deletion_jobs`: `receipt_token_sha256`; session or invitation, `request_group`, `cause in ('retention','request','withdrawal','org_close','operator')`, `ticket_ref` (cause `operator` only), classes, state, step, attempts, `due_at`; unique where state is not final.
- `deletion_receipts`: as §4.3; insert-only; no foreign key to erased rows; opaque `subject_ref` = HMAC of the invitation id under another secret than the receipt link, because admins can read it.
- `credit_ledger`: `kind`, `credits` (signed integer), `billing_ref`, `payment_order_id`, `reason_code`, `balance_after`, `idempotency_key` unique, insert-only; `credit_allocations`; `billing_accounts (org_id, balance, debt)`. A later attempt of the same person copies the first session's `billing_ref` **[M6]**.
- `payment_orders`: amount in paise, currency `INR`, `status in ('created','paid','failed','refunded')`, provider ids. `payment_events`: provider event id unique, type, received, processed; **no** payer data stored from the body.
- `invoices`: number ≤ 16 characters `TR/27-28/000123`, seller and buyer blocks as frozen JSON, SAC, place of supply, taxable value, CGST/SGST/IGST in paise, `kind in ('invoice','credit_note')`, references; insert-only; one invoice per payment order and one credit note per refund or dispute reference (two partial unique indexes); number, credits and invoice are written in one transaction, so a retried payment job cannot issue a second one. The series is Trace's, across all orgs.
- `api_keys`: workspace, name, `key_id`, `secret_sha256`, `previous_sha256`, `previous_until`, scopes, `expires_at` (≤ 365 days), `last_used_on` (date only), `revoked_at`.
- `webhook_endpoints`: URL, events, `secret_ct` (encrypted with the org key; no app role can read it), state.
- `api_keys` and `webhook_endpoints` also hold `created_by`, `suspended_at`.
- `event_outbox`: event id, type, ids, `created_at`; written in the same transaction as the change, by triggers in `private`.
- `client_packs`: workspace, `token_sha256`, `expires_at`, `revoked_at`, branding; items: report id, position, frozen summary.

**RLS matrix** (allowed + denied per role, cross-org, cross-workspace, AAL1)
| Table | S | I | U | D |
| --- | --- | --- | --- | --- |
| `retention_policies`, `org_policies` | owner, admin, recruiter | through functions | owner, admin (guard: only shorter) | ✗ |
| `holds` | owner, admin; privacy worker (only legal holds are rows; an open recourse is shown to no org role here) | owner (AAL2) | release only | ✗ |
| `dsr_requests` | owner, admin, with `waiting_decision` in the same words for everybody; privacy worker; candidate own through `cand_*` | `trace_candidate` own | `trace_privacy_worker`; admin only the answer to correction and grievance | ✗ |
| `deletion_jobs` | owner, admin (random reference, cause, state; never why a job waits); privacy worker | definer functions only | step and state by the privacy worker | ✗ |
| `media_objects` (new cells) | as M6 | as M3b, M4 | `erased_at` from null, only inside an erase function under the mark; every other column and every role ✗ | erase functions |
| `withdrawal_requests` (new cells) | as M3b | as M3b | `stage` as M3b; `status` `recorded` → `processing`, only under the mark; every role ✗ | erase functions |
| `erase_marks`, `erase_state` | ✗ every role | erase functions | `erase_marks` ✗; `erase_state` each column once, by the same functions | erase functions |
| `deletion_receipts` | owner, admin; candidate own | privacy worker | ✗ | ✗ |
| billing tables | owner; admin read; recruiter only `credit_balance()`; `trace_admin_worker` | `trace_admin_worker` (jobs), operator functions; `payment_events` also `trace_api` (webhook route) | status columns by `trace_admin_worker` | ✗ |
| `invoice_series` | ✗ | function only | function only | ✗ |
| `api_keys`, `webhook_*` | admin, owner (no hash columns) | admin, owner (AAL2) | revoke, rotate, disable | ✗ |
| `event_outbox` | `trace_messaging_worker` | triggers | delivered mark | nightly function |
| `client_packs*` | staff of the workspace | recruiter, admin, owner of the workspace | revoke | ✗ |
| `ops_dead_letters` | ✗ app roles | workers | operator | nightly function |
| all of M7's own tables for `trace_quality_worker`, `trace_integrity_worker`, hiring manager, client viewer, anon | ✗ | ✗ | ✗ | ✗ |

**Functions.** Five erase functions, each `(p_job uuid)`, SECURITY DEFINER, `search_path = ''`, in schema `private`, EXECUTE for exactly one role, reading the target from the job:
| Function | Role | Reaches |
| --- | --- | --- |
| `erase_review`, `erase_integrity` | `trace_integrity_worker` | integrity and review list of MT-18 |
| `erase_reports`, `erase_public` | `trace_privacy_worker` | neutral tables only |
| `erase_quality` | `trace_quality_worker` | quality list |
No body names both sides, and no role can execute functions of both. For an early class the same functions delete only the rows §5.1 names for it. `private.erase_mark(p_job, p_session_ended)` (EXECUTE `trace_privacy_worker`) does step 1, moves `withdrawal_requests.status` to `processing`, and `private.media_erased(p_job)` sets `erased_at`. `private.purge_expired(kind)` removes the `ops` class. `private.receipt_state(p_sha256)` (EXECUTE `trace_api`) answers state, dates and receipt of a `request_group`, no id. `private.audit_partitions_drop()` (EXECUTE for no app or worker role) takes no argument, reads the bounds from the catalog, never drops anything younger than 12 months or the default partition, and sets a `lock_timeout`. `private.api_*` functions serve the public API and packs: they take the key or pack id, check workspace, scope, expiry and M6's `review_finished` or `session_stage` inside, and are executable by `trace_api` only. `private.webhook_claim(p_limit)` hands due deliveries with the encrypted secret to `trace_messaging_worker`, and `private.webhook_result(...)` stores an attempt; `private.order_create(p_pack)` (EXECUTE `trace_api`, owner checked inside, amount from the price list) inserts a payment order, and `private.order_attach_ref(p_order, p_ref)` (EXECUTE `trace_api`, once per order) stores Razorpay's order id; the buyer is redirected only after that has committed. `private.correct_contact` replaces a candidate's contact row and moves `candidate_ref_id` under its own marker (OPEN-M7-2). `private.cand_viewers()` returns what §4.11 allows: a label, the organisation, the day; it reads `audit_log` and `candidate_selections` (`candidate_state`, `stage_at`) and no result table. `private.cand_export_quality()` and `cand_export_integrity()` (EXECUTE `trace_candidate`) return the two parts of §4.12.

**Invariants.** I-M7-1 No deletion without a job, no `done` without a clean scan and a receipt. I-M7-2 A running or suspended-with-tail session is never erased; whether it runs is answered by the row, and after a withdrawal by the SessionDO. I-M7-3 `sum(credits)` per lot is never above the lot; a charge exists at most once per attempt group. I-M7-4 Invoice numbers have no gap and no reuse within a financial year. I-M7-5 No public API or webhook payload holds a contact without `contacts:read`, or an unconfirmed flag ever. I-M7-6 No table of M7 has a column named for a rejection. I-M7-7 A legal hold never outlives `ends_at`; a recourse hold exists exactly while `private.session_recourse(session).open` is true and is never a row. I-M7-8 What an outsider reads (pack, API, webhooks) and what a candidate reads (status page, viewer list, download) is the same for a person in `late_review` and for an unflagged person with the same decision. I-M7-9 No salt of an edit exists after the answers, the mirror or the chain of its session have gone.

### 5.1 Deletion inventory
One row per table, object or key; `private.data_inventory` is generated from it and checked by AT-02. **Step** = step of §4.2; 5.1 to 5.5 are the five transactions of step 5. **e** = also deleted alone when its early class is due (step 0), by the same login. **G** = the owner's DELETE right was revoked and is granted back. Every row with a step 5.x gets `private.erase_only()`; the last column names the guard whose DELETE arm it takes over today. D1 to M3b are read from the merged code; **[M4]**, **[M5]**, **[M6]** come from their specs and are checked by DC-M7-1.
| Table, object or key | Class | Subject path | Deleted by, step | Guard that must learn the mark |
| --- | --- | --- | --- | --- |
| **Integrity and review side** | | | | |
| `text_redactions` **[M6]** | `results` | call → flag → session | integrity login, 5.1 | append-only trigger |
| `flag_calls`, `review_notice_flags`, `notice_replies`, `notice_resends`, `review_notices`, `review_submissions` **[M6]**, in this order | `results` | `session_id`, or notice or case → session | integrity login, 5.1 | append-only triggers; the guard of `review_notices` |
| `review_flags`, then `review_cases` **[M6]** | `results` | `session_id` | integrity login, 5.1 | their state guards |
| `stage_commands` with a `session_id` **[M6]** (bulk commands name nobody and stay) | `results` | `session_id` | integrity login, 5.4 | append-only trigger |
| `integrity_timeline_entries` | `results` | `session_id` | integrity login, 5.4 | `integrity_timeline_append_only`; **G** |
| `integrity_cards` | `results` | `session_id` | integrity login, 5.4 | `integrity_cards_fill`, `integrity_cards_guard` |
| `media_checks` **[M4]** | `results` | media object → session | integrity login, 5.4 | append-only trigger |
| `integrity.flags`, `integrity.results` | `results` | `session_id` | integrity login, 5.4 | `integrity_flags_guard`, `integrity_results_guard` |
| `integrity.input_checks` **[M4]** (stays with the results: without it the sweep would start the job again) | `results` | `session_id` | integrity login, 5.4 | none today |
| `integrity.signals` | `events` | `session_id` | integrity login, 5.4 **e** | `signals_append_only`; **G** |
| `integrity.answer_fingerprints`, `match_keys` **[M4]** | `events` | `session_id` | integrity login, 5.4 **e** | none today |
| `integrity.pair_facts` **[M4]**, on either side of the pair | `events` | `session_a` or `session_b` | integrity login, 5.4 **e** | append-only trigger and its insert guard |
| **Quality side** | | | | |
| `quality_item_reasons`, `answer_cuts` **[M6]** | `results` | `session_id` | quality login, 5.3 | read-model guards |
| `manual_grades`, then `grading_items` **[M6]** | `results` | session item → session; `session_id` | quality login, 5.3 | append-only trigger; its guard |
| `triage_commands` with a `session_id` **[M6]** | `results` | `session_id` | quality login, 5.3 | append-only trigger |
| `speaking_cards`, `quality_progress` **[M5]** | `results` | `session_id` | quality login, 5.3 | insert-only trigger; its guard |
| `quality_cards` | `results` | `session_id` | quality login, 5.3 | `quality_cards_fill` |
| `quality.item_scores`, `item_holds`, `job_state`, `speaking_levels` **[M5]** | `results` | `session_id` or session item | quality login, 5.3 | insert-only triggers |
| `quality.transcripts`, `quality.vendor_jobs` **[M5]** (the latter once `deleted_at` is set or the receipt names the vendor's period) | `voice` | `session_id` | quality login, 5.3 **e** | insert-only trigger; its guard |
| `quality.grader_runs` | `results` | `session_id` | quality login, 5.3 | `grader_runs_append_only`; **G** |
| `quality.scores` | `results` | `session_id` | quality login, 5.3 | `quality_scores_pin_cutoff` |
| **Neutral tables, before the cards** | | | | |
| `client_pack_items` | `results` | report → session | privacy login, 5.2 | new |
| `report_versions`, `report_releases`, `candidate_selections`, then `selection_events` **[M6]** | `results` | `session_id` | privacy login, 5.2 | append-only triggers; `candidate_selections_guard` |
| `reports` | `results` | `session_id` | privacy login, 5.2 | `reports_set_once` |
| **Neutral tables, the rest, in this order** | | | | |
| `session_facts` **[M4]** | `results` | `session_id` | privacy login, 5.5 | append-only trigger |
| `item_exposure_events` (added to a count per item first) | `results` | session item → session | privacy login, 5.5 | `item_exposure_events_append_only`; **G** |
| `responses` | `results` | `session_id` | privacy login, 5.5 | none today |
| `media_objects` (its bytes earlier, then `erased_at`) | row `results`; bytes `media`, `voice` | `session_id` | privacy login, 5.5; `erased_at` **e** | none on DELETE; `media_objects_guard` for the UPDATE |
| `session_items`, second attempts of a question first | `results` | `session_id` | privacy login, 5.5 | none today |
| `session_disconnects`, `diary_entries`, `nudges` | `events` | `session_id` | privacy login, 5.5 **e** | `session_disconnects_append_only`, `diary_entries_append_only`, `nudges_append_only`; **G** |
| `assignments` of scope `candidate` **[M6]** | `results` | `session_id` | privacy login, 5.5, before the session | none today |
| `sessions` | `results` | `id` | privacy login, 5.5 | none today |
| `withdrawal_requests` | `results` | `invitation_id` | privacy login, 5.5 | `withdrawal_requests_guard` (also the UPDATE) |
| `dsr_requests`, `holds` | `results` | `invitation_id`; session → invitation | privacy login, 5.5 | new |
| `consents` | `results` | `invitation_id` | privacy login, 5.5 | `consents_append_only`; **G** |
| `accommodations` | `results` | `invitation_id` | privacy login, 5.5 | `accommodations_append_only`; **G** |
| `private.extra_time_reminder_sends`, then `extra_time_requests` | `results` | request → invitation | privacy login, 5.5 | cascade from the request; `extra_time_requests_guard` |
| `message_events`, then `outbound_messages` (the receipt mail too) | `results` | message → invitation | privacy login, 5.5 | `message_events_append_only`, `outbound_messages_guard` |
| `reschedule_events` | `results` | `invitation_id` | privacy login, 5.5 | `reschedule_events_append_only`; **G** |
| `private.invitation_links`, `attempt_requests` **[M6]** | `results` | `invitation_id` | privacy login, 5.5, before the invitation | set-once guard; append-only trigger |
| `private.sweep_marks` | `results` | invitation's `session_id` | cascade from the invitation, 5.5 | none |
| `invitations` (gives the seat back) | `results`, or `blocked` | `id` | privacy login, 5.5 | none today |
| `candidate_contacts`, then `candidates`, when no invitation is left | `contacts` | `candidate_ref_id` | privacy login, 5.5 | none on DELETE |
| `private.erase_state` | with the job | `invitation_id` | privacy login, 5.5, last | new |
| `idempotency_keys`: `quality_score` and M5's scopes · `integrity_band` and M4's scopes · `session_mirror` and all others of the person | `ops` (90 days) | session id inside the key | quality login 5.3 · integrity login 5.4 · privacy login 5.5 | none; `trace_worker` lost DELETE in D1, functions run as the owner |
| **R2** | | | | |
| `media/{org}/{session}/start_photo.jpg`, `start_photo.upload.jpg` (also of people who never started) | `media` | prefix | privacy worker, 3 **e** | – |
| `media/{org}/{session}/{snapshot_still,server_still,flag_still,flag_clip}/*` **[M4]**, and any other key of the prefix outside `voice/` | `media` | prefix without `voice/` | privacy worker, 3 **e** | – |
| `media/{org}/{session}/voice/*`: answers, `…-follow-up.*` **[M4]**, files copied to a successor **[M6]** | `voice` | prefix of every session of the group | privacy worker, 3 **e** | – |
| `voice-parts/{org}/{session}/*` (R2 itself deletes them after 3 days) | `voice` | prefix | privacy worker, 3 **e** | – |
| `sessions/{org}/{session}/transcripts/*` **[M5]** | `voice` | prefix | privacy worker, 3 **e** | – |
| `sessions/{org}/{session}/`: `events.ndjson`, `suspend.json`, `scratchpad.json`; `edits.ndjson`, `integrity-input.json`, `warmup.json`, `probe.json` **[M4]**; `replay/{position}.json` **[M6]** | `events` | exact names, `replay/` as prefix | privacy worker, 3 **e** | – |
| `sessions/{org}/{session}/`: `final.json`, `mirror.json`, `chain.ndjson`, `proof.json`, and every name not listed here | `results` | prefix | privacy worker, 3 | – |
| `exports/{org}/{invitation}/*` (24 hours), pack zips that hold the person (24 hours) | `ops` | prefix; pack → items | privacy worker, 3 | – |
| Daily copy (M7-25) | 14 days | none, whole files | lifecycle rule | – |
| Locked bucket: ledger lines, daily roots | 12 months | opaque ids only | lock, then lifecycle rule | – |
| Calibration set of M5 (own private bucket) **[M5]** | 12 months after its last run | no candidate of an org; writers' consent | operator script; the nightly job alerts when it is due | – |
| **Durable Objects** | | | | |
| `SessionDO` (addressed by the invitation id): `meta`, `pkg`, `p2:*`, `seeds`, draws, `served`, `ev:*`, `ans:*`, `fin:*`, `stream:*`, `nonce:*`, `chain:*`, `rate:*`, `mirror`, `pmirror:*`, `voice:*`, `voicetrash:*`, `scratch`, `notes`, `leafkey`, `bufkey`, `withdrawn:before_start`; tickets, facts, probe **[M4]**; the carry bundle in **both** objects **[M6]** | `events` | invitation of every attempt | `purge`, 2 **e** (`deleteAll()`, then a tombstone) | refuses a running session |
| `InviteOtpDO` (same address): `otp:*`, `lobby:record`, `lobby:withdraw`, `lobby:proposed_earlier`, `lobby:netcheck`, `lobby:nonce_hash`, `portal:nonce_hash`, `portal:purpose`, `photo:uploads`, `photo:closed`, `rate:*`; the warm-up blob **[M4]** (gone at the start already) | `results` | invitation of every attempt | `purge`, 2 | – |
| `DriveBoardDO` `{org}:{drive}:{shard}`, entry per invitation **[M6]** | 48 hours | `invitation_id` | `BoardRpc.forget`, 2, for every attempt | a late report is refused |
| `DemoOutboxDO`, one per org, dev and staging only: message texts by candidate label | with the invitation | label (a code mail has no other link to the person; a namesake label of another test goes too, which is accepted for demo data) | **new** `forget(label)`, 2 | – |
| `MediaLinkDO`, one per link and one per viewer | one hour | link id | its own alarm (A-067) | – |
| **Outside** | | | | |
| Speech vendor's copies **[M5]** | `voice` | `vendor_jobs.job_ref` | quality worker, 4 **e** | – |
| Message provider's records | provider's period | provider message id | 4, where offered; else named in the receipt | – |
| Workers Logs (7 days), Sentry (its own period): constant codes and at most ids, no content | – | session id | age out; log scan of §4.3; the receipt names Sentry's period | – |
| **Kept, or removed by age only** | | | | |
| `audit_log` | `audit` | ids only | whole partitions, operator | no exception |
| `deletion_jobs`, `deletion_receipts` | 12 months after the end | opaque reference | `purge_expired` | – |
| Billing tables | `billing` | random `billing_ref`, no session | – | – |
| `event_outbox`, `webhook_deliveries` (ids and states only), `ops_dead_letters` | `ops` (30 days) | ids only | `purge_expired` | – |
| `message_events_unmatched` | `ops` (24 hours) | provider message id | existing `private.purge_unmatched_events()` | – |
| `private.preview_links`, `command_progress` **[M6]** | `ops` | no person; `last_session_id` is cleared at the end of the command | `purge_expired` | – |
| **No candidate data** (`none`, `staff`) | | | | |
| `orgs`, `workspaces`, `teams`, `tests`, `rubric_versions`, `notice_versions`, `ruleset_versions`, `test_versions`, `sections`, `item_versions`, `item_answer_keys`, `integrity.band_rule_versions`, `skill_taxonomy`, `items`, `item_variants`, `item_variant_keys`, `pools`, `pool_items`, `library_copy_requests`, `role_templates`, `jobs`, `section_pool_snapshot`, `integrity_setting_defs`, `integrity_presets`, `org_integrity_locks`, `import_jobs`, `import_row_errors`, `ai_draft_jobs`, `drives`, `slots`, `invite_uploads`, `invite_upload_errors`, `message_templates`, `org_keys`, `org_policies`, `org_policy_versions`; `quality.{grader_configs,calibration_runs,speaking_configs,test_version_graders}`, `private.app_settings` **[M5]**; M7's own settings, keys, endpoints and packs without their items | `none` | – | with the org | – |
| `memberships`, `member_invites`, `platform_staff`, `staff_access_grants`, `assignments` of scope `test` and `drive` | `staff` | – | with the org | – |

## 6. Contracts
**New** `packages/shared/src/contracts-m7.ts` (billing, DSR, keys, packs, webhook events) (M3b's `WithdrawRes` gains the optional `receiptPath`, and `ReceiptReq {token}`, `ReceiptRes {state, requestedAt, finishedAt?, logCheckEndsOn?, receipt?}` are new) and `contracts-public-v1.ts` (public API; changes only by adding). `Payments` in `packages/vendors/src/payments.ts`:
```ts
createOrder(req: { amountPaise: number; receipt: string }): Promise<{ orderRef: string }>
verifyWebhook(rawBody: ArrayBuffer, headers: Headers): Promise<{ eventId: string; type: string; paymentRef: string | null } | null>
getPayment(paymentRef: string): Promise<{ orderRef: string; amountPaise: number; currency: 'INR'; state: 'authorized' | 'captured' | 'failed' | 'refunded' }>
listPayments(orderRef: string): Promise<{ paymentRef: string }[]>
listReversals(paymentRef: string): Promise<{ ref: string; kind: 'refund' | 'dispute'; amountPaise: number; state: 'pending' | 'done' | 'lost' | 'won' }[]>
refund(paymentRef: string, amountPaise: number, key: string): Promise<{ refundRef: string }>
```
Checkout uses Razorpay's own page (redirect), so no card field and no third-party script runs in our app. Jobs: `billing_charge`, `billing_payment`, `webhook_deliver`, `pack_zip`, `privacy_step`, `nightly`. Edge route `POST /v1/receipt` (no login; the token in the body), in the edge's route inventory. Webhook route `POST /webhooks/razorpay` next to the existing `/webhooks/ses`: raw body, limit 64 KB, constant-time compare, stores the event row as `received`, answers 200, and queues; the minute cron picks up rows still `received` after one minute, so a lost queue send costs nothing.

## 7. State machines
Deletion job §4.2; `scanning` lasts until the log files are clean, at most 8 days after step 5 (§4.3); a `request_group` is `done` when all its jobs are. DSR: `open → waiting_decision → running → done` (what ends the wait: M7-12); correction and grievance `open → done` with an answer to the candidate. Order: `created → paid → refunded | failed`; late or repeated events never move it back. Webhook delivery: `pending → delivered | failed`, endpoint `active → disabled`. Key: `active → rotating → active`, `revoked`. Pack: `active → expired | revoked`.

## 8. Edge cases
| # | Case (register) | Behaviour |
| --- | --- | --- |
| E1 | Deletion asked during a running test | Offer withdrawal (M3b); no job until the session ends |
| E2 | Asked while no decision is recorded | `waiting_decision`, for everybody with "Your data is deleted once the employer has decided, at the latest 90 days after your test"; it runs at the decision or on day 90. Only somebody whom a message about an observation has reached waits on after day 90, with "while your reply or appeal is open" (M7-12) |
| E3 | Appeal open at the media date (#13) | Hold (computed); the nightly job finds the session again once the recourse has closed |
| E4 | Job dies between steps | Restart at the step; every step repeatable |
| E5 | Late queue message or a page still open after the purge | DO tombstone 410; mirror and scoring refuse a session with a deletion job and log a constant code without an id; nothing is re-created |
| E6 | Same person in two orgs or two drives | Per org; the contact stays until the last invitation of the person is gone |
| E7 | Counterpart of a similarity match deleted | §4.2 step 5; the other candidate's stored flag stays without any trace of the counterpart |
| E8 | Restore of a backup taken before a deletion | Ledger replay (M7-8) |
| E24 | Person invited who never consented asks for deletion | The status portal needs a consent (m3b B-29), so the request comes through the grievance contact in the invite mail; the admin starts it |
| E9 | Candidate lost the link or email | Employer or grievance contact starts the request; identity check is OTP to a contact on file, else a request through the grievance contact under §4.10 |
| E10 | Webhook twice, out of order, wrong signature, for another org's order | One credit; fetch decides; 401; refused |
| E11 | Paid but the browser closed | The webhook, or the cron's hourly check of `created` orders younger than 24 h |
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
| E25 | Deletion asked, or already waiting, when an unchecked observation appears after "advanced" (`late_review`) | It runs. The erase mark closes the case as `not_used`; nobody is told of it. Without a request the pictures go 30 days after the decision as for everybody |
| E26 | Two or three attempts, one of them on legal hold or still suspended with a tail | All wait; one text; then all go together |
| E27 | The receipt mail bounces, or the drive was cancelled, or there is no drive | A final failure ends the wait of step 5; the link on the screen shows the same receipt |
| E28 | The log scan still finds the id after step 5 | Stays `scanning`, looks again daily; `failed` with an alert on day 8 |
| E29 | Consented, photo taken, never started | §4.1 "Invitation without a session row"; the files are found by `invitations.session_id` |
| E30 | Withdrawn in the test, and the last message to the database was lost; or the request carries the wrong stage | The SessionDO's answer decides; the row that still reads `in_progress` stops nothing |
| E31 | The api refused a withdrawal for good | The person sees "withdrawn" and the receipt link; an operator starts the job from the alert (§4.2 "Causes") |
| E32 | A person with a recorded decision is erased, withdraws, or is moved back | `decision.recorded` with `state: null`, ids only, the same for every cause; for an erase it is written in step 1, before the mark |
| E33 | Outsider or candidate compares two people, one of them in `late_review` | Same pack, outcomes, events, status page, viewer list and download form (I-M7-8) |

## 9. Day-one checks (BUILD 1)
| # | Check | Pass when | Otherwise |
| --- | --- | --- | --- |
| DC-M7-1 | Generated inventory against §5.1 and the merged schema of M3b–M5 (and M6 when merged); every guard of the last column | no missing table, key or guard, FK order found | extend §5.1 |
| DC-M7-2 | After `deleteAll()`, can the 30-day restore bring data back? (staging, synthetic; Cloudflare docs or support) | no, or answered in writing | M7-7: key destruction |
| DC-M7-3 | Observability API can search Workers Logs for an id | yes | scan the Logpush or tail capture; note in the receipt |
| DC-M7-4 | Real Supabase recovery window and price; Better Stack and Razorpay test accounts | recorded | founder rows |
| DC-M7-5 | Official text of DPDP Rules 6, 7, 8, 14 and CGST Rules 46, 53 read by a person (counsel, accountant) | §0 rows confirmed | change §4.1, §4.4 before code |
| DC-M7-6 | zod's JSON Schema export gives valid OpenAPI 3.1 for the public contracts | validator green | hand-written file with a contract test |
| DC-M7-7 | Tenth Hyperdrive configuration still free | yes | Workers Paid (founder) |
| DC-M7-8 | A fresh reviewer, who took no part in it, confirms revision 4 and its last fixes: §1.7 line by line, the exact sentences of M6 §14, §5.1 (DG-M7-20) | no open Blocking or High finding | correct this spec before the first migration |
| DC-M7-9 | The sentences of §14 "Sentences other specs need" stand in the merged specs or code of M4, M5 and M6 | all there | the lead asks their owner before Wave A |

## 10. Security and privacy notes
- **Erase functions are the most dangerous code in the product:** they take a job id only; the job row can be created only by listed paths; tests try to erase another org, a running session, a held session, an audit row, a table of the other side.
- **Export** contains only the person's own data: own answers, own recordings, consents, own report projection **[M6]**, the viewer list of §4.11, and the parts of §4.12. Pictures are named by number and time, without kind. The file never holds signals, unchecked flags, or `edits.ndjson`. It is built on demand, stored 24 h under a random key, and fetched with the single-use link of §4.10. No item keys, no other names, no staff names.
- **Receipt link:** somebody who holds it learns that a deletion was asked for and when it was done, no name and no test. The secret `RECEIPT_LINK_KEY` has a version; an old one is kept 12 months.
- **Logs:** M7's own lines carry the job id only (§4.3).
- **IP address** of the consent is encrypted, never used by integrity code (import and grant tests), and part of the export.
- **Webhooks in and out**, payment bodies and keys are never logged.
- **Client pack** counts as disclosure to a third party: listed in the notice's "who sees it" line (`notice-v4`, §4.7, counsel). A person who disappears from a pack may have withdrawn, asked for deletion or left the shortlist; the page never says which.
- **Rule 1:** API and pack keep the two results in two objects; a schema test forbids a combined field. **Rule 2:** route inventory for `/public/v1` and packs has no write except invitations; bulk functions of M6 are not exposed.
- **Sub-processor list** `docs/legal/subprocessors.md`: Supabase, Cloudflare, AWS, Sentry, Razorpay, Better Stack, Cloudflare Browser Run for PDFs (it may run outside India, F-M6-8), the STT vendor later; with data, place and purpose.
- **Service keys** stay in server Workers; the purge entrypoint has no public route.

## 11. BUILD plan
**Order.** M7 may run beside M6 where files do not overlap (build-order). **Wave A** needs M4 **and** M5 merged. Where it needs M6 it uses one small contract, `private.session_recourse(p_session uuid) returns table (decided_at timestamptz, open boolean)`, always one row, the same in M6; M7 creates it with a body that returns "no decision, not open" and M6 replaces the body (another result type would make `create or replace` fail). **Wave B** starts after M6's data model is merged (M6-a announced to M7's lead): recourse holds, decision dates, `results` and `outcomes` in the API, client pack, viewers, report in the export, `request_group` over several attempts, the transactions 5.1 and 5.2 filled. From the merge of the inventory test on, every new table of M6 needs its inventory row (told to M6's lead).
| Stream | Owns | Wave | Model | Reviews |
| --- | --- | --- | --- | --- |
| P1 privacy jobs | `workers/jobs/src/privacy/**`, `workers/edge/src/{purge,receipt}*.ts`, its named hooks in `workers/edge/src/session-do.ts` and `otp-do.ts` (M6 §12.5: one at a time with M6's R4, the second rebases; the code lies in own files), `services/api/src/modules/media/media-link-do*.ts` (self-deletion; key destruction in `SessionDO` storage if DC-M7-2 asks for it), `forget` in `modules/outbox/**`, the send rules of `deletion_receipt` in `workers/jobs/src/messaging/**` (before M6's R3 starts there) | A | **Opus** | spec, security, database |
| P2 billing | `packages/vendors/src/payments*`, `workers/jobs/src/billing/**`, `services/api/src/modules/{billing,webhooks-razorpay}/**` | A | **Opus** | spec, security, database |
| P3 public API and webhooks | `services/api/src/modules/{public-api,api-keys}/**`, `workers/jobs/src/webhooks-out/**`, `docs/api/openapi.json` | A, events in B | **Opus** | spec, security |
| P4 recruiter screens | `apps/recruiter/src/{billing,settings/**,data-requests,api-access}/**` | A | Sonnet writer, Opus review | spec, security |
| P5a receipt and withdrawn screen | `apps/candidate/src/receipt/**`, `steps/WithdrawnStep.tsx`, the edge's withdraw answer | A | **Opus** | spec, security |
| P5 candidate data page | `apps/candidate/src/status/data/**`, gateway functions | B | **Opus** | spec, security |
| P6 client pack | `services/api/src/modules/client-packs/**`, `apps/recruiter/src/client-packs/**`, public page | B | **Opus** | spec, security |
| P7 operations | `scripts/ops/**` new files, `docs/runbooks/**`, `workers/jobs/src/nightly/**` | A | Sonnet writer, Opus review | spec, security |
**Lead before writers:** migrations with red pgTAP, contracts, role and login, inventory generator, ADR-040, ADR-041, route inventory files, guard tests, simulated Razorpay server in `scripts/lib/`. **Shared with M6 and therefore lead-only, one lead at a time, announced:** `supabase/**`, `packages/shared/**`, route inventories, `apps/recruiter/src/routes.tsx`, `apps/candidate/src/{flow.ts,api.ts}`, wrangler files, `workers/jobs/src/{index.ts,app.ts,queue/**}`, `services/api/src/modules/candidate-gateway/sql.ts`. M6 owns `services/api/src/modules/{reports,review,decisions,media}/**` (except `media-link-do*.ts`) and `apps/recruiter/src/{reports,review}/**`; M7 never edits them.
**Chats:** BUILD 1 = DC-M7-8 first, then Wave 0 + P1, P5a, P2 · BUILD 2 = P3, P4, P7 · BUILD 3 (after M6) = P5, P6, events · BUILD 4 = E2E, scan proof, summary. Then REVIEW, FIX, CLOSE.

## 12. Acceptance tests (in `pnpm verify` unless marked)
| AT | Proves | Where |
| --- | --- | --- |
| 01 | A seeded attempt with every kind of row, object and DO state is erased; the independent scan finds nothing; the receipt's counts are right; keys of every job scope, `session_mirror` included, are gone; another attempt of the same drive is untouched | `workers/jobs/db-test/erase.db.test.ts`, E2E `m7-deletion.spec.ts` |
| 02 | Inventory complete, against §5.1: every table with `org_id` and every table of schema `private` with a person's id, every FK path from sessions, every R2 key pattern in code, every DO class and storage key; the class `events` leaves every file and row that a report or the chain check reads | catalog `MT-17`, `scripts/test/data-inventory.test.mjs` |
| 03 | Crash after each step, double run, late messages, withdrawal requests `recorded → processing`, then `done` on the job after their row is gone, merge of two causes. Three attempts: three jobs, locked in order, one waits → all wait, copied voice files gone. Withdrawal with a row that still reads `in_progress` or with the wrong stage: the SessionDO's answer decides. Operator cause: needs ticket and record, audited. Log hits: `scanning` repeats daily, `failed` only on day 8, a late refused message logs no id | `workers/jobs/src/privacy/*.test.ts` |
| 04 | Due dates include the backup window; overdue alert; ledger line written; replay on a restored copy erases again | `privacy/due.test.ts`, `scripts/test/restore-check.test.mjs` |
| 05 | Razorpay: raw-body signature, one changed byte, wrong secret, replay, order of events, amount or currency or order mismatch → at most one credit | `billing/webhook.test.ts`, `rls_m7_billing` |
| 06 | Credit table for all format mixes; unstarted, blocked, practice 0; resume, re-mirror, second attempt 0 more; a successor attempt starts with balance 0, with debt and above the limit on open invitations, and keeps `billing_ref` | `billing/charge.test.ts`, `workers/jobs/db-test/billing.db.test.ts` |
| 07 | No subscription, mandate or token word in the interface or adapter; expiry without renewal; live key refused | `vendors/src/payments.test.ts` |
| 08 | Invoice fields of §0, GSTIN checksum, CGST+SGST vs IGST, rounding in paise, gapless numbers under 50 parallel inserts, credit note | `billing/invoice.test.ts`, `test-concurrency-local.mjs` |
| 09 | Each system cause refunds once; candidate causes do not; an attempt with an open grading item is not refunded after 7 days, one that nobody can grade is; audited | `billing/refund.test.ts` |
| 10 | Pack: contacts, media, bands, flags, ids and counterpart absent from page **and PDFs** (key-name and seeded-marker search); the integrity sentence is byte-equal for every result; who is not `review_finished` is refused with the one neutral text; a person who goes into `late_review` gives the same page and zip as an unflagged person, byte for byte, and stays in a live pack; nobody who leaves is counted or named; a notice before v4 refuses the pack for the whole test; expiry, revoke, deleted candidate; view audited | `client-packs/*.test.ts`, `rls_m7_packs` |
| 11 | MEASURE: 50 PDFs in one zip from one click, ready in ≤ 5 min | E2E `m7-client-pack.spec.ts` |
| 12 | Keys: other workspace refused, scopes, expiry, rotation overlap, revoke now, hash only, limit | `public-api/auth.test.ts`, `rls_m7_api_keys` |
| 13 | Webhooks: signature vectors of the standard, same id on retry, the event streams of an unflagged person, a flagged one and one in `late_review` are equal byte for byte once ids and times are put aside; `state: null` when a stage is taken back, for each cause; `report.ready` at the moment the quality card is attached, schedule, 410, redirect refused, bad targets refused, no personal data | `webhooks-out/*.test.ts` |
| 14 | OpenAPI valid, equals the code, no route that rejects; the integrity object is byte-equal in form for flagged, cleared, unreviewed and unflagged candidates; `/results` and `/outcomes` of a person in `late_review` equal those of an unflagged person with the same decision, byte for byte once ids and times are put aside | `public-api/openapi.test.ts`, `route-inventory.test.ts` |
| 15 | Consent ledger: export rebuilds the text and hash of an old consent; IP encrypted and unreadable for integrity roles | `rls_m7_consents`, `consent-export.test.ts` |
| 16 | Retention by time travel for each class; early classes delete exactly the files and rows of §5.1 and leave the rest (seeded prefix with every known name and one unknown); no edit salt after the answers, the mirror or the chain; before a decision nothing erased while a flag is in review, in the 72 h window, before the second reviewer's call or in an appeal, day 90 included; a decision, notice and appeal can still be recorded after the media were erased; an `upheld` flag holds until the employer has decided; cleared flags release the hold; in `late_review` the pictures go 30 days after the decision; no `holds` row for a recourse; invitations that never started: media after 30 days and at most 90 after the photo, rest 12 months later; withdrawal ends a recourse, a legal hold beats it; legal holds, no-decision case, org may only shorten | `privacy/retention.time-travel.test.ts` |
| 17 | DSR: access file has all own data and no other person's; correction; grievance dates; waiting for a decision; a request runs in `late_review`, on day 90 when no message has arrived, and waits longer when one has. Download of §4.12: before the day no observation; after it settled flags, `not_used` included; a file with an open flag equals one without any, byte for byte; no kind of picture, no signal, no `edits.ndjson`. The status page gives the same text with and without a hold | `rls_m7_dsr`, E2E |
| 18 | Viewers, §4.11: for every audit action of the code the list before a notice, after one, after "advanced", in `late_review`; an action that is not named is hidden; a person in `late_review` and an unflagged advanced one get equal lists; one line per day; no name, no user id | `rls_m7_viewers` |
| 19 | Admin screens: roles, teams, locked defaults, bounds; no setting can grant extra time silently or shorten 72 h: `reply_window` gives 72 hours for every smaller or missing value; the release date follows the org's days and is the date shown; the last owner cannot be deleted or truncated away, by the table owner either | recruiter tests, `rls_m7_org_policies`, `rls_m7_last_owner` |
| 20 | Runbooks exist and their commands run on the local stack; health checks; status components listed | `scripts/test/runbooks.test.mjs` |
| 21 | Partition horizon and drop; roots written once a day and verifiable | `nightly/*.test.ts`, `rls_m7_audit_partitions` |
| 22 | Dead letters stored without body, alert, replay | `nightly/dead-letters.test.ts` |
| 23 | Erase functions: every other role denied; wrong org, running, held, no job → refused; append-only holds for all other paths. For each table of §5.1: DELETE without the mark refused, for the table owner too, with it only the marked subject. `erased_at` and `status` change once, only under the mark, no other column with them. MT-18 stays green with all five functions and `reports_set_once` | `rls_m7_erase` |
| 27 | Contact change: admin alone refused, codes, 72 h block, employer-filed request never yields data; export needs a fresh code; hold limits; keys and endpoints of a removed admin stop at once; purge has no route; replayed payment body with a new event id gives no second credit; chargeback reversed | `privacy/subject-actions.test.ts`, `rls_m7_dsr`, `rls_m7_api_keys`, `billing/webhook.test.ts` |
| 25 | Daily copy: encrypted, gone after 14 days, no erased person inside after day 30 | `nightly/daily-copy.test.ts` |
| 26 | `org_close`: 30-day grace, cancel, all sessions erased, billing kept | `privacy/org-close.test.ts` |
| 24 | Accessibility and EN/HI for the candidate data page; earlier suites green | E2E `m7-axe.spec.ts`, whole run |
| 28 | Receipt: withdrawal in each stage, with Postgres down, with a cancelled or closed drive → the same link on screen and in the mail; the mail goes out after the withdrawal and under the mark, every other purpose does not; step 5 waits for it, also through a final failure; no drive → no mail and no wait; the link needs no invitation, tells an unknown token nothing, ends after 12 months | `privacy/receipt.test.ts`, `workers/edge/src/receipt.test.ts`, `rls_m7_receipt`, E2E `m7-deletion.spec.ts` |

## 13. Deferred gates and founder rows
| Deferred check | Proxy | Owner |
| --- | --- | --- |
| Restore drill (RPO ≤ 2 min, RTO ≤ 2 h), alert to the phone under 2 min, breach tabletop | AT-M7-04, 20 | M8 |
| Deletion on staging with real R2, DO, logs | AT-M7-01 local | M8 |
| Real payment in test mode end to end | simulated server | founder keys; M8 at the latest |
| Live status page and phone alert | AT-M7-20 | F-M7-7, M8 |
| Deletion at a real speech or message vendor | vendor stubs | ABH-86, M8 |

| Row | Question | Default |
| --- | --- | --- |
| F-M7-1 | **One-year rule (DPDP Rule 8(3)) against early deletion.** Counsel (ABH-89): does it bind the employer and Trace for test data, and from when? | The plan's periods and deletion within 30 days. No one-year store is built; if counsel wants it, it is new work before real customers |
| F-M7-2 | **No decision recorded:** media deleted 90 days after submission | 90 days |
| F-M7-3 | **What outsiders see about integrity.** Client pack, for everyone: "Integrity: the sender has completed its review." API: a link to the report in Trace, the same for everybody. The webhooks `integrity.review_needed`, `appeal.opened` and `appeal.decided` of plan §9.2 are dropped. So a client or an ATS never learns that a flag was confirmed; the recruiter tells them if needed | As stated |
| F-M7-4 | **Razorpay test keys, GSTIN, legal name, address, SAC and tax rate** (names of the secrets come with BUILD 1; never in chat) | Simulated payments; invoices marked "TEST" |
| F-M7-5 | **Accountant:** invoice layout, signature on electronic invoices, series, credit notes, 8-year period | As §4, §5 |
| F-M7-6 | **Prices** of plan §13 as price list v1; Staffing and Enterprise by operator only | As the plan; flag off |
| F-M7-7 | **Better Stack account** (status page, phone alert) | Checks written, not connected |
| F-M7-8 | **Supabase paid plan with recovery window** and **Workers Paid** before M8 | Local proof only |
| F-M7-9 | **Self-serve sign-up** (you accepted "with billing in M7" as a default on 2026-10-10) is moved to after the beta | Moved; operator script stays |
| F-M7-11 | **Recourse longer than 90 days:** recordings are kept until the final decision even past the 90-day limit, so nobody loses evidence in the middle of an appeal; a deletion request waits too (how long exactly: F-M7-15, F-M7-16) | Keep until the decision |
| F-M7-13 | **A review that nobody finishes** keeps recordings and blocks deletion requests. Reminders after 30 and 60 days; may Trace's operator end the review as "not used" after 90 days? What you should know: if a check is still open 90 days after the test, the candidate still sees their pictures, and that can tell them that something is being checked | Reminders only; nothing is deleted or closed without a person |
| F-M7-14 | **Withdrawal during a legal hold** (counsel): data is hidden from the employer and deleted when the hold ends | As stated |
| F-M7-12 | **Invites without enough credits:** unstarted invitations may reach twice the balance; people who start are never blocked, the org goes into debt | Twice the balance |
| F-M7-10 | **F-M3a-6** (daily roots and retention classes in M7): confirmed by this spec? | Yes |
| F-M7-15 | **A candidate has their decision and asks us to delete everything. A new observation has just come in that nobody has looked at. Do we delete?** | **Yes, at once.** The right to deletion counts more than evidence nobody has judged. The observation is closed as "not used" and nobody is told about it |
| F-M7-16 | **A candidate asks us to delete, the employer has not decided, and a check is still open that the candidate does not know about. How long may the request wait?** | **At most 90 days after the test,** as for everybody else. It waits longer only when the candidate has already had a message about the observation, so that their own reply is not lost |
| F-M7-17 | **People who agreed to the test, perhaps took the start photo, and never started.** When is their data deleted? | The photo 30 days after the invitation ended (at most 90 days after it was taken), the rest 12 months after that |
| F-M7-18 | **What does a candidate find about observations in their data download?** | Only settled ones: checked, or never used and never to be used. From the day their pictures are deleted (30 days after the decision, 90 days after a test without one), or earlier once they have had a message or were advanced. Until then every file has the same sentence, so nobody can tell that a check is open |
| F-M7-19 | **A new observation comes in after a person was advanced. May we keep their pictures longer than 30 days after the decision, until somebody has looked at it?** | **No.** The plan allows longer only during an appeal, and pictures that stay would give the check away. The observation keeps its other facts |
| F-M7-20 | **What does a candidate read about who looked at their data?** The plan says "by role and organisation" | Until they have had a message about an observation or were advanced: only "Hiring team of <organisation>", one line per day. After that role, organisation and day; a reviewer who looks again after the person was advanced still reads "Hiring team" |
| F-M7-21 | **Client packs only for tests whose candidate notice says that the employer may show name and score to a client?** | **Yes.** So packs work for tests published after the new notice; older tests cannot use them |
| F-M7-22 | **A score is missing because a person still has to grade an answer. Do we give the credit back after 7 days?** | **No,** only when Trace failed and nobody can grade it |

## 14. What M7 needs from other milestones
**From M3b:** `withdrawal_requests`, status purpose, `org_policies`, notice versions, voice prefixes; its `WithdrawRes` and withdrawn screen change in Wave A (§4.3). **From M4:** its R2 keys and tables (§5.1), failure state for damaged evidence, `pair_facts` delete rule, `notice-v3`. **From M5:** transcripts, `needs_attention`, vendor `delete`, `private.notice_covers`.
**From M6** (its §14; spec approved, not built): after M6-a the body of `private.session_recourse(p_session uuid) returns table (decided_at timestamptz, open boolean)`, always one row, both empty and not open after a withdrawal; `private.review_finished`, `private.session_stage`, `candidate_selections.candidate_state`; after M6-b the audit rows of §4.11 and the candidate views for the download; after M6-e `invitations.attempt_group_id` and `BoardRpc.forget`; `grading_items` for the refund rule; after its stream R1 `renderReportHtml` and `ReportPdf`. **To M6:** `erased_at`, the erase mark (`private.erasing`), the policy behind `reply_window` and the release days, contact correction. Wave A depends on none of the names of M6 except the stub.

**Sentences other specs need** (the supervisor carries them; DC-M7-9 checks them)
| To | Place | Sentence |
| --- | --- | --- |
| M4 | the line for M7's inventory (A4-1, condition 2) | "`edits.ndjson` (texts of all edits, one salt per edit): deleted with M7's class `events`, 12 months after the test, and at the latest in the same step as `responses`, `mirror.json` and `chain.ndjson`; never kept longer than the answers; not part of a data export." |
| M4 | §4.3, sweeps | "Every sweep and job leaves out a session whose `events` class M7 has erased (`private.erasing`); a missing `edits.ndjson` there is no damage." |
| M5 | M5-16 | "Transcript files and rows go with the audio (M7's class `voice`); sweeps and jobs leave out a session whose `voice` class is erased, and a missing recording there is no vendor failure." |
| M5 | M5-22 | "Version 3 or higher covers every purpose that M5 and M6 name; the purpose `client_pack` **[M7]** needs version 4." |
| M6 | §4.4, Mails, after "not touched by a drive's cancellation" | "One purpose goes further: `deletion_receipt` **[M7]** is sent also after a withdrawal and under an erase mark, whatever the state of the invitation or the drive; it carries no test link." |
| M6 | §14, `session_recourse`, instead of "(`late_review` included, so its pictures are kept)" | "(`late_review` included; there M7 moves no date and stops no request, because a decision is recorded and no appeal is open: the pictures go 30 days after the decision, E29)" |
| M6 | §14, viewer rule, after "'Trace support'." | "`client_pack.viewed`, a read through the public API and every action not named stay hidden until then too. After `advanced`, `evidence.console` and every row of somebody acting as reviewer read 'Hiring team of <organisation>', one line per day, without a role, until a notice has arrived, so a late check does not show itself." |
| M6 | §11, Voice, instead of "\"Hiring team of <organisation> listened to an answer\"" | "shown by the rule of §14, without the kind of action" |
| M6 | §14, delete order, step 5 | "`assignments` with scope `candidate` before the session." |
| M6 | M6-38 | "DELETE on every table is guarded by M7's `private.erase_only()`, which reads no result table; `reports_set_once` runs on INSERT and UPDATE only, and edge D6 follows only triggers of the same operation." |

## 15. Open
- OPEN-M7-1: production's second Cloudflare account and database (Q55) change names only; the runbooks use variables.
- OPEN-M7-2: correction of a wrong contact is an erase-and-reinsert, because contact rows are insert-once (A-026). Default: the new row and the deletion of the old one in one function, callable only after the steps of §4.10.
- OPEN-M7-3: nomination under DPDP Rule 14 is handled by hand through the grievance contact.

**Revision 3 was approved.** By the autopilot reviewers (2026-12-22, `m7/spec`): first reviews of `9039369`: spec-reviewer **BLOCK** (3 Blocking, 6 High), database-reviewer **BLOCK** (4 Blocking, 9 High), security-reviewer **BLOCK** (2 Blocking, 6 High) → revision 2 `ca360de`. Confirming re-review by a database-reviewer covering all three sides: **BLOCK** (3 Blocking, 5 High) → revision 3 `dab3049`: **PASS WITH FINDINGS** (parts of R2-2, R2-5, R2-8, R2-11 left, no new one) → fixed in `3bfb18b`, not reviewed again. **By the founder on 2026-12-22 in chat, on the lead's plain-language summary; the founder said that they had not read the spec.** Answered one by one: F-M7-3 (clients and outside systems never learn of a flag), F-M7-9 (self-serve sign-up after the beta). The other rows up to F-M7-14 are built with their defaults and stay open for a later change. The approval rests on the spec following `docs/plan.md`; every departure from it is named in §1.5 and in the founder rows.

**Revision 4 is not yet confirmed by a reviewer.** The review of 2026-12-23 found 1 Blocking, 10 High, 7 Medium and 3 Low findings and the gaps of §1.7; this revision works them in, and nobody but its writer has checked the result. The founder approved revision 3 and has not seen revision 4; F-M7-15 to F-M7-22 are new and are built with their defaults unless the founder answers. BUILD does not start before DC-M7-8 has passed. Open: founder rows F-M7-1 to F-M7-22 (§13), DC-M7-1 to 9, OPEN-M7-1 to 3, everything marked **[M3b]** to **[M6]**; facts marked † need counsel or the accountant.

# Architecture & product decision records

Generated from plan §14. Each ADR is **Accepted** unless its row says **Proposed** (a Proposed ADR is not yet binding; it becomes Accepted in the milestone named in its row). Agents must not reopen one unless its "Reopen if" condition is met with evidence; propose a new ADR instead.

| ADR | Decision | Chosen |
| --- | --- | --- |
| [ADR-001](ADR-001-product-shape.md) | Product shape | Own test platform; SDK in Phase 3 |
| [ADR-002](ADR-002-lead-question-type.md) | Lead question type | Written + voice for BPO and support |
| [ADR-003](ADR-003-wedge-customer.md) | Wedge customer | Mid-size staffing firms doing BPO and fresher hiring |
| [ADR-004](ADR-004-integrity-output.md) | Integrity output | Deterministic band + evidence strength |
| [ADR-005](ADR-005-evidence-trust.md) | Evidence trust | Three tiers; client-only signals capped at Review |
| [ADR-006](ADR-006-when-to-review-integrity.md) | When to review integrity | Score-first; shortlisted candidates only |
| [ADR-007](ADR-007-candidate-recourse.md) | Candidate recourse | Notice + 72 h response before an integrity rejection; second reviewer decides |
| [ADR-008](ADR-008-gaze.md) | Gaze | Context only |
| [ADR-009](ADR-009-mic-in-non-voice-tests.md) | Mic in non-voice tests | Off in Standard, context in Strict |
| [ADR-010](ADR-010-ai-likeness-of-text.md) | AI-likeness of text | Never shown |
| [ADR-011](ADR-011-voice-integrity.md) | Voice integrity | Follow-ups, timing, speaker count; no lip-sync or reading-pattern flags |
| [ADR-012](ADR-012-video-answers.md) | Video answers | Opt-in, Phase 2 |
| [ADR-013](ADR-013-biometrics.md) | Biometrics | No templates by default; face matching only in the opt-in identity add-on |
| [ADR-014](ADR-014-under-18.md) | Under-18 | Blocked at launch; parental-consent flow in Phase 2 |
| [ADR-015](ADR-015-identity-at-launch.md) | Identity at launch | Start photo + snapshot grid + human check at the next round |
| [ADR-016](ADR-016-in-test-authority.md) | In-test authority | Edge session object per session |
| [ADR-017](ADR-017-candidate-auth.md) | Candidate auth | Invite + OTP → Trace-issued token |
| [ADR-018](ADR-018-code-execution.md) | Code execution | Bought execution service |
| [ADR-019](ADR-019-llm-hosting.md) | LLM hosting | Claude via an India inference region |
| [ADR-020](ADR-020-speech-to-text.md) | Speech-to-text | Indian vendor behind a neutral interface |
| [ADR-021](ADR-021-report-speed.md) | Report speed | Split SLO: deterministic <30 s, LLM/STT queued |
| [ADR-022](ADR-022-media.md) | Media | Stills + flag clips, blurred on the device |
| [ADR-023](ADR-023-pricing-unit.md) | Pricing unit | Credit per started attempt |
| [ADR-024](ADR-024-lockdown.md) | Lockdown | Optional Secure Mode helper + Safe Exam Browser in Phase 3 |
| [ADR-025](ADR-025-fraud-rings.md) | Fraud rings | Within-drive only; IP never alone |
| [ADR-026](ADR-026-thresholds.md) | Thresholds | Rule families public; exact numbers to recruiters, appellants and the instructions for use |
| [ADR-027](ADR-027-phase0-compute-on-workers.md) | Phase 0 compute | API and jobs on Cloudflare Workers + Queues; AWS only for Bedrock, SES, KMS/Secrets Manager (supersedes plan §8.1 ECS row) |
| [ADR-028](ADR-028-m0-runtime-libraries.md) | M0 runtime libraries | zod, Hono, React Router (library mode); no ORM |
| [ADR-029](ADR-029-org-authorisation-from-tables.md) | Org authorisation from tables; worker-only tables | RLS reads `memberships`/`orgs` through `private` definer helpers; JWT gives only `sub`, `aal`, `amr`; worker-only tables have worker-role policies only |
| [ADR-030](ADR-030-candidate-token.md) | Candidate token | **Accepted (autopilot) in part, 2026-10-14:** Trace-issued ES256 token, `lobby`/`session` types, edge verifies with the public key (D1). **Amendment 1 (autopilot, 2026-10-27, M2):** lobby verifier cap 5,460 s with mint-side drive-row limits, `portal` minted for the two portal routes (1,800 s), no new claim. **Amendment 2 (autopilot, 2026-12-11, M3a):** the candidate gateway is a module of `services/api` with its own login, entering `trace_candidate` under RLS; claim readers are INVOKER; no session re-issue in M3a; key rotation and emergency order; **Amendment 3 (autopilot, 2026-12-22, M3b):** session cap 18,000 s for extra time, no re-issue, rotation wait 18,060 s, a late withdrawal uses a fresh token |
| [ADR-031](ADR-031-postgres-driver-for-workers.md) | Postgres driver for Workers | **Accepted (autopilot, 2026-10-14):** `postgres` 3.4.9 over Workers TCP sockets, one login role per Worker plus `SET LOCAL ROLE`; `pg` or Hyperdrive as fallback (DC-D7). **Amendment 1 (2026-10-22):** Hyperdrive on staging, one config per login. **Amendment 2 (2026-12-11, M3a):** gateway and link logins, 9 of 10 configs, `origin_connection_limit` 5 each (the Cloudflare minimum); staging founder-gated (F-M3a-4) |
| [ADR-032](ADR-032-edge-link-rate-limit.md) | Edge link rate limit | **Accepted (autopilot, 2026-10-19):** Workers Rate Limiting binding on the three link routes, constant per-route keys (never an IP), 300 per 10 s per location, fail closed (OPEN-13). **Amendment 1 (2026-12-11, M3a):** 1,000 per 10 s, a separate link login and pool, a 300 s negative cache; residual risk recorded |
| [ADR-033](ADR-033-fflate-import-parsing.md) | Import file parsing | **Accepted (autopilot, 2026-10-23):** `fflate` 0.8.x (MIT, streaming `Unzip` only) in a recruiter Web Worker unzips `.xlsx`/`.docx` and enforces the caps, the page parses the XML with `DOMParser`; the original file never leaves the device; caps per R2-19/E9/E11; `worker-src 'self'`, no `unsafe-eval` (DC-M1-2) |
| [ADR-034](ADR-034-aws4fetch-sigv4.md) | SigV4 for SES and KMS | **Accepted (autopilot, 2026-10-27):** `aws4fetch` 1.0.x (MIT, Web Crypto) signs SES v2 `SendEmail` and KMS `GenerateDataKey`/`Decrypt` from `packages/vendors`, region `ap-south-1`, keys only as Worker secrets (no AWS keys in CI) |
| [ADR-035](ADR-035-axe-and-devanagari-font.md) | axe-core and a Devanagari font | **Accepted (autopilot, 2026-12-22, M3b):** `@axe-core/playwright` 4.14.1 as an e2e dev tool, never shipped; IBM Plex Sans Devanagari self-hosted as a 103 KB subset (OFL-1.1), loaded only in Hindi |
| [ADR-038](ADR-038-bedrock-signing.md) | SigV4 for Bedrock | **Accepted (autopilot, 2026-12-24, M5):** `aws4fetch` may also sign `bedrock-runtime` `InvokeModel` in `ap-south-1`, for two models through the India profile only, with a key of its own that can do nothing else; amends ADR-034 decision 4 |
| [ADR-043](ADR-043-coverage-istanbul.md) | Coverage tool | **Accepted (autopilot, 2026-12-23, M3b):** `@vitest/coverage-istanbul` 4.1.12 as a dev tool with its own command, never in verify, CI or a build; a list of untested code, no threshold; `plpgsql_check` on a scratch server for the database functions |

**Reserved numbers** (M4 bridge, 2026-12-24): 036 face detector and the CSP change (M4) · 037 the frame-sequence clip and no voice-activity model (M4). M6 starts at 039; 043 is taken.

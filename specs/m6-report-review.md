# Spec — M6 · Report, review and recruiter ops

- **Revision 1 (2026-12-23, docs-only SPEC chat, branch `m6/spec`, base `0c1c157`).** Status: superseded by revision 2.
- **Revision 2 (2026-12-23, same chat).** Applies the three first reviews of `cbd47ab1` (spec-reviewer **SR-n**, security-reviewer **SEC-n**, database-reviewer **DB-n**; all BLOCK). Status: superseded by revision 3.
- **Revision 3 (2026-12-23, same chat).** Applies the two confirming re-reviews of `929752e8` (spec-reviewer **R2-SR-n**, database-reviewer **R2-DB-n**; both BLOCK, narrow). Every resolution is written into the body; §1.7 maps findings to places. Status: superseded by revision 4.
- **Revision 4 (2026-12-23, same chat).** Applies the two targeted checks of `28d2b8a6` (security-reviewer **R3-SEC-n**, database-reviewer **R3-DB-n**; both BLOCK for one and the same High finding, the link of the notice). The final check of `cced6d2d` said PASS WITH FINDINGS (**R4-n**, three Medium, three Low); they are fixed in `5873d9c`.
- **Revision 5 (2026-12-23, same chat).** Works in the founder's answers of 2026-12-23 (§15): assigned staff may play voice answers (M6-39, §4.16); no recording after the test for the beta. Also M3b's rules for withdrawn candidates and older voice tests (M6-40). A fresh security-reviewer said PASS WITH FINDINGS of `f595e61f` (**R5-n**, eight Medium, five Low); they are fixed in the commit that records the founder's approval.
- **Revision 6 (2026-12-23).** Applies the ten findings of the check DC-M6-10 (**N1** to **N10**, five Medium, five Low) and three points from the review of the M7 spec (§14: result type of `session_recourse`, delete order, purge paths and credits), and three hand-overs of the register of deferred gates (§4.15: C-82, C-83, C-87, A-AUD-08). A fresh security-reviewer said PASS WITH FINDINGS of `c7a2e684` (**P-1** to **P-6**, two Medium, four Low); they are fixed in `12ec90c`. Added after that pass: the reader-first rule (M6-41) and M3b's single-use link ids (§5.3).
- **Code read at `94e1f6e4`** (`trace/m3b/integration`, Wave 1 merged). Every table, function and file named without a mark exists there.
- **[M3b]**, **[M4]**, **[M5]**, **[M7]** mark what is relied on from a milestone that is not finished. M4 (`trace/m4/spec` @ `7a15102`), M5 (`trace/m5/spec` @ `8f0ed7b`) and M7 (`trace/m7/spec` @ `ca950d9`) are approved specs, not code. Everything marked is **re-derived from the merged code in M6 BUILD 1** (DC-M6-1); the same holds for every SQL body this spec changes: the newest merged body is the starting point, never this text.
- **New** marks a file, table, column, function or contract that does not exist yet.

## 0. Sources and precedence
CLAUDE.md rules 1–9 > founder answers (`docs/build-notes.md` §0, Q2, Q2b, Q21, Q34, Q38, Q42, Q49, Q53 and `docs/progress/FOUNDER-QUEUE.md`, both at `trace/m1/integration`) > `docs/plan-conflicts.md` (#3, #4, #7, #8) > ADRs (004–007, 010, 013, 021, 022, 025–027, 029–033) > `docs/plan.md` (§2, §3.1–§3.3, §5 modules C, F, G, H, I, J, §6, §7, §8.2, §9.1, §10.1, §10.2, §11 #1, #5, #13, #14, #16, #18, #24, #30, #32–#34, §12) > `docs/design/` (screens 01, 01b, 02, 05; Q34 lists where they are wrong). Specs: `d1-demo-slice.md`, `m0b-tenancy.md`, `m1-test-authoring.md`, `m2-scheduling-invites.md`, `m3a-session-authority.md`, `m3b-candidate-experience.md`, M4, M5, M7. Audit: `docs/audits/2026-11-28-full-audit.md` on the local branch `audit/full-part2` (A-ids).

**Outside facts, checked 2026-12-23**
| Fact | Source |
| --- | --- |
| Cloudflare Browser Run (formerly Browser Rendering) turns an HTML string into a PDF from a Worker binding; request blocking is documented for the PDF action; local development uses a local Chrome; HTML and PDF are not kept after rendering; the page names **no region** ("close to the incoming request") | https://developers.cloudflare.com/browser-run/quick-actions/pdf-endpoint/, https://developers.cloudflare.com/browser-run/faq/ |
| Free: 10 browser minutes a day, one new browser per 20 s. Paid: 10 hours a month included, then $0.09 an hour | https://developers.cloudflare.com/browser-run/limits/, https://developers.cloudflare.com/browser-run/pricing/ |
| Custom fonts work by an embedded `@font-face`; whether Devanagari is preinstalled was not found (DC-M6-2) | https://developers.cloudflare.com/browser-run/features/custom-fonts/ |
| The Cloudflare Images binding can draw an overlay, but its offline simulator documents only resizing and rotation, so a watermark could not be tested locally | https://developers.cloudflare.com/images/optimization/binding/ |
| `@jsquash/jpeg` (WebAssembly MozJPEG) encodes and decodes in Workers without dynamic code. Listed as Apache-2.0; the licence of the package and of MozJPEG is confirmed in DC-M6-3 | https://github.com/jamsinclair/jSquash |
| Spreadsheet formula injection: RFC 4180 quoting plus a leading apostrophe before `=`, `+`, `-`, `@`, tab, carriage return; not fully reliable after re-saving | https://owasp.org/www-community/attacks/CSV_Injection |

## 1. Scope

### 1.1 Build-order text
ABH-48 evidence report (screen 01) · ABH-49 candidate projection (01b) · ABH-50 flag dictionary · ABH-51 carry-forward pack · ABH-52 PDF/HTML export · ABH-53 reviewer console (02) · ABH-54 decisions, notice + 72 h, second-reviewer rule in DB · ABH-24 candidate report view + response flow · ABH-58 score-first triage (05) · ABH-59 live drive monitor · ABH-60 Excel/CSV export.

### 1.2 Exit gate and "Done when" → proof
| Item | Source | Proof (§13) |
| --- | --- | --- |
| DB test: the reviewer who confirmed a flag cannot decide its appeal | build-order; plan §5 G | AT-M6-01 |
| No endpoint can reject on integrity (route inventory test) | build-order; rule 2 | AT-M6-02, 03 |
| A candidate cannot read any other candidate's row through any view or API | build-order; plan §5 F; rule 5 | AT-M6-04, 05 |
| Every flag links to timestamp, rule, observed value and evidence | build-order; plan §5 F | AT-M6-06 |
| 5-minute signed media links, every view in the audit log | build-order; rule 8 | AT-M6-07, 08 |
| Playwright run of recruiter → candidate → reviewer | build-order | AT-M6-09 |
| ABH-48 "Never one blended number" | plan §5 F; rule 1 | AT-M6-10 |
| ABH-50 6–8 annotated example writing curves | plan §5 F | AT-M6-11 |
| ABH-51 pack: start photo, 10 s clip, own answers, "walk me through this" | plan §5 F | AT-M6-12 (a clip needs a validated camera rule; until then the pack shows the stored pictures, M4-16) |
| ABH-52 "Matches the online report" | plan §5 F | AT-M6-13 |
| ABH-53 100 shortlisted candidates in ≤ 15 min of active review (median) | plan §5 G, §12 | **deferred → M8** (real reviewers); proxy AT-M6-14 |
| ABH-54 notice + 72 h; the database blocks a reviewer from deciding their own confirmation | plan §5 G; rule 4 | AT-M6-01, 15, 16 |
| ABH-58 a 2,000-candidate drive closes in ≤ 1 working day with one reviewer | plan §5 H | **deferred → M8**; proxy AT-M6-14, 17. One reviewer can finish the first review; an integrity-based "not advanced" always needs a second person (rule 4) |
| ABH-59 stuck candidates surfaced within 60 s | plan §5 H | AT-M6-18 |
| ABH-60 one click; Unicode names correct | plan §5 H | AT-M6-19 |
| Rule 6: flags of people who are not shortlisted are `not_used`, unseen and not appealable | CLAUDE.md | AT-M6-20, 21 |
| Rule 2: the decision panel holds human-confirmed flags only | CLAUDE.md | AT-M6-41 |
| **From M3b:** diary entries on the reviewer timeline (ABH-22) | m3b §15 | AT-M6-22 |
| **From M3b:** the candidate can see every stored image and clip (ABH-24) | m3b §15 | AT-M6-23 |
| **From M3b:** voice-retake context, scratchpad replay, preview as candidate (F-M3b-8, B-23, F-M3b-12) | m3b §1.5, §1.6 | AT-M6-22, 24 |
| **From the register of deferred gates** (`m8/spec` `33c88c54` §7): facts about voice recordings in the console (C-82, C-83); the invitation list reloads after an unclear answer (C-87); the cutoff each person was measured against (A-AUD-08) | m8-register §7 | AT-M6-22, 47, 17 |
| **From M3a:** the recruiter's new attempt for a held test; context counters and outages shown to reviewers | m3a A-23, A-8; F-M3a-2; Q42 | AT-M6-25, 22 |
| **From M4:** new picture kinds with the baked watermark; decided flags survive a later revision, and the candidate is told; low coverage shown; similarity line | M4-32, OPEN-M4-3, E24, F-M4-14 | AT-M6-07, 26, 27. The side-by-side similarity view of M4 §1.3 is **not built** (M6-34) |
| **From M5:** a person grades held items; reasons, percentiles, transcripts and cuts shown; partial results stay out of bulk actions | m5 §1.3, §5.2, §15 | AT-M6-28, 29, 17 |
| Voice answers can be heard by assigned staff (founder, 2026-12-23) | F-M6-3a; rule 8 | AT-M6-44, 45 |
| **From M0b:** audited read path for Trust & Safety staff; audit rows for `platform_staff` | m0b §1.2; M0B-DB-4, B0-DB7 | AT-M6-30 |
| **From M0a and M2:** catalog gaps D6 and D8; the reviewer queue that stops after about 5,050 hidden sessions (DB-B2-6) | M0a, M2 summaries | AT-M6-31, 14 |
| **To M7:** `session_recourse`, decision time, review state, attempt group, PDF renderer, audit rows | m7 §14 | AT-M6-32 |
| D1–M5 keep working | build-order rule 3 | AT-M6-40 |

### 1.3 Out of scope (owner)
Retention, deletion, holds, data export, candidate's list of viewers, client pack, public API, webhooks, response window above 72 h, contact correction (**M7**) · supervised re-attempt, offering or booking one, overturn dashboard, fairness breakdown, drive analytics (**M11**) · client workspaces (**M12**) · Trust & Safety as second-level appeal desk (**Phase 2**) · code answers (**M9**) · real SMS and WhatsApp (**M8**, ABH-83) · product analytics with PostHog (F-M6-9) · voice replies to a notice and a spoken last question after the test (founder, 2026-12-23: not for the beta) · the side-by-side similarity view (M6-34) · an identity check for people without a start photo (done by the interviewer, ADR-015) · any new detector, threshold, band rule or scoring rule.

### 1.4 Lead decisions
| # | Decision | Why / source |
| --- | --- | --- |
| M6-1 | **Shortlisting is an act of a person, and it is the gate of rule 6.** Band, flags, entries, replay, cut text and pictures of a session are readable only while its stage is `shortlisted` or `advanced`, or `not_advanced` with basis `integrity`. The gate closes again when somebody leaves the shortlist on another ground. **M4 is built as its own spec says** (M4-31, F-M4-2: workspace staff read the band of everybody above the published cutoff); M6 narrows that later, on purpose (§5.7, F-M6-11). Otherwise a recruiter could look at bands first and then leave a person off the shortlist, which is a rejection on integrity without notice. | rules 2, 4, 6; ADR-006; SR-8, SEC-9 |
| M6-2 | **The recruiter sets the cutoff at triage** (plan §3.1 step 7). The cutoff pinned at publish is its starting value and still decides the extra grading passes and which sessions the jobs prepare. A bulk shortlist **below** the published cutoff needs a reason and appears in the admins' list. (F-M6-1) | plan §3.1; FOUNDER-QUEUE 2026-10-15 "rec. 2"; A-036, A-049; SEC-9 |
| M6-3 | **Bulk actions take a number, never a list of people or a filter:** "shortlist everybody at or above N", "do not advance everybody below N", "advance everybody whose review is finished". The second never touches a person who was ever shortlisted. The third can only advance. | rule 2; M5-11; plan §7.2 |
| M6-4 | **`not_advanced` always has a basis:** `quality_cutoff` (written only by the bulk run), `other_ground` or `integrity` (one person per transaction). No column, enum value or route is named "reject". | rules 1, 2; plan §3.3 step 7 |
| M6-5 | **Human calls live in new public tables**, not in schema `integrity`. `integrity.flags` stays insert-only with `flags_d1_no_confirm`; it is the machine's record. `review_flags` is the human state. | rule 1; A-037; M4 I-M4-7 |
| M6-6 | **People write only into command tables,** one inserted row is one act: `triage_commands` (reads scores), `stage_commands` (reads the review), `review_submissions`, `notice_resends`, `attempt_requests`, `manual_grades`, `notice_replies`. A `private` definer trigger stamps `auth.uid()`, checks and applies it. **No app role holds INSERT, UPDATE or DELETE on a state table.** It is the pattern of `library_copy_requests` (`20261023010000_m1_bank.sql`). MT-7 forbids definer functions in `public`, and `authenticated` has no USAGE on `private`. | SEC-1, DB-1, R2-DB-5; rules 1, 4 |
| M6-7 | **One case per person.** New or changed evidence, a bounce or a resend can send the case **back** a step, never forward. One function, `private.advance_case`, computes the state from the ledgers after every event; nothing else sets it. | SR-2, SR-4, SEC-11, DB-18; M4 E24 |
| M6-8 | **One notice names all confirmed flags** and one window runs. | plan §3.3 steps 3–4; departs from "confirming any flag sends the notice" |
| M6-9 | **The clock starts when the notice has arrived:** a `delivery` event of the mail provider, or the candidate opens the notice in the portal. "Sent" is not enough. A permanent bounce before the candidate opened it voids the notice. A spam complaint proves arrival and changes nothing. | rule 4; SEC-5, SR-25, DB-7 |
| M6-10 | **A call against the candidate waits for the end of the window,** even if they replied on the first day. **A call in their favour is possible at any time after round 1,** also when the notice never arrived, so nobody is stuck. (F-M6-2) | rule 4 is stricter than plan §3.3 step 5; SR-5 |
| M6-11 | **Two people, by user id, in the database, per flag.** Who confirmed a flag on some evidence can never make the final call on the same evidence, also not after a round trip, and cannot record a "not advanced" that rests on it. Asking for a second reviewer bars nobody, not even the asker. (F-M6-4) | rule 4; SR-16, DB-17, R2-SR-12 |
| M6-12 | **A notice covers exactly the evidence it showed, and a call covers exactly what the reviewer saw.** Each flag has a `generation` and a hash of its evidence. If a confirmed flag's evidence changes, it is pending again with the next generation: new first call, new notice, new 72 hours. A submission names the hash and the last reply the reviewer had on the screen, or it is refused. | SEC-4, R2-DB-3 |
| M6-13 | **If the ground of an integrity-based "not advanced" falls away** (the evidence of an upheld flag is gone or changed, or its notice bounced after all), the database moves the person back to `shortlisted`, reopens the case, tells the recruiter and the candidate. New evidence against the person is no reason to do so. Automation may only ever move a person **in their favour**. (F-M6-14) | SEC-5, SEC-12, R2-DB-17; rule 2 |
| M6-14 | **"Other reason" needs a code and at least 20 characters for everybody who was ever shortlisted,** flagged or not, so the form itself gives nothing away. The code `other` does not exist, integrity words are refused (EN, HI), and owners and admins see a list that says whether a check was open or finished, no more. | plan §3.3 step 7; SEC-2, SEC-14, R2-SR-15 |
| M6-15 | **Three screens with different rights.** *Evidence report:* assigned staff, and the candidate. *Review console:* assigned reviewers. *Decision panel:* recruiter; **upheld flags only**, no band, no entry, no picture; replies only next to an upheld flag. | rule 2; Q34; A-050; SR-3, SEC-13 |
| M6-16 | **Lists show the state of the review, not the band:** "Ready", "Being checked", "Waiting for the candidate", "Final call", "Confirmed observation", "Not assessed". The band is in the evidence report, only once no flag is pending, labelled "First automatic result", with "After review: 1 confirmed, 2 removed" above it. | rule 2; SR-9, SEC-13 |
| M6-17 | **The candidate reads one sentence until integrity matters to them:** "No integrity signal has been used in a decision about you. If that ever changes, you get a message and at least 72 hours to reply first." It is the same for somebody not triaged, shortlisted, being checked, checked and cleared, or not advanced on score, so it tells nothing. The integrity part opens with an arrived notice, and in full once the person is advanced or a decision rests on it. In between, assigned staff may already read a checked result the candidate does not see yet: that narrows rule 5, and the founder allowed it on 2026-12-23 (F-M6-13). | rules 4, 5, 6; M7-9; SR-7, SR-20, SEC-8, R2-SR-6 |
| M6-18 | **Release of the report does not depend on flags:** at the notice, at `advanced`, at an integrity-based stage, or seven days after submission, whichever is first. | plan §3.2 step 12; SEC-8 |
| M6-19 | **The candidate reads four views** (`security_invoker`) as `trace_candidate`, with row policies on the token's session and column grants. Two definer functions, one per result, answer what is visible (§5.4); no policy reads another table. | rule 5; ADR-030 am. 2; DB-2, SEC-35, R2-DB-5 |
| M6-20 | **Exceptions to "same report", all for other people or the item bank:** no percentile, no names of staff (role and organisation only), no cutoff, no question text, no right answers (F-M6-5). Exact thresholds are shown to a candidate only on a flag of a notice; staff always see them (ADR-026). | plan §2, §7; SR-28 |
| M6-21 | **Evidence reads run through `private` definer functions** called by `trace_api` with the verified viewer, as `private.media_link_grant` does. Each writes its audit row first; the api sends nothing before COMMIT. Direct SELECT of `authenticated` on timeline, media rows, report versions and the card pointer ends. | rule 8; plan §2; L-25; SEC-10, SEC-27 |
| M6-22 | **How an answer came about is integrity evidence:** replay, writing curve, tints and text cut by the guard are served by the integrity side, behind the gate. The plain answer is quality. | rule 6; SEC-3 |
| M6-23 | **Report versions.** `report_versions` records which cards and texts a report showed. A late revision becomes a new version only when none of its flags is unchecked; until then every view, file and interface keeps the last checked version. | plan §8.2 rules 2, 4; A-035; SEC-12, R2-SR-9 |
| M6-24 | **One renderer.** `packages/report-view` (**new**): pure React components without state or fetch, used by both apps and the export. The PDF is their static HTML printed by Cloudflare Browser Run (**ADR-039**, F-M6-8). Pictures never enter a file, because a file cannot expire. | plan §5 F "matches the online report"; rule 8 |
| M6-25 | **An exported report has no integrity detail while a case is open** (`late_review` apart, which nobody may notice); then it holds the reviewed result. Only the newest version can be exported. | rule 4; SEC-15 |
| M6-26 | **The watermark is burnt in on the server** (**ADR-042**): decode, draw, encode in the api Worker with a WebAssembly codec, per request. | rule 8; plan §10.1; A-042, A-073; R-13 |
| M6-27 | **Tints show how text got in:** typed, input method or autocorrect, pasted or dropped, from the scratchpad. "Transcription-like" (screen 01) is an unvalidated detector and is not drawn. | rule 3; M4-3 |
| M6-28 | **Flag texts are versioned code** in `packages/report-view/src/dictionary/`: name, what was seen, often-innocent reasons, thresholds of the pinned ruleset, EN and HI, and 8 curves from synthetic data. Screen: `/help/observations` in both apps; **the candidate's page has no numbers.** | plan §5 F; ADR-026; SR-28, R2-SR-11 |
| M6-29 | **Live monitor without Postgres on the reporting side:** each `SessionDO` reports state changes to a sharded `DriveBoardDO` (**new**, edge). The api checks the reader's rights in Postgres first. | CLAUDE.md hot-path rule; SEC-21, SR-18 |
| M6-30 | **New attempt = new invitation + a carry between session objects** (§4.9). | Q42; M4 E12; m7 `billing_ref` |
| M6-31 | **A person grades held items** (§4.13). The screen shows no name, band, flag, cutoff or reason of the hold. | M5 §5.2; rule 1; SEC-3 |
| M6-32 | **Outsiders and files learn nothing about integrity.** The results file has no integrity column, no percentile, and one word, "Shortlisted", for shortlisted and advanced people while anybody of that scope still has the stage `shortlisted`. `session_stage` for M7 returns `advanced`, `not_advanced` or null, never `shortlisted`. (F-M6-6) | rule 2; F-M7-3; SEC-7, SEC-17, R2-SR-18 |
| M6-33 | **Assignments get two more scopes,** `drive` and `candidate`; a hiring manager can hold only those. The accepted answer Q2 also names workspace and job scopes: not needed for the beta, owner M12. | CLAUDE.md tenancy; A-061; SEC-16, SR-17 |
| M6-34 | **Similarity stays a context line.** M4's `pair_facts` may reach no api payload (I-M4-4), so a reviewer could not see what a similarity flag rests on. Until a comparison view exists, `rule_table_valid` refuses `validated: true` for `M4-SIMILAR` and `M4-STREAM`. Owner of the view: the change that validates the rule (M8 study, M11). | rule 3; SR-10; F-M4-1, F-M4-14 |
| M6-35 | **Staff of Trace read through the same functions** with a live grant (≤ 4 h), signed in at AAL2 in the recruiter app, functions `evidence_quality` and `evidence_integrity` only, never pictures or the console; the tenant sees each row with the ticket. | plan §2; m0b §1.2; SEC-26 |
| M6-36 | **Replies are encrypted** with the org key (new purpose `replies`, bound to case and number): people explain illness and family matters there. Reviewers are asked not to repeat that in a rationale. | CLAUDE.md secrets rule; SEC-33 |
| M6-37 | **Route names keep passing today's word guard;** it gains `declin` and `disqualif` and no exception. What a body may do is tested on the contracts and in the database. | A-051 |
| M6-38 | **MT-18** (**new** catalog check; MT-17 is M7's). Three exact lists. *Quality:* `quality_cards`, `quality_progress`, `quality_item_reasons`, `answer_cuts`, `speaking_cards`, `grading_items`, `manual_grades`, `triage_commands`, all of `quality.*`. *Integrity and review:* `integrity_cards`, `integrity_timeline_entries`, `review_*`, `flag_calls`, `notice_*`, `text_redactions`, `stage_commands`, all of `integrity.*`. *Neutral:* `reports`, `report_versions`, `report_releases`, `candidate_selections`, `selection_events`, `media_objects`, `session_facts`, `withdrawal_requests`; `media_checks` is on the integrity list. No function, view, policy, trigger, CHECK, default or generated column may reach both of the first two lists, by MT-5's closure including the edge D6. A side tells the other only through a neutral table. The walk stops at neutral tables, and a second branch pins that no trigger on them reaches either list, except `reports_set_once` (reads the state of the card it attaches) and the two on `withdrawal_requests`, one per list: `withdrawal_requests_apply` (case) and `withdrawal_closes_grading`. A third branch refuses the three neutral columns that carry an answer of the review (`candidate_selections.integrity_open`, `candidate_state`, `selection_events.check_state`) in anything that reaches the quality list, except `cand_quality_gate` and `evidence_cuts`. A fourth fails for any table of M4 to M6 that is in no list. `command_progress`, `attempt_requests` and `invitations` are neutral. Other exceptions by name: `integrity_flags_guard`, `integrity_cards_guard` and M4's sweep, which read `meets_cutoff` or the existence of a card. MT-5b and MT-5d look only at the two schemas and cannot see these public tables. M7's erase functions stay split the same way. | rule 1; SEC-6, DB-14, SR-19, R2-DB-5, R2-SR-5 |
| M6-39 | **Assigned staff can play a candidate's voice answers** (founder, 2026-12-23, F-M6-3a). Rule 8 stays the frame: signed link of 5 minutes, one use, audit row before the first byte, and here also bound to the viewer's own sign-in. **The one exception to rule 8, allowed by the founder for voice answers only: the sound carries no watermark.** In its place the viewer's name stands on the screen while it plays. The answer itself is quality and needs no shortlist; the recording of a follow-up question **[M4]** is integrity and stays behind that gate. Nothing is computed from the voice. (§4.16) | rules 1, 6, 7, 8 |
| M6-40 | **A withdrawal is never an outcome and never a reason** (M3b I-M3b-1). Once anybody of the attempt group has withdrawn, no command, call, grade or play is accepted for the person, in the database: every guard of §5.3 asks `private.invitation_group_withdrawn` after the locks. Lists keep the row with "Withdrawn by the candidate" and its date, without score, stage or review state, only in the tab *Withdrawn*, sorted by the time of submission (`withdrawnAt`, quality `{ state: 'withheld', reason: 'withdrawn' }` **[M3b]**, merged at `59a80dc1`). | rules 1, 2; M3b W2 (supervisor, 2026-12-23) |
| M6-41 | **Reader first** (accepted text of `m8/spec`, `m8-release.md` §7): "A new state or value in an answer to staff or candidates is added in the reader first. A screen that meets a value it does not know shows 'Please reload this page' and offers no action." So both apps learn a value of §5.4, §6 or §5.7 before any api, job or function may send it, also between the BUILD chats of this milestone. The contracts stay strict: an unknown value fails the parse, nothing is guessed, and no control stays usable. A text somebody is typing (a reply, a reason) stays on the screen so that it can be copied. | rules 2, 4: an old page must not offer an act on a state it cannot show |

### 1.5 Conflicts between sources
| # | Conflict | Resolution |
| --- | --- | --- |
| K-1 | Plan §3.1 step 7 (cutoff at triage) vs D1 L-15 (pinned at publish) | M6-2; F-M6-1 |
| K-2 | Plan §3.3 step 5 "after a response, or after 72 hours" vs CLAUDE.md rule 4 | CLAUDE.md: M6-10 |
| K-3 | Plan §7.2 "A person will check this" for Review vs M7-9 "no unconfirmed flag is given away" | One sentence for everybody (M6-17) |
| K-4 | Plan §2: a candidate never sees exact thresholds; §7.2 and ADR-026: appellants do | On the flags of a notice only (M6-20) |
| K-5 | Screens 01, 01b, 02, 05 against rules 2, 4, 5 | Q34: the plan wins; and no band in lists (M6-16) |
| K-6 | Screen 01 "90 days", screen 02 "2 business days" | 30 days after the decision; 5 business days (plan-conflicts #7, #8) |
| K-7 | Screens 01b, 02 "supervised re-attempt" and plan §3.3 step 5 vs build-order M11 | Not offered before M11 |
| K-8 | Plan §3.2 step 12 "voice accepted" and §5 D "typed or spoken" probe vs rule 8's list of recordings | Founder, 2026-12-23: text only for the beta (F-M6-3b, which also closes F-M4-9) |
| K-9 | Rule 8 asks for a watermark on every media link; a sound cannot carry a visible one | Founder, 2026-12-23: allowed for voice answers, with the safeguards of M6-39 (F-M6-3a) |
| K-10 | Plan §7.1 "3 passes only near a cutoff" vs a cutoff that moves at triage | Passes follow the pinned cutoff; the triage page counts the scores near the new number that were graded once |
| K-11 | M4-31, F-M4-2 and M4 §5.5 (staff read card, timeline and media rows directly) vs rule 6 as M6 reads it, and build-notes §4 "evidence reads go through audited paths from M6" | M4 stays as approved until M6-c lands; then M6-1 and M6-21 (§5.7) |
| K-12 | F-M5-8 "the cut is shown to the reviewer and the candidate" vs rule 6: a cut shows that the guard fired | Shown to both, but only while the integrity part is open to them (M6-22) |
| K-13 | Plan §2 "Hiring Manager: read reports" vs rule 2 "only human-confirmed flags" for people who decide | The pack: answers, scores with reasons, upheld flags; not the evidence report |
| K-14 | M7 §4.10 "a running response window is extended" vs a clock per notice | M7 moves `review_notices.reply_due_at` later; never earlier |

### 1.6 Where this spec departs from `docs/plan.md`
In plain words, for the founder.
1. **Integrity stays closed until a person is shortlisted.** The plan's triage screen shows the bands earlier, greyed out; your default F-M4-2 let all workspace staff see them.
2. **Lists show "Being checked" or "Ready", not the colour band.** The band is one click away in the evidence report, after a person has checked the flags.
3. **One message per review, not one per flag.**
4. **A final call against a candidate waits for the full 72 hours,** also when they have already answered.
5. **The person who confirmed a flag cannot record the "not advanced" that rests on it.** The plan only stops them from deciding the reply.
6. **The candidate reads one neutral sentence** until a notice arrives, they are advanced, or a decision rests on integrity. The plan tells flagged people "A person will check this" and lists unused flags as "not used". In the meantime staff can already read a result that a reviewer has checked (F-M6-13). The list of what was recorded is in the candidate's data download (M7).
7. **The candidate's copy leaves out the question text and the right answers.**
8. **No voice replies to a notice** in the beta; candidates type. Staff can listen to the voice answers of the test itself, as the plan expects; the sound has no watermark (your answer of 23 December).
9. **No "supervised re-attempt" button** before M11.
10. **PDFs contain no pictures,** and no integrity detail while a case is open.
11. **The replay does not colour "transcription-like" text,** because that detector is not validated.
12. **The Excel file says nothing about integrity.**
13. **Trace does not tell people that they were not advanced on score.** The employer does that (F-M6-7).
14. **Hiring managers get the interview pack, not the whole evidence report.**
15. **No side-by-side comparison of similar answers yet;** similarity stays a neutral line and can never count against anybody before that view exists.
16. **The 72 hours start when the message arrives,** not when the reviewer confirms. Somebody whose message never arrives can never be turned down on integrity.
17. **Trace takes an employer's integrity decision back** when its ground falls away, and tells the candidate (F-M6-14).
18. **A finished check alone does not open the candidate's report.** It opens with a message, when they are advanced, with an integrity decision, or after seven days. The plan says "after review, or after 7 days"; opening it earlier only for checked people would give the check away.

### 1.7 Findings of the first reviews → place
| Finding | Where |
| --- | --- |
| SR-1, DB-4 | §4.4 "Mails", §12.3, AT-36 |
| SR-2, SR-4, SR-6, SEC-11, DB-8, DB-18 | M6-7, §4.3 |
| SR-3, SEC-13 | M6-15, M6-16, §4.7, AT-41 |
| SR-5, SR-29 | M6-10, §4.3, §4.4, F-M6-12 |
| SR-7, SR-20, SEC-8 | M6-17, M6-18, §5.4 |
| SR-8, SEC-9, DB-25 | M6-1, §5.7, F-M6-11 |
| SR-9 | M6-16, §4.7 |
| SR-10 | M6-34 |
| SR-11, SEC-20, DB-11 | §4.1, §4.6 |
| SR-12 | §5.1, §12.2 |
| SR-13, SR-22 | §12.3, §12.5 |
| SR-14 | §4.1 "Without a score", §4.2 |
| SR-15, DB-1, SEC-1 | M6-6, §5.2, §5.3 |
| SR-16, SEC-18, DB-17 | M6-11, §4.3, §11 |
| SR-17, SEC-16, DB-13 | §4.15, §5.2, §5.5, §7 |
| SR-18, SEC-21 | §4.12, AT-18 |
| SR-19, SEC-6, DB-14 | M6-38, §5.3 |
| SR-21, SEC-22 to SEC-25, DB-5, DB-6 | §4.9, §5.2, §6 |
| SR-23 to SR-28 | §13, §1.6, M6-9, §4.8, §4.10, §4.4, M6-28 |
| SEC-2, SEC-14 | M6-14, §4.1, §4.3 "Due dates" |
| SEC-3, SEC-28 | M6-22, §4.7, §4.13, §5.2 |
| SEC-4, SEC-12 | M6-12, M6-13, §4.6 |
| SEC-5, DB-7 | M6-9, §4.4 |
| SEC-7, SEC-15, SEC-17, SEC-27, SEC-31, SEC-34 | M6-32, M6-25, §4.7, §4.11 |
| SEC-10 | §5.5, §5.7 |
| SEC-19, SEC-33 | §4.3 "Texts", M6-36 |
| SEC-26, SEC-29, SEC-30, SEC-32, SEC-35 | M6-35, §4.13, §4.15, §4.14, M6-19 |
| DB-2, DB-3, DB-9, DB-10, DB-12 | §5.4, §5.3 "Locks", §4.5, §4.2 |
| DB-15, DB-16 | §4.1 "Size", §5.1 "Backfill" |
| DB-19, DB-20, DB-21, DB-22, DB-23, DB-24, DB-26, DB-27, DB-28 | §5.2, §5.3, §4.13, §14, §4.1, §4.4 |

| Finding of the confirming re-reviews | Where |
| --- | --- |
| R2-SR-1, R2-DB-2 | §4.1 table, AT-17 |
| R2-SR-2, R2-DB-1 | §4.3 row 2, §5.4, AT-26 |
| R2-SR-3, R2-DB-4 | §4.1 "Leaving", §4.6, E17 |
| R2-SR-4, R2-DB-11 | §4.4 "Mails", §5.3 |
| R2-SR-5, R2-DB-5 | M6-6, M6-38, §5.2 to §5.4 |
| R2-SR-6, R2-SR-15 | F-M6-13, F-M6-14, §1.6, M6-14 |
| R2-SR-7, R2-SR-9, R2-SR-18 | §14, M6-23, M6-32, §5.3 |
| R2-SR-8, R2-SR-10, R2-DB-16 | §4.6, §5.4 |
| R2-SR-11 to R2-SR-13 | M6-28, §4.3, §4.13 |
| R2-SR-14, R2-DB-15 | §5.1, §5.7 |
| R2-SR-16, R2-SR-19 to R2-SR-22 | §13, §4.7, §12, §4.1, §4.8 |
| R2-SR-17, R2-DB-6, R2-DB-7, R2-DB-8, R2-DB-17 | M6-13, §4.2, §4.3, §4.6 |
| R2-DB-3, R2-DB-9 | §4.3, §4.4 |
| R2-DB-10, R2-DB-12 to R2-DB-14, R2-DB-18 to R2-DB-20 | §4.1, §4.9, §5.2, §5.3, §14, §4.13 |

| Finding of the targeted checks of revision 3 | Where |
| --- | --- |
| R3-SEC-1, R3-DB-1 | §4.4 "Mails" and item 5, §5.2 `invitations`, AT-15, AT-36 |
| R3-SEC-2, R3-SEC-3, R3-DB-4, R3-DB-12 | §4.3 `late_review`, §4.7, §5.2, §5.5 |
| R3-SEC-4, R3-SEC-7, R3-SEC-12, R3-SEC-13 | §4.11, §4.6, §5.4, §4.7 |
| R3-SEC-5, R3-DB-13, R3-DB-14 | M6-38, I-M6-3 |
| R3-SEC-6, R3-DB-15, R3-DB-16 | §14 |
| R3-SEC-8 | F-M6-4, F-M6-12, F-M6-15, F-M6-16 |
| R3-SEC-9 to R3-SEC-11 | M6-11, §4.3, §5.2 `notice_replies`, §4.4 item 7 |
| R3-DB-2, R3-DB-3, R3-DB-5, R3-DB-6, R3-DB-9 to R3-DB-11 | §4.1, §4.3, §4.4, §4.6, §4.9 |
| R3-DB-7, R3-DB-8 | §5.4, §5.1, §5.7 |

| Finding of the final check | Where |
| --- | --- |
| R4-1 | §4.4 "Mails", §5.2 `invitation_links`, §12.3, AT-36 |
| R4-2 | §4.1 "Without a score", AT-17 |
| R4-3 | §14, AT-32 |
| R4-4 to R4-6 | §4.3, §1.6 no. 18, F-M6-8 |

| Finding of the pass over revision 5 | Where |
| --- | --- |
| R5-1 to R5-3, R5-12 | §4.16, §5.7, AT-07, 44, 45 |
| R5-4 to R5-6, R5-9, R5-10 | M6-38, M6-40, §4.1, §4.3, §4.13, §5.3, §5.5, AT-17, 46 |
| R5-7, R5-8 | §11, §14 |
| R5-11, R5-13 | §4.3, §15, §12.2, M6-17 |

| Finding of the check DC-M6-10 | Where |
| --- | --- |
| N1, N2, N7, N8 | §5.3, §5.5, §5.7, §3.1, M6-40, AT-31, AT-46 |
| N3, N9, N10 | §4.1, §5.7, AT-17, AT-29 |
| N4, N6 | §4.7, §4.8, §4.16, §7, AT-23, AT-45 |
| N5 | §11, §14 |
| P-1, P-2 | §14, AT-32 |
| P-3 to P-6 | §11, §4.1, §5.7, §4.15, §3.1, AT-17, AT-29 |

## 2. Users and permissions
| Role | M6 rights |
| --- | --- |
| Owner, admin, recruiter of the workspace | Results list with scores and review state, triage, stage of a candidate, live monitor, new attempt, results file, preview. Owner and admin also the list "Reasons after a shortlist" (§4.1) |
| Same, **with an assignment** covering the person | Plain answers, voice answers and grader reasons; behind the gate the evidence report and the decision panel; PDF; grading of held items |
| Reviewer, AAL2, with an assignment | Action items, console, calls, plain answers, voice answers, evidence report, grading of held items. No triage, no stage change |
| Hiring manager, `candidate` or `drive` assignment | Carry-forward pack of **advanced** people, voice answers as transcripts. No list, no contact, no band, no sound |
| Candidate (portal token, purpose `status` **[M3b]**) | Own report after release, own stored media, own PDF, reply to a notice while the window is open |
| Trace staff with a live grant | M6-35 |
| Client viewer, API key | Nothing here (M7) |

One person may hold several roles. Every check is per role and per person; M6-11 counts the user, not the role or the membership.

## 3. Flows

### 3.1 Recruiter
Drive page → **Live** during the drive → **Results**: people sorted by Answer Quality, with stage. With one published mark the cutoff field starts with it; with several (§4.15) it starts empty and shows the marks. A number shows "Shortlists 84 people. 3 partial results need a look. 11 scores close to this number were graded once." → "Shortlist 84 people" → optionally "Do not advance 1,037 people below 65". Tabs: *To triage*, *Needs a look*, *Shortlisted*, *Your decision*, *Advanced*, *Not advanced*, *Withdrawn* (by time of submission, without score, stage or review state). "Advance 71 people" says "13 people are still being checked and stay here."
A person's page has "Open evidence report" and "Decide". **Decide** opens the panel: Answer Quality, upheld observations (or "No confirmed observation"), the reply next to an upheld one, and "Advance", "Not advance: other reason" and, only when §4.5 allows it, "Not advance: confirmed observation". With a confirmed observation "Advance" stays possible and asks for a reason. While a review runs the panel says who must act and until when, and offers "Other reason" only.

### 3.2 Reviewer
**Action items** (`/review`): final calls first (by due date), then first reviews, then new evidence. "Next" opens the next free case and holds it for 10 minutes. Three panes: **evidence** (flag card, writing curve, replay, pictures, context lines) · **the candidate's account** (diary, corrected nudges, scratchpad, outages, voice-retake reasons, the explain-probe answer **[M4]**, the reply) · **the call**. First review: per flag *Confirm*, *Overturn*, *Ask another reviewer*, each with a reason. Before saving a confirmation: "The candidate will read your reason and gets 72 hours to reply. You cannot make the final call on this one." Final call: per confirmed flag *Uphold* or *Overturn*; *Uphold* is grey with "from 26 December, 4:12 pm" until the window ends.

### 3.3 Candidate
Status page **[M3b]** → "Your report is ready": the Answer Quality card, own answers with replay, own pictures and recordings, and the sentence of M6-17. With a notice: a box on top, "A reviewer at Acme Staffing confirmed one observation. You can reply until 26 December, 4:12 pm IST. Nothing has been decided." Each flag shows what was seen, when, the rule and its numbers, common innocent reasons and the reviewer's reason. Text field (any language, 4,000 characters), "Send reply"; up to three messages until the window ends. After the final call: the result, the second reviewer's reason, and what the employer decided on it. EN and HI; every string enters the M3b catalog with `review: 'pending'` and passes the banned-word tests.

### 3.4 Evidence report (screen 01, 01b)
Header: label or name, test, submitted time, receipt, "Pictures are deleted 30 days after the decision", "Accommodation applied" if so (this page and the console only). Report version, ruleset and review date stand inside the integrity part. Then **Answer Quality** · **Integrity Signals** · signals by family · timeline · per written answer the writing curve, the tinted text and the replay (J, K, L; 1×, 4×, 20×) · flag cards · pictures · for staff the audit trail. The two cards are separate components, fed by separate requests; neither contains a number of the other (A-053). Before the gate opens, or while a case is open (`late_review` apart), the page holds the quality part and one line: "Integrity opens after shortlisting" or "A person is checking this".

## 4. Behaviour

### 4.1 Triage
One inserted row is the command: `triage_commands` for the acts that look at scores, `stage_commands` for those that look at the review. A bulk command carries `expected`; the trigger counts first and refuses with `TRACE_STALE` when the number differs.
| Bulk action (table) | Eligible | Effect |
| --- | --- | --- |
| `shortlist` (`triage_commands`) | session `submitted` or `auto_submitted`, no successor attempt, final quality card, not partial, `score >= cutoff`, no selection, no withdrawal | stage `shortlisted` |
| `close_below` (`triage_commands`) | same with `score < cutoff` | `not_advanced`, `quality_cutoff` |
| `advance_ready` (`stage_commands`) | stage `shortlisted`, **ready**, no withdrawal | `advanced` |
**Withdrawn people** are in no bulk action, no preview number ("84 people", "3 need a look", "13 stay here", "11 graded once") and no single act. The tick of a large command looks again at every step: who withdrew meanwhile is skipped, and `command_progress` counts only who was moved. They do not count as "still shortlisted" for the word in the results file either.
**Ready** = the report's pointer names a card with `review_state = 'reviewed'` that is the newest revision; `open_case` has read exactly that card (`case_card_id`, §5.2); no flag is `pending`, `confirmed`, `upheld` or, with its entry still there, `not_used`; and the case, if any, is closed as `cleared`. Ready is needed for the **bulk** act only.
**Size:** set-based inserts; every person gets a `selection_events` row, a bulk command one audit row; mails are planned later by the cron. Commands up to 2,000 people finish in the request. Larger ones freeze `expected`, `cutoff` and `as_of`, and `private.triage_tick` or `private.stage_tick` finishes them in steps of 2,000, up to five a minute, with progress on `command_progress`; nobody can start a second one on the same scope meanwhile. The jobs only carry out a command a person gave.
**One person:** one command row with `session_id`, one per transaction.
| From | To |
| --- | --- |
| none | `shortlisted` (`shortlist_one`, reason), `not_advanced`/`other_ground` (`close_one`, code; text optional), `advanced` **only without a score** (`advance_unscored`, reason) |
| `shortlisted` | `advanced` (`advance_one`: `case_card_id` is the pointer's card, no flag `pending` or `confirmed`, no open case, not "Being prepared"; **a reason** when a flag is `upheld`, or integrity is "not assessed" or "not available"), `not_advanced`/`other_ground` (`leave_one`, code and text), `not_advanced`/`integrity` (`integrity_one`, §4.5) |
| `not_advanced` | `shortlisted` (`shortlist_one`, reason) |
| `advanced` | `shortlisted` (`shortlist_one`, reason) |
Codes: `skills_fit`, `role_filled`, `availability_or_location`, `documents_or_eligibility`, `candidate_request`, `interview_result`. Text 20–500 characters for everybody who was ever shortlisted; checked against contacts and the integrity word list (EN, HI). So an upheld flag never decides by itself: once the check is finished, the recruiter can always advance the person.
**Reasons after a shortlist:** owners and admins see every `other_ground` of a once shortlisted person, with "a check was open", "a check was finished" or "no check", whether the actor had made a call or opened the console, and whether others of the same scope were advanced while this case was open. No flag, count or band, because their gate is closed. It is a list, not a block: plan §3.3 step 7 allows the act.
**Without a score** (`not_scorable`, an item nobody can grade, or a voice test published before M5, which M3b shows as `{ state: 'not_scored', reason: 'voice_answers' }` on the quality side and `{ state: 'not_ready', reason: 'voice_answers' }` on the integrity card **[M3b]**, and which is never scored, so no number can shortlist it): the person cannot be shortlisted, so integrity never opens. One predicate decides this in the database, `private.is_unscored(session)` (quality side): state `not_scorable`; or a voice section with a `scoring_version` older than `m5-scoring-v1`; or an open hold on a voice item without a transcript whose recording cannot be played to staff for any reason (no permission, erased, none usable; §4.16). "No card yet" is not enough: scoring may still run. `advance_unscored` asks it always, `close_one` only from `advanced` (from "none" it needs no predicate, so nobody has to be shortlisted only to be closed), and `shortlist_one` is refused when it is true or no final quality card exists. The bulk actions refuse an older voice version **even if a card exists**, because it would count the voice part as zero. For the same reason such a card is never shown: list, evidence report, carry-forward pack, results file, percentiles and the candidate's copy say `not_scored`, `voice_answers`. A recruiter can advance them one by one: "Not assessed by Trace. Judge both in the interview." `advance_unscored` is allowed from `not_advanced` too, and `close_one` (code and text) from `advanced`, so no wrong click is final. If a score appears later, the case opens as new evidence after `advanced` (§4.3 row 2).
**Leaving and coming back:** `not_advanced` on another ground turns `pending`, `confirmed` **and** `upheld` flags into `not_used`, ends the running notice (`voided_at`) and closes the case. **Whenever the stage becomes `shortlisted`, by whatever way,** every `not_used` flag whose entry is in the newest card becomes `pending` with a new generation: new first call, new notice, new 72 hours. So nobody is cleared by a round trip, and nobody's time to reply is used up by one.

### 4.2 Opening integrity
`private.open_case(org, session)` copies the flag entries of the pointer's card into `review_flags` (`on conflict do nothing`), notes that card in `case_card_id`, then calls `advance_case`. It is called by the api right after a shortlist has committed (`private.case_open`, EXECUTE `trace_api`), by the integrity job in its own transaction after it moved the pointer (`private.case_card_moved`, EXECUTE `trace_integrity_worker`), and by the cron for whoever was missed. It is no trigger, so the quality side never reaches the review tables. It runs for the stages `shortlisted`, `advanced`, and `not_advanced` with basis `integrity`.
| State of the session | What happens |
| --- | --- |
| Card `reviewed` | at once |
| Bundle `b2`, card `not_reviewed_below_cutoff` | `sweep_pending_integrity` **[M4]** also returns shortlisted sessions whose newest card is not `reviewed`; the job inserts revision `n + 1` although the input hash is unchanged (a new row in M4's §4.3 table) with `integrity.results.cause = 'shortlist'`: same evidence, same engine, flags `pending`, card `reviewed`. Within two minutes; until then "Being prepared" |
| Bundle `b1`, card below the cutoff | "Not assessed: this test is older than the feature." M4 keeps the old path unchanged. Not in bulk actions; can be advanced one by one |
| Failure state of Trace's own evidence **[M4 §4.3]** | "Integrity result not available yet"; never ready, never a ground against the person; can be advanced one by one with a reason |
"In scope" in `integrity_flags_guard` and `integrity_cards_guard` **[M4]** becomes `meets_cutoff` **or** a selection for which `open_case` runs. `trace_integrity_worker` gets SELECT on `candidate_selections (org_id, session_id, stage, basis)` and nothing else of M6.
No flag → no case. "Insufficient evidence" → ready, with the hint "Judge integrity at the interview".

### 4.3 The case
`private.advance_case(org, session)` (definer, no EXECUTE for app roles) takes the locks of §5.3 and sets the first state that fits:
| # | Condition | State |
| --- | --- | --- |
| 1 | withdrawal, erase mark **[M7]**, or stage `not_advanced` on another basis than `integrity` | `closed`, result `not_used` |
| 2 | stage `advanced` and a flag is `pending` or `confirmed` | `late_review`; **no notice is created and no clock runs** |
| 3 | stage `not_advanced`/`integrity` | `closed`, result as before, while every upheld flag that carried the decision stands (§4.6); otherwise M6-13, then again from row 4 |
| 4 | a flag is `pending` | `first_review` |
| 5 | no flag is `confirmed` or `upheld` | `closed`, result `cleared` |
| 6 | a flag is `confirmed` and no valid notice covers every confirmed flag with its generation | `notice_due`; the next notice is created; `undelivered` if the one before it did not arrive |
| 7 | a flag is `confirmed` and **the notice** (the newest valid one that covers every confirmed flag) has not arrived | `notice_due` |
| 8 | a flag is `confirmed`, the notice arrived, no reply, window running | `awaiting_reply` |
| 9 | a flag is `confirmed` | `final_call` |
| 10 | every remaining flag is `upheld` | `closed`, result `upheld`; `partly_upheld` if another flag of the notice was overturned |
**A withdrawal ends the case from every state,** `late_review` and a running window included: row 1 comes first, in the transaction of the withdrawal. A notice of a case that is still open is voided with cause `closed` (item 4 of §4.4 does not apply after a withdrawal), planned mails are cancelled, a reply or call that arrives later is refused, no decision is taken back and none is taken (M6-13 never runs), and `closed`/`not_used` is shown to nobody as a result. An integrity decision recorded before the withdrawal stays in the ledger and is shown to nobody.
It is called after a submission, a reply, a stage command, a withdrawal (`withdrawal_requests_apply`), a pointer move, and by the cron for notice events and due windows. Because it only reads ledgers, every event in every state has a defined result; AT-M6-33 runs the full matrix.

**Submission** = one row in `review_submissions {case_id, round, calls[], active_ms}`; it may hold any non-empty subset of the flags. The trigger writes one `flag_calls` row per call. Guards on `flag_calls`, valid for every writer:
- the caller is an active reviewer at AAL2 with an assignment covering the session;
- the call names the flag's current `evidence_sha256`, and in round 2 the last `reply_no` of the notice (0 if none); checked under the case lock, otherwise `TRACE_STALE`: "Something new came in. Please look again.";
- round 1: flag `pending`, state `first_review` or `late_review`, calls `confirm`, `overturn`, `ask_second`; asking bars nobody, and the console offers it only when another assigned reviewer exists;
- round 2: flag `confirmed`; the caller made no round-1 `confirm` of this flag in any generation with the same `evidence_sha256` (after a round trip the console offers the new first call to the earlier confirmer first); `overturn` in `first_review`, `late_review`, `notice_due`, `awaiting_reply`, `final_call`; `uphold` only in `final_call` and only if `(now() >= notice.reply_due_at) is true` and `(now() >= notice.arrived_at + interval '72 hours') is true`;
- one round-1 call that decides per flag and generation, and one round-2 call per flag, generation **and notice**.
The api refuses an `uphold` while a reply of the case cannot be decrypted.
Calls are final. A wrong confirmation is corrected in round 2; a wrong overturn stays, in the candidate's favour.
`late_review` (new evidence after `advanced`): a reviewer checks it. Overturned → closed. Confirmed → the recruiter reads "A reviewer confirmed a new observation. You can move this person back to the shortlist." The notice, the 72 hours and the final call come only after that move. During `late_review` `integrity_open` stays true, and report, pictures, cuts, file, pack and M7's interfaces keep the last checked version, so nobody but the reviewers learns of an unchecked flag. A confirmed observation the recruiter does not act on stays; reminders go to the assigned reviewers and to the recruiter who was told.

**One reviewer in the org:** the first review works; then the console says "Another reviewer must make the final call. Ask an admin to add one." Two reviewers and one recruiter are enough, unless both have already confirmed the same evidence after a round trip; the console warns before that second confirmation, and a third reviewer or an overturn solves it; two people in all are enough when the one who did not confirm also holds the recruiter role. The console warns before a confirmation that would leave nobody.

**Holding:** `private.next_case` gives the next case the caller may work on (`for update skip locked`) and sets `held_by`, `held_until = now() + 10 min`. It is a courtesy; the guard decides, and a second save gets 409 `already_called`.

**Due dates:** five days, Monday to Friday, IST: `first_due_at` from entering `first_review` or `late_review` with a pending flag (then the mails go to the assigned reviewers only), `final_due_at` from entering `final_call`. One day before and after, the assigned reviewers and the admins get a mail; an overdue first review also stands on top of the recruiter's list, never one in `late_review`. Overdue changes nothing for the candidate.

**Texts:** rationales 20–2,000 characters; refused with an e-mail address, phone, link, another label or receipt of the drive, a member's display name, or a word of the rule 7 list (emotion, gaze, accent, personality, AI likeness; EN, HI). The api also compares them with the decrypted names of the same drive. An owner or admin can hide a text that names somebody (`text_redactions`, append-only, audited): both sides then read "[removed: named another person]"; the call stands.

### 4.4 Notice, clock, reply
1. A new notice row names its flags, their generations, entries and evidence hashes (`review_notice_flags`), and plans one message `integrity_notice`. The mail says that a reviewer has a question about the test, that the person can reply and until when at the earliest; it names no observation, band or reason. Its form does not depend on the cron: the portal shows a notice from the moment it arrived, and `cand_notice_opened` calls `advance_case` itself.
2. **Arrived** = `event = 'delivery'` in `message_events`, or the first portal read of the notice, whichever is first. `arrived_at` is set once; `reply_due_at = arrived_at + private.reply_window(org)` (72 h; M7 may only lengthen it) and only moves later. The report is released if it was not.
3. **Did not arrive** = a `bounce` that is not `transient`, or message status `cancelled` or `failed` with another code than `timeout` (the sender may still report such a mail as sent), without a portal read: `voided_at` is set with `void_cause = 'not_delivered'`, also hours after a `delivery` event. In the merged code a bounce after `delivered` changes no status (`message_status_rank`), so the trigger sits on `message_events`, not on the message. It only stamps the notice; the cron calls `advance_case`, so M6 can never fail the provider's webhook.
4. A void notice is worth nothing: calls of round 2 against the candidate that rested on it are void too (their flags go back to `confirmed`), and M6-13 applies if the person was already not advanced.
5. After a void with that cause, `advance_case` creates the next notice without a message, so the portal shows it and a portal read counts as arrival. (A notice ended by a round trip or a decision has the cause `closed`; the next one gets its mail as usual.) The recruiter sees "The message did not reach the candidate" and can send it again (`notice_resends`, only for a notice that has **not arrived**, at most three a day, a new message for it); a changed address comes with M7. A second reviewer can still overturn.
6. One reminder 24 hours before the end if there was no reply.
7. `notice_replies`: at most three per notice, only by the candidate, only while the notice is not void, `now() < reply_due_at` and the case is open, checked after the case lock. The api names `reply_no` (the last one + 1, or it encrypts again), because the ciphertext is bound to it. The console shows the replies to every notice of the case.
8. `private.case_tick(p_limit)` (EXECUTE `trace_worker`, minute cron) advances due cases, calls `open_case` for everybody whose `case_card_id` is not the pointer's card, plans mails and releases due reports, one savepoint per person. It has no path to a call and none to a stage except M6-13.

**Mails.** After a test the invitation is `submitted` and the drive is often closed; today's sender ends every such message as `invitation_closed` (`workers/jobs/src/messaging/consumer.ts:292`, `private.mark_send_started`), and `drives_cancel_messages` cancels planned ones. Purposes therefore split in two groups. **After-test purposes** (`integrity_notice`, `notice_reminder`, `final_result`, `stage_reopened`, `report_ready`, `report_updated`) are sent for a `submitted` invitation in any drive state, refused only after a withdrawal or an erase mark, and not touched by a drive's cancellation. **Only the notice mail and its resend carry a new link** (`private.rotate_link_for_send`; only the token's hash is stored, so the one before cannot be sent again). Every other mail says "Use the link in our last message", so no later mail can touch the link during the window. **Every link sent since the last opened one goes on working; opening one ends only the older ones** (`private.invitation_links`, §5.2). So a notice mail that bounces, fails or times out, also after a `delivery` event or a second rotation, never leaves the candidate without a way in. "Opened" is the first correct one-time code on that link, written by `private.link_opened` (definer, EXECUTE `trace_api`). Every link needs the code. The link opens the OTP page and the portal **[M3b]**. Reminders are not sent to an address that complained. M6 re-derives `consumer.ts`, `message_send_context`, `rotate_link_for_send`, `mark_send_started`, `drives_cancel_messages` and `plan_messages`; `invitations_guard`, which refuses every change of a `submitted` row today, gets one arm: `trace_messaging_worker` may change `link_token_hash` and `token_version` (+ 1), nothing else. `resolve_invitation_by_hash` also finds the links of the new table.
Invitations without a drive get no message (`outbound_messages.drive_id` is not null; their address is a test address). Their notice arrives only by a portal read; without it nobody can be turned down on integrity.

### 4.5 "Not advanced" on integrity
`private.stage_commands_integrity_guard` (BEFORE INSERT, action `integrity_one`) re-computes everything from the ledgers and refuses unless:
1. it is one person: a command row names one session, and a second single command in the same transaction fails (§5.2);
2. the stage was `shortlisted`, the case is `closed` as `upheld` or `partly_upheld`, and no flag of the session is `pending` or `confirmed`;
3. for each upheld flag: its entry exists in the newest revision with the same evidence hash; a round-1 `confirm` and a round-2 `uphold` of the current generation exist, by two different user ids, and the `uphold` names the valid notice;
4. one valid notice covers that flag and generation, `arrived_at` is not null, `voided_at` is null, and `(now() >= arrived_at + interval '72 hours') is true` (a constant in the guard, not the policy);
5. the acting person confirmed none of the upheld flags, is owner, admin or recruiter of the workspace, and holds an assignment covering the session;
6. no withdrawal, no erase mark, no successor attempt.
The candidate gets a mail and reads both reasons. Nothing changes in any quality table.

### 4.6 Later evidence
A new revision **[M4 §4.3]** moves the pointer. Flags are matched by `(rule_id, session_position)`:
| Human state | Entry present, same hash | Entry changed | Entry gone |
| --- | --- | --- | --- |
| `pending` | pointer moves | pointer moves | `dropped` |
| `confirmed`, `upheld` | pointer moves | `pending`, generation + 1 | `dropped` |
| `overturned` | stays | stays | stays |
| `dropped`, `not_used` | `pending`, generation + 1 (stage `shortlisted` or `advanced`) | same | stays |
| none (new flag) | `pending`; with stage `not_advanced` it is stored as `not_used` | — | — |
Then `advance_case`. **Taking a decision back (M6-13)** happens in row 3 of §4.3 and only there: stage `not_advanced`/`integrity`, and an upheld flag that carried the decision was dropped or changed, or its notice was voided. Never after a withdrawal or erase mark (row 1 comes first), and never because of a new flag. Event with actor `system`, reason `evidence_changed` or `notice_not_received`, mail `stage_reopened` ("The employer's decision was taken back, because its ground changed").
A new `report_versions` row with an integrity card is written only when **every flag entry of that card has a deciding call**, or it has none; a `pending` or `not_used` flag or a missing row stops it, so a band raised by an unchecked flag reaches nobody. The candidate gets `report_updated`, and a new "Updated on" date, only when a part they can see has changed: quality, or integrity in the state `shown` or `notice_open`. The version number itself is not shown to them.

### 4.7 Reading evidence
`private.evidence_check(p_session, p_viewer, p_aal, p_amr, p_view)` (**new**, no EXECUTE) resolves the viewer: active membership that counts (`membership_counts_for`), workspace fence, an assignment of scope `test`, `drive` or `candidate` for a role still held, no withdrawal; or, instead of membership and assignment, a live staff grant (M6-35). For integrity views everybody, staff of Trace included, also passes the gate of M6-1. It reads only neutral tables. It writes the audit row and returns the roles.
| Function (definer, `search_path = ''`, EXECUTE `trace_api` only) | Needs | Returns |
| --- | --- | --- |
| `evidence_quality` | assignment, never a hiring manager | score, sections, reasons, progress, plain answers with question text, transcript keys, and per voice answer an answer number, length and "can be played" (no media id, key or file type) |
| `evidence_integrity` | assignment, `integrity_open`, never a hiring manager | band, review result, entries, flags with calls, all of the newest `report_versions` row; replay keys; follow-up recordings by id |
| `evidence_cuts` | assignment, `integrity_open`, or reviewer with the gate; never a hiring manager | text the guard cut (a quality table, so its own function) |
| `evidence_console` | reviewer, gate | everything of the case: pending flags, diary, nudges, outages, counters, retakes and recording facts (§4.15), probe answer, replay keys, follow-up recordings by id, replies (ciphertext) |
| `evidence_panel` | owner, admin or recruiter with assignment, gate | **upheld flags only**, their calls, replies if there is one |
| `evidence_pack_quality`, `evidence_pack_review` | §4.10 | two objects, joined by nobody but the page |
| `media_link_grant`, `media_view_grant` (re-derived from `20261223120000_m3b_media_link_once.sql`) | §4.8 | as today |
| `voice_link_grant`, `voice_play_grant` (**new**) | §4.16 | link id; then the key |
Wrong org, not assigned, gate closed and not found give the same refusal, `TRACE_GUARD: evidence access denied`. "Being checked" is told, because the list says it too. R2 files are read by the api only with a key one of these returned. **Nothing is sent before COMMIT,** as media does today; a download writes its audit row with the planned count before the first byte and a second row at the end.
Audit actions: `evidence.quality`, `evidence.integrity`, `evidence.cuts`, `evidence.console`, `evidence.panel`, `evidence.pack`, `evidence.exported`, `media.link_issued`, `media.view`, `voice.link_issued`, `voice.play`, `results.exported`. `details` holds ids and view; never text, never a number of flags or replies. Rows written from a worker's transaction pass `actor_kind = 'system'`.
Lists (results, action items, monitor) are not evidence; they hold label, name, score, stage, review state.

**Replay files.** Job `replay_build` (`trace_worker`) turns `edits.ndjson` **[M4]** and `scratchpad.json` **[M3b]** into `sessions/{org}/{session}/replay/{position}.json` (≤ 1 MiB, `replay-v1`: time, position, deleted length, inserted text, class) for every session, when the final mirror is stored, so the existence of a file says nothing. Older sessions have no replay; the report says so.

### 4.8 Pictures
Kinds: `start_photo`, `snapshot_still`, `server_still`, `flag_still`, `flag_clip`. Sound goes its own way (§4.16); a voice kind on a picture route is 404. `private.media_viewer_check` is re-derived: the gate (hiring manager: `advanced`), an `ok` row in `media_checks` **[M4]** or an older session without one, an assignment of any scope, bytes not erased **[M7]**; a hiring manager is refused every voice kind, also for an advanced person; event kinds open for staff only when they belong to an entry of the last checked version, otherwise for reviewers only. The snapshot grid shows the start photo and the stills side by side with their times, for comparison by a person (M4 §1.3).
Link → `MediaLinkDO` (5 minutes, single use, as today) → `GET /media/:jti` → view grant → R2 → **watermark** → bytes. `packages/watermark` (**new**) decodes the JPEG, draws two tiled lines with a built-in bitmap font and encodes again: `<display name if it is in the font, else member code> · <role>` and `<org short name> · 23 Dec 2026 16:12 IST · <first 8 of the link id>`. The link id leads to the audit row. Every frame of a clip is marked. A decode error is 404, never the unmarked file. Output has no metadata.
**Candidate:** from the end of the test, once checked, **all** own pictures and voice answers in time order, "Picture 3, 11:42", without a kind and without a count of what is still being processed; links by `private.cand_media_link`, which sets the purpose of §4.16 from the stored kind, the same 5-minute single-use rule; the portal route takes `picture` (always watermarked) and the two voice purposes (never), watermark "Your copy · <receipt>" (a recording carries none, M6-39), audited with actor `candidate`. So the candidate sees every stored image and no label announces an unchecked flag. This replaces the counts by kind of `cand_status` **[M4]**.

### 4.9 New attempt after a hold
For a session in `suspended_awaiting_reschedule` whose tail window has ended, an owner, admin or recruiter inserts `attempt_requests {invitation_id, slot_id? , expires_at?}`. Suspended and running sessions, and sessions with a successor, can never have a selection; so a case and a second attempt never meet. If a person was somehow selected, the request is refused.
- The trigger first sets `invitations.succeeded_at` on the old row (both live-contact indexes and `invitations_guard` learn it), then inserts the successor: `attempt_no + 1`, `previous_invitation_id` (no foreign key), `attempt_group_id`, same contact, language, label (the key `(org_id, test_id, candidate_label)` becomes partial, `where succeeded_at is null`), `candidate_ref_id`, test version (also a retired one) and expiry rules. Drive `scheduled` → a slot is needed; drive `closed` → an end date of at most 14 days, which `private.consent_grant_exp` and the api's window function take as the start window of a successor; `cancelled` → refused. At most three attempts. An empty credit balance never stops it (§14). One mail, `new_attempt`, which replaces the `invite`. An invitation without a drive returns the link once in the response, as D1 does.
- **Extra time:** the decided percentage is copied as a decided request of the successor (`extra_time_requests_guard` and `sessions_guard` accept a row equal to the predecessor's). **Accommodations are declared again:** their ciphertext is bound to the old invitation, and no org role may read it.
- OTP, age and consent run again; consent is per session.
- **Carry:** at the first start the new `SessionDO` asks the old one (`carryOut(successorSessionId)`, ids from the api's start grant) for every section that was **closed** before the hold: items, answers, events, voice manifests, active time. It stores them as its own, writes them into its chain after a `carry` transition with the old chain head and the bundle's hash, marks these sections closed and acknowledges. The old object gives the same bundle to the same successor until that acknowledgement, and to nobody else ever; it refuses after a withdrawal or an erase mark. The interrupted section is drawn again, without the items already served when the pool allows it, with its full time.
- Times: the carried active time comes first, new events follow, so offsets never go negative and coverage counts both parts. The final mirror holds carried and new items; deriver, scorer, report and replay work unchanged. The same events with and without a hold give the same signals and the same score (AT-M6-25). Voice files of carried items are copied to the new prefix before the final mirror.
- **Withdrawal counts for the group:** `private.invitation_group_withdrawn` (**new**) looks at every invitation of the attempt group and replaces the single look-up in `session_withdrawn`, `withdrawn_under_lock`, `message_send_context`, `sessions_guard`, `cand_lobby_open`, the sweeps and the api's start; the group is locked in `invitation_id` order, and `withdrawal_requests_apply` calls `advance_case` for every session of the group.
- The console shows the outage, both attempts and which items were served twice, as context only (Q38). The results list shows the newest attempt; the older one stands under it as "Connectivity".

### 4.10 Carry-forward pack
For **advanced** people: start photo and stored pictures (a clip if one exists), own answers (voice as transcript, no sound), Answer Quality with reasons, upheld flags (usually none) and prompts: "You wrote: '<sentence>'. Walk me through how you got there." The sentence is picked by the session seed among the longest answers, never by what was flagged; no model. One text for everybody: "Check who is in front of you the way your company always does. If a start photo is shown, compare it yourself; Trace does not match faces." So a missing photo has no explanation and needs none. "Insufficient evidence" and "Not assessed" add "Judge integrity in the interview."

### 4.11 Exports
**Report:** `GET …/export?format=pdf|html`, the newest version only, same data and components as the page; footer "Generated 23 Dec 2026 16:12 IST for <viewer>". Integrity part: closed gate or open case (`late_review` apart) → one neutral line; else the reviewed result with report version and review date. The candidate's file has neither; only "Updated on" (§5.4). No picture; behind the gate "3 pictures are stored. Open the online report to see them." The HTML has no script and no external address: `default-src 'none'; style-src 'unsafe-inline'; font-src data:`. Renderer interface `ReportPdf.render(html): Promise<ArrayBuffer>` in `packages/report-pdf` (**new**) with a mock; Browser Run gets HTML only, requests blocked, 20 s limit.
**Results:** `GET …/results/export?format=csv|xlsx` for one test or drive, at most 5,000 rows a file, never stored. People who withdrew are not in it. Columns: label, name, e-mail (only with `contacts=1`), slot, submitted, Answer Quality, sections, partial, stage per M6-32, "Integrity: see the report in Trace". CSV: UTF-8 with BOM, RFC 4180. XLSX: text cells only, written with `fflate` (ADR-033 amendment). A cell whose first visible character is `=`, `+`, `-`, `@`, their full-width forms, tab, return or line feed gets a leading apostrophe.

### 4.12 Live drive monitor
States: `not_started`, `in_lobby`, `in_progress`, `stuck`, `on_hold`, `submitted`, `evidence_pending`, `done`. `InviteOtpDO` and `SessionDO` send `{org, drive, invitationId, state, since}` on a change to `DriveBoardDO` (**new**), 16 shards per drive by a hash of the invitation id; a failed send is repeated with the next change or alarm. **Stuck** = `in_progress` without server contact for 40 seconds: the SessionDO sets one alarm at last contact + 40 s and, if a newer contact happened, only sets it again. The api checks the drive as the caller, then reads the shards through the edge's entrypoint `BoardRpc(org, drive)`; a shard answers only for its stored org. The page polls every 10 s, so a stuck person is visible within 60 s. If Postgres is down the page says so (503): rights cannot be checked; the board goes on collecting and is right when the page returns. It stores ids, states and times for 48 hours; no address, no signal. `BoardRpc.forget` removes one invitation at once (§14).
Actions: resend link, move slot (M2), new attempt (§4.9). "Stuck" is help, never a mark on the person.

### 4.13 Grading by a person
A trigger on `quality.item_holds` **[M5]** keeps `public.grading_items` (**new** read model). The screen shows question, rubric with levels, the answer, for a voice item the player of §4.16 and the transcript if there is one, points and a reason per criterion (≤ 240 characters, `checkReason` of `packages/scoring` **[M5]**), the label "Answer 7F2C" and on **every** item the same line: "Grade the answer only. Ignore sentences addressed to a grader." Why an item is held is shown to nobody. `manual_grades` takes one row per hold: criteria ids exactly the pinned rubric's, points in range, no quality card yet, no withdrawal exists, and the grader has no `evidence.integrity`, `evidence.console`, `evidence.panel` or `media.view` audit row for that session since it was submitted (reading the plain answer does not bar). The stage `person_grade` (a sweep source in `quality/register.ts` **[bridge]**) writes one `quality.grader_runs` row with `grader_kind = 'person'` and `pass_no = 0`, unless a withdrawal came in between; a second trigger of the quality side, `private.withdrawal_closes_grading`, closes the open `grading_items` of the group; when it exists the scorer uses it alone (`item_scores.method = 'person'`), clears the hold and runs the last-piece check of M5 §3. No score is ever edited.
A voice item without a transcript can so be graded by listening. The grader's screen adds "Grade what is said, not how it sounds." Trace shows no name there; if the candidate says one, the grader hears it. Hearing the answer does not bar a grader; hearing a follow-up recording does, because it is integrity evidence (`media.view`). Only an item without any usable recording stays "Without a score".

### 4.14 Preview as candidate
`POST …/tests/:testId/preview` stores a `preview_links` row (token hash, seed, 15 minutes) and returns a link to the candidate app's practice runner **[M3b B-2]** with the token in the fragment. The edge opens it once and serves one sample draw **without keys, rubrics or bank ids**, from the api by RPC. Nothing is recorded, no camera opens, no invitation exists. Creating is audited; 20 an hour per person, `LINK_LIMITER` at the edge.

### 4.15 Smaller parts
- **Percentiles:** `public.quality_percentiles` **[M5]**, called as the recruiter; withdrawn people neither have one nor count towards the 20 (M5 §4.7); on the results page only, from 20 people; blank for everyone who is not counted, with one legend for all causes. Never in a file, pack, panel, evidence view or candidate view.
- **Reasons and labels:** `quality_item_reasons` (points, reason per criterion, "graded by a person", "not calibrated") on both sides. The speaking level only when `speaking_cards` has a row.
- **Coverage:** `low_coverage` is its own line under the band; "The camera was not part of this result" stays M4's neutral line.
- **Facts about voice recordings** (C-82, C-83), **in the console only**, as context and never a flag (M3b F-M3b-8, F-M3b-9): per attempt the reason of a retake (`no_audio`, `corrupt`, `interrupted`), preparation time used, bytes received, and contact (last piece received, and whether an outage lay over the recording); and three plain marks: "late" (pieces arrived after the end, `chunksAfterEnd` > 0), "longer than allowed" (`overLength`), "length not verified" (`durationUnverified`). Source: `voice[]` of the session's `mirror.json` **[M3b]**, whose key `evidence_console` returns, and `session_disconnects`; the api passes on these fields and nothing else of that file. An attempt that was started and sent nothing stands there with `r2Key` null and 0 bytes, and the console says "nothing was received"; only an attempt that was never started is missing. None of this is in `evidence_quality`, on the grading screen, in the player, in a list, a file or the candidate's report.
- **The cutoff of each person** (A-AUD-08): people of one list can come from several published versions with different cutoffs, and a triage can use another number. Every scored row of the results list shows "Pass mark 60 (published)", from the person's own `quality_cards.quality_cutoff`, and, once somebody was triaged by a number, "measured against 65", from `candidate_selections.cutoff_used`. The one number at the head of the list, which today is that of the newest version (`reports/results.ts`), is replaced by the list of published versions with their marks. "Below the published cutoff" in §4.1 means below the person's **own** one: a bulk shortlist needs a reason as soon as it takes in one such person, and so does `close_below` as soon as it takes in one person who reached their own. Staff only: not in the candidate's copy, not in the results file, not in M7's interfaces.
- **An unclear answer** (C-87): after a 503, a time-out or a broken connection on *resend*, *move* or *revoke* of an invitation, nobody knows whether it was done. The panel then locks these three buttons of the row, reads the list again and offers them only with the new state (last mail, slot, status). If the list cannot be read, they stay locked with "We could not confirm the last action. Reload the list." No action is repeated by the app itself. The same holds for *new attempt* and for the message resend of §4.4.
- **Similarity line** (F-M4-14): "matched another submission in this drive" for assigned staff, without a count. The candidate reads the same when the drive has 20 or more submitted sessions, below that "matched another submission", so nobody can guess who.
- **Assignments:** `POST …/tests/:t/assignments` **[D1]** gains `scope`, `driveId`, `reportId`. Owner and admin assign anybody of the workspace. A recruiter assigns only inside a test they are assigned to, only reviewers and hiring managers, never themselves. The screen is the reviewers' page of the test, plus "Share with the interviewer" on an advanced person.

### 4.16 Voice answers
**What is played.** For each voice question one recording: the one that counts for the score by M5-12, that is the newest attempt with `complete = true`, else the newest with at least 5 seconds. `private.voice_answer_media(session, section, position)` (**new**) is that rule in SQL; AT-45 compares it with the recording M5 transcribed. Question, transcript and sound always belong to that attempt: a second attempt after a technical failure (M3b B-17) asks a **new** question, and the first one may still turn out to be the one that counts. The page says "This recording was graded" only when a grade of the item exists, "will be graded" only while scoring runs, otherwise "This recording was not graded". If another recording of the answer exists, one neutral line says "There is another recording of this answer. It does not count and cannot be played here." Staff can never hear that one; the candidate can, if anything was stored (§4.8). Warm-up, sound check and practice are never stored.
**Who.** Owner, admin, recruiter and reviewer **with an assignment** covering the person, in the evidence report, the console and, for a held item, the grading screen. Not hiring managers, clients, Trace staff, or an API; that holds for both kinds of recording. No shortlist is needed: it is the plain answer, like a written one. Also required: the session has ended, no withdrawal request exists, the recording is not erased **[M7]**, and the notice the candidate accepted says that the hiring team can listen (`private.notice_covers(p_org, p_session, 'staff_listening')` **[M5]**, from `notice-v3` on; the playback functions pass the organisation they have already checked).
**Follow-up recordings** (`voice_follow_up_audio` **[M4]**) are integrity evidence: same player, same route with the same sign-in check, same exception, but the database functions are `media_link_grant` and `media_view_grant`, which ask for `integrity_open`, or a reviewer in the console with the gate. They are requested by a `followUpId` that only `evidence_integrity` and `evidence_console` return; `evidence_quality`, the answer numbers and `voice_answer_media` know `kind = 'voice_answer_audio'` only. `media_viewer_check` accepts `voice_follow_up_audio` behind the gate and asks no `media_checks` row of it, because M4 checks pictures only. They are never named, counted or hinted at outside the gate.
**How.**
1. Play → `POST …/voice/link` with the report and the answer number, or on the grading screen with the grading item, which answers without any id of the person. `voice_link_grant` checks and writes `voice.link_issued`; the link lives 5 minutes.
   The signed text of a link names its purpose (`picture`, `voice_answer`, `voice_follow_up`); each route takes only its own (the portal route of §4.8 takes all three and treats each by its purpose) and checks that before the link is burnt, so a picture can never leave by the voice route without its watermark.
2. The app fetches `GET /v1/orgs/:o/voice/:jti` with its own sign-in. The api checks signature and time, burns the link in `MediaLinkDO`, and compares **the person who is signed in** with the person the link was made for. So a passed-on link is worth nothing, not even to a colleague with the same rights. `voice_play_grant` checks everything again, writes `voice.play` and returns the key; after COMMIT the bytes flow.
3. Answer headers: the stored audio type from the allow-list of M3b B-19, `no-store`, `nosniff`, `referrer-policy: no-referrer`, **no `content-disposition`, file name, key or media id**, no range requests (the file is at most 5 MB and comes whole).
4. The player (**new**, `apps/recruiter/src/voice/`) keeps the sound in memory only and drops it when the page closes, the person changes or the sound has ended. **Pressing play again is a new link and a new audit row**; pausing and seeking inside one play is not. Own controls: play, pause, 10 seconds back, speed; no native controls, so no browser menu with "Download", and no download button. Keyboard and screen-reader labels; the transcript stands beside it.
5. While it plays, a line that cannot be closed: "<viewer's name> · <role> · <org> · 23 Dec 2026 16:12 IST · <first 8 of the link id>. This play is logged." The name comes from the api with the link, not from the browser.
**What it cannot do:** somebody can record their loudspeaker, and a technically able viewer can keep the bytes their own browser received. The audit row names them; the sound does not. That is the exception the founder accepted (F-M6-3a).
**Nothing else** touches the sound in M6: no analysis, no voice comparison, no label about the voice (rule 7), no copy in a file, pack, mail or export.

## 5. Data model (lead only; `m6` prefix, accepted by `NAME_RE` in `scripts/check-migrations.mjs:21`; timestamps provisional)

### 5.1 Migrations
| Order | File | Content |
| --- | --- | --- |
| M6-a | `<ts>_m6_review.sql` | §5.2 tables of triage, case, calls, notices, replies, versions, releases, with the insert grants of the command tables; the new columns of `invitations` and `assignments`, because the guards read them; guards and `advance_case`; message purposes, templates and the after-test send rules; `org_keys` purpose; `private.session_recourse`, `review_finished`, `session_stage`, `is_shortlisted`; backfill. No route or screen uses it yet. The existing assertions it changes are the rows "M6-a" of §5.7 |
| M6-b | `<ts>_m6_evidence.sql` | behaviour of the assignment scopes, evidence functions, media functions for the new kinds still **without** the gate, candidate gates, views and policies, `quality_item_reasons`, `answer_cuts`, staff path, `platform_staff` audit |
| M6-d | `<ts>_m6_grading.sql` | `grading_items`, `manual_grades`, re-derived `grader_runs` guard, `item_scores` method, stage and scope `person_grade` |
| M6-e | `<ts>_m6_ops.sql` | behaviour of attempts, preview links, `results_page_v2`, `triage_tick`, `stage_tick`, `case_tick`, `release_due_reports` |
| M6-c | `<ts>_m6_gate.sql` | **last, together with the triage screens** (BUILD 3): the gate on `integrity_cards` and in the media functions, the end of direct reads, "in scope" in M4's two guards and sweep. Until then the report page works as M4 left it |
**Backfill (M6-a, M6-b):** `report_versions` version 1 for every report with a card; `report_releases` with cause `backfill` and no mail for every session submitted more than 7 days before the migration; `quality_item_reasons` from stored runs. `release_due_reports` looks only at `coalesce(report_release_due_at, submitted_at + interval '7 days') between now() - interval '14 days' and now()`, with an index on that expression. No selection is invented: existing integrity cards close until somebody shortlists.
**CHECK lists shared with M3b and M7** (`org_keys.purpose`, `outbound_messages.purpose` and its key pattern, `message_templates.purpose`, `sweep_marks` stages, `idempotency_keys` scopes) are dropped by asserted definition and re-created as the **union** of what is there and what M6 adds.

### 5.2 Tables
All in `public` unless said otherwise, with `org_id`, RLS on, one policy per operation, composite foreign keys including `org_id`, an index per foreign key and `(org_id, …)` first. Every session table also has `workspace_id`, `test_id`, `drive_id null`, copied by its guard, and `unique (org_id, id, session_id)` where others refer to it. "Append-only" = insert-only trigger `ENABLE ALWAYS`, no UPDATE, DELETE or TRUNCATE grant, owner rights revoked. **[cmd]** = a command table (M6-6): `authenticated` may INSERT only the columns named; everything else is stamped.
- **`candidate_selections`** (**new**, neutral): PK `(org_id, session_id)`; `invitation_id`; `stage check in ('shortlisted','advanced','not_advanced')`; `ever_shortlisted boolean`; `basis null check in ('quality_cutoff','other_ground','integrity')`, `(basis is not null) = (stage = 'not_advanced')`; `reason_code null`; `last_event_id not null`; `stage_command_id null` → `stage_commands (org_id, id, session_id)`, required when `basis = 'integrity'`; `stage_at`, `stage_by null`; `case_card_id uuid null`, the card `open_case` last read; `cutoff_used smallint null`, set by the triage side when a number was used; and two answers the review side leaves for everybody else: `integrity_open boolean not null default false` (the gate is open, `open_case` has run, and the case is absent, closed or in `late_review`) and `candidate_state text not null default 'none_used'` (§5.4), both written by `advance_case` and the stage acts. Its guard refuses a stage change without a `selection_events` row of the same transaction. No write grant for any role.
- **`selection_events`** (**new**, neutral, append-only, written by the command triggers, the two ticks and M6-13 for every person, also in a bulk act): `id`, session, `command_id null`, `from_stage`, `to_stage`, `basis`, `reason_code`, `reason_text`, `check_state check in ('none','open','finished')`, `actor_kind`, `actor null`, `at`.
- **`triage_commands`** (**new**, append-only, **[cmd]** `test_id, drive_id, session_id, action, cutoff, expected, reason_code, reason_text`; actions `shortlist`, `close_below`, `shortlist_one`, `close_one`, `advance_unscored`) and **`stage_commands`** (**new**, the same columns without `cutoff`; actions `advance_ready`, `advance_one`, `leave_one`, `integrity_one`): `id`, `as_of`, `created_by`, `created_at default now()`, `txid xid8`, unique `(txid, created_at) where session_id is not null`, so one transaction carries one single act; the time keeps the key right after a restore into a new cluster. **`command_progress`** (**new**): command, side, `state check in ('running','done')`, `row_count`, `last_session_id`; one running per scope.
- **`review_cases`** (**new**): PK `(org_id, session_id)`, `id` unique; `state check in ('first_review','notice_due','awaiting_reply','final_call','late_review','closed')`; `result null check in ('cleared','partly_upheld','upheld','not_used')`, not null exactly when closed; `undelivered`; `opened_at`, `first_due_at`, `final_due_at`, `closed_at`; `held_by`, `held_until`. Indexes `(org_id, state, final_due_at, id) where state <> 'closed'`, `(state) where state in ('notice_due','awaiting_reply')`.
- **`review_flags`** (**new**): `id`; session; `rule_id`, `session_position null`, unique nulls not distinct per session; `family`, `tier`, `severity null` (older entries have none), `signal_kind`; `generation int default 1`; `evidence_sha256` over rule, rule-table version, kind, tier, severity, count, observed, picture id; `entry_id null` → `integrity_timeline_entries` (which gains `unique (org_id, id, session_id)`); `state check in ('pending','confirmed','overturned','upheld','not_used','dropped')`.
- **`review_submissions`** (**new**, append-only, **[cmd]** `case_id, round, calls, active_ms`): `id`, `submitted_by`, `submitted_at`; `calls` ≤ 50 entries `{flagId, call, rationale, evidenceSha256, lastReplyNo?}`. **`flag_calls`** (**new**, append-only, written by the trigger): `(org_id, flag_id, session_id)` → `review_flags`; `submission_id`, `generation`, `round check in (1,2)`, `call check in ('confirm','overturn','ask_second','uphold')`, `(round = 1) or call in ('uphold','overturn')`, `(round = 2) or call <> 'uphold'`; `notice_id null`, required for `uphold`; `rationale`; `made_by`, `made_at`; unique nulls not distinct `(flag_id, generation, round, notice_id) where call <> 'ask_second'`; unique `(flag_id, generation, round, made_by, call) where call = 'ask_second'`. **`text_redactions`** (**new**, append-only): `call_id`, `by`, `at`.
- **`review_notices`** (**new**): `id`; session; `notice_no`; `report_version_no`; `message_id null`; `created_at`, `opened_at null`, `arrived_at null`, `voided_at null` (each set once), `void_cause null check in ('not_delivered','closed')`, `reply_due_at null` (only later); `reminded_at null`. **`review_notice_flags`** (**new**, append-only): `(notice_id, flag_id)`, `generation`, `entry_id`, `evidence_sha256`. **`notice_resends`** (**new**, append-only, **[cmd]** `session_id`).
- **`notice_replies`** (**new**, append-only, **[cmd]** for `trace_candidate`: `notice_id, reply_no, body_ct, key_version`): `id`, `notice_id`, session, `reply_no check (between 1 and 3)`, unique `(org_id, notice_id, reply_no)`, `body_ct` (the ciphertext CHECK of `candidates.full_name_ct`; additional data `replies:<notice_id>:<reply_no>`), `key_version`, `created_at`. No function on this path uses `set_config` or dynamic SQL (MT-16).
- **`report_versions`** (**new**, append-only): PK `(org_id, session_id, version_no)`; `quality_card_id null`, `integrity_card_id null`, `text_version`, `created_at`. **`report_releases`** (**new**, append-only): PK `(org_id, session_id)`, `released_at`, `cause check in ('notice','stage','deadline','backfill')`.
- **`quality_item_reasons`** (**new** read model, quality side): PK `(org_id, session_item_id)`; session; `method`, `calibrated`, `criteria jsonb` (id, points, max, reason; ≤ 8 KB); filled by a trigger when the quality card is inserted. **`answer_cuts`** (**new** read model, quality side): PK `(org_id, session_item_id)`, `cut_text` ≤ 8 KB; same moment.
- **`grading_items`** (**new** read model): PK `(org_id, session_item_id, scoring_version, hold_no)`; session; `opened_at`, `closed_at null`; no reason. **`manual_grades`** (**new**, append-only, **[cmd]** `session_item_id, scoring_version, hold_no, criteria, active_ms`): same key unique; `graded_by`, `created_at`.
- **`attempt_requests`** (**new**, append-only, **[cmd]** `invitation_id, slot_id, expires_at`). **`invitations`**: `attempt_no smallint not null default 1 check (between 1 and 3)`, `previous_invitation_id uuid null` unique, **no foreign key** (retention erases the older one first), `attempt_group_id uuid null` with an index, `succeeded_at timestamptz null` set once; both `invitations_one_live_drive_email` and `invitations_one_live_contact` add `and succeeded_at is null`.
- **`assignments`**: `scope check in ('test','drive','candidate')`; `test_id` becomes nullable and is null for the narrow scopes, so the full `unique (org_id, membership_id, test_id)` stays and `on conflict` in `test_versions_guard` keeps working; `drive_id null`, `session_id null`, exactly the one the scope names, each with a partial unique index; `scope_test_id` filled by the guard and backfilled; `as_role` adds `hiring_manager`, only for narrow scopes. `private.my_assigned_test_ids` counts only `scope = 'test'`. Narrow scopes are read only by `evidence_check`, `next_case` and `review_inbox`, so no other policy opens for them.
- **`private.invitation_links`** (**new**): PK `(org_id, token_sha256)`, `token_sha256` unique, `invitation_id`, `created_at`, `opened_at null`, `ended_at null` (each set once); written by the after-test rotation and by `link_opened` only; the invite link of a submitted invitation is its first row.
- **`private.preview_links`** (**new**): `org_id`, test version, `token_sha256`, `seed`, `expires_at`, `opened_at null`.
- **`integrity.results`**: `cause text null check in ('shortlist')`. **`org_keys`** purpose gains `replies`.
Retention class of every new table: `results` **[M7]**, `preview_links` `ops`, `invitation_links` with the invitation.

### 5.3 Functions, triggers, locks
**Locks, one order everywhere:** invitation (`FOR SHARE`; an attempt group in `invitation_id` order) → `reports` row (`FOR NO KEY UPDATE`) → M4's advisory lock on session and ruleset → `sessions` row → selection → case → flags → notice → planned messages. The integrity job has no right on `invitations`, so its first statement is the definer function `private.integrity_job_lock(session)` (**new**, EXECUTE `trace_integrity_worker`), which takes the first two. The `reports` row is the meeting point of triage and the integrity job, because an uncommitted selection is invisible to the other side: each takes that lock first and then reads in a **new** statement. Many people are locked in `invitation_id` order. Provider events touch the notice only. `case_tick` picks ids without a lock, then locks in this order.
| Name | Behaviour |
| --- | --- |
| `private.triage_commands_apply` and `triage_tick(p_limit)`; `private.stage_commands_apply`, `stage_commands_integrity_guard` and `stage_tick(p_limit)` (**new**; the ticks EXECUTE `trace_worker`) | §4.1, §4.5. Two families of bodies because of MT-18: the first never reads a review table, the second never a quality table |
| `private.candidate_selections_guard` (**new**, `ENABLE ALWAYS`) | allowed moves, event of the same transaction; reads neutral tables only |
| `private.case_open(p_sessions uuid[])` (EXECUTE `trace_api`), `private.case_card_moved(p_session)` (EXECUTE `trace_integrity_worker`) (**new**) | call `open_case`. The second merges flags with `on conflict` and never raises for a state it does not like; `case_tick` repairs |
| `private.open_case`, `advance_case` (**new**, no EXECUTE) | §4.2, §4.3, §4.6 |
| `private.review_submissions_apply`, `flag_calls_guard` (**new**) | §4.3 |
| `private.review_notices_event` on `message_events` and on `outbound_messages.status` (**new**) | §4.4; stamps only |
| `private.notice_replies_guard`, `notice_replies_apply` (**new**) | §4.4 |
| `private.reply_window(p_org uuid) returns interval` (**new**) | 72 h; M7 re-derives it as `greatest(72 h, policy)` |
| `private.case_tick(p_limit)`, `release_due_reports(p_limit)` (**new**, EXECUTE `trace_worker`, cross-org, `skip locked`) | §4.4; both skip subjects with an erase mark **[M7]** |
| `private.next_case`, `review_inbox`, `review_states(p_sessions uuid[])` (**new**, EXECUTE `trace_api`) | verified viewer; keyset paging over `review_cases`, so the DB-B2-6 limit disappears and `GET /review/reports` ends |
| `public.results_page_v2(p_test, p_drive, p_tab, p_after, p_limit)` (**new**, INVOKER) | score, stage, partial, progress, the person's published cutoff and `cutoff_used`, `withdrawn_at` (then all the others are null); no word of integrity, pinned as `rls_m2_results` pins `results_page`; the api reads `review_states` separately. The tab *Your decision* is paged by `private.review_decidable(p_test, p_drive, …)` from the case and the selection, and the scores are added by the api. Sort is always Answer Quality; in *Your decision* by due date, in *Withdrawn* (`p_tab = 'withdrawn'`) by time of submission. Index `quality_cards (org_id, test_id, score desc, session_id)`; measured at 20,000 people |
| `private.evidence_*`, `evidence_check`; `media_viewer_check`, `media_link_grant`, `media_view_grant` (re-derived) | §4.7, §4.8. No function name holds the word "decision" (D1 invariant I-2 stays) |
| `private.voice_answer_media`, `voice_link_grant`, `voice_play_grant` (**new**; the last two EXECUTE `trace_api`) | §4.16. Neutral tables and `session_items` only, no table of either result list. **One rule for all four grants**, as M3b's newest bodies have it: a link id is used once, for good (the whole audit log is asked, not the last 330 seconds), and "issued in the last 330 seconds" is the life of a link. The two checks ask for all of `media.link_issued`, `media.view`, `voice.link_issued`, `voice.play`, so no id serves twice across pictures and sound; `audit_log_media_link_idx` is replaced by an index over these four actions. The candidate's grants follow the same rule |
| `private.my_withdrawn_sessions()` (**new**, STABLE definer, EXECUTE `authenticated`; the caller's workspaces and assigned tests, by attempt group; on MT-11's helper list) | used **by policies only** (`candidate_selections`, `selection_events`, `quality_cards`, `quality_progress`, `speaking_cards`). A policy keeps the function's id, so it works although `authenticated` has no USAGE on `private` (`rls_roles.test.sql:191`); USAGE is never granted to repair a call |
| `public.quality_percentiles` **[M5]** (re-derived) | leaves out and does not count a person who withdrew in any attempt, or whose test is an older voice version. Like `results_page_v2` it runs as the caller and names no `private` function: both join `withdrawal_requests` and `invitations.attempt_group_id` with the caller's own rights (owner, admin, recruiter). The list "Reasons after a shortlist" leaves withdrawn people out |
| `private.cand_session_id()`, `cand_quality_gate()`, `cand_review_gate()` (**new**, STABLE definer, EXECUTE `trace_candidate`) | §5.4; `cand_typ() = 'portal'` only; the first two read neutral tables only |
| `private.cand_media_link`, `cand_notice_opened` (EXECUTE `trace_candidate`), `cand_media_view` (EXECUTE `trace_api`, for the link's own invitation) (**new**) | §4.8, §4.4 |
| `private.cand_status()` (re-derived) | adds "report released", "open notice", reply end; pictures without kinds |
| `private.attempt_requests_apply` (**new**); `invitations_label`, `invitations_guard`, `plan_messages`, `extra_time_requests_guard`, `sessions_guard`, `consent_grant_exp` (re-derived) | §4.9; each gets one arm that accepts a value only if it equals the predecessor's; and `invitation_group_withdrawn` with the functions named there |
| `private.assignments_guard`, `assignments_audit` (re-derived) | §4.15 |
| `private.session_recourse`, `review_finished`, `session_stage`, `is_shortlisted` (**new**; M7 may have made a stub of the first, `returns table (decided_at timestamptz, open boolean)`) | §14 |
| `private.withdrawal_requests_apply` (re-derived), `private.withdrawal_closes_grading` (**new**; both triggers of `withdrawal_requests`, `ENABLE ALWAYS`) | §4.3: calls `advance_case` for the group; §4.13: closes the open `grading_items`. Two bodies because of MT-18 |
| `private.platform_staff_audit` (**new** trigger) | `staff.create`, `staff.update`; `grant_staff_access` refuses an approver who is inactive or lacks `support_read` (B0-DB7) |

### 5.4 Candidate views
`report_candidate_view` (header, release, quality columns), `report_candidate_integrity`, `report_candidate_entries`, `report_candidate_flags`: `security_invoker = true`, `security_barrier = true`, SELECT for `trace_candidate` only. No view, policy or gate holds both results (MT-18); the page puts them side by side.
Two functions answer for the token's own session, and both are empty after a withdrawal. `private.cand_quality_gate()` reads neutral tables only: `released`, `quality_card_id`, `cuts_visible` (`candidate_state` is not `none_used`). `private.cand_review_gate()`: `state` (= `candidate_state`), `integrity_card_id` (from the newest `report_versions` row, never from the pointer), `visible_flag_ids`, `visible_entry_ids`, `visible_call_ids`, `hidden_call_ids`, `notice_id`, `reason_code`, `updated_at`. It takes `notice_open` from the arrived valid notice itself, not from the stored column, so the form is there the moment the clock starts. The header (test, submitted, receipt) comes from `cand_status`.
| `candidate_state` | When | The candidate sees |
| --- | --- | --- |
| `none_used` | everything else | the sentence of M6-17 |
| `notice_open` | a notice arrived and the person is still `shortlisted` | the observations **as they stood in that notice** (`review_notice_flags.entry_id`), their calls, reply form, end of the window; after the final call the results. If the evidence changed since: "A person is looking at this again. You get a new message before anything is decided." |
| `shown` | stage `advanced`, or `not_advanced`/`integrity` | the integrity part: card, entries of kind `context`, entries of flags with a deciding call |
| `notice_not_used` | a notice had arrived and the person was then not advanced on another ground | "The employer gave another reason: <code>. The observation in your notice was not used." |
| `looking_again` | the person had `shown` and is `shortlisted` again without an arrived notice | "A person is looking at an observation in your report again. You get a message and at least 72 hours to reply before anything is decided." |
**No candidate view, mail or status ever shows a flag without a round-1 `confirm` or `overturn`,** an `ask_second`, a call older than the notice or version it shows, nor the stages `shortlisted` or `quality_cutoff`. A hidden text (`text_redactions`) is replaced in the view.
Policies `to trace_candidate`, each only `org_id = (select private.cand_org_id()) and session_id = (select private.cand_session_id())` plus a comparison with an answer of the gate of its own side; none reads a table.
| Table | Rows | Columns granted |
| --- | --- | --- |
| `quality_cards` | the gate's card | `org_id, session_id, id, score, section_scores, partial, items_assessed, items_total, calibrated, scoring_version`; **not** cutoff, `meets_cutoff`, rubric ids |
| `quality_item_reasons`, `responses`, `answer_cuts` | released; cuts with `cuts_visible` | item, points, reasons; `session_item_id, answer_kind, final_text, final_choice`; text |
| `integrity_cards` | the gate's card, state `shown` | `org_id, session_id, id, band, evidence_strength, rule_table_version, engine_version, revision` |
| `integrity_timeline_entries` | state `shown`: that card's kind `context` and `visible_entry_ids`; otherwise `visible_entry_ids` (those of the notice) | public columns without `signal_seqs` |
| `review_flags`, `flag_calls` | `visible_flag_ids`, `visible_call_ids` | `id, session_id, rule_id, session_position`, no `entry_id`, no `generation`; `id, flag_id, round, call, rationale, made_at`, **never `made_by`** |
| `review_notice_flags` | the gate's notice | `notice_id, flag_id, entry_id` |
| `review_notices`, `notice_replies` | own, arrived | `id, arrived_at, reply_due_at`; `reply_no, created_at` |
| `report_releases` | own, released | `released_at`. `report_versions`: no grant; "Updated on" comes from the gate and moves only with a part the candidate can see |
The gateway reads the views with constant SQL (M3a §6.2).

### 5.5 RLS matrix (allowed and denied pgTAP per cell; cross-org, cross-workspace, unassigned, AAL1, wrong scope)
| Table | S | I | U | D |
| --- | --- | --- | --- | --- |
| `candidate_selections` | staff of the workspace and reviewer assigned to the test, columns **without** `integrity_open`, `candidate_state`, `case_card_id`, `stage_command_id`, and no row of a person who withdrew; integrity worker (4 columns) | ✗ | ✗ | ✗ |
| `triage_commands`, `stage_commands` | own rows | staff of the workspace, own role and AAL (guard) | ✗ | ✗ |
| `selection_events` | staff of the workspace, columns without `check_state` (the admins' list has its own function), no row of a person who withdrew | ✗ | ✗ | ✗ |
| `command_progress` | staff of the workspace | ✗ | ✗ | ✗ |
| `review_cases`, `review_flags`, `flag_calls`, `review_notices`, `review_notice_flags`, `text_redactions`, `report_versions`, `report_releases`, `answer_cuts` | candidate per §5.4; every org role only through functions | ✗ (`text_redactions`: owner, admin) | ✗ | ✗ |
| `review_submissions` | own rows | reviewer (guard) | ✗ | ✗ |
| `notice_resends` | ✗ | staff of the workspace with assignment | ✗ | ✗ |
| `attempt_requests` | staff of the workspace | staff of the workspace | ✗ | ✗ |
| `notice_replies` | candidate §5.4 | `trace_candidate`, own notice | ✗ | ✗ |
| `grading_items` | assigned owner, admin, recruiter, reviewer | ✗ | ✗ | ✗ |
| `manual_grades` | quality worker | the same four roles (guard) | ✗ | ✗ |
| `quality_item_reasons` | through `evidence_quality`; candidate | ✗ | ✗ | ✗ |
| `reports` | staff and reviewer as today, by columns **without** `integrity_card_id`; workers as today | as today | as today | ✗ |
| `quality_cards`, `quality_progress`, `speaking_cards` | as M5, but no row of a person who withdrew for an org role | as M5 | as M5 | ✗ |
| `integrity_cards` | nobody of an org directly (M6-c); worker as M4; candidate | as M4 | as M4 | ✗ |
| `integrity_timeline_entries`, `media_objects` | no org role directly; candidate; workers as M4 | as M4 | ✗ | ✗ |
| `outbound_messages`, `message_events` | staff of the workspace, only purposes of M2 and M3b, and `new_attempt` | ✗ | as today | ✗ |
| `invitations` new columns | `attempt_no`, `attempt_group_id`, `succeeded_at` for staff | trigger | trigger | ✗ |
| `assignments` | as D1; hiring manager own rows | owner, admin; recruiter per §4.15 | ✗ | as I |
| `org_keys` | as M2 | `trace_api`, purpose list | ✗ | ✗ |
| every new table for `trace_worker`, `trace_quality_worker`, `trace_integrity_worker` (except as named), `trace_messaging_worker`, `trace_api`, authoring and admin workers, hiring manager, client viewer, anon | ✗ | ✗ | ✗ | ✗ |

### 5.6 Invariants
I-M6-1 No function, view, policy or trigger reaches both lists of MT-18 except by name. I-M6-2 `basis = 'integrity'` exists only if §4.5 held at that moment, and only while its ground holds or after the person has withdrawn. I-M6-3 One transaction carries at most one single act per command table, and `integrity` is only reached by one. I-M6-4 No `made_by` has both a round-1 `confirm` and a round-2 call on the same evidence of one flag. I-M6-5 `reply_due_at >= arrived_at + 72 h`, and it only moves later. I-M6-6 Outside the gate no org role can read a band, flag, entry, picture, replay, cut or version change. I-M6-7 A candidate view returns rows of one session. I-M6-8 No evidence leaves the database without an audit row in the same transaction. I-M6-9 No selection, call or reply changes a row of `quality.*`, `quality_cards` or `integrity.*`. I-M6-10 No job or cron writes a call. A stage it writes either finishes a command a person gave (`triage_tick`, `stage_tick`) or is M6-13, in the person's favour. I-M6-11 Every state table changes only through a command row or a named worker function. I-M6-12 An upheld flag never takes "advance" away from the recruiter. I-M6-14 No voice recording reaches an org role except through `voice_play_grant` or, for a follow-up, `media_view_grant` with the gate, and never without its audit row. I-M6-13 No window runs while the candidate has no reply form or no working link.

### 5.7 What M6 changes on purpose in D1 to M5
M4 is built and closed exactly as its spec says. M6 changes the following; AT-M6-40 allows no other difference. The migration that makes the change stands in brackets; without one it is M6-c with the new screens.
| Kind | Place and change |
| --- | --- |
| Policies | `quality_cards_select_staff`, `quality_cards_select_reviewer` and the org policies of `quality_progress` and `speaking_cards` **[M5]**: no withdrawn person. `integrity_cards_select_staff`, `integrity_cards_select_reviewer`, `integrity_timeline_entries_select_*`, `media_objects_select_*`: dropped. `reports` select: column list. `outbound_messages_select_staff`, `message_events_select_staff`: purposes. `assignments_*`: §4.15 |
| Media rule of M3b | B-38 "no org role hears a voice answer before M6" ends with M6-b for `voice_answer_audio`, through the two new functions only; `media_objects` stays closed to direct reads, `media_viewer_check` still refuses `voice_answer_audio` |
| Security headers | `media-src blob:` in `apps/recruiter/_headers.template` and `apps/candidate/public/_headers` (both have only `default-src 'self'` today, so nobody could hear anything); the exact lists of `scripts/check-headers.mjs` with fixtures and `security-hygiene.test.ts` |
| Contracts | `IntegrityCard` in `contracts-d1` **[bridge: `contracts-d1-integrity`]**: states `pending`, `not_used_below_cutoff`, `not_ready` (`voice_answers`, **[M3b]**), `ready` become `closed`, `preparing`, `being_checked`, `not_assessed` (with the reason `voice_answers`, `old_test` or `no_score`), `ready` |
| Results list | `ResultsListResponse.cutoff` (one number for the list) ends; each row has its own |
| Older voice tests | `results_page_v2`, `evidence_quality`, `evidence_pack_quality`, `cand_quality_gate` and `quality_percentiles` answer `not_scored` also when a quality card exists |
| Api | `report-integrity/{routes,projection}.ts` (`ready` needs `meets_cutoff = true` today), M4's timeline route, `reports/{results,report-meta}.ts`, `media/media-link.ts`: read through §4.7 |
| Screens | `review/ResultsPage.tsx:53` ("set when the test was published; it cannot change"), `authoring/IntegrityStep.tsx:57`, `settings/integrity-model.ts:187`, `reports/Cards.tsx:177-179`: new copy |
| pgTAP | **[M6-a]** `rls_d1_invariants:121-124` (one relation named like "notice") and `:144-149` (no CHECK with `confirmed`, `overturned`, `upheld`), I-1, I-2, I-13: exact allow-lists of the new names; "reject" stays forbidden everywhere; `rls_d1_candidate_denied:111-114` and `rls_m3a_candidate_denied` (`notice_replies`); `rls_d1_assignments:228,269`; `rls_roles`; the M2 pgTAP of `rotate_link_for_send`, `resolve_invitation_by_hash`, `mark_send_started`, `drives_cancel_messages`. **[M6-b]** the same candidate files (views, policies, functions); `rls_m3b_media_voice`. **[M6-d]** M5's assertions on `grader_runs.pass_no` 1–3, `grader_kind` and `item_scores.method` (`rls_m5_{runs,items}`) the stage list of `rls_m3a_sweep`, and `rls_m3b_withdrawal:1030` (the trigger list of `withdrawal_requests`). **[M6-e]** the label key and window assertions of `rls_d1_invitations`, `rls_m2_invitations`, `rls_m3a_gateway`; `rls_d1_sweep`. **[M6-c]** `rls_d1_cards` (counts per role at `:568-618`), `rls_d1_media_view:420-427`, `rls_d1_media`, `rls_d1_reports`, `rls_d1_api`, `rls_m3b_invariants`, and M4's `rls_m4_{media,timeline,cards}` for AT-M4-31 |
| Unit tests | `report-integrity/{integrity-dto,projection,readiness}.test.ts`, `reports/reports.test-helpers.ts`, `media/media-link.test.ts` |
| E2E | `d1-slice.spec.ts` steps 8–10 and `e2e/support/report.ts:147` shortlist first; `candidate-store.spec.ts` |
Each changed assertion is replaced by its stricter form in `rls_m6_gate`, never deleted.

## 6. Contracts (**new** `packages/shared/src/contracts-m6.ts`, export `./contracts/m6`)
`TriageReq {action, cutoff?, driveId?, expected, reason?}` (the api writes the matching command table) · `StageReq` = union of `{stage:'shortlisted', reason}`, `{stage:'advanced', reason?}`, `{stage:'not_advanced', basis:'other_ground', reasonCode, reasonText?}`, `{stage:'not_advanced', basis:'integrity'}` · `ResultRowV2 {quality: {score, publishedCutoff, …}, stage, cutoffUsed, withdrawnAt}` and `ReviewStates {[sessionId]: state}` as two objects · `ReviewItem`, `ReviewCase`, `CallsReq {round, calls: {flagId, call, rationale, evidenceSha256, lastReplyNo?}[], activeMs}` · `EvidenceQuality`, `EvidenceIntegrity`, `EvidencePanel`, `CarryPackQuality`, `CarryPackReview` (a schema-walk test refuses a parent that holds a score and a band or flag in one object) · `CandidateReport`, `ReplyReq {text ≤ 4,000}` · `ReplayV1` · `BoardRow` · `GradingItem`, `GradeReq` · `AttemptReq {slotId? | expiresAt?}`, `AttemptRes {invitationId, inviteUrl?}` · `AssignmentReq {scope, …}` · `PreviewLinkRes` · `VoiceLinkReq` = `{reportId, answerNo}`, `{reportId, followUpId}` or `{gradingItemId}`, `VoiceLinkRes {path, expiresAt, viewerLine}`. Errors: `stale_preview` 409, `stale_case` 409, `reason_needed` 400, `already_called` 409, `not_your_call` 403, `window_open` 409, `reply_closed` 409, `not_released` 404, `run_in_progress` 409. Every refusal of a voice route is the same 404.
`watermarkJpeg(bytes, lines): Uint8Array | null`. DO messages `BoardUpdate`, `CarryBundleV1` (versioned, hash of canonical JSON), `CarryAck`.

## 7. Routes
| Route (api, org JWT) | Uses |
| --- | --- |
| `GET /v1/orgs/:o/tests/:t/results`, `GET …/drives/:d/results`, `GET …/results/export` | `results_page_v2`, `review_states` |
| `POST …/tests/:t/triage`, `PUT …/selections/:reportId`, `GET …/selections/reasons` (owner, admin) | §4.1, §4.5 |
| `GET …/reports/:r` · `/quality` · `/integrity` · `/replay/:pos` · `/panel` · `/pack` · `/export` | §4.7, §4.10, §4.11 |
| `POST …/reports/:r/media/:m/link` (replaces `start-photo-link`), `GET /media/:jti` | §4.8 |
| `POST …/voice/link`, `GET /v1/orgs/:o/voice/:jti` (org JWT on both) | §4.16 |
| `GET …/review/items`, `POST …/review/next`, `GET …/review/cases/:c`, `POST …/review/cases/:c/calls`, `POST …/review/calls/:c/hide-text` | §4.3 |
| `POST …/reports/:r/message/resend` | §4.4 |
| `GET …/grading/items`, `GET …/grading/items/:i`, `POST …/grading/items/:i/points` | §4.13 |
| `GET …/drives/:d/board`, `POST …/invitations/:i/new-attempt` | §4.12, §4.9 |
| `POST …/tests/:t/assignments` (widened), `POST …/tests/:t/preview` | §4.15, §4.14 |

| Route (edge) | Credential |
| --- | --- |
| `GET /v1/portal/report`, `/report/replay/:pos`, `/report/export` | `portal`, purpose `status` |
| `POST /v1/portal/report/media/:m/link`, `GET /v1/portal/media/:jti` (pictures and own recordings) | same / signed link |
| `POST /v1/portal/reply` | same |
| `POST /v1/preview/open` | preview token in the body |
Both inventories change by name and keep the forbidden words (M6-37). The candidate still talks only to the edge; the edge calls `CandidateRpc` and streams the answer. Rate limits: replies 6 an hour, media links 60 an hour, exports 10 an hour per person; triage 30 an hour.

## 8. State machines
Selection §4.1 · case §4.3 (computed, not walked) · notice `created → arrived → replied`, `created | arrived (not opened) → void` · flag §4.3, §4.6 · report `none → released → updated` · grading item `open → graded` · attempt `suspended → succeeded` · bulk command `running → done`.

## 9. Edge cases
| # | Case (register) | Behaviour |
| --- | --- | --- |
| E1 | 48-hour campus decision (#1) | Everybody without an open or upheld flag can be advanced at once; the others wait; the page says until when |
| E2 | Recruiter wants to drop a flagged person quietly | They see "Being checked", not why. Only "other reason" with code and text; it stands in the admins' list with "a check was open" |
| E3 | Recruiter raises the cutoff after shortlisting | `close_below` never touches a person who was ever shortlisted |
| E4 | Seats are filled while people are being checked | The preview says how many stay behind; a later `role_filled` is marked in the list |
| E5 | Two reviewers save the same case | One wins; the other gets 409 and the next case |
| E6 | Reviewer with two memberships, removed and added again | The rule counts `auth.uid()` |
| E7 | One person with two accounts | Cannot be seen by the database. The admins' list marks pairs where one invited the other (`member_invites.invited_by`); named in §11 |
| E8 | Org with one reviewer | First review works, final call waits, the console explains it; nothing times out against the candidate |
| E9 | Bounce hours after `delivery`; bounce after the final call or after the decision | Void unless opened; case back to `notice_due`; decision taken back (M6-13) |
| E10 | Candidate opens the portal before the mail arrives; the mail then bounces | Counts as arrival; the link they used goes on working |
| E11 | Reply in the last second | The guard takes the case lock, then compares; a reply after the end is refused with "The time to reply is over" |
| E12 | Withdrawal while a case is open **[M3b]** | `closed`/`not_used`, planned mails cancelled, no org role reads the report any more |
| E13 | New flag after the notice | Case goes back to `first_review`. If the new flag is overturned, the old notice still covers the rest and its clock went on; if confirmed, a new notice names all and a new window runs |
| E14 | The confirmed flag grew from one paste to nine | Pending again, generation 2, new notice (M6-12) |
| E15 | The evidence of an upheld flag disappears after the decision | The flag is `dropped`, M6-13 |
| E16 | New evidence after `advanced` | `late_review`, no clock; the recruiter hears of it only if a reviewer confirmed it; the notice goes out only after a move back to the shortlist |
| E17 | Shortlist, other reason, shortlist again | Pending, confirmed and upheld flags are all pending again; a notice from before counts for nothing |
| E18 | Shortlisted below the published cutoff | §4.2 |
| E19 | Score still held, or not scorable | "Needs a look" (a person grades, voice by listening) or "Without a score"; never in bulk, integrity stays closed |
| E20 | Partial result (F-M5-2) | "Needs a look"; never in bulk |
| E21 | Accommodation | "Accommodation applied" in the evidence report and the console only; not in lists, panel, pack, files, board; M4's equal values hold |
| E22 | Low coverage in Strict (#24) | Own line, no flag, no case |
| E23 | Matched submission (#14) | §4.15; no id, count, name or text; the pack leaves it out |
| E24 | Reason or rationale names another person | Checks of §4.3; what they miss can be hidden by an owner or admin |
| E25 | Script or HTML in an answer | Text everywhere; the PDF page has no script and no network |
| E26 | Hindi names and answers in CSV, XLSX, PDF | NFC, BOM, embedded Devanagari font |
| E27 | 5,001 rows to export | Files of 5,000, chosen by slot |
| E28 | Watermark name is not Latin | Member code; the audit row resolves it |
| E29 | Picture deleted after 30 days **[M7]** | "This picture was deleted on <date>"; a flag that rested on it keeps its other facts and its hash |
| E30 | Link used twice or forwarded | 404 |
| E31 | Old session object already purged | New attempt without a carry; the recruiter sees "All sections are asked again" |
| E32 | Hold in the first section, or a second hold | Nothing to carry; up to three attempts, each may carry from the one before |
| E33 | Crash between carry and acknowledgement | Same bundle, same successor |
| E34 | Board shard restarts | State returns with the next change; full resend within 60 s |
| E35 | Closed tab for good | `stuck`, then `on_hold`; nothing says "gave up" |
| E36 | Staff grant ends while a page is open | The next request is refused |
| E37 | Older sessions of D1 to M3b | No replay, no media check row, old bundle: the report says what is missing |
| E38 | Provider sends no `delivery` events | The clock starts only with the portal; the recruiter sees "Arrival not confirmed"; DC-M6-9 |
| E39 | Reply five minutes before the end, reviewer still has the old page | `stale_case`: the page reloads with the reply first |
| E40 | Upheld flag, recruiter wants the person anyway | "Advance" with a reason; the pack names the upheld observation |
| E41 | Withdrawal after an integrity decision | Nothing is taken back and nobody is told more; the report closes |
| E42 | New evidence against a person already not advanced on integrity | Stored as `not_used`; the decision stands on its own ground |
| E43 | Voice answer with a second speaker, a name, or something private in the background | Played as it is; no line points at it; what M4 derives from it stays behind the gate |
| E44 | The transcript is wrong | The person listens; a grade of a person counts only for a held item (§4.13), a stored score is never edited |
| E45 | Assignment removed, or the tab left open, between link and play | 404, no audit row of a play |
| E46 | Recording deleted **[M7]** while a grading item is open | "This recording was deleted on <date>"; the item cannot be graded, "Without a score" |
| E47 | Withdrawal between the preview and the click, during a large command, while a reviewer or grader has the page open | The number no longer matches → `stale_preview`; skipped by the tick; the call or grade is refused with "The candidate has withdrawn" |
| E48 | Voice test published before M5 | "Not assessed: this test is older than the scoring of speech." Never in bulk; can be advanced one by one with a reason |

## 10. Day-one checks (BUILD 1; results recorded here)
| # | Check | Pass when | Otherwise |
| --- | --- | --- | --- |
| DC-M6-1 | Every **[M3b]**, **[M4]**, **[M5]**, **[M7]** and **[bridge]** mark against the merged code | each resolved | correct this spec first |
| DC-M6-2 | Browser Run: a 10-page report with Hindi and embedded fonts; script off and network blocked; local run; time and price; 50 PDFs in ≤ 5 min | text selectable, ≤ 5 s each, no request leaves | headless Chrome for tests; F-M6-8 for the plan |
| DC-M6-3 | Codec: licence of `@jsquash/jpeg` and MozJPEG; 480 × 360 still ≤ 40 ms CPU, a 20-frame clip ≤ 600 ms in workerd | yes | our own decoder on M4's `jpeg-check` tables |
| DC-M6-4 | The four candidate views and the gate as `trace_candidate`: MT-5a to 5d, MT-10, MT-11, MT-16, MT-18 | green | change the shape before R6 starts |
| DC-M6-5 | Service binding api → edge entrypoint while edge → api exists; first deploy order | both resolve on staging | the board is bound to the api by `script_name` |
| DC-M6-6 | Triage of 2,000 in one request through PostgREST and of 20,000 by `triage_tick`; statement timeout of `authenticated` | ≤ 5 s / ≤ 5 min; mirrors and the integrity job wait ≤ 1 s | smaller step |
| DC-M6-7 | DO alarm every 40 s for 20,000 sessions: cost and effect on M3a's alarm slot | ≤ 1 USD per drive; chaos tests green | 60 s heartbeat to the board |
| DC-M6-8 | Carry against M4's evidence check: every carried event line verifies in the new chain | property test green | carry as a second evidence part |
| DC-M6-9 | SES configuration set sends `Delivery` and late `Bounce` events to `/webhooks/ses` | both arrive on staging or in the simulator | founder step F-4 (FOUNDER-QUEUE 2026-10-27) before real candidates |
| DC-M6-10 | A fresh reviewer confirms the 13 fixes R5-1 to R5-13 of `c15fe2b7` | no open Blocking or High finding | **Done 2026-12-23** at `243bfd94` (M3b code read at `59a80dc1`) by a fresh security-reviewer: **PASS WITH FINDINGS**, 5 Medium, 5 Low (N1 to N10), all fixed in revision 6 |

## 11. Security and privacy notes
- **Rules 2 and 4 stand in triggers** that are `ENABLE ALWAYS` and re-compute from the ledgers, for the operator too. A correction by Trace is a new event in the candidate's favour.
- **Identity:** acts take the person from `auth.uid()`. The evidence functions take a viewer from the api, which verified the JWT; they can read, never act.
- **What the database cannot see:** two accounts of one person; a reason that is not the true one. Both leave a trace for the owners and admins (E2, E7) and named to the founder (F-M6-4). The audit log, which owners and admins read, shows that a console was opened or an after-test link was made; that is part of an audit log and is said here.
- **Side channels of rule 6:** no org role reads the card pointer, versions, releases, after-test mails or the reason of a hold; previews and refusals of `shortlist` and `close_below` use quality only; replay files exist for everybody.
- **Text from people** is untrusted: rendered as text, length-capped, control characters removed, never in a log, mail, URL or audit row. Links in it are not clickable.
- **Replies:** encrypted by the api; decrypted only after `evidence_console` or `evidence_panel` returned the row; never sent to a model.
- **Links:** HMAC, 5 minutes, one use, `no-store`; the api's referrer and CORP headers stay. Portal links live on the edge host.
- **Voice** (§4.16): the link is bound to the signed-in person, because the sound cannot name them. `voice.play` belongs to the candidate's list of viewers and is shown by the rule of §14. Plays from the grading screen carry the same action, so the list does not tell why somebody listened.
- **PDF:** personal data that leaves Trace's control; the button says so; each export is audited. Browser Run may render outside India: named in M7's sub-processor list and in the residency statement (F-M6-8).
- **Preview:** no keys, no session, token hash, one opening, 15 minutes.
- **Carry:** an object gives its bundle only to the successor id in the api's start grant, never to an id from the browser.
- **For M7's viewer list** (exact rule in §14): a role, a play or an open console would tell the candidate of a check before the notice. So until a notice or a stage they can see, only two actions show at all, and without a role.
- **Rule 7:** `never-build.test.ts` scans the new packages; the dictionary and the word lists have no word for emotion, gaze, accent, personality or AI likeness.
- **Rule 1:** MT-18, and the closure edges D6 (a function that writes a table reaches that table's triggers) and D8 (chains of cascading foreign keys) in MT-5, both before the first M6 migration.
- **Logs:** ids, counts, constant codes; new modules join the log-hygiene tests.

## 12. BUILD plan

### 12.1 Order
Starts after M4 and M5 are built and merged (`m4-reviewed`, `m5-reviewed`). `m6/integration` is cut from that tip and merges `m6/spec`. M7 Wave A may already run. At most 4 writers and 6 reviewers over all chats; the local stack belongs to one lead at a time.

### 12.2 The lead's work before writers start (Wave 0)
1. DC-M6-1 to 9 (DC-M6-10 is done). 2. MT-5 edges (D6, D8) and MT-18 with one fixture per kind of host. 3. Migrations M6-a, b, d, e with red pgTAP first; **M6-a is merged alone, with the assertion changes of its rows in §5.7, and announced to M7's lead.** Values that a screen does not know yet are merged reader first (M6-41): the lead adds them to the contracts and both apps in Wave 0, the senders follow. M6-c is written now and merged at the start of BUILD 3; R2's and R3's routes are merged in BUILD 2 and read through the new functions, which work before and after it. pgTAP runs a file in one transaction and one transaction carries one act, so tests with several people run in the committed harness `workers/jobs/db-test`. 4. `contracts-m6.ts`; `packages/{report-view,report-pdf,watermark}` as packages with types and mocks. 5. **ADR-039** (Browser Run), **ADR-042** (watermark codec), ADR-033 amendment (writing XLSX), **ADR-022 amendment** (founder, 2026-12-23: voice answers may be played to assigned staff without a watermark in the sound; the one exception to rule 8, so that no later review reports it as a breach). M4 has 036 and 037, M5 038, M7 040 and 041. 6. Wrangler bindings (browser, `BOARD`, `BoardRpc`), DO migration tag, `check-*` lists, route inventory files, boundaries for the new folders, the header line of §5.7, cron and stage registration in `workers/jobs/src/{index.ts,app.ts,queue/**}`. 7. Split of today's `apps/recruiter/src/{reports,review}` into the folders below. 8. Fixtures: 12 synthetic sessions that cover every case state, generators for drives of 2,000 and 20,000, 8 gallery curves. 9. Pre-flight list per stream.

### 12.3 Streams (own directories, own worktree)
| Stream | Owns | Needs | Model | Reviews |
| --- | --- | --- | --- | --- |
| R1 report view | `packages/{report-view,report-pdf,watermark}/**` | contracts | **Opus** | spec, security |
| R2 evidence api | `services/api/src/modules/{evidence,media,voice,exports,pack,report-quality,report-integrity}/**` without `media/media-link-do*.ts` | M6-b, R1 types | **Opus** | spec, security, database |
| R3 decisions api and jobs | `services/api/src/modules/{reports,review,decisions,grading,board,attempts,preview,assignments}/**`; `workers/jobs/src/{case-tick,replay,person-grade}/**`, the after-test sending in `workers/jobs/src/messaging/**`, the link opening in `services/api/src/modules/candidate/**`, M6's named changes in `workers/jobs/src/{integrity,quality}/**` | M6-a, c, d, e | **Opus** | spec, security, database |
| R4 edge | `workers/edge/src/{board,carry,portal-report,preview}*`, the named hooks in `session-do.ts`, `otp-do.ts` | contracts | **Opus** | spec, security |
| R5 recruiter app | `apps/recruiter/src/{reports,review,decisions,grading,observations,voice}/**`, `apps/recruiter/src/drives/{board,new-attempt}*` and `InvitationsPanel.tsx`, `authoring/ReviewersPanel.tsx`, the preview button of the test editor, the four sentences of §5.7 | R1, R2, R3, R4 (`BoardRpc` type from Wave 0) | Sonnet writer, Opus review | spec, security |
| R6 candidate app | `apps/candidate/src/{report,preview,observations}/**`, the status page without M7's `status/data/**`, its own catalog file (merged by the lead), `services/api/src/modules/candidate-gateway/{report,reply,own-media}.ts` | R1, R4, M6-b | **Opus** | spec, security |
R3 is the largest; the lead may give `messaging`, `attempts` and `grading` to a second writer after the case machine is merged. Fix rounds that touch rules 1–9 use Opus. Every stream: tests first, all first reviews, one confirming re-review.

### 12.4 Chats
| Chat | Work | Done when |
| --- | --- | --- |
| BUILD 1 | Wave 0, R1 | M6-a merged and M7 told; pgTAP, catalog checks and CI green |
| BUILD 2 | R2, R3, R4 | merged, verify and CI green |
| BUILD 3 | M6-c, R5, R6 | same, with `d1-slice` in its new form |
| BUILD 4 | E2E, measurements, `docs/milestones/M6-summary.md` | every AT not marked STAGING is green |
Then REVIEW (fresh chat, `trace-milestone-review`), FIX, CLOSE.

### 12.5 Ownership beside M7 (M7 §11 stands)
| Area | M6 | M7 |
| --- | --- | --- |
| `services/api/src/modules/{reports,review,decisions}/**`, `apps/recruiter/src/{reports,review}/**` | **owner** | never edits |
| `services/api/src/modules/media/**` | **owner** | only `media-link-do*.ts` (self-deletion, Wave A) |
| `workers/edge/src/session-do.ts`, `otp-do.ts` | R4's hooks (board, carry) | P1's hook (purge, key destruction): one at a time, the second rebases; each keeps its code in own files |
| `workers/edge/src/purge*.ts`, `workers/jobs/src/{privacy,billing,webhooks-out,nightly}/**`, `apps/recruiter/src/{billing,settings,data-requests,api-access,client-packs}/**` (except the sentence in `settings/integrity-model.ts`), `apps/candidate/src/status/data/**`, `scripts/ops/**` | — | **owner**; the staff path needs no script |
| `packages/{report-view,report-pdf}` | **owner** | uses them; adds its pack template in its own module |
| `supabase/**`, `packages/shared/**`, route inventories, `apps/recruiter/src/routes.tsx`, `apps/candidate/src/{flow.ts,api.ts}`, wrangler files, `workers/jobs/src/{index.ts,app.ts,queue/**}`, `modules/candidate-gateway/sql.ts` | lead only, one lead at a time, announced | same |

## 13. Acceptance tests (in `pnpm verify` unless marked E2E or MEASURE; **new** files)
| AT | Proves | Where |
| --- | --- | --- |
| 01 | Round 2 by the person who confirmed that flag → refused, for a second membership, another role, direct SQL and the operator; the same person cannot record the stage that rests on it; `ask_second` and another flag do not bar; the asker of a second opinion can still call; with one reviewer the console does not offer it; after a round trip on the same evidence the earlier confirmer is still barred | `rls_m6_calls` |
| 02 | Route inventory: exact list, forbidden words with `declin`, `disqualif`; a walk over every mutating contract finds `integrity` as a basis in exactly one schema and no list of people beside it; `quality_cutoff` in no client schema | `route-inventory.test.ts`, `contracts-m6.test.ts` |
| 03 | Against a seeded drive, every mutating api route, RPC, job and cron stage, and direct PostgREST writes to **every** M6 table as each role, are called with hostile input (many rows, foreign ids, invented basis, stamped columns, a quality act in the review table and the reverse); afterwards `basis = 'integrity'` exists only where §4.5 held, no state table was written directly, one act per transaction | `rls_m6_integrity_stage`, `rls_m6_commands`, `workers/jobs/db-test/no-silent-rejection.db.test.ts` |
| 04 | Each candidate view and granted table: own row after release; nothing for another candidate, org, `typ`, null or malformed claims, unreleased, withdrawn; denied columns raise 42501; the gate is the only function that decides | `rls_m6_candidate` |
| 05 | Portal api: another person's report, media, replay, link id and reply → 404; seeded markers of a counterpart, staff names, percentile, cutoff and ids never appear in any candidate payload, PDF or mail | `candidate-gateway/report.test.ts`, `leak.test.ts` |
| 06 | Every flag in report, console, panel, PDF and candidate copy has time, rule id, observed value and a link to replay, picture or entry; a flag without an entry cannot be inserted; `rule_table_valid` refuses a validated similarity or stream rule | `report-view/src/flag-card.test.tsx`, `rls_m6_cases` |
| 07 | Watermark: marked pixels in every kind and every frame, viewer line readable by the test's decoder, decode error → 404, metadata gone; no **picture** route returns stored bytes, and no picture comes by the voice route; the snapshot grid shows photo and stills with their times | `packages/watermark/*.test.ts`, `media/watermark.test.ts` |
| 08 | Links: 300 s, single use, tampered, wrong viewer, removed member, gate closed, rejected check, a voice kind on the picture route → 404; one audit row per link and per view; no evidence function returns data when the audit insert fails; nothing is sent when COMMIT fails; aborted download leaves its row; an id issued or used once is refused again after 331 seconds and after a year (time travel), also as a voice id after a picture and the reverse | `rls_m6_media`, `rls_m6_evidence`, `evidence/commit.test.ts` |
| 09 | E2E: triage → first review → notice → reply → final call by another person → stage; the same with overturn, and with an upheld flag and "Advance"; all three apps, EN and HI | `e2e/tests/m6-loop.spec.ts` |
| 10 | No object, view, function or screen joins the results: MT-18, schema walk; the integrity region shows no score or section value of the fixture and the reverse | `catalog_meta`, `contracts-m6.test.ts`, recruiter tests |
| 11 | Dictionary: one entry per rule id of every bundle in EN and HI, thresholds from the pinned ruleset, 8 curves with notes, no banned word; the candidate's page has no number | `report-view/src/dictionary.test.ts` |
| 12 | Pack: only advanced people; no contact, band, context line or matched line; prompts from the person's own text, independent of flags; same text with and without a photo; hiring manager without assignment → nothing | `pack/*.test.ts`, `rls_m6_evidence` |
| 13 | Page, HTML and PDF from the same version hold the same text nodes (picture block replaced by its sentence); while a case is open the file has the neutral line only; hostile answer text runs nothing and requests nothing; Hindi intact | `report-view/src/parity.test.tsx`, E2E `m6-export.spec.ts` |
| 14 | MEASURE: 2,000 results, 100 shortlisted, 15 flagged: next case ≤ 300 ms p95, evidence ≤ 1 s p95; the whole queue by keyboard only; action items page over 10,000 sessions | `e2e/tests/m6-reviewer-pace.spec.ts` |
| 15 | Clock by time travel: 71 h 59 min and 72 h; `sent` never starts it; `delivery`; bounce before and after `delivery`, opening, final call and decision; `failed`, `cancelled`, complaint; portal read first; resend; only later; null times refuse; no call is created by a timer; a voided notice is followed by the next one, which a portal read completes; `failed` with `timeout` does not void; no window ever runs in `late_review`; notice opened and then its mail fails, bounces or times out: the former link still opens the form; a second notice that never arrives while the first runs; resend refused once arrived; form present in the same second as `arrived_at`; a second `uphold` after a void | `rls_m6_notice`, `case-tick.test.ts` |
| 16 | §4.5: each condition broken alone → refused, a second person in the same transaction too; all met → accepted; `quality.*`, `quality_cards`, `integrity.*` byte-identical before and after | `rls_m6_integrity_stage` |
| 17 | Triage: number must match; partial, held, withdrawn, suspended, succeeded and already triaged people untouched; `close_below` never touches a person who was ever shortlisted; reason below the published cutoff; count of scores graded once; no band parameter; 20,000 people; **an upheld flag, a `b1` session and damaged evidence can each be advanced one by one with a reason, and not in bulk**; `advance_one` straight after the shortlist, during "Being prepared" and with a `not_used` flag → refused; a person without a score moves from none, `not_advanced` and `advanced`; a voice test from before M5 is in no bulk action and no number, and can be advanced one by one, also when a card exists for it; `advance_unscored` while scoring still runs → refused; `close_one` from "none" with and without a score, from `advanced` only without one; `shortlist_one` refused for an unscored person; a held voice item without a transcript: no permission, erased, no usable recording; two published versions with 60 and 65: each row shows its own mark and the number used; the field starts empty; a reason is asked when a shortlist takes in one person below their own mark, or `close_below` one person at or above it | `rls_m6_selections`, `decisions/triage.test.ts` |
| 18 | Monitor: contact lost → `stuck` on the page ≤ 60 s; back → gone; 2,000 sessions; payload has only the listed fields; another org's drive → 404 at api and shard; Postgres stopped → 503, the board keeps collecting and is right afterwards; `forget` removes the entry, and a late report does not bring it back | `workers/edge/src/board.test.ts`, E2E `m6-board.spec.ts` |
| 19 | CSV and XLSX: Hindi, Tamil and emoji names, formula cells with spaces and full-width signs, commas, line breaks; opened by a second parser; contacts only on request; no percentile; rows of flagged and unflagged people equal in form and stage while somebody is undecided | `exports/results.test.ts` |
| 20 | Gate closed (never shortlisted, or left on another ground): card, entries, flags, pictures, replay, cuts, versions, card pointer, after-test mails, hold reasons → nothing for every org role, through function, table and PostgREST; quality and plain answers stay readable to assigned staff; `integrity_open`, `candidate_state`, `check_state`, `notice_resends` unreadable through PostgREST | `rls_m6_gate` |
| 21 | Not triaged, shortlisted, being checked, closed on score: the candidate's payload is **byte-equal** apart from ids, times and quality; closed on another ground after a notice: reason code; admins see the event with "a check was open"; also checked and cleared; the same mails for all of them; HTML and PDF compared too | `rls_m6_candidate`, E2E |
| 22 | Console shows diary, corrected nudges, scratchpad, outages, counters, retake reasons, probe answer, each from the audited function; none for other roles; none in the report; the neutral line about another recording is the only thing about a retake outside the console; per attempt reason, preparation time, bytes, contact and the three marks, also for an attempt without any piece; the same fields and words are absent from quality answers, grading screen, player, lists, files and the candidate's copy | `rls_m6_evidence`, recruiter tests |
| 23 | Candidate's inventory equals `media_objects` minus rejected ones and an R2 listing; each opens; no kind, no processing count; a recording really sounds under the app's security header; every picture on the portal route is watermarked, whatever purpose the link claims | `own-media.test.ts`, E2E |
| 24 | Preview: no key, rubric or bank id in the payload; expired, second opening, foreign token; no row of a session, event or camera | `preview.test.ts`, E2E |
| 25 | Carry: property test over random splits: same signals, coverage and score as without the hold; items not repeated; crash before the acknowledgement; another successor, before the tail ends, after a withdrawal → refused; closed drive, retired version, drive-less invitation, three attempts, extra time equal, accommodation declared anew; withdrawal of one attempt stops the group; an org with balance 0 or a debt still gets the new attempt, with the same `billing_ref` | `workers/edge/src/carry.property.test.ts`, `rls_m6_attempts`, E2E |
| 26 | Late revision, every row of §4.6 in every case state and stage; candidate told only after the check; decision taken back when its ground falls away; **confirmed after `advanced`: no notice, no clock; after the move back a full new window with a reply form**; leaving and coming back during a window; a new flag never takes a decision back; withdrawal neither; every staff payload, picture and file byte-equal before and during `late_review` with a pending flag; a band raised by an unchecked or `not_used` flag reaches nobody | `rls_m6_late_evidence` |
| 27 | Low coverage, neutral camera line and matched line with M4's words; matched line in a drive of 19 and of 20; org payload values equal for an accommodation and its technical twin | `report-integrity/*.test.ts` |
| 28 | Held item → queue → points → run with pass 0 → total → card, also when held in pass 2 or 3; wrong criteria, second grade, not held, card exists, grader who saw integrity evidence or pictures → refused, one who read the plain answer → accepted; the screen has no name, band, flag, cutoff or hold reason | `rls_m6_grading`, `person-grade.test.ts` |
| 29 | Reasons, "not calibrated", partial and transcripts on both sides; cuts only with the integrity part; percentile only on the results page from 20 people; an older voice test **with** a card: no score in list, report, pack, percentile, file and candidate's copy; no cutoff, published or used, in the candidate's copy, the results file or an M7 interface | report tests, `rls_m6_candidate` |
| 30 | Staff grant: active, expired, revoked, inactive staff, missing capability, AAL1; no picture, no console; tenant sees row and ticket; `platform_staff` changes audited | `rls_m6_staff` |
| 31 | MT-5 finds a function whose table write fires a trigger into the other schema, and a cascading chain; MT-18 finds a mixed function, view, policy, trigger, CHECK and default, also through a helper; each has a fixture; no trigger on a neutral table reaches either list, except those named in M6-38; a quality body that names `integrity_open` and a table in no list are found | `supabase/catalog-checks/**` |
| 32 | `session_recourse`, `review_finished`, `session_stage` in every state of §14: flagged and unflagged people give the same `session_stage`, and before a shortlist the same `review_finished`; `late_review` changes only `session_recourse.open`; attempt group; report HTML accepts M7's pack template; a recourse hold changes no payload of candidate or staff; result type exactly `(decided_at timestamptz, open boolean)`, one row; the delete order of §14 runs on a seeded person with every kind of row, an assignment of scope `candidate` included, for a group of two attempts, and every key of the inventory table is gone | `rls_m6_contracts_m7` |
| 33 | `advance_case` over the full matrix of states × events (call, reply, delivery, bounce, failure, resend, new, changed and missing evidence, stage change, withdrawal, clock) ends in exactly one row of §4.3 and is idempotent; parallel shortlist, revision, call, withdrawal and cron without deadlock, and never a ready person with an unseen flag; a call made on an old page (evidence or reply newer) → `stale_case`; upheld flag plus an overturned later one closes; a thousand people without a flag do not delay the repair of one with a flag | `rls_m6_cases`, `case.property.test.ts`, `scripts/races/m6.mjs` |
| 34 | Texts: contacts, labels, member names, names of the drive, banned words (EN, HI), integrity words in "other reason", length; hidden text gone from every view, the candidate's included | `rls_m6_calls`, `decisions/text-check.test.ts` |
| 35 | Shortlist below the published cutoff → revision, card, entries, case within two minutes; `b1` session → "Not assessed"; the integrity worker reads only four columns | `integrity/shortlist-revision.db.test.ts` |
| 36 | Mails through the **real consumer** to a `submitted` invitation of a closed and of a cancelled drive; fresh link opens the portal; no mail after withdrawal; none holds a flag, band, score or reason; release causes and the seven-day date; backfill sends nothing; the reminder and later mails, also failed ones, leave the link of the notice working; the former link works until the new one is opened, also a delivered but unopened one after a second rotation, and over two failed rotations; opening writes its row for a `submitted` invitation | `messaging/after-test.test.ts`, `rls_m6_release` |
| 37 | Tints and replay rebuild the final text exactly; a file for every new session; older session → sentence; ≤ 1 MiB | `replay/*.test.ts` |
| 38 | Assignment scopes: a narrow one opens nothing else; a hiring manager cannot hold `test`; a recruiter cannot assign themselves, or outside their tests; first publish of a test still works | `rls_m6_assignments` |
| 39 | Axe and keyboard over report, console, panel, triage, candidate report, reply (EN, HI); single-key shortcuts can be switched off | E2E `m6-axe.spec.ts` |
| 40 | D1–M5 suites green; assertions change only where §5.7 names them | whole run |
| 41 | Panel of a session with pending, confirmed, overturned, dropped and not-used flags holds none of them, no band, no reply; with an upheld one only that one | `rls_m6_evidence`, recruiter tests |
| 42 | Replies are ciphertext in the table and useless under another case or number; plain text in no log; two at once → both readable; one that cannot be decrypted blocks `uphold` | `rls_m6_notice`, log-hygiene |
| 43 | Mails and overdue marks around `first_due_at` and `final_due_at` on a Friday and a Monday; list "Reasons after a shortlist"; a due date in `late_review` reaches the assigned reviewers only | `case-tick.test.ts`, `rls_m6_selections` |
| 44 | Voice link and play: assigned owner, admin, recruiter, reviewer → sound; unassigned, other org or workspace, AAL1, hiring manager, Trace staff, candidate of another session, withdrawn, erased, notice without the line, running session → the same 404; second use, 301 s, changed signature, **another signed-in person with the same rights**, no sign-in → 404; `voice.play` committed before the first byte, none when COMMIT fails; one row per press of play; headers without name, key, id; range request refused; a picture link or picture id on the voice route → 404 before the burn | `rls_m6_voice`, `voice/*.test.ts` |
| 45 | The recording played is the one M5 transcribed, for complete, broken-off and too short attempts and after a retake; the other attempt → 404 for staff, playable for the candidate; follow-up recordings: 404 and unmentioned without the gate, playable behind it, bar a grader; the player has no download, native control or link in the page, drops the sound, and shows the viewer line for the whole play; a held item without a transcript is graded by listening; no name in the grading payload; first attempt complete and second failed: the first is played, with its own question; each of the three sentences is true; a hiring manager with a `candidate` assignment on an advanced person gets no voice answer, no follow-up and no word of one, and neither `evidence_quality`, `evidence_integrity` nor `evidence_cuts` | `rls_m6_voice`, `apps/recruiter/src/voice/*.test.tsx`, E2E `m6-voice.spec.ts` |
| 46 | Withdrawal, one case per place: `shortlist`, `close_below`, `advance_ready` and their preview numbers; a large command with a withdrawal between two ticks; every single act; `ready`; percentiles and the count of 20; open grading item, a grade sent after it, the run of a grade sent before it; results file and its word for the others; list row without score, stage and review state; console, panel, pack, report, PDF, voice; `session_stage`, `review_finished`, `session_recourse`; withdrawal on another attempt of the group. In every state of §4.3: `closed`/`not_used`, notice void, mails cancelled, late reply and call refused, nothing taken back; no row anywhere names the withdrawal as basis or reason code; direct PostgREST reads of `candidate_selections`, `selection_events`, `quality_cards`, `quality_progress`, `speaking_cards` per role; `results_page_v2` and `quality_percentiles` called as `authenticated` without USAGE on `private`; the tab *Withdrawn*, its order, and absence from every other tab; the reasons list | `rls_m6_withdrawn`, `case.property.test.ts`, `workers/jobs/db-test/withdrawn.db.test.ts` |
| 47 | A 503 after a resend, move, revoke, new attempt or message resend that **was** done: the buttons lock, the list is read again, the new state shows, and nothing is sent twice; the same when it was not done; list unreadable → still locked | `apps/recruiter/src/drives/InvitationsPanel.test.tsx`, E2E `m6-unclear-answer.spec.ts` |
| 48 | Every contract of §6 and the changed ones of §5.7 with one unknown state, stage, band, reason or `candidate_state`: list, report, console, panel, grading, monitor, candidate's report and reply page show "Please reload this page" (EN, HI), hold no enabled control and keep a typed text; the previous build of each app against the answers of the new api, and the new app against the old api, for every value M6 adds | `contracts-m6.test.ts`, recruiter and candidate tests, `scripts/test/reader-first.test.mjs` |
pgTAP files: `rls_m6_{selections,commands,cases,calls,notice,integrity_stage,late_evidence,gate,evidence,media,candidate,release,grading,attempts,assignments,staff,voice,withdrawn,contracts_m7,denied,invariants}`.

## 14. Deferred gates, and what others get and give
| Check | Proxy | Owner |
| --- | --- | --- |
| 100 shortlisted in ≤ 15 active minutes; a 2,000-candidate drive in one working day | AT-M6-14, 17 | M8, with design-partner reviewers |
| Clip in the pack and on a flag | fixture ruleset with a validated camera rule | after the study, M8 |
| Comparison view for similarity | M6-34: the rule cannot be validated | the change that validates it (M8 study, M11) |
| Browser Run, watermark, SES `Delivery` and `Bounce` on staging | local Chrome, workerd, simulator | M8 or an approved staging run |
| Legal wording of notice, reasons and results (EN, HI) | copy marked `pending` | ABH-89, before real candidates |

**One correction of M7 before its Wave B** (exact text for M7-9; the supervisor carries it into `m7/spec`): "During a **legal** hold the media are hidden from everyone except the people who decide. A **recourse** hold only stops deletion: it hides nothing and is shown to nobody before a notice has arrived. `outcomes` and `decision.recorded` read only `session_stage`, the client pack only `review_finished`; `session_recourse` serves holds and deletion only. No reminder about a stalled review goes to an org's admins while the case is in `late_review`." Otherwise pictures that vanish, a person missing from a pack or a mail would announce an unchecked flag.

**For M7, in this order.** (1) After M6-a: `private.session_recourse(p_session uuid) returns table (decided_at timestamptz, open boolean)`, one row always; **M7's stub has exactly this signature and result type**, or `create or replace` fails: after a withdrawal both answers are empty and not open, so nothing holds up the deletion; `open` = the case is not closed (`late_review` included, so its pictures are kept), or it is closed as `upheld` or `partly_upheld` while the stage is `shortlisted`; `decided_at` = `stage_at` of `advanced` or `not_advanced`, else null; a decision taken back (M6-13) opens it again. `private.is_shortlisted(session)` for M7's own choice of people. `private.review_finished(session)` (client pack) = stage `shortlisted` and the case closed or absent with everything prepared, or stage `advanced`, and no withdrawal; everything else gives false for flagged and unflagged people alike. `private.session_stage(session)` = `advanced` or `not_advanced`, null for `shortlisted`, for nobody's choice yet and after a withdrawal; M7's results and packs show a score only where `evidence_quality` would (not after a withdrawal, not for an older voice test); `late_review` does not change it (`GET /outcomes`, `decision.recorded`). (2) After M6-b: `evidence.*`, `media.view` **and `voice.play`** audit rows for `cand_viewers`, by this rule: "Until a notice has arrived or the person has a stage they can see (`candidate_state` is not `none_used`), the list shows only `evidence.quality` and `voice.play`, both as 'Hiring team of <organisation>', one line per day, without a role and without the kind of action. Every other `evidence.*`, `media.*`, `voice.link_issued` and `results.exported` row stays hidden until then; afterwards the list shows role, organisation and day of all of them, the earlier ones included. `client_pack.viewed` and pack downloads follow the same rule: hidden until then, afterwards 'Client of <organisation>' with the day. A read by Trace's own staff always shows, as 'Trace support'."; the candidate views for the data export; and the table list for the inventory. The delete order follows this paragraph. The guards of the append-only **and** of the state tables must learn the erase mark. (3) After M6-e: `invitations.attempt_group_id` for `billing_ref`; a deletion request covers every attempt of the group; there is no foreign key between attempts. (4) After R1: `renderReportHtml`, `ReportPdf`. M7 gives M6 the policy behind `reply_window`, `erased_at`, contact correction (which only moves `reply_due_at` later) and the release days.

**Delete order for M7's step 5** (checked against the foreign keys of §5.2; no function reaches both lists of MT-18, so the two sides alternate). Every step is one function with one role; a repeat is harmless.
| Step | Side | Deletes, in this order | Why here |
| --- | --- | --- | --- |
| 1 | integrity and review | `text_redactions`, `flag_calls`, `review_notice_flags`, `notice_replies`, `notice_resends`, `review_notices`, `review_submissions`, `review_flags`, `review_cases` | calls name flags, notices and submissions; notice flags and flags name timeline entries, which go in step 4 |
| 2 | neutral (privacy role) | M7's `client_pack_items`, `report_versions`, `report_releases`, `candidate_selections`, `selection_events`, `reports` | versions, selections and reports name cards of both sides; a selection names its event and its `stage_commands` row |
| 3 | quality | `quality_item_reasons`, `answer_cuts`, `manual_grades`, `grading_items`, `triage_commands` with a `session_id`, `speaking_cards`, `quality_progress`, `quality_cards`, then `quality.*` | a card names its row in `quality.scores` |
| 4 | integrity and review | `stage_commands` with a `session_id`, `integrity_timeline_entries`, `integrity_cards`, `media_checks`, then `integrity.*` | entries name cards, a card names its result; flags and signals name pictures, so before `media_objects` |
| 5 | neutral (privacy role) | the rest in M7's own order (`session_facts`, `media_objects`, answers, items, sessions, …), with `outbound_messages` after step 1 (a notice names its message), `assignments` with a `session_id` before `sessions`, `private.invitation_links` and `attempt_requests` before the invitation | an assignment of scope `candidate` names the session |
`selection_events.command_id` is no foreign key, because it can name a row of either command table. Bulk commands have no `session_id`, name nobody and stay; `command_progress.last_session_id` is cleared when the command is done. All attempts of a group go through the steps together.
**Outside Postgres, for M7's inventory:**
| Store | Keys | Purge |
| --- | --- | --- |
| R2, replay | `sessions/{org}/{session}/replay/{position}.json` | with the prefix `sessions/{org}/{session}/` |
| R2, voice files copied to a successor | `media/{org}/{successor session}/voice/{section_id}-{position}-{attempt}.{webm,ogg,m4a}` (the pattern of M3b), follow-ups by M4's pattern under the same prefix | with the prefix `media/{org}/{session}/`, **for every session of the attempt group** |
| `SessionDO` of both attempts | the carry bundle lies in both objects | `SessionDO.purge` for every session of the group |
| `DriveBoardDO` | object name `{org}:{drive}:{shard 0 to 15}`, entry key `invitation_id` | **new** `BoardRpc.forget(org, drive, invitationId)`, called by M7's step 2 for every invitation of the group; without a drive there is no entry. Otherwise each entry ends after 48 hours, and the object deletes itself when it is empty. A late report for a forgotten invitation is refused (a mark without content, 48 hours) |
| Browser Run, player, results file | nothing is stored | — |
**Credits (M7-15):** a new attempt after an outage is never stopped by an empty balance, by a debt or by the limit on open invitations, and is not a new charge: it carries the first attempt's `billing_ref`. `attempt_requests` asks no billing function.

**Needed from others, as exact text (2026-12-23).** These lines must stand in `m4/spec` and `m5/spec`, or in the briefs of their BUILD, **before** M4 writes `notice-v3`; at `7a15102` and `8f0ed7b` they do not yet, and without the notice line no voice answer can be played. DC-M6-1 checks them. M4: `integrity_timeline_entries` of kind `flag` carries `session_position int null` and `severity text`. M5: `checkReason(text, rubricExamples)` as a pure export of `packages/scoring`; `private.notice_covers(p_org uuid, p_session uuid, p_purpose text)` with the purpose `staff_listening`: false unless the session belongs to `p_org`, for every caller; false for an unknown purpose, a missing session or a missing consent; no app or api role may execute it, only the definer functions call it; and "A session whose test version has a voice section and a `scoring_version` older than `m5-scoring-v1` is never scored and never listed by `sweep_pending_scoring`." M4: one line in `notice-v3`, part "Who sees it", EN "People of the hiring team who are assigned to your test can listen to your voice answers." with its Hindi form. Everything else M6 changes itself after M4 and M5 are merged.

## 15. Founder rows (2026-12-23: three answered one by one, the rest built as recommended)
**How the answers were given.** By the founder in the supervisor chat on 2026-12-23, on a plain-words summary with links. Three rows were answered one by one: **F-M6-13 yes**, **F-M6-3a yes**, **F-M6-3b no for the beta** (this also closes F-M4-9). All other rows and the 18 departures of §1.6: built as recommended; the founder was told this and did not object. "Default" below is therefore what is built.
| Row | Question | Why it matters | Recommendation = default |
| --- | --- | --- | --- |
| F-M6-1 | **May the recruiter change the pass mark after the test?** Yes or no. (Open since 15 October, "review rec. 2".) | It decides who is shortlisted. Scores close to a new mark were graded once instead of three times; the page says how many | **Yes.** The published mark is the starting value; going below it needs a reason |
| F-M6-2 | **A candidate answers after one hour. May the second reviewer decide against them before the 72 hours are over?** Yes or no. (In their favour is always possible at once.) | Speed against fairness; people often add something later | **No,** always wait the full 72 hours |
| F-M6-3a | **May staff play a candidate's voice answers in Trace?** Yes or no. A watermark can be shown on the screen, not inside the sound. | Rule 8 asks for a watermark on every link. Without sound, a voice answer that could not be written down automatically cannot be graded | **Founder, 2026-12-23: yes.** Built as §4.16; the missing watermark is the exception, for voice answers only |
| F-M6-3b | **May candidates speak instead of type when they answer a notice or the last question after the test?** Yes or no. (Second part: F-M4-9.) | It would be a new recording outside the test, which rule 8 does not list | **Founder, 2026-12-23: no for the beta.** Candidates type; nothing is recorded after the test |
| F-M6-4 | **Must the person who confirmed an observation stay out of the final call and out of the "not advanced" that rests on it?** Yes or no. | Strictest reading of rule 4. In a firm with **one** reviewer a confirmed observation then waits: nobody can turn the person down on integrity, and nobody can advance them either, until a second reviewer is added. Trace cannot see if one person uses two accounts; admins get a list of suspicious pairs | **Yes** |
| F-M6-5 | **Leave the question text and the right answers out of the candidate's copy?** Yes or no. | Showing them would hand the question bank to the next candidates | **Yes,** leave them out |
| F-M6-6 | **Keep every hint about integrity out of the Excel file?** Yes or no. | A sheet with such a column would be used to reject in bulk, and it travels to clients | **Yes** |
| F-M6-7 | **Who tells people that they were not advanced on score: the employer or Trace?** | The plan does not say. Trace has the address; the employer owns the decision. (Somebody who is advanced can notice it, because the integrity part of their report opens) | **The employer** |
| F-M6-8 | **May PDFs be made by Cloudflare's browser service?** Yes or no. For real volumes it needs the paid Workers plan (USD 5 a month, also open as F-M4-10; free are ten minutes a day) and may run outside India for a few seconds; Cloudflare says it keeps nothing. | Personal data passes through it | **Yes.** Until the paid plan exists only a few PDFs a day are possible; the web page can be printed |
| F-M6-9 | **Product statistics (PostHog): now or after the beta?** They need an account and one more company that handles data. | Not needed to run the beta | **After the beta** |
| F-M6-10 | **After a long outage: repeat only the unfinished parts, or the whole test?** (Your accepted answer Q42: only the unfinished parts.) | Somebody could stop on purpose to get new questions for one part; reviewers see that | **Only the unfinished parts,** at most two extra attempts |
| F-M6-11 | **Close integrity to everybody until a person is shortlisted?** Yes or no. It replaces your default F-M4-2 (all workspace staff see the colour band before that). | Who sees "Strong concern" first can drop the person without a word, which rule 4 forbids | **Yes** |
| F-M6-12 | **May a recruiter advance somebody while a check is still open?** (a) No. (b) Only one by one with a reason, when there is no second reviewer or the message to the candidate did not arrive. (c) Always. | It only helps the candidate. With (a) such a person waits until a second reviewer clears them, and "other reason" is the recruiter's only button meanwhile. Once the check is finished the recruiter can always advance, also with a confirmed observation | **(a),** as in the plan |
| F-M6-13 | **May your staff read a finished check before the candidate does?** Yes or no. After a reviewer has checked a shortlisted person, assigned staff see the result. The candidate reads "No integrity signal has been used in a decision about you" until a message is sent, they are advanced, or a decision rests on it. | "Same report on both sides" would mean showing it at once. Then everybody could tell from their page that they were shortlisted or checked, before the employer has decided | **Founder, 2026-12-23: yes** |
| F-M6-14 | **May Trace take an employer's integrity decision back when its ground falls away?** Yes or no. (The evidence turns out wrong, or the message to the candidate bounced after all.) The person is put back on the shortlist, the recruiter and the candidate are told. | Otherwise a decision stands that rule 4 would no longer allow. It is the only stage Trace ever changes by itself, always in the person's favour | **Yes** |
| F-M6-15 | **May a recruiter choose "Not advance: other reason" while a check is open or after an observation was confirmed?** Yes or no. (The plan allows it, with a stated reason.) | It can hide the real reason. We ask for a code and a sentence, refuse words about integrity, tell a candidate who had a message that the observation was not used, and show owners and admins a list | **Yes,** as in the plan, with these safeguards |
| F-M6-16 | **Do the 72 hours start when the candidate's mail server has accepted our message?** Yes or no. It may still land in the spam folder. The other choice is to start only when the candidate opens it; then somebody who never looks can never be turned down. | Rule 4 needs a real chance to reply. A reminder goes out 24 hours before the end | **Yes** |

## 16. Open
- OPEN-M6-1: the exact Linear wording of the "Done when" lines was not available in this chat; §1.2 uses plan §5. The lead compares them in BUILD 1.
- OPEN-M6-2: a supervised re-attempt (M11) needs one more result of the case; `result` is a CHECK, so it is a small migration.
- OPEN-M6-3: public holidays do not count as non-business days in the due dates.

**Spec approved by autopilot reviewers** (2026-12-23, revision 6, `m6/spec`). First reviews of `cbd47ab1`: spec-reviewer **BLOCK** (3 Blocking, 11 High), security-reviewer **BLOCK** (5 Blocking, 11 High), database-reviewer **BLOCK** (6 Blocking, 10 High) → revision 2 `929752e8`. Confirming re-reviews by fresh reviewers: spec-reviewer **BLOCK** (2 Blocking, 5 High), database-reviewer **BLOCK** (2 Blocking, 4 High; partly the same findings) → revision 3 `28d2b8a6`. Targeted checks by fresh reviewers: security-reviewer **BLOCK** (1 High), database-reviewer **BLOCK** (the same High) → revision 4 `cced6d2d`. Final check by a fresh spec-reviewer of the whole text: **PASS WITH FINDINGS** (3 Medium, 3 Low, R4-1 to R4-6) → fixed in `5873d9c` and confirmed by the next pass. Pass over revision 5 (`f595e61f`: the last fixes, voice answers, withdrawn candidates) by a fresh security-reviewer: **PASS WITH FINDINGS** (8 Medium, 5 Low, R5-1 to R5-13) → `c15fe2b7`. Check DC-M6-10 of `243bfd94` by a fresh security-reviewer: **PASS WITH FINDINGS** (5 Medium, 5 Low, N1 to N10) → revision 6. Pass over revision 6 (`c7a2e684`) by a fresh security-reviewer: **PASS WITH FINDINGS** (2 Medium, 4 Low, P-1 to P-6) → fixed in the commit that records this line, not reviewed again. Open: DC-M6-1 to 9, OPEN-M6-1 to 3, everything marked **[M3b]**, **[M4]**, **[M5]**, **[M7]** and **[bridge]**.

**Approved by the founder on 2026-12-23 in the supervisor chat.** Answered one by one: F-M6-13 yes, F-M6-3a yes, F-M6-3b no for the beta (this also closes F-M4-9). All other rows and the 18 departures of §1.6 are built as recommended; the founder was told this and did not object. The approval rests on a plain-words summary with links.

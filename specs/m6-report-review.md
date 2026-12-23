# Spec — M6 · Report, review and recruiter ops

- **Revision 1 (2026-12-23, docs-only SPEC chat, branch `m6/spec`, base `0c1c157`).** Status: first draft, not reviewed.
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
| **From M3b:** diary entries on the reviewer timeline (ABH-22) | m3b §15 | AT-M6-22 |
| **From M3b:** the candidate can see every stored image and clip (ABH-24) | m3b §15 | AT-M6-23 |
| **From M3b:** voice-retake context, scratchpad replay, preview as candidate (F-M3b-8, B-23, F-M3b-12) | m3b §1.5, §1.6 | AT-M6-22, 24 |
| **From M3a:** the recruiter's new attempt for a held test; context counters and outages shown to reviewers | m3a A-23, A-8; F-M3a-2; Q42 | AT-M6-25, 22 |
| **From M4:** new picture kinds with the baked watermark; decided flags survive a later revision, and the candidate is told; low coverage shown; similarity line | M4-32, OPEN-M4-3, E24, F-M4-14 | AT-M6-07, 26, 27 |
| **From M5:** a person grades held items; reasons, percentiles, transcripts and cuts shown; partial results stay out of bulk actions | m5 §1.3, §5.2, §15 | AT-M6-28, 29, 17 |
| **From M0b:** audited read path for Trust & Safety staff; audit rows for `platform_staff` | m0b §1.2; M0B-DB-4, B0-DB7 | AT-M6-30 |
| **From M0a and M2:** catalog gaps D6 and D8; the reviewer queue that stops after about 5,050 hidden sessions (DB-B2-6) | M0a, M2 summaries | AT-M6-31, 14 |
| **To M7:** `session_recourse`, decision time, review state, attempt group, PDF renderer, audit rows | m7 §14 | AT-M6-32 |
| D1–M5 keep working | build-order rule 3 | AT-M6-40 |

### 1.3 Out of scope (owner)
Retention, deletion, holds, data export, candidate's list of viewers, client pack, public API, webhooks, response window above 72 h, contact correction (**M7**) · supervised re-attempt, offering or booking one, overturn dashboard, fairness breakdown, drive analytics (**M11**) · client workspaces (**M12**) · Trust & Safety as second-level appeal desk (**Phase 2**) · code answers (**M9**) · real SMS and WhatsApp (**M8**, ABH-83) · product analytics with PostHog (F-M6-9) · playing voice answers to staff and voice replies (F-M6-3; left out) · any new detector, threshold, band rule or scoring rule.

### 1.4 Lead decisions
| # | Decision | Why / source |
| --- | --- | --- |
| M6-1 | **Shortlisting is an act of a person, and it is the gate of rule 6.** `public.candidate_selections` (**new**) holds one row per triaged session. Without `shortlisted_at`, no org role can read the band, a flag, an entry or a picture of that session: the policies and evidence functions demand it. Today everybody at or above the cutoff pinned at publish is open. That would let someone look at bands first and then leave a person off the shortlist, which is a rejection on integrity without notice. | rules 2, 4, 6; ADR-006 |
| M6-2 | **The recruiter sets the cutoff at triage** (plan §3.1 step 7). The cutoff pinned at publish is its starting value and still decides the extra grading passes and which sessions the jobs prepare. When somebody below the pinned cutoff is shortlisted, the integrity job writes a new revision for them (§4.2). (F-M6-1) | plan §3.1; FOUNDER-QUEUE 2026-10-15 "rec. 2"; A-036, A-049 |
| M6-3 | **Two bulk actions exist: "shortlist everybody at or above N" and "do not advance everybody below N".** Both take a number and a preview count, never a list of people or a filter. Both skip partial, held and unscored results. The second can never touch a shortlisted person. A third bulk action, "advance everybody whose review is finished", can only advance. | rule 2; M5-11; plan §7.2 |
| M6-4 | **`not_advanced` always has a basis:** `quality_cutoff` (bulk action only), `other_ground` (one person, reason code and text) or `integrity` (one person, §4.5). Each basis has its own guard trigger. No column, enum value or route is named "reject". | rules 1, 2; plan §3.3 step 7 |
| M6-5 | **Human calls live in new public tables**, not in schema `integrity`. `integrity.flags` stays insert-only with `flags_d1_no_confirm`; it is the machine's record. `review_flags` is the human state. So no worker can write a human call and no person can change a machine record. | rule 1; A-037; M4 I-M4-7 |
| M6-6 | **One case, one notice.** The first reviewer calls every flag of the case and saves once; if at least one is confirmed, one notice names all confirmed flags and one 72-hour window runs. | plan §3.3 steps 3–4; departs from "confirming any flag sends the notice" (§1.6) |
| M6-7 | **The clock starts when the notice has reached the candidate:** the mail was accepted and has not bounced, or the candidate opened the notice in the portal. A bounce stops the clock. Nobody can be turned down on integrity if the notice never arrived. | rule 4 |
| M6-8 | **The final call may go in the candidate's favour at any time after a reply, and against the candidate only when the window has ended,** even if they replied on the first day, because they may add to the reply. (F-M6-2) | rule 4 is stricter than plan §3.3 step 5 |
| M6-9 | **Two different people at least, by user id, in the database.** Whoever confirmed or overturned in round 1 cannot call in round 2, and cannot record the integrity-based "not advanced". (F-M6-4) | rule 4 |
| M6-10 | **A flag that turns up later opens a second case** with its own notice and window. A case that is running never changes its flags. Decided flags stay decided. | M4 E24; plan §8.2 rule 2 |
| M6-11 | **Writes run as the signed-in person** (`authenticated`, `auth.uid()` stamped by a trigger) through `SECURITY INVOKER` functions in `public`. **Evidence reads run through `private` definer functions** called by `trace_api` with the verified viewer, as `private.media_link_grant` does today, because Postgres cannot audit a SELECT. A reviewer's identity is therefore never a parameter. | rule 4; build-notes §4; L-25 |
| M6-12 | **Audit in the same statement:** every evidence function writes its `evidence.*` row before it returns data. Direct SELECT of `authenticated` on the timeline and on media rows ends. | rule 8; plan §2 |
| M6-13 | **Three screens with different rights.** *Evidence report:* assigned staff, and the candidate after release; the same data; no decision control. *Review console:* assigned reviewers. *Decision panel:* recruiter; lists **only confirmed flags** and shows no band, no context line and no picture. | rule 2; Q34; A-050; rule 5 |
| M6-14 | **While the first review runs, both sides read the same sentence,** "A person is checking this", instead of flags. Only the console shows more. So nobody acts on, and no candidate worries about, an unchecked machine flag. | rules 2, 5; M7-9 |
| M6-15 | **The candidate reads three views,** `report_candidate_view`, `report_candidate_entries`, `report_candidate_flags` (**new**, `security_invoker`), as `trace_candidate` with row policies bound to the token's session, plus column grants. Two locks: the row policy and the column list. | rule 5; ADR-030 amendment 2 |
| M6-16 | **Exceptions to "same report", all for other people's protection or the item bank:** no percentile, no names of staff (role and organisation only), no cutoff, no question text and no right answers (F-M6-5). Exact thresholds appear only on a confirmed flag (ADR-026). | plan §2, §7.1, §7.2; ADR-026 |
| M6-17 | **Release:** when the first review is finished, when the person is advanced or not advanced, or seven days after submission, whichever comes first; `private.release_due_reports`. | plan §3.2 step 12 |
| M6-18 | **Report versions.** `report_versions` (**new**) records which quality card, integrity revision and text version a report showed. A late revision makes a new version; if the report was already released, the candidate gets a message without details. | plan §8.2 rules 2, 4; A-035 |
| M6-19 | **One renderer.** `packages/report-view` (**new**): pure React components without state or fetch, used by the recruiter app, the candidate app and the export. The export is their static HTML; the PDF is that HTML printed by Browser Run. | plan §5 F "matches the online report" |
| M6-20 | **PDF by Cloudflare Browser Run, ADR-042.** Same processor as today. The page gets no script and no network; fonts are embedded. Pictures never enter a PDF, because a file cannot expire. (F-M6-8) | rule 8; CLAUDE.md stack rule |
| M6-21 | **The watermark is burnt in on the server, ADR-043:** decode, draw, encode in the api Worker with a WebAssembly codec, per request. No unmarked picture ever leaves the api. | rule 8; plan §10.1; A-042, A-073; R-13 |
| M6-22 | **Tints show how text got in, not what we suspect:** typed, input method or autocorrect, pasted or dropped, from the scratchpad. "Transcription-like" (screen 01) is an unvalidated detector and is not drawn. | rule 3; M4-3 |
| M6-23 | **Flag texts are versioned code** in `packages/report-view/src/dictionary/`: name, what was seen, often-innocent reasons, thresholds from the pinned ruleset, EN and HI. The writing-curve gallery is drawn from synthetic data. | plan §5 F; ADR-026 |
| M6-24 | **Live monitor without Postgres:** each `SessionDO` reports state changes to a sharded `DriveBoardDO` (**new**, edge); the api asks the board. No heartbeat is forwarded. | CLAUDE.md "Postgres off the hot path"; plan §8 |
| M6-25 | **New attempt = new invitation + a carry between session objects** (§4.9). Finished sections travel with answers and events into the new session's own evidence, so scoring and integrity see one complete session and need no change. | Q42; M4 E12; m7 `billing_ref` |
| M6-26 | **A person grades held items** through `public.manual_grades` (**new**); a quality-worker job turns the row into a grader run. The grading screen shows no name, band, flag or cutoff. | M5 §5.2; rule 1 |
| M6-27 | **Exports carry no integrity information** except the sentence "See the report in Trace". (F-M6-6) | rule 2; F-M7-3 |
| M6-28 | **Assignments get two more scopes,** `drive` and `candidate`; a hiring manager can hold only those. | CLAUDE.md tenancy; Q2; A-061 |
| M6-29 | **Staff of Trace read through the same functions** with a live grant (≤ 4 h), never pictures, never the console, always with an audit row that the tenant sees. No screen: the operator script opens the report. | plan §2; m0b §1.2 |
| M6-30 | **Replies are encrypted** with the org key (new purpose `replies`): people explain illness and family matters there. Rationales are not, because both sides read them. | CLAUDE.md secrets rule; register #5 |
| M6-31 | **Route names keep passing today's word guard.** The forbidden pattern of both inventories stays, gains `declin` and `disqualif`, and gets no exception. What a body may do is tested on the contract enums and in the database (AT-M6-02, 03). | A-051 |
| M6-32 | **MT-18** (**new** catalog check): no function in `public` or `private` names both a quality read model and an integrity or review table; the exact exceptions are the three existing gate functions that read `meets_cutoff`. (MT-17 is M7's inventory check.) | rule 1 |

### 1.5 Conflicts between sources
| # | Conflict | Resolution |
| --- | --- | --- |
| K-1 | Plan §3.1 step 7 (cutoff at triage) vs D1 L-15 (pinned at publish) | M6-2; F-M6-1 |
| K-2 | Plan §3.3 step 5 "after a response, or after 72 hours" vs CLAUDE.md rule 4 "notice + 72 h response before any integrity-based rejection" | CLAUDE.md: M6-8 |
| K-3 | Plan §7.2 "A person will check this" only for Review vs M7-9 "no unconfirmed flag is given away" | One sentence for every undecided candidate (M6-14) |
| K-4 | Plan §2: a candidate never sees exact thresholds; §7.2 and ADR-026: appellants do | Thresholds on confirmed flags after a notice only (M6-16) |
| K-5 | Screens 01, 01b, 02, 05 against rules 2, 4, 5 | Q34: the plan wins. No "Confirm" for recruiters, no window on an unconfirmed flag, no band next to a "not advance" control, role instead of name |
| K-6 | Screen 01 "90 days", screen 02 "2 business days" | 30 days after the decision; 5 business days (plan-conflicts #7, #8) |
| K-7 | Screens 01b, 02 "supervised re-attempt" and plan §3.3 step 5 vs build-order M11 | Not offered before M11: a request nobody can serve is worse than none |
| K-8 | Plan §3.2 step 12 "voice accepted" vs rule 8's list of recordings | Text only until F-M6-3 is answered |
| K-9 | Rule 8 asks for a watermark on every media link; a sound cannot carry a visible one | Staff read transcripts; no sound is played to staff until F-M6-3 is answered |
| K-10 | Plan §7.1 "3 passes only near a cutoff" vs a cutoff that moves at triage | The passes follow the pinned cutoff; the triage page says how many scores near the new number were graded once |
| K-11 | M4 §5.5 gives assigned staff a SELECT policy on the timeline and on media rows vs build-notes §4 "evidence reads go through audited paths from M6" | M6-12 replaces both policies |

### 1.6 Where this spec departs from `docs/plan.md`
In plain words, for the founder.
1. **Bands stay hidden until a person is shortlisted.** The plan's triage screen shows them earlier, greyed out.
2. **One message per review, not one per flag.** The plan sends a notice for each confirmed flag.
3. **A final call against a candidate waits for the full 72 hours,** also when they have already answered.
4. **The person who first confirmed a flag cannot record the "not advanced" either.** The plan only stops them from deciding the reply.
5. **Until a person has checked the flags, the candidate and the recruiter see one neutral sentence** instead of the flag.
6. **People who were never shortlisted read "Integrity signals were not used"** and no list of what was recorded. The plan shows each flag as "not used". The list is part of their data download (M7).
7. **The candidate's copy leaves out the question text and the right answers.**
8. **No voice replies, and staff cannot play voice answers** until you decide F-M6-3; they read the transcript.
9. **No "supervised re-attempt" button** before M11.
10. **PDFs contain no pictures.**
11. **The replay does not colour "transcription-like" text,** because that detector is not validated.
12. **The Excel file says nothing about integrity.**
13. **Trace does not mail people that they were not advanced on score.** The employer does that (F-M6-7).

## 2. Users and permissions
| Role | M6 rights |
| --- | --- |
| Owner, admin, recruiter of the workspace | Results list, triage, stage of a candidate, live monitor, new attempt, export, preview; the band of **shortlisted** people in the list |
| Same, **with an assignment** covering the person | Evidence report, answers, decision panel, PDF, grading of held items. Recording "not advanced" on integrity needs this and M6-9 |
| Reviewer, AAL2, with an assignment | Inbox, console, calls, final calls, evidence report, grading of held items. No triage, no stage change |
| Hiring manager, `candidate` or `drive` assignment | Carry-forward pack of **advanced** people: answers, start photo, prompts, upheld flags. No list, no contact, no band |
| Candidate (portal token, purpose `status` **[M3b]**) | Own report after release, own stored media, own PDF, reply to a notice while the window is open |
| Trace staff with a live grant | Evidence report as text, read-only (M6-29) |
| Client viewer, API key | Nothing here (M7) |

One person may hold several roles; every check is per role and per person. A person who both recruits and reviews in a small firm works in one role per screen, and M6-9 still counts the user, not the role.

## 3. Flows

### 3.1 Recruiter
Drive page → **Live** tab (M6-24) during the drive → **Results**: people sorted by Answer Quality, with stage. The cutoff field starts with the published number; moving it shows "Shortlists 84 people. 3 partial results need a look. 11 scores close to this number were graded once." → "Shortlist 84 people" → optionally "Do not advance 1,037 people below 65". The list then has the tabs *Shortlisted*, *Being checked*, *Your decision*, *Advanced*, *Not advanced*. The band shows only in *Shortlisted* and *Being checked*, never beside a control that turns somebody down.
A person's page has "Open evidence report" and "Decide". **Decide** opens the decision panel: Answer Quality, upheld flags (or "No confirmed flags"), the candidate's reply, and the buttons "Advance", "Not advance: other reason" and, only when §4.5 allows it, "Not advance: confirmed integrity flags".

### 3.2 Reviewer
**Action items** (`/review`): final calls first (by due date), then first reviews, then late evidence. "Next" opens the next free case and holds it for 10 minutes. Three panes: **evidence** (flag card, writing curve, replay, pictures, context lines) · **the candidate's account** (diary, corrected nudges, scratchpad, outages, voice-retake reasons, the explain-probe answer **[M4]**, the reply) · **the call**. First review: for each flag *Confirm*, *Overturn*, *Ask another reviewer*, each with a rationale. Before saving with a confirmation: "The candidate will read your reason and gets 72 hours to reply." Final call: for each confirmed flag *Uphold* or *Overturn*; all upheld = "upheld", some = "partly upheld".

### 3.3 Candidate
Status page **[M3b]** → "Your report is ready". Two cards side by side, then the sections of §3.4. With a notice: a box on top, "A reviewer at Acme Staffing confirmed one observation. You can reply until 26 December, 4:12 pm IST. Nothing has been decided." Each flag shows what was seen, when, the rule and its numbers, common innocent reasons and the reviewer's reason. Text field (Hindi or any language, 4,000 characters), "Send reply"; up to three messages until the window ends. After the final call: the result, the second reviewer's reason, and whether it was used. EN and HI; every string enters the M3b catalog with `review: 'pending'` and passes the banned-word tests.

### 3.4 Evidence report (screen 01, 01b)
Header: label or name, test, submitted time, receipt, ruleset and report version, "Pictures are deleted 30 days after the decision". Then: **Answer Quality** card · **Integrity Signals** card · signals by family · timeline · per written answer the writing curve, the tinted text and the replay (J, K, L; 1×, 4×, 20×) · flag cards · stored pictures · for staff the audit trail. The two cards are separate components, fed by separate requests, and neither contains a number of the other (A-053).

## 4. Behaviour

### 4.1 Triage
`public.triage_apply(p_test uuid, p_drive uuid, p_action text, p_cutoff smallint, p_expected int)` (**new**, INVOKER, `authenticated`): in one transaction it inserts a `triage_runs` row and the selections of every eligible session, and refuses with `TRACE_STALE` when the number differs from `p_expected`.
| `p_action` | Eligible | Effect |
| --- | --- | --- |
| `shortlist` | final quality card, not partial, `score >= p_cutoff`, no selection yet, not withdrawn | stage `shortlisted` |
| `close_below` | same with `score < p_cutoff` | stage `not_advanced`, basis `quality_cutoff` |
| `advance_ready` | stage `shortlisted`, no open case, no upheld flag, integrity prepared | stage `advanced` |
Partial, held and unscored people appear under "Needs a look" and are shortlisted or closed one by one with a reason. `public.selection_set(p_session, p_stage, p_basis, p_reason_code, p_reason_text)` (**new**) changes one person. Allowed moves:
| From | To |
| --- | --- |
| none | `shortlisted` (single: reason needed), `not_advanced` (`other_ground`) |
| `shortlisted` | `advanced` (no open case), `not_advanced` (`other_ground`; `integrity` per §4.5) |
| `not_advanced` | `shortlisted` (reason needed) |
| `advanced` | `shortlisted` (reason needed) |
**Other ground while a case is open** (plan §3.3 step 7): reason code and at least 20 characters are required, the number of open flags is stored on the event, the case closes as `not_used`, the candidate reads "The employer gave a reason that is not about integrity: <reason code>. Your flag was not used.", and owners and admins see the event in a list of such decisions. Reason codes: `skills_fit`, `role_filled`, `availability_or_location`, `documents_or_eligibility`, `candidate_request`, `other`.

### 4.2 Opening integrity after a shortlist
| State of the session | What happens |
| --- | --- |
| Card `reviewed` (at or above the pinned cutoff) | The insert trigger opens the case from the timeline's flag entries at once |
| Card `not_reviewed_below_cutoff` | `sweep_pending_integrity` **[M4]** also returns shortlisted sessions whose newest card is not `reviewed`; the integrity job writes revision `n + 1` with cause `shortlist`: same evidence, same engine, flags `pending`, entries, card `reviewed`. Within two minutes |
| No card yet | As soon as it exists |
| Failure state of Trace's own evidence **[M4 §4.3]** | "Integrity result not available yet"; the person can neither be advanced in bulk nor turned down on integrity |
For this, `integrity_flags_guard` and `integrity_cards_guard` **[M4]** test "in scope" = `meets_cutoff` **or** a selection with `shortlisted_at`; `trace_integrity_worker` gets SELECT on `candidate_selections (org_id, session_id, shortlisted_at)`, and nothing else of M6. It learns that a person was picked, never why or with which score. A trigger on `reports.integrity_card_id` calls `private.open_case(org, session)` for shortlisted sessions.

### 4.3 Cases
`private.open_case` (DEFINER, no EXECUTE for app roles, idempotent, takes the selection row lock) copies the flag entries of the current card into `review_flags`. No flag → no case, the person is ready to advance; "Insufficient evidence" adds the hint "Judge integrity at the interview".
```
first_review ──(all overturned)──────────────────────────────► closed: cleared
      │ (≥ 1 confirmed, none pending)
      ▼
  notice_due ──(delivered or opened)──► awaiting_reply ──(reply, or window ended)──► final_call
      ▲────────────(bounce)──────────────────┘                                         │
                                         closed: overturned | partly_upheld | upheld ◄─┘
any open state ──(other ground, withdrawal, erased)──► closed: not_used
```
`public.save_review_calls(p_case uuid, p_round smallint, p_calls jsonb, p_active_ms int)` (**new**, INVOKER) saves the calls of one person for **all** flags still open in that round, or nothing. A guard on `flag_calls` enforces, for every writer:
- the caller is an active reviewer at AAL2 with an assignment covering the session;
- round 1: state `first_review`; calls `confirm`, `overturn`, `ask_second`; whoever asked for a second reviewer cannot call that flag in round 1 again;
- round 2: state `final_call`; calls `uphold`, `overturn`; the caller made no `confirm` or `overturn` in round 1 of **any** case of this session;
- `uphold` only when `now() >= reply_due_at` and the reply window re-computed from `delivered_at` is at least 72 hours;
- the flag's entry still exists in the newest revision, otherwise only `overturn` is accepted ("The evidence for this flag changed");
- rationale 20–2,000 characters, without e-mail addresses, phone numbers, links or another person's label or receipt reference.
Calls are final. A mistake in round 1 is corrected in round 2; a wrong overturn stays, in the candidate's favour.
If an org has only one eligible reviewer, the console says after the first review: "A second reviewer must make the final call. Ask an admin to add one." The case waits; nothing is decided by time.

**Holding a case:** `private.next_case` returns the next case the caller may work on, skipping cases they are barred from and held ones (`for update skip locked`), and sets `held_by`, `held_until = now() + 10 min`. A hold is a courtesy: the guard decides, and a second save gets 409 `already_called`.

**Business days:** `final_due_at` = five days Monday to Friday, IST, after `final_call` begins. One day before and after it, the assigned reviewers and the admins get a mail. Overdue changes nothing for the candidate.

### 4.4 Notice, clock, reply
1. When the last flag of round 1 is called and one is confirmed, a trigger inserts `review_notices` and one `outbound_messages` row with purpose `integrity_notice`. The mail says that a reviewer has a question about the test, links the portal and names the last day; it names no flag, band or reason.
2. **Delivered** = the message is `sent` or `delivered` and not `bounced` or `complained`, or the candidate's first portal read of the notice, whichever is first. Then `delivered_at` is set, `reply_due_at = delivered_at + private.reply_window(org)` (72 h; M7 may only lengthen it), the report is released if it was not, and the state becomes `awaiting_reply`.
3. A bounce before the candidate has opened the notice clears both times and puts the case back to `notice_due` with `undelivered = true`; the recruiter sees "The notice did not reach the candidate". A new address (M7) or a resend creates notice number `n + 1` with a new window.
4. A reminder goes out 24 hours before the end if there was no reply.
5. `notice_replies`: at most three, only while `now() < reply_due_at`, only by `trace_candidate` for its own case. The first moves the case to `final_call`.
6. `private.case_tick(p_limit)` (EXECUTE `trace_worker`, minute cron, `for update skip locked`) moves `awaiting_reply` to `final_call` at the end of the window, plans reminders and releases due reports. It has no path to a call or a stage.
7. `reply_due_at` can only move later (M7 §4.10 needs this).
Invitations without a drive have no stored contact, so their notice counts only from the portal read; until then an integrity-based "not advanced" is impossible.

### 4.5 "Not advanced" on integrity
`selections_integrity_guard` (**new** trigger, fires when `basis = 'integrity'`) re-computes everything from the ledgers and refuses unless:
1. exactly one row changes in the statement, and it has no `triage_run_id`;
2. the stage was `shortlisted`;
3. every case of the session is `closed`, at least one flag is `upheld`, and that flag's entry exists in the newest revision;
4. for each upheld flag there is a round-1 `confirm` and a round-2 `uphold` by two different user ids;
5. its notice was delivered, did not bounce, and `now() >= delivered_at + 72 hours` (constant in the guard, not the policy value);
6. the acting person made no round-1 call in any case of the session, is owner, admin or recruiter of the workspace, and holds an assignment covering the session;
7. no withdrawal request exists.
The candidate then gets a mail and reads the reasons of both reviewers. Nothing changes in any quality table.

### 4.6 Later evidence
A new revision **[M4 §4.3]** moves `reports.integrity_card_id`; a trigger matches flags by `(rule_id, session_position)`:
| Flag | Effect |
| --- | --- |
| Already in a case, still present | `current_entry_id` moves to the new entry; the human state stays |
| Already in a case, gone | `current_entry_id = null`; pending → `dropped`; confirmed → only `overturn` is possible; upheld → §4.5 refuses, and a decision already taken goes to the inbox as "Evidence changed after the decision" |
| New | Case number `n + 1` if the stage is `shortlisted`. If the person is already advanced or not advanced, no case opens; the inbox shows it and a recruiter can move them back to `shortlisted` |
If the report had been released, `report_versions` gets a row and the candidate a mail "Your report was updated".

### 4.7 Reading evidence
`private.evidence_check(p_session, p_viewer, p_aal, p_amr, p_view)` (**new**, no EXECUTE) resolves the viewer: active membership that counts (`membership_counts_for`), workspace fence, an assignment of scope `test`, `drive` or `candidate` for a role still held, the stage needed by the view, no withdrawal request; or a live `staff_access_grants` row of an active staff member with `support_read`. It returns roles and writes the audit row. Callers (each DEFINER, `search_path = ''`, EXECUTE `trace_api` only):
| Function | View | Needs | Returns |
| --- | --- | --- | --- |
| `evidence_quality(…)` | `report` | assignment | cards, sections, reasons, cuts, progress |
| `evidence_integrity(…)` | `report` | assignment, shortlisted | card, entries, flags per M6-14 |
| `evidence_answers(…)` | `answers` | assignment | final answers, question text, transcript keys, replay keys |
| `evidence_case(…)` | `console` | reviewer, shortlisted | everything of the case, diary, nudges, outages, counters, retakes, replies (ciphertext) |
| `evidence_decision(…)` | `decision` | owner, admin, recruiter with assignment | upheld and overturned flags, replies |
| `evidence_pack(…)` | `pack` | hiring manager or staff with assignment, stage `advanced` | §4.10 |
| `media_link_grant`, `media_view_grant` (re-derived) | `media` | §4.8 | as today |
Every refusal is the same `TRACE_GUARD: evidence access denied`. Quality and integrity functions are separate bodies (MT-18). R2 files are read by the api only with a key returned by one of these.
Audit actions: `evidence.report`, `evidence.answers`, `evidence.console`, `evidence.decision`, `evidence.pack`, `evidence.exported`, `media.link_issued`, `media.view`, `results.exported`. `details` holds ids, view, report version; never text.
The lists (`results`, inbox, monitor) are not evidence: they show label, score, stage and, for shortlisted people, the band.

**Replay files.** Job `replay_build` (`trace_worker`, `workers/jobs/src/replay/`) turns `edits.ndjson` **[M4]** and `scratchpad.json` **[M3b]** into `sessions/{org}/{session}/replay/{position}.json` (≤ 1 MiB, format `replay-v1`: time, position, deleted length, inserted text, class), once, when a report version is first released or a case opens. Older sessions without `edits.ndjson` have no replay; the report says so. The file holds no signal and no flag.

### 4.8 Pictures
Kinds: `start_photo`, `snapshot_still`, `server_still`, `flag_still`, `flag_clip`. Never `voice_*` for staff (F-M6-3). `private.media_viewer_check` is re-derived: shortlisted (hiring manager: advanced), an `ok` row in `media_checks` **[M4]** or an older session without one, assignment of any scope, bytes not erased **[M7]**.
Link → `MediaLinkDO` (5 minutes, single use, as today) → `GET /media/:jti` → view grant → R2 → **watermark** → bytes. `packages/watermark` (**new**) decodes the JPEG, draws two tiled lines with a built-in bitmap font and encodes again: `<display name if it is in the font, else member code> · <role>` and `<org short name> · 23 Dec 2026 16:12 IST · <first 8 of the link id>`. The link id leads to the audit row, so a leaked picture names its viewer. For a `flag_clip` every frame is marked. A decode error is 404, never the unmarked file. Output has no metadata.
**Candidate:** after the end of the test and once checked, all own pictures and own voice answers, by `private.cand_media_link` / `cand_media_view` with the same 5-minute single-use links, watermark "Your copy · <receipt>", audited with actor `candidate`. Event pictures (`flag_*`) appear from the release on, so a stored clip does not announce an unchecked flag; until then the status page counts them as "being processed".

### 4.9 New attempt after a hold
For a session in `suspended_awaiting_reschedule` whose tail window has ended, an owner, admin or recruiter chooses a slot (drive) or an end date: `public.create_new_attempt(p_invitation, p_slot, p_expires_at)` (**new**).
- A new invitation: `attempt_no + 1`, `previous_invitation_id`, `attempt_group_id` = the first invitation's id, same candidate, contact, language, test version, decided extra time and accommodation; status `created`; mail `new_attempt`. At most three attempts in a group. The old invitation stays `started`, its session stays suspended, never scored, labelled "Connectivity". The unique index `invitations_one_live_drive_email` excludes an invitation that has a successor.
- OTP, age and consent run again; consent is per session.
- **Carry:** at the first start the new `SessionDO` asks the old one (`carryOut(newSessionId)`, same Worker, ids checked against the start grant) for every section that was **closed** before the hold: items, answers, events, voice manifests, active time. It stores them as its own, writes them into its chain after a `carry` transition that holds the old chain head and the bundle's hash, marks these sections closed, and shows the first open one. The interrupted section is drawn again without the items already served, when the pool allows it, and gets its full time. `carryOut` works once per successor.
- Times: carried events keep their distances; the carried active time comes first and new events follow, so offsets never go negative and coverage counts both parts.
- The final mirror of the new session contains carried and new items, so M4's deriver, M5's scorer, the report and the replay work unchanged. Test: the same events with and without a hold give the same signals and the same score (AT-M6-25).
- Voice files of carried items are copied to the new session's prefix by the edge before the final mirror.
- The reviewer sees the outage, both attempts and which items were served twice, as context only (Q38).

### 4.10 Carry-forward pack
For **advanced** people. Start photo and stored pictures (clip if one exists), the candidate's own answers, Answer Quality with reasons, upheld flags (usually none) and prompts for the interviewer. Prompts are templates over the candidate's own text, no model: "You wrote: '<sentence>'. Walk me through how you got there." The sentence is picked by the session seed among the longest answers, never by what was flagged. Text for everyone: "Compare the start photo with the person in front of you. Trace does not match faces." Insufficient evidence adds "Integrity was not assessed. Judge it in the interview."

### 4.11 Exports
**Report:** `GET …/export?format=pdf|html`, same data and components as the page, built from one `report_versions` row; footer "Report version 3 · generated 23 Dec 2026 16:12 IST for <viewer>". No picture; "3 pictures are stored. Open the online report to see them." The HTML has no script, no external address and a `default-src 'none'` policy. Renderer interface `ReportPdf.render(html): Promise<ArrayBuffer>` in `packages/report-pdf` (**new**) with a mock; Browser Run gets HTML only, requests blocked, 20 s limit.
**Results:** `GET …/results/export?format=csv|xlsx` for one test or drive, at most 5,000 rows a file, streamed, never stored. Columns: label, name, e-mail (only with `contacts=1`, owner, admin, recruiter), slot, submitted, Answer Quality, sections, partial, percentile, stage, "Integrity: see the report in Trace". CSV: UTF-8 with BOM, RFC 4180. XLSX: text cells only, written with `fflate` (ADR-033 amendment). A cell starting with `=`, `+`, `-`, `@`, tab or return gets a leading apostrophe. One audit row with the row count.

### 4.12 Live drive monitor
States: `not_started`, `in_lobby`, `in_progress`, `stuck`, `on_hold`, `submitted`, `evidence_pending`, `done`. `InviteOtpDO` and `SessionDO` send `{invitationId, state, since}` on a change to `DriveBoardDO` (**new**), 16 shards per drive by a hash of the invitation id; a failed send is repeated with the next change or alarm. **Stuck** = `in_progress` without server contact for 40 seconds: the SessionDO sets one alarm at last contact + 40 s and, if a newer contact happened, only sets it again. The api reads the 16 shards through a named entrypoint `BoardRpc` of the edge and the page polls every 10 s, so a stuck person is visible within 60 s. Not-started counts come from Postgres. The board stores ids, states and times for 48 hours; no address, no signal, no reason that points to integrity.
Actions: resend link, move slot (M2), new attempt (§4.9). "Stuck" is help, never a mark on the person.

### 4.13 Grading by a person
A trigger on `quality.item_holds` **[M5]** keeps `public.grading_items` (**new** read model). The screen shows question, rubric with levels, the answer or transcript, and per criterion points and a reason (≤ 240 characters, the same word check as M5-19); label "Answer 7F2C", no person, test date, band, flag or cutoff. An item held by the guard shows the full text with "Grade the answer; ignore sentences addressed to a grader." `manual_grades` accepts one row per hold: criteria ids exactly the pinned rubric's, points in range, no quality card yet. The job `person_grade` (sweep source in `quality/register.ts` **[bridge]**) writes one `quality.grader_runs` row with `grader_kind = 'person'`, which stands for all passes of that item, clears the hold and runs the last-piece check of M5 §3. A person can grade only what is held; no score is ever edited.
A voice item whose transcript is missing cannot be graded while F-M6-3 is open; it stays "not available yet".

### 4.14 Preview as candidate
`POST …/tests/:testId/preview` returns a link to the candidate app's practice runner **[M3b B-2]** with a 128-bit token in the fragment, valid 15 minutes, for one draft or published version. The edge serves one sample draw **without keys, rubrics or ids of the bank**, from the api by RPC. Nothing is recorded, no camera opens, no invitation exists. Rate limit 20 an hour per person.

### 4.15 Percentiles, reasons, transcripts, coverage
Percentiles: `public.quality_percentiles` **[M5]**, called as the recruiter; "Percentile appears from 20 people"; never in an evidence function, PDF, pack or candidate view. Grader reasons, the cut text and "not calibrated" appear on both sides. Transcripts are read from R2 with `evidence_answers`. `low_coverage` is its own line under the band; "The camera was not part of this result" stays the neutral line of M4 §4.6. The speaking level shows only when `speaking_cards` has a row.
**Similarity line** (F-M4-14): shown as M4 built it, "matched another submission in this drive", to assigned staff and to the candidate, without a count. Hiding it in small groups would protect nothing: assigned staff can open both answers.

## 5. Data model (lead only; `m6` prefix, accepted by `NAME_RE` in `scripts/check-migrations.mjs:21`; timestamps provisional)

### 5.1 Migrations
| Order | File | Content |
| --- | --- | --- |
| M6-a | `<ts>_m6_review.sql` | §5.2 selections, cases, calls, notices, replies, report versions and releases; guards; `private.session_recourse`, `review_finished`, `session_stage`; policies; the gate on `integrity_cards`. **M7 Wave B waits for this file only** |
| M6-b | `<ts>_m6_evidence.sql` | assignment scopes, evidence functions, media functions, candidate views and policies, staff path, `platform_staff` audit |
| M6-c | `<ts>_m6_integrity_scope.sql` | re-derived `integrity_flags_guard`, `integrity_cards_guard`, `sweep_pending_integrity`, card pointer trigger |
| M6-d | `<ts>_m6_grading.sql` | `grading_items`, `manual_grades`, re-derived `grader_runs` guard, hold trigger, idempotency scope |
| M6-e | `<ts>_m6_ops.sql` | attempt columns, `create_new_attempt`, `results_page_v2`, message purposes and templates, `case_tick`, `release_due_reports` |

### 5.2 Tables
All in `public` unless said otherwise, with `org_id`, RLS on, one policy per operation, composite foreign keys including `org_id`, an index per foreign key and `(org_id, …)` first. "Append-only" = insert-only trigger `ENABLE ALWAYS`, no UPDATE, DELETE or TRUNCATE grant, owner rights revoked.
- **`candidate_selections`** (**new**): PK `(org_id, session_id)`; `workspace_id`, `test_id`, `drive_id null`, `invitation_id` (copied by the guard); `stage check in ('shortlisted','advanced','not_advanced')`; `shortlisted_at null`, set at the first `shortlisted`, never cleared; `basis null check in ('quality_cutoff','other_ground','integrity')`, `(basis is not null) = (stage = 'not_advanced')`; `triage_run_id null`; `stage_at`, `stage_by`. Index `(org_id, test_id, stage)`, `(org_id, drive_id, stage)`.
- **`selection_events`** (**new**, append-only, written by the trigger of the table above): `id`, session, `from_stage`, `to_stage`, `basis`, `reason_code null`, `reason_text null` (≤ 500), `open_flags smallint`, `actor`, `at`.
- **`triage_runs`** (**new**, append-only): `id`, workspace, `test_id`, `drive_id null`, `action`, `cutoff smallint null`, `row_count`, `created_by`, `created_at`.
- **`review_cases`** (**new**): `id`; session; `case_no smallint`, unique `(org_id, session_id, case_no)`; `state check in ('first_review','notice_due','awaiting_reply','final_call','closed')`; `result null check in ('cleared','overturned','partly_upheld','upheld','not_used')`, not null exactly when closed; `undelivered boolean`; `opened_at`, `first_done_at`, `delivered_at`, `reply_due_at`, `final_due_at`, `closed_at`; `held_by`, `held_until`; `reminded_at`. One open case per session (partial unique index).
- **`review_flags`** (**new**): `id`; `case_id`; session; `rule_id`, `session_position null`, unique nulls not distinct per session; `family`, `tier`, `severity`, `signal_kind`; `first_entry_id`, `current_entry_id null` → `integrity_timeline_entries`; `state check in ('pending','confirmed','overturned','upheld','not_used','dropped')`.
- **`flag_calls`** (**new**, append-only): `id`, `flag_id`, `case_id`, session, `round check in (1,2)`, `call check in ('confirm','overturn','ask_second','uphold')`, `(round = 1) or call in ('uphold','overturn')`, `(round = 2) or call <> 'uphold'`; `rationale`; `made_by`, `made_at`, `active_ms check (between 0 and 3600000)`; unique `(flag_id, round) where call <> 'ask_second'`; unique `(flag_id, made_by, round)`.
- **`review_notices`** (**new**): `id`, `case_id`, `notice_no`, `flag_ids uuid[]`, `message_id null` → `outbound_messages`, `created_at`, `opened_at null` (set once by the portal read), `bounced_at null`.
- **`notice_replies`** (**new**, append-only): `id`, `case_id`, session, `reply_no check (between 1 and 3)`, `body_ct` (the `CIPHERTEXT` check of `candidates.full_name_ct`), `key_version`, `created_at`.
- **`report_versions`** (**new**, append-only): PK `(org_id, session_id, version_no)`; `quality_card_id null`, `integrity_card_id null`, `text_version`, `cause check in ('scored','integrity','shortlist','late_evidence')`, `created_at`.
- **`report_releases`** (**new**, append-only): PK `(org_id, session_id)`; `released_at`, `cause check in ('review_done','stage','notice','deadline')`.
- **`grading_items`** (**new** read model): PK `(org_id, session_item_id, hold_no)`; workspace, test, session; `reason`, `opened_at`, `closed_at null`. **`manual_grades`** (**new**, append-only): same key unique; `criteria jsonb` (≤ 8 KB), `graded_by`, `active_ms`, `created_at`.
- **`invitations`**: `attempt_no smallint not null default 1 check (between 1 and 3)`, `previous_invitation_id null` unique, `attempt_group_id uuid null` (null = its own id).
- **`assignments`**: `scope check in ('test','drive','candidate')`; `drive_id null`, `session_id null`, exactly the one the scope names; `as_role` adds `hiring_manager`, only with `drive` or `candidate`; unique `(org_id, membership_id, test_id)` becomes three partial unique indexes. **`private.my_assigned_test_ids` counts only `scope = 'test'`**, so a narrow assignment never opens a whole test.
- **`org_keys`** purpose gains `replies`. **`outbound_messages`, `message_templates`** purpose gains `integrity_notice`, `notice_reminder`, `final_result`, `report_ready`, `report_updated`, `stage_integrity`, `new_attempt`; idempotency-key pattern gains `:<purpose>:<uuid>`; EN and HI templates; the mail to reviewers follows the `extra_time_reminders` pattern.
- **`integrity_cards`**: both `authenticated` policies re-derived: `review_state = 'reviewed'`, the pointer's card **[M4]**, **and** a selection with `shortlisted_at`. **`integrity_timeline_entries`, `media_objects`**: SELECT of `authenticated` revoked.
Retention class of every new table: `results` **[M7]**. All are listed for M7's inventory and erase guards (§14).

### 5.3 Functions and triggers
| Name | Behaviour |
| --- | --- |
| `public.triage_apply`, `selection_set`, `save_review_calls`, `create_new_attempt` (**new**, INVOKER, EXECUTE `authenticated`) | §4.1, §4.3, §4.9. Column grants on the tables allow only the caller's own inputs; guards fill the rest |
| `public.results_page_v2(p_test, p_drive, p_tab, p_after, p_limit)` (**new**, INVOKER) | `results_page` plus stage, partial, progress, percentile flag; **quality side only**; the band comes from a second read of `integrity_cards` (MT-18). Sort is always Answer Quality; there is no band filter |
| `private.selections_guard`, `selections_quality_guard`, `selections_integrity_guard`, `selections_apply` (**new**) | moves of §4.1; score against cutoff; §4.5; event, audit, case, release |
| `private.open_case`, `reports_card_moved`, `flag_calls_guard`, `flag_calls_apply`, `review_cases_guard`, `review_notices_follow_message`, `notice_replies_guard`, `notice_replies_apply` (**new**) | §4.2–§4.6. Lock order everywhere: selection → case → flags → calls |
| `private.reply_window(p_org uuid) returns interval` (**new**) | 72 h; M7 re-derives it as `greatest(72 h, policy)` |
| `private.case_tick(p_limit)`, `private.release_due_reports(p_limit)` (**new**, EXECUTE `trace_worker`) | §4.4, M6-17; cross-org, `skip locked` |
| `private.next_case`, `private.review_inbox(…)` (**new**, EXECUTE `trace_api`) | verified viewer; keyset paging over `review_cases`, so the DB-B2-6 limit disappears; `GET /review/reports` ends |
| `private.evidence_*` , `private.evidence_check` (**new**) | §4.7 |
| `private.media_viewer_check`, `media_link_grant`, `media_view_grant` (re-derived) | §4.8 |
| `private.cand_session_id()` (**new**, STABLE DEFINER, EXECUTE `trace_candidate`) | the session of the claims' own invitation, `cand_typ() = 'portal'` only |
| `private.cand_media_link`, `cand_media_view`, `cand_notice_opened` (**new**, DEFINER, EXECUTE `trace_candidate`; `cand_media_view` EXECUTE `trace_api` with the link's own invitation) | §4.8, §4.4 |
| `private.cand_status()` (re-derived) | adds report state, open notice yes or no, reply end |
| `private.session_recourse(p_session uuid) returns (decided_at timestamptz, open boolean)` (M7 creates the stub, M6-a replaces it) | §14 |
| `private.review_finished(p_session) returns boolean`, `private.session_stage(p_session) returns text` (**new**) | §14 |
| `private.platform_staff_audit` (**new** trigger) | `staff.create`, `staff.update` rows; `grant_staff_access` refuses an approver who is inactive or lacks `support_read` (B0-DB7) |

### 5.4 Candidate views
`report_candidate_view`, `report_candidate_entries`, `report_candidate_flags`: `security_invoker = true`, `security_barrier = true`, SELECT for `trace_candidate` only. New row policies `to trace_candidate` on `quality_cards`, `integrity_cards`, `integrity_timeline_entries`, `review_flags`, `flag_calls`, `report_versions`, `report_releases`, `candidate_selections`, `responses`, each `using (org_id = (select private.cand_org_id()) and session_id = (select private.cand_session_id()))` plus:
| Table | Extra condition | Columns granted |
| --- | --- | --- |
| `quality_cards` | released | `org_id, session_id, id, score, section_scores, partial, items_assessed, items_total, calibrated, scoring_version`; **not** cutoff, `meets_cutoff`, rubric ids |
| `integrity_cards` | released, shortlisted, first review finished or no flag, stage not closed on another ground | `org_id, session_id, id, band, evidence_strength, rule_table_version, engine_version, revision` |
| `integrity_timeline_entries` | as the card; the card named by the report | public columns without `signal_seqs`, `test_id`, `workspace_id` |
| `review_flags` | state is not `pending`; the case has a delivered notice or is closed | without `first_entry_id`, `case_id` |
| `flag_calls` | as `review_flags` | `flag_id, round, call, rationale, made_at`; **never `made_by`, `active_ms`** |
| `candidate_selections` | released | `org_id, session_id, stage, basis, stage_at`; not `stage_by`, `triage_run_id` |
| `responses` | released | `session_item_id, answer_kind, final_text, final_choice` |
The gateway reads the views with constant SQL (M3a §6.2). The integrity column of the view is one of `not_used`, `being_checked`, `nothing_to_explain`, `not_assessed`, `needs_explanation`, `result_ready`. `being_checked` is also the answer for everybody whose employer has not triaged yet (M6-14). A withdrawn session has no report.

### 5.5 RLS matrix (allowed and denied pgTAP per cell; cross-org, cross-workspace, unassigned, AAL1, wrong scope)
| Table | S | I | U | D |
| --- | --- | --- | --- | --- |
| `candidate_selections` | staff of the workspace; assigned reviewer; integrity worker (3 columns); candidate §5.4 | staff of the workspace through §5.3 | same (`stage`, `basis`) | ✗ |
| `selection_events`, `triage_runs` | staff of the workspace | trigger / staff | ✗ | ✗ |
| `review_cases` | staff of the workspace: `session_id, state, result, reply_due_at, undelivered`; reviewers through functions | trigger | triggers, `case_tick` | ✗ |
| `review_flags` | candidate §5.4 | trigger | triggers | ✗ |
| `flag_calls` | candidate §5.4 | reviewer with assignment, AAL2 (guard) | ✗ | ✗ |
| `review_notices` | ✗ app roles | trigger | `opened_at`, `bounced_at` by functions | ✗ |
| `notice_replies` | candidate: own `reply_no`, `created_at` | `trace_candidate`, own open case | ✗ | ✗ |
| `report_versions`, `report_releases` | staff of the workspace; candidate §5.4 | triggers | ✗ | ✗ |
| `grading_items` | assigned owner, admin, recruiter, reviewer; quality worker | trigger | trigger (`closed_at`) | ✗ |
| `manual_grades` | quality worker | assigned owner, admin, recruiter, reviewer | ✗ | ✗ |
| every table above for `trace_worker`, `trace_quality_worker`, `trace_integrity_worker` (except as named), `trace_messaging_worker`, `trace_api`, authoring and admin workers, hiring manager, client viewer, anon | ✗ | ✗ | ✗ | ✗ |

### 5.6 Invariants
I-M6-1 No table, view or function holds one number or label made of both results. I-M6-2 `basis = 'integrity'` exists only if §4.5 held at that moment. I-M6-3 No statement changes more than one row to `basis = 'integrity'`. I-M6-4 `flag_calls` of round 2 and round 1 of one session never share a `made_by`, except for `ask_second`. I-M6-5 `reply_due_at >= delivered_at + 72 h`, and it only moves later. I-M6-6 No band, flag, entry or picture of a session without `shortlisted_at` is readable by an org role. I-M6-7 A candidate view returns rows of one session only. I-M6-8 No evidence row leaves the database without an audit row in the same transaction. I-M6-9 No selection, call or reply changes a row of `quality.*`, `quality_cards` or `integrity.*`. I-M6-10 No timer, job or cron writes a call or a stage.
`rls_d1_invariants` I-1, I-2 and I-13 are amended by name: the new tables and the words of §5.2 join an exact allow-list; "reject" stays forbidden everywhere.

## 6. Contracts (**new** `packages/shared/src/contracts-m6.ts`, export `./contracts/m6`)
`TriageReq {action, cutoff?, driveId?, expected}` · `SelectionReq` = union of `{stage:'shortlisted', reason?}`, `{stage:'advanced'}`, `{stage:'not_advanced', basis:'other_ground', reasonCode, reasonText?}`, `{stage:'not_advanced', basis:'integrity'}`; `quality_cutoff` is not accepted from a client · `ResultRowV2 {quality, stage, integrity: null | {band, reviewState}}` with two separate objects · `ReviewItem`, `ReviewCase`, `CallsReq {round, calls: {flagId, call, rationale}[], activeMs}` · `EvidenceQuality`, `EvidenceIntegrity`, `EvidenceAnswers`, `DecisionView`, `CarryPack` (separate schemas; a schema-walk test refuses a parent that holds `score` and `band` in one object) · `CandidateReport`, `ReplyReq {text ≤ 4,000}` · `ReplayV1` · `BoardRow` · `GradingItem`, `GradeReq` · `PreviewLinkRes`. Errors: `stale_preview` 409, `already_called` 409, `not_your_call` 403, `window_open` 409, `reply_closed` 409, `not_released` 404.
`ReportPdf` in `packages/report-pdf`; `watermarkJpeg(bytes, lines): Uint8Array | null` in `packages/watermark`. DO messages `BoardUpdate`, `CarryBundleV1` (versioned, hash of canonical JSON).

## 7. Routes
| Route (api, org JWT) | Uses |
| --- | --- |
| `GET /v1/orgs/:o/tests/:t/results`, `GET …/drives/:d/results`, `GET …/results/export` | `results_page_v2` |
| `POST …/tests/:t/triage`, `PUT …/selections/:reportId` | §4.1, §4.5 |
| `GET …/reports/:r` · `/quality` · `/integrity` · `/answers` · `/replay/:pos` · `/panel` · `/pack` · `/export` | §4.7, §4.10, §4.11 |
| `POST …/reports/:r/media/:m/link` (replaces `start-photo-link`), `GET /media/:jti` | §4.8 |
| `GET …/review/items`, `POST …/review/next`, `GET …/review/cases/:c`, `POST …/review/cases/:c/calls` | §4.3 |
| `GET …/grading/items`, `GET …/grading/items/:i`, `POST …/grading/items/:i/points` | §4.13 |
| `GET …/drives/:d/board`, `POST …/drives/:d/invitations/:i/new-attempt`, `POST …/tests/:t/invitations/:i/new-attempt` | §4.12, §4.9 |
| `POST …/tests/:t/preview` | §4.14 |

| Route (edge) | Credential |
| --- | --- |
| `GET /v1/portal/report`, `/report/answers`, `/report/replay/:pos`, `/report/export` | `portal`, purpose `status` |
| `POST /v1/portal/report/media/:m/link`, `GET /v1/portal/media/:jti` | same / signed link |
| `POST /v1/portal/reply` | same |
| `POST /v1/preview/open` | preview token in the body |
Both inventories change by name and keep the forbidden words (M6-31). The candidate still talks only to the edge; the edge calls `CandidateRpc` and streams the answer. Rate limits: replies 6 an hour, media links 60 an hour, exports 10 an hour per person; triage 30 an hour.

## 8. State machines
Selection §4.1 · case §4.3 · notice `created → sent → delivered | opened`, `bounced` → next notice · flag `pending → confirmed → upheld | overturned`, `pending → overturned | dropped | not_used`, `confirmed → not_used` · report `none → released → updated` · grading item `open → graded` · attempt `suspended → succeeded by n + 1`.

## 9. Edge cases
| # | Case (register) | Behaviour |
| --- | --- | --- |
| E1 | 48-hour campus decision (#1) | Everybody without an upheld flag can be advanced at once; the others wait at least 72 h; the page says until when |
| E2 | Recruiter sees a band and wants to drop the person quietly | Only "other reason", with text, stored open-flag count, admin list and a line to the candidate |
| E3 | Recruiter raises the cutoff after seeing bands | `close_below` cannot touch shortlisted people |
| E4 | Two reviewers save the same case | One wins; the other gets 409 and the next case |
| E5 | Reviewer holds two memberships or was removed and added again | The rule counts `auth.uid()`, not the membership |
| E6 | Org with one reviewer | First review works; final call waits; the console explains it; nothing times out against the candidate |
| E7 | Mail bounces on day 2 | Clock cleared unless the candidate opened the notice; new notice, new 72 h |
| E8 | Candidate opens the portal before the mail arrives | Counts as delivered |
| E9 | Reply one second before the end; clock skew | Database time decides; the reply counts if its transaction started before the end |
| E10 | Candidate replies on day 1, adds a photo link or a phone number | Text is stored; links are shown as plain text, never clickable |
| E11 | Withdrawal while a case is open **[M3b]** | Case `not_used`, mails cancelled, no org role reads the report any more |
| E12 | Late similarity match after the notice | Second case; the first goes on (M4 E24) |
| E13 | New revision without a confirmed flag | Final reviewer can only overturn |
| E14 | Someone below the pinned cutoff is shortlisted | Revision `n + 1`; until then "Being prepared"; they cannot be advanced in bulk |
| E15 | Quality score still held, person not triaged by day 7 | Report released with "Score not available yet" |
| E16 | Partial result (F-M5-2) | "Needs a look"; never in bulk |
| E17 | Accommodation | Only "accommodation applied"; the same sentence as M4; reviewers read no kind and no reason |
| E18 | Low coverage in Strict (#24) | Own line "Part of the test could not be observed", no flag, no case |
| E19 | Matched submission (#14) | One sentence on both sides; no id, count, name or text; the pack leaves it out |
| E20 | Reviewer writes another candidate's label into a rationale | Refused by the pattern check; a name cannot be detected, so the screen reminds and the second reviewer sees it |
| E21 | Rationale says "looked nervous" or "bad accent" | Word list (rule 7, EN and HI) refuses it with a hint |
| E22 | Script or HTML in an answer | Rendered as text everywhere; PDF page has no script, no network |
| E23 | Hindi names and answers in CSV, XLSX, PDF | NFC, BOM, embedded Devanagari font |
| E24 | 5,001 rows to export | Files of 5,000, chosen by slot |
| E25 | Watermark name is not Latin | Member code instead; the audit row resolves it |
| E26 | Picture deleted after 30 days **[M7]** | "This picture was deleted on <date>"; the flag's other facts stay |
| E27 | Candidate opens a link twice or forwards it | Second use 404 |
| E28 | Session object of the old attempt already purged | New attempt without a carry; the recruiter sees "All sections are asked again" |
| E29 | Hold in the first section | Nothing to carry; a full fresh attempt |
| E30 | Second hold in the new attempt | Up to three attempts; the last can carry from the second, which already holds the first |
| E31 | Board shard restarts | State returns with the next change; a full resend by the alarm within 60 s |
| E32 | Candidate closed the tab for good | `stuck`, then `on_hold`; nothing says "gave up" |
| E33 | Trace staff grant ends while a page is open | The next request is refused |
| E34 | Recruiter moves an advanced person back | Event with reason; the pack closes; the retention date moves with `stage_at` |
| E35 | Older sessions of D1 to M3b | No replay, no media check row; the report says what is missing |

## 10. Day-one checks (BUILD 1; results recorded here)
| # | Check | Pass when | Otherwise |
| --- | --- | --- | --- |
| DC-M6-1 | Every **[M3b]**, **[M4]**, **[M5]**, **[M7]** mark against the merged code | each resolved | correct this spec first |
| DC-M6-2 | Browser Run: a 10-page report with Hindi and embedded fonts; script off and network blocked; local run; time and price; 50 PDFs in ≤ 5 min | text selectable, ≤ 5 s each, no request leaves | headless Chrome in CI for tests; founder row F-M6-8 for the plan |
| DC-M6-3 | Codec: licence of `@jsquash/jpeg` and MozJPEG; 480 × 360 still ≤ 40 ms CPU and a 20-frame clip ≤ 600 ms in workerd | yes | our own decoder on M4's `jpeg-check` tables |
| DC-M6-4 | A `security_invoker` view over both cards passes MT-5a to 5d and MT-10 as `trace_candidate` | green | two views, one per card |
| DC-M6-5 | Service binding api → edge entrypoint while edge → api exists; first deploy order | both resolve on staging | the board Durable Object is bound to the api by `script_name` |
| DC-M6-6 | `triage_apply` on 5,000 sessions, `open_case` for 1,000 flags | ≤ 3 s, no lock wait for mirrors | batches of 500 behind one preview |
| DC-M6-7 | DO alarm every 40 s for 20,000 sessions: cost and effect on M3a's alarm slot | cost ≤ 1 USD per drive; chaos tests green | 60 s heartbeat to the board |
| DC-M6-8 | Carry against M4's evidence check: every carried event line verifies in the new chain | property test green | carry as a second evidence part |

## 11. Security and privacy notes
- **Rules 2 and 4 stand in triggers** that are `ENABLE ALWAYS` and re-compute from the ledgers. They hold for the operator too; there is no bypass. A correction by Trace is a new event in the candidate's favour.
- **Identity:** calls and stages take the person from `auth.uid()`. The evidence functions take a viewer id from the api, which verified the JWT; they can read, never call.
- **Existence oracle:** wrong org, not assigned, not shortlisted and not found give the same answer. The list never says that a hidden band exists.
- **Text from people** (answers, replies, rationales, reasons) is untrusted: rendered as text, length-capped, control characters removed, never in a log, mail, URL or audit row.
- **Replies:** encrypted by the api with the org key; decrypted only after `evidence_case` or `evidence_decision` returned the row; never sent to a model.
- **Links:** HMAC, 5 minutes, one use, `no-store`; the api's referrer and CORP headers stay. Portal links live on the edge host.
- **PDF:** contains personal data and leaves Trace's control when downloaded; the button says so; each export is audited with the viewer. Browser Run may render outside India: named in M7's sub-processor list and in the residency statement (F-M6-8).
- **Exports:** contacts only on request, audited; no integrity data.
- **Preview:** no keys, no session, token in the fragment, 15 minutes.
- **Carry:** an object gives its bundle only to the successor id written on its invitation; both ids come from the api's grant, not from the browser.
- **Rule 7:** `never-build.test.ts` scans the new packages; the dictionary and the rationale word list have no word for emotion, gaze, accent, personality or AI likeness.
- **Rule 1:** MT-18; the closure edges of D6 (a function that writes a table reaches that table's triggers) and D8 (chains of cascading foreign keys) are added to MT-5 before the first M6 migration.
- **Logs:** ids, counts, constant codes; new modules join the log-hygiene tests.

## 12. BUILD plan

### 12.1 Order
Starts after M4 and M5 are built and merged (`m4-reviewed`, `m5-reviewed`). `m6/integration` is cut from that tip and merges `m6/spec`. M7 Wave A may already run. At most 4 writers and 6 reviewers over all chats; the local stack belongs to one lead at a time.

### 12.2 The lead's work before writers start (Wave 0)
1. DC-M6-1 to 8. 2. MT-5 edges (D6, D8) and MT-18 with fixtures. 3. Migrations M6-a to M6-e with red pgTAP first; **M6-a is merged alone and announced to M7's lead**. 4. `contracts-m6.ts`; `packages/{report-view,report-pdf,watermark}` as empty packages with types and mocks. 5. ADR-042 (Browser Run), ADR-043 (watermark codec), ADR-033 amendment (writing XLSX). ADR-039 stays free. 6. Wrangler bindings (browser, `BOARD`, `BoardRpc`), DO migration tag, `check-*` lists, route inventory files, boundaries for the new folders. 7. Split of today's `apps/recruiter/src/{reports,review}` into the folders below. 8. Fixtures: 12 synthetic sessions that cover every case state, a 2,000-session drive generator, 8 gallery curves. 9. Pre-flight list per stream.

### 12.3 Streams (own directories, own worktree)
| Stream | Owns | Needs | Model | Reviews |
| --- | --- | --- | --- | --- |
| R1 report view | `packages/{report-view,report-pdf,watermark}/**` | contracts | **Opus** | spec, security |
| R2 evidence api | `services/api/src/modules/{evidence,media,exports,pack,report-quality,report-integrity}/**` without `media/media-link-do*.ts` | M6-b, R1 types | **Opus** | spec, security, database |
| R3 decisions api and jobs | `services/api/src/modules/{reports,review,decisions,grading,board}/**`, `workers/jobs/src/{case-tick,replay,person-grade}/**`, M6's change in `workers/jobs/src/integrity/**` | M6-a, c, d, e | **Opus** | spec, security, database |
| R4 edge | `workers/edge/src/{board,carry,portal-report,preview}*`, the named hooks in `session-do.ts`, `otp-do.ts` | contracts | **Opus** | spec, security |
| R5 recruiter app | `apps/recruiter/src/{reports,review,decisions,grading}/**`, `apps/recruiter/src/drives/{board,new-attempt}*` | R1, R2, R3 | Sonnet writer, Opus review | spec, security |
| R6 candidate app | `apps/candidate/src/{report,preview}/**`, `services/api/src/modules/candidate-gateway/{report,reply,own-media}.ts` | R1, R4, M6-b | **Opus** | spec, security |
Fix rounds that touch rules 1–9 use Opus. Every stream: tests first, all first reviews, one confirming re-review.

### 12.4 Chats
| Chat | Work | Done when |
| --- | --- | --- |
| BUILD 1 | Wave 0, R1 | M6-a merged and M7 told; pgTAP, catalog checks and CI green |
| BUILD 2 | R2, R3, R4 | merged, verify and CI green |
| BUILD 3 | R5, R6 | same |
| BUILD 4 | E2E, measurements, `docs/milestones/M6-summary.md` | every AT not marked STAGING is green |
Then REVIEW (fresh chat, `trace-milestone-review`), FIX, CLOSE.

### 12.5 Ownership beside M7 (M7 §11 stands)
| Area | M6 | M7 |
| --- | --- | --- |
| `services/api/src/modules/{reports,review,decisions}/**`, `apps/recruiter/src/{reports,review}/**` | **owner** | never edits |
| `services/api/src/modules/media/**` | **owner** | only `media-link-do*.ts` (self-deletion, Wave A) |
| `workers/edge/src/purge*.ts`, `workers/jobs/src/{privacy,billing,webhooks-out,nightly}/**`, `apps/recruiter/src/{billing,settings,data-requests,api-access,client-packs}/**`, `apps/candidate/src/status/data/**` | — | **owner** |
| `packages/{report-view,report-pdf}` | **owner** | uses them; adds its pack template in its own module |
| `supabase/**`, `packages/shared/**`, route inventories, `apps/recruiter/src/routes.tsx`, `apps/candidate/src/{flow.ts,api.ts}`, wrangler files, `modules/candidate-gateway/sql.ts` | lead only, one lead at a time, announced | same |

## 13. Acceptance tests (in `pnpm verify` unless marked E2E or MEASURE; **new** files)
| AT | Proves | Where |
| --- | --- | --- |
| 01 | Round 2 by a person who confirmed or overturned in round 1 → refused, for a second membership, another role, direct SQL and the operator; `ask_second` alone does not bar; the same person cannot record the integrity-based stage | `rls_m6_calls` |
| 02 | Route inventory: exact list, forbidden words with `declin`, `disqualif`; a walk over every mutating contract finds `integrity` as a basis in exactly one schema and no list of people beside it; `quality_cutoff` is refused from a client | `route-inventory.test.ts`, `contracts-m6.test.ts` |
| 03 | Against a seeded drive, every mutating api route, RPC, job and cron stage is called with hostile input; afterwards `basis = 'integrity'` exists only where §4.5 held; two rows in one statement → refused | `rls_m6_integrity_stage`, `workers/jobs/db-test/no-silent-rejection.db.test.ts` |
| 04 | Each candidate view and granted table: own row after release; nothing for another candidate, org, `typ`, null or malformed claims, unreleased, withdrawn; denied columns raise 42501 | `rls_m6_candidate` |
| 05 | Portal api: another person's report, media, replay, link id and reply → 404; seeded markers of a counterpart, staff names, percentile, cutoff and ids never appear in any candidate payload, PDF or mail | `candidate-gateway/report.test.ts`, `leak.test.ts` |
| 06 | Every flag in report, console, panel, PDF and candidate copy has time, rule id, observed value and a link to replay, picture or entry; a flag without an entry cannot be inserted | `report-view/src/flag-card.test.tsx`, `rls_m6_cases` |
| 07 | Watermark: marked pixels in every kind and every frame, viewer line readable by the test's decoder, decode error → 404, metadata gone; no route returns stored bytes | `packages/watermark/*.test.ts`, `media/watermark.test.ts` |
| 08 | Links: 300 s, single use, tampered, wrong viewer, removed member, not shortlisted, rejected check, voice kinds → 404; one audit row per link and per view; no evidence function returns data when the audit insert fails | `rls_m6_media`, `rls_m6_evidence` |
| 09 | E2E: triage → first review → notice → reply → final call by another person → stage; the same with overturn; all three apps, EN and HI | `e2e/tests/m6-loop.spec.ts` |
| 10 | No object, view, function or screen joins the results: MT-18, schema walk; the integrity region shows no score or section value of the fixture and the reverse | `catalog_meta`, `contracts-m6.test.ts`, recruiter tests |
| 11 | Dictionary: one entry per rule id of every bundle in EN and HI, thresholds from the pinned ruleset, 8 curves with notes, no banned word | `report-view/src/dictionary.test.ts` |
| 12 | Pack: only advanced people; no contact, band, context line or matched line; prompts from the person's own text, independent of flags; hiring manager without assignment → nothing | `pack/*.test.ts`, `rls_m6_evidence` |
| 13 | Page, HTML and PDF from the same version hold the same text nodes (picture block replaced by its sentence); hostile answer text runs nothing and requests nothing; Hindi intact | `report-view/src/parity.test.tsx`, E2E `m6-export.spec.ts` |
| 14 | MEASURE: 2,000 results, 100 shortlisted, 15 flagged: next case ≤ 300 ms p95, evidence ≤ 1 s p95; the whole queue by keyboard only; inbox pages over 10,000 sessions | `e2e/tests/m6-reviewer-pace.spec.ts` |
| 15 | Clock by time travel: 71 h 59 min and 72 h; bounce before and after opening; portal read first; resend; only later; no drive → never delivered; no call, stage or reply is created by a timer | `rls_m6_notice`, `case-tick.test.ts` |
| 16 | §4.5: each of the seven conditions broken alone → refused; all met → accepted; `quality.*`, `quality_cards`, `integrity.*` byte-identical before and after | `rls_m6_integrity_stage` |
| 17 | Triage: preview number must match; partial, held, withdrawn and already triaged people untouched; `close_below` never touches a shortlisted person; 2,000 people ≤ 3 s; no band parameter anywhere | `rls_m6_selections`, `decisions/triage.test.ts` |
| 18 | Monitor: contact lost → `stuck` on the page ≤ 60 s; back → gone; 2,000 sessions; board payload has only the listed fields; Postgres stopped → still works | `workers/edge/src/board.test.ts`, E2E `m6-board.spec.ts` |
| 19 | CSV and XLSX: Hindi, Tamil and emoji names, formula cells, commas, line breaks; opened by a second parser; no integrity value; contacts only on request | `exports/results.test.ts` |
| 20 | Without `shortlisted_at`: card, entries, flags, pictures, console → nothing for every org role; quality and answers stay readable to assigned staff | `rls_m6_gate` |
| 21 | Not shortlisted: no case, no notice, reply refused, candidate reads "not used"; closed on another ground: flags `not_used`, candidate reads the reason code, admins see the event with its open-flag count | `rls_m6_selections`, E2E |
| 22 | Console shows diary, corrected nudges, scratchpad, outages, counters, retake reasons, probe answer, each from the audited function; none for other roles; none in the report | `rls_m6_evidence`, recruiter tests |
| 23 | Candidate's inventory equals `media_objects` minus rejected ones and an R2 listing; each opens; event kinds only after release | `own-media.test.ts`, E2E |
| 24 | Preview: no key, rubric or bank id in the payload; expired and reused token; no row, event or camera | `preview.test.ts`, E2E |
| 25 | Carry: property test over random splits: same signals, coverage and score as without the hold; items not repeated; wrong successor, second call, before the tail ends → refused; group id, three attempts | `workers/edge/src/carry.property.test.ts`, `rls_m6_attempts`, E2E |
| 26 | Late revision in every case state: decided flags stay, new flag → second case, missing flag → overturn only, candidate mail after release | `rls_m6_late_evidence` |
| 27 | Low coverage, neutral camera line and matched line appear with M4's exact words; org payload values stay equal for an accommodation and its technical twin | `report-integrity/*.test.ts` |
| 28 | Held item → queue → points → grader run → total → card; wrong criteria, second grade, not held, card exists → refused; the screen has no name, band, flag or cutoff | `rls_m6_grading`, `person-grade.test.ts` |
| 29 | Reasons, cut text, "not calibrated", partial and transcripts on both sides; percentile only for recruiters from 20 people | report tests, `rls_m6_candidate` |
| 30 | Staff grant: active, expired, revoked, inactive staff, missing capability; no picture, no console; tenant sees the row; `platform_staff` changes audited | `rls_m6_staff` |
| 31 | MT-5 finds a function whose table write fires a trigger into the other schema, and a cascading chain; MT-18 finds a mixed function; both have fixtures | `supabase/catalog-checks/**` |
| 32 | `session_recourse`, `review_finished`, `session_stage` in every state of §14; attempt group; report HTML accepts M7's pack template | `rls_m6_contracts_m7` |
| 33 | Case machine: every edge allowed, every other refused; two savers at once; lock order under parallel shortlist, revision and call | `rls_m6_cases`, `scripts/test-concurrency-local.mjs` |
| 34 | Rationale and reason checks: contacts, other labels, banned words (EN, HI), length | `rls_m6_calls`, `decisions/text-check.test.ts` |
| 35 | Shortlist below the pinned cutoff → revision, card, entries, case within two minutes; the integrity worker reads only three columns | `integrity/shortlist-revision.db.test.ts` |
| 36 | Release causes and the seven-day date; one release; update mail; no mail holds a flag, band, score or reason | `rls_m6_release`, `messages.test.ts` |
| 37 | Tints and replay rebuild the final text exactly; older session → sentence; file ≤ 1 MiB | `replay/*.test.ts` |
| 38 | Assignment scopes: a `candidate` or `drive` assignment opens nothing else; hiring manager cannot hold `test` | `rls_m6_assignments` |
| 39 | Axe and keyboard over report, console, panel, triage, candidate report, reply (EN, HI); single-key shortcuts can be switched off | E2E `m6-axe.spec.ts` |
| 40 | D1–M5 suites green; assertions change only where §5 names them | whole run |
pgTAP files: `rls_m6_{selections,cases,calls,notice,integrity_stage,late_evidence,gate,evidence,media,candidate,release,grading,attempts,assignments,staff,contracts_m7,denied,invariants}`.

## 14. Deferred gates, and what others get and give
| Check | Proxy | Owner |
| --- | --- | --- |
| 100 shortlisted in ≤ 15 active minutes; a 2,000-candidate drive in one working day | AT-M6-14, 17 | M8, with design-partner reviewers |
| Clip in the pack and on a flag | fixture ruleset with a validated camera rule | after the study, M8 |
| Browser Run and watermark on staging | local Chrome, workerd | M8 or an approved staging run |
| Legal wording of notice, reasons and results (EN, HI) | copy marked `pending` | ABH-89, before real candidates |

**For M7, in this order.** (1) After M6-a: `private.session_recourse(session)`; `open` = a case is not closed, or an upheld flag exists while the stage is `shortlisted`; `decided_at` = `stage_at` of `advanced` or `not_advanced`, else null. `private.review_finished(session)` = shortlisted, no open case, integrity prepared (client pack). `private.session_stage(session)` = the stage without basis, null while recourse is open (`GET /outcomes`, `decision.recorded`). (2) After M6-b: `evidence.*` and `media.view` audit rows with session and actor for `cand_viewers`; `report_candidate_*` for the data export; a table list for the inventory, with subject path and the append-only guards that must learn the erase mark: every table of §5.2. (3) After M6-e: `invitations.attempt_group_id` for `billing_ref`; a deletion request must cover every attempt of the group. (4) After R1: `renderReportHtml`, `ReportPdf`. M7 gives M6 `reply_window` from the policy, `erased_at`, contact correction and the release days.

**Needed from M4 (told to its lead):** `integrity_timeline_entries` of kind `flag` must carry `session_position` and `severity`, or a case cannot match flags across revisions; `media_checks` readable through a definer; `sweep_pending_integrity` as one function M6 can extend; the hash of `edits.ndjson` in the final mirror. **From M5:** `item_holds` as specified, `quality/register.ts` accepting one more sweep source, `grader_kind` CHECK open for `person`, transcripts' keys, `rubric_check` word list callable from SQL or the api. **From M3b:** practice runner with an item source, catalog, status page slots.

## 15. Founder rows (the default is built if there is no answer)
| Row | Question | Why it matters | Recommendation and default |
| --- | --- | --- | --- |
| F-M6-1 | **May the recruiter change the pass mark after the test?** The plan says yes; the first version fixed it when the test was published. (Open since 15 October, "review rec. 2".) | It decides who is shortlisted and whose signals a person looks at. Scores close to a new mark were graded once instead of three times | **Yes.** The published mark is only the starting value; the page says how many scores near the new mark were graded once |
| F-M6-2 | **A candidate answers after one hour. May the second reviewer decide against them right away, or only after the full 72 hours?** Deciding in their favour is possible at once. | Faster hiring against fairness; people often add something later | **Wait the full 72 hours** |
| F-M6-3 | **Sound.** (a) May staff listen to a candidate's voice answers in Trace? A watermark can be shown on the screen, but not inside the sound. (b) May candidates answer a notice by voice, and may the last question after the test be spoken (your open row F-M4-9)? These would be new recordings outside the test. | Rule 8 allows only listed recordings and asks for a watermark on every link | Recommendation: (a) yes, with the name on the screen and every play logged; (b) yes for replies, if the notice says so. **Default: neither is built.** Staff read the transcript; candidates type |
| F-M6-4 | **Small firms.** To turn somebody down because of a confirmed flag, at least two people are needed: one who confirms, another who makes the final call; and the first one may not press the last button either. A firm with one reviewer can never do it. | It is the strictest reading of rule 4 | **Keep it strict** |
| F-M6-5 | **The candidate's copy leaves out the question text and the right answers.** Everything else is the same. | Showing them would hand the question bank to the next candidates | **Leave them out** |
| F-M6-6 | **The Excel file says nothing about integrity,** only "see the report in Trace". | A sheet with a flag column would be used to reject in bulk, and it travels to clients | **Nothing about integrity** |
| F-M6-7 | **Who tells people that they were not advanced on score?** | The plan does not say. Trace knows the contact; the employer owns the decision | **The employer.** Trace's status page says only that integrity was not used |
| F-M6-8 | **PDFs are made by Cloudflare's browser service.** It needs the paid Workers plan (USD 5 a month, already open as F-M4-10) and may run outside India for a few seconds; Cloudflare says it keeps nothing. | Personal data in a PDF passes through it | **Yes.** Until the paid plan exists, PDFs work on the test machine and the web page can be printed |
| F-M6-9 | **Product statistics (PostHog)** were planned for M6. They need an account and another company that handles data. | Not needed to run the beta | **After the beta** |
| F-M6-10 | **A test stopped by a long outage:** the candidate repeats only the unfinished parts (your accepted answer Q42), at most two extra attempts. | Finished parts stay valid, so an honest candidate loses little; somebody could stop on purpose to get new questions for one part. Reviewers see that | **As stated** |

## 16. Open
- OPEN-M6-1: exact Linear wording of the "Done when" lines was not available in this chat; §1.2 uses plan §5. The lead compares them in BUILD 1.
- OPEN-M6-2: a supervised re-attempt (M11) needs one more result in the case machine; `result` is a CHECK, so it is a small migration.
- OPEN-M6-3: public holidays do not count as non-business days in `final_due_at`.

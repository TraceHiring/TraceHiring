# HANDOFF — M3b SPEC (parallel docs-only chat, 2026-12-12)

Written by the parallel M3b SPEC chat. It does not replace `docs/progress/HANDOFF.md` or `LOG.md`, which the lead chat owns on `m1/integration`.

## State
- Milestone **M3b · Candidate experience**, phase **SPEC: ready for the founder's approval** (verdicts below).
- Branch **`m3b/spec`**, cut from `trace/m3a/w0-merge` @ `167fb13`; docs-only commits; pushed to `trace` (upstream `trace/m3b/spec`).
- Nothing here touches code, migrations, packages, `m1/integration`, `m3a/*` or `main`. No `pnpm verify`, `supabase`, test:rls or e2e run was made (docs only; another chat owns the local stack). The pre-commit hook ran `pnpm install` in this worktree (local `node_modules` only).

## Commits on `m3b/spec` (`git log trace/m3a/w0-merge..trace/m3b/spec`)
- `453e061` revision 1 draft
- `f712c8d` revision 2 (first reviews: spec, security, database all BLOCK; §1.7)
- `ccadb90` revision 3 (confirming re-reviews: spec PASS WITH FINDINGS, security BLOCK, database BLOCK; folded into the body; §1.8)
- `9b4a367` final-check fixes (SR3-1…7, L1…L11)
- (this commit) last SR3-3 line + approval line + this handoff

## Reviews (all Opus, read-only)
- First reviews of `453e061`: spec-reviewer BLOCK (1 Blocking, 6 High), security-reviewer BLOCK (1 Blocking, 3 High), database-reviewer BLOCK (2 Blocking, 9 High).
- Confirming re-reviews of `f712c8d`: spec PASS WITH FINDINGS (2 High), security BLOCK (SEC2-1 manifest did not bind chunks; SEC2-2 after-end withdrawal not durable), database BLOCK (DB2-1 grant cap, DB2-2 SLA role check, DB2-3 lobby race).
- Final confirming check of `ccadb90` (spec-reviewer covering all three): PASS WITH FINDINGS (no High; 7 Medium, 11 Low) → fixed in `9b4a367`; targeted re-check: PASS WITH FINDINGS, last stale line fixed. **Spec approved by autopilot reviewers**; founder approval pending.

## Founder rows (spec §16; for the lead to copy into `docs/progress/FOUNDER-QUEUE.md`; none blocks BUILD, defaults are built)
- F-M3b-1 practice test and camera/mic before consent — default: no camera/mic before consent, practice included.
- F-M3b-2 extra time above +25 % undecided at 48 h — default: approved by the SLA job.
- F-M3b-3 start photo under a no-camera accommodation — default: skipped, human identity path.
- F-M3b-4 withdrawal after submit — default: stop further jobs, deletion request, M7 deletes ≤ 30 days.
- F-M3b-5 no-voice accommodation on voice items — default: candidate may skip, shown as "accommodation applied".
- F-M3b-6 Hindi native review + counsel before M8 — default: drafts marked `review: 'pending'`.
- F-M3b-7 Trace fallback support contact (config, never in chat) — default: hidden until set.
- F-M3b-8 accepted risk: a modified client can provoke one voice retake per position.
- F-M3b-9 accepted risk: the one attempt open at the end can be recorded after the end, bounded.
- F-M3b-10 rule 8: failed/incomplete voice attempt audio kept with the retake.
- F-M3b-11 rule 9: a wrong "No" on the age question → new invitation (another drive).
- F-M3b-12 "Preview as candidate" — default owner M6.

## Decisions worth knowing before BUILD (spec §1.4 wins over this list)
- Flow: OTP → age → consent → device check → rules & accommodations → start photo → test → receipt; status page via OTP purpose `status`.
- Voice: Opus 32 kbps, 5 s chunks through the SessionDO to R2, the manifest binds the chunks, assembled per attempt; one open attempt; after the end a 15-min settle window delays the single final mirror; onset measured on the device; one retake only on a server-detectable failure, new item from the same pool.
- Extra time fixed before the start; token minted with the effective duration (cap 18,000 s on both verifiers, ADR-030 amendment 3); SLA job every minute, due at 47 h 55 min.
- Withdrawal by stage: lobby (SessionDO tombstone first), in test (DO first), after the end (DO first, then gateway; the final mirror also records it).
- Accommodations: ciphertext only in Postgres; three flags in DO storage; the org sees `accommodation_applied` only.

## Overlap with M3a (spec §13.2)
- Phase A (now, M3a BUILD 2–4): docs only. Phase B (M3a code-complete: BUILD 4 merged): M3b Wave 0 and all streams, with forward merges, optional contract fields, migration re-timestamping + a liveness check, and pausing on M3a FIX overlaps. No M3b file can run alongside M3a's C4.

## Next step
**Founder approval of `specs/m3b-candidate-experience.md`** (and answers to F-M3b-1…12 if the defaults are not wanted). Then M3b BUILD 1 (Wave 0) only when M3a is code-complete: cut `m3b/integration` from `m3a/integration`, merge `m3b/spec`, follow spec §13.

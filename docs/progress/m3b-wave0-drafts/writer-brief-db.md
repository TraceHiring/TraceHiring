# M3b Wave 0: brief for the two database writers

Read first, in full: `CLAUDE.md`; `specs/m3b-candidate-experience.md` sections 1.9, 1.10 (both win over the rest), 1.4 (B-8 to B-20,
B-23 to B-31, B-36, B-38, B-41, B-42), 2, 3.4 to 3.6, 5, 12, 14; `supabase/catalog-checks/README.md`; the newest live body of every
function you re-derive (grep all migrations: the last definition wins; M3a's `20261222090000` is the newest file).

## Setup
You are in your own git worktree. Run `git switch -c <your branch> m3b/integration`, then `pnpm install --frozen-lockfile`.
Your scratch server is yours alone (names below). `S=docs/progress/m3b-wave0-drafts/scratch.mjs`:
`node $S reset <server>` applies your checkout's migrations to a fresh database (11 s); `node $S test <server> [file ...]` runs pgTAP;
`node $S psql <server>` runs stdin. Never touch `supabase_db_trace`, never run `supabase`, `pnpm test:rls`, `pnpm db:types`,
`e2e-local` or `pnpm verify`: the shared stack belongs to all chats and only the lead uses it.

## Who owns what
| | Writer R (runtime), branch `m3b/w0-runtime`, server `runtime` | Writer C (candidate), branch `m3b/w0-candidate`, server `cand` |
| --- | --- | --- |
| Migrations | `20261222100000_m3b_enums.sql` (first commit), `20261222110000_m3b_runtime.sql` | `20261222120000_m3b_candidate.sql` |
| Objects | `sessions` + `sessions_guard`, `session_items` + guard, `media_objects` + guard + its three link functions and policies, `item_versions` voice and language, `item_version_ready`, `import_item_batch`, `test_versions.package_version` 3 + publish and digest triggers, `diary_entries`, `nudges`, `quality_scores_pin_cutoff`, `integrity_results_guard`, the BPO Voice role template v2 | `org_policies`, `org_policy_versions`, `seed_org`, `create_org`, `notice_versions`, `consents` + guard + `consent_mints_session`, `accommodations`, `extra_time_requests`, the SLA and reminder functions, `withdrawal_requests`, `invitations` + guard + `invitations_book`, `cand_lobby`, `cand_status`, messages, templates, `plan_messages`, `record_send`, reschedule, `sweep_pending` |
| New tests | `rls_m3b_sessions`, `rls_m3b_media_voice`, `rls_m3b_items_voice`, `rls_m3b_diary_nudges` | `rls_m3b_org_policies`, `rls_m3b_accommodations`, `rls_m3b_extra_time`, `rls_m3b_withdrawal`, `rls_m3b_status`, `rls_m3b_candidate_denied`, `rls_m3b_invariants` |
| Existing tests | `rls_d1_*`, `rls_m1_*`, `rls_m3a_{sessions,sweep,items_nonce,disconnects}` | `rls_m2_*`, `rls_m3a_{gateway,candidate_denied}`, `rls_{roles,orgs,audit_log,staff,memberships}`, `supabase/catalog-checks/**` |

If your change breaks a test file the other one owns, or needs a line in it, put the exact change under "Lead asks".
`scripts/**`, `e2e/**`, `.github/**`, `packages/**`, `services/**`, `workers/**` are not yours: list what you need.
R commits the enums and the plain table changes first (within its first steps); C merges `m3b/w0-runtime` when it needs a column of `sessions`.
Until then C writes everything that does not need it. `m3b_grant_revokes` (B-30) comes after both are merged: not in this brief.

## Fixed signatures (streams D1 to D4 build on them)
- `private.cand_lobby()`: the 11 columns of M3a in their order, then `notice_version int, notice_hi_id uuid, notice_hi_body_template text,
  org_policies_version int, fiduciary_legal_name text, grievance_contact text, support_email text, support_whatsapp text,
  signal_settings jsonb, extra_time_auto_max_pct smallint, accommodations_declared boolean, extra_time_status text,
  extra_time_requested_pct smallint, extra_time_granted_pct smallint, extra_time_decision_due_at timestamptz, settings jsonb, settings_catalog_version text,
  has_voice_section boolean`. `lobby` claims only.
  `settings` and `settings_catalog_version` are `ruleset_versions.settings` and `.catalog_version` (null for a D1 test; W0-8).
- `private.cand_status()`: `test_title text, invitation_status public.invitation_status, consent_language text, session_state text,
  submitted_at timestamptz, receipt_ref text, report_release_due_at timestamptz, extra_time_status text, extra_time_requested_pct smallint,
  extra_time_granted_pct smallint, extra_time_decision_due_at timestamptz, withdrawal_status text, withdrawal_requested_at timestamptz,
  start_photo_stored boolean, voice_answers jsonb, support_email text, support_whatsapp text` (the array holds `{"number","attempt","durationMs","complete"}`
  in order, `[]` when none; `number` counts the test's voice questions, W0-20).
  `portal` claims only; zero rows for a revoked or blocked invitation and for one with no granted consent.
- `private.extra_time_sla(p_limit int) returns table (request_id uuid, org_id uuid)`; `private.extra_time_reminders(p_limit int) returns table
  (request_id uuid, org_id uuid, user_id uuid, claim_id uuid, email text, org_name text, workspace_name text, decision_due_at timestamptz)`;
  `private.extra_time_reminder_result(p_request uuid, p_user uuid, p_claim uuid, p_sent boolean) returns boolean`. All EXECUTE `trace_worker` only.
  Ruling W0-4 is their design. A failed send is claimable again after `least(2 ^ attempts, 60)` minutes. Recipients are active members only, with a
  confirmed address, by the same role rule as `my_workspace_ids('{org_owner,admin,recruiter}')`.
- `private.reschedule_for_extra_time(p_org uuid, p_invitation uuid, p_slot uuid)`: same result shape and caller role as `private.self_reschedule`.
- `trace_api` reads `status`, `granted_pct`, `policy_max_pct`, `choice`, `decision_due_at` of `extra_time_requests` for its org-bound context, as it reads
  `invitations` today (`sessionGrant` needs it).
- Function bodies M3b re-derives carry the comment line `-- m3b:<function name>` as the first line of the body (`rls_m3b_bodies_live` checks it).

## Rules of the work
1. **Tests first.** Write the pgTAP for an object, run it red, commit (`test(m3b): ...`), implement, run green, commit (`feat(m3b): ...`). Small commits.
2. Never weaken, delete or skip an existing assertion. Section 12 names every existing assertion that may change; anything else that goes red means your
   SQL is wrong. In your report list each changed assertion with its reason.
3. Every new table: `org_id`, RLS on, separate policies per operation, explicit grants, guards `enable always`, composite FKs, an index for each FK and for
   each query named in the spec, allowed and denied cases per role (section 12's role list), one case per `typ`, NULL and malformed claims.
4. SECURITY DEFINER only where the spec says: `set search_path = ''`, every name qualified, EXECUTE revoked from `public, anon, authenticated, service_role`,
   then granted by name. No dynamic SQL.
5. Follow the style, comment density and error codes (`TRACE_GUARD: ...` 42501, `TRACE_APPEND_ONLY` P0001) of the M3a migrations. Replace constraints by
   asserted definition (the M3a `pg_get_constraintdef` pattern).
6. Test files copy the preamble style of `rls_m3a_gateway.test.sql` (or the generator in `docs/progress/m3a-wave0-drafts/pgtap/`): synthetic data only, no real
   address (`@example.test`).
7. A migration comment says why, briefly, and names the spec row. No dates in the future, no personal data.
8. If something touches CLAUDE.md rules 1 to 9 and is unclear, leave it out and list it under "Questions". Otherwise choose what fits the spec best and list
   it under "Choices".
9. Conventional commits, every line at most 100 characters, ending with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Never `--no-verify`, never
   push, never touch another branch or worktree, never read `.env*`. Run `npx prettier --check` on what you changed.

## Done
Your new tests are green, and the full `node $S test <server>` run is green except failures caused by objects of the other writer or by files you do not
own (list them). `node scripts/check-migrations.mjs` and `node scripts/gen-catalog-tests.mjs --check` pass or their failure is explained.

## Report (under 700 words)
Branch and SHA; assertions per new file; the result of the last full run; changed existing assertions with reasons; lock order of every function that locks
more than one row; "Lead asks"; "Choices"; "Questions"; what is not done.

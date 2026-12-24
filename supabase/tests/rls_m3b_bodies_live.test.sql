-- rls_m3b_bodies_live (spec specs/m3b-candidate-experience.md §12, §13.1): every function that a M3b migration derives again
-- from an earlier one still has M3b's body. Each of those bodies starts with the line "-- m3b:<function name>", so a later
-- "create or replace" that was copied from an older body drops the line and fails here instead of undoing M3b in silence.
-- The names are written out: whoever derives one of these functions again keeps its line, and whoever drops one says so here.
-- Catalogue only, no data.
begin;
create temp table m3b_expected (file text, fn text);
insert into m3b_expected select 'm3b_runtime', unnest(array[
  'public.import_item_batch', 'private.integrity_results_guard', 'private.item_version_ready',
  'private.item_versions_guard', 'private.library_copy', 'private.media_link_grant',
  'private.media_objects_guard', 'private.media_view_grant', 'private.media_viewer_check',
  'public.publish_source_v2', 'private.quality_scores_pin_cutoff', 'private.responses_guard',
  'public.save_bank_draft', 'private.session_items_guard', 'private.sessions_guard',
  'private.test_versions_guard', 'private.test_versions_snapshot_digest']);
insert into m3b_expected select 'm3b_candidate', unnest(array[
  'private.cand_lobby', 'private.consent_mints_session', 'private.consents_guard', 'private.create_org',
  'private.invitations_book', 'private.invitations_guard', 'private.invitations_reschedule_event',
  'private.outbound_messages_audit', 'private.plan_messages', 'private.plan_one', 'private.plan_reminders', 'private.replan_stale_reminders', 'private.seed_org', 'private.sweep_pending',
  'private.test_versions_ruleset_seed']);
insert into m3b_expected values ('m3b_late_withdrawal', 'private.message_send_context'); -- and sessions_guard once more
insert into m3b_expected values ('m3b_notice_and_voice_template', 'private.blueprint_valid'); -- and test_versions_ruleset_seed once more
insert into m3b_expected values ('m3b_no_card_after_withdrawal', 'private.integrity_cards_guard');
-- live: every function of the four schemas, whether its body starts with its own marker, and whether it holds any marker.
create temp table m3b_live as
  select n.nspname || '.' || p.proname as fn,
    ltrim(p.prosrc, E' \r\n') ~ ('^-- m3b:' || p.proname || '\s*\n') as own_marker,
    p.prosrc ~ '-- m3b:' as any_marker
  from pg_catalog.pg_proc as p join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private', 'quality', 'integrity');
select plan(5);
select is((select string_agg(file || ':' || c, ' ' order by file) from (select file, count(distinct fn) as c from m3b_expected group by file) as x), 'm3b_candidate:15 m3b_late_withdrawal:1 m3b_no_card_after_withdrawal:1 m3b_notice_and_voice_template:1 m3b_runtime:17', 'subjects: the functions each migration derives again, each named once');
select is((select string_agg(e.fn, ' ' order by e.fn) from m3b_expected as e where not exists (select 1 from m3b_live as l where l.fn = e.fn)), null, 'none of them is missing');
select is((select string_agg(e.fn, ' ' order by e.fn) from m3b_expected as e join m3b_live as l on l.fn = e.fn where not l.own_marker), null, '§13.1: every one, each overload included, starts with its own marker: M3b''s body is live');
select is((select string_agg(l.fn, ' ' order by l.fn) from m3b_live as l where l.any_marker and not exists (select 1 from m3b_expected as e where e.fn = l.fn)), null, 'and every function that carries a marker is on the list');
-- The control: a body copied from before M3b is seen.
create or replace function private.invitations_book() returns trigger language plpgsql security definer set search_path = '' as $$ begin return null; end $$;
select is((select ltrim(p.prosrc, E' \r\n') ~ '^-- m3b:invitations_book\s*\n' from pg_catalog.pg_proc as p where p.oid = 'private.invitations_book()'::regprocedure), false, 'control: replacing one with an older body loses the marker');
select * from finish();
rollback;

-- The M4 bridge (specs/m4-capture-integrity.md 5.1 bridge-1, 12.2; docs/progress/m4-prep/bridge.md).
--
-- Every place in the database where M4 and M5 meet, once. Nothing here changes what a session, a test or a report does today:
-- new columns are empty, new tables have no writer yet, and the split functions list and seed exactly what they did.
--  1. New columns: typing and follow-up content, the two typed inputs of scoring, the bundle name, whether a probe was answered.
--  2. public.session_facts: the one path from the quality side to the integrity side (M4-23).
--  3. private.seed_org in three parts.
--  4. The sweep in three functions; private.sweep_mark and its stages for both milestones.
--  5. The job scopes of public.idempotency_keys.
--  6. responses_guard accepts text for a typing item.
--  7. test_versions_guard: a draft's notice may move under a marker; package version 4.
--
-- A body derived again keeps its first line "-- m3b:<name>" (rls_m3b_bodies_live) and gets "-- m4:<name>" as its second
-- (rls_m4_bodies_live). Each body below was derived from the newest migration that had one at fba3f648 (named above it).

-- BR-DB-5: a lock that is not free within 5 seconds ends the file, and nothing of it stays, instead of holding up every reader of
-- a table that a running test writes. `local`: only in this file's own transaction; the last statement checks that there was one.
set local lock_timeout = '5s';

-- ===== 1. Columns =====
-- 1a. Content of a bank item. Only the owner may write them until M5-b grants the bank's writers: `authenticated` has INSERT
-- and UPDATE on item_versions by column name, so a new column is closed by itself.
alter table public.item_versions
  -- 3 to 10 questions asked after the main answer of a voice item, written and approved by people (M4-28): an array of texts.
  add column follow_ups jsonb null,
  add column typing_passage text null check (char_length(typing_passage) between 200 and 1500),
  add column typing_seconds smallint null check (typing_seconds between 60 and 300),
  -- {"floorWpm", "targetWpm", "minAccuracyPermille"}, whole numbers (M5 spec 4.6).
  add column typing_benchmark jsonb null;

create function private.follow_ups_valid(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    case
      when jsonb_typeof(p_value) = 'array' and jsonb_array_length(p_value) between 3 and 10 then
        not exists (
          select 1 from jsonb_array_elements(p_value) as q
          where jsonb_typeof(q) is distinct from 'string' or char_length(btrim(q #>> '{}')) not between 1 and 300
        )
      else false
    end,
    false
  )
$$;
create function private.typing_benchmark_valid(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    case
      when jsonb_typeof(p_value) = 'object'
        and (select array_agg(k order by k) from jsonb_object_keys(p_value) as k)
          = array['floorWpm', 'minAccuracyPermille', 'targetWpm']::text[]
        and not exists (
          select 1 from jsonb_each(p_value) as e
          where jsonb_typeof(e.value) <> 'number' or (e.value #>> '{}')::numeric <> trunc((e.value #>> '{}')::numeric)
        ) then
        (p_value ->> 'floorWpm')::numeric between 0 and 200
        and (p_value ->> 'targetWpm')::numeric between 1 and 300
        and (p_value ->> 'floorWpm')::numeric < (p_value ->> 'targetWpm')::numeric
        and (p_value ->> 'minAccuracyPermille')::numeric between 1 and 1000
      else false
    end,
    false
  )
$$;
-- A CHECK runs with the rights of whoever writes the row: the roles that write item_versions need EXECUTE (as
-- mcq_options_valid). rls_roles lines 197 and 198 list them by name.
revoke execute on function private.follow_ups_valid(jsonb), private.typing_benchmark_valid(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function private.follow_ups_valid(jsonb), private.typing_benchmark_valid(jsonb)
  to authenticated, trace_authoring_worker;

-- item_versions_check (from 20261222110000): the shape of a typing item. Its instruction is the stem; it lives in the bank.
alter table public.item_versions drop constraint item_versions_check;
alter table public.item_versions
  add constraint item_versions_check check (
    (format = 'mcq' and options is not null and private.mcq_options_valid(options) and rubric_version_id is null)
    or (format = 'written' and options is null and rubric_version_id is not null)
    or (format = 'voice' and options is null and rubric_version_id is null and char_length(stem) <= 2000)
    or (format = 'typing' and options is null and rubric_version_id is null and char_length(stem) <= 2000)
  ),
  add constraint item_versions_typing_shape
    check (num_nonnulls(typing_passage, typing_seconds, typing_benchmark) = case when format = 'typing' then 3 else 0 end),
  add constraint item_versions_typing_benchmark check (typing_benchmark is null or private.typing_benchmark_valid(typing_benchmark)),
  add constraint item_versions_typing_bank check (format <> 'typing' or section_id is null),
  add constraint item_versions_follow_ups
    check (follow_ups is null or (format = 'voice' and private.follow_ups_valid(follow_ups)));
-- As a voice section: served once, in order.
alter table public.sections add constraint sections_typing_forward_only
  check (navigation is null or format <> 'typing' or navigation = 'forward_only');

-- 1b. The typed inputs of scoring. The SessionDO works them out and the mirror writes them (M4); the scorer reads them (M5).
alter table public.session_items add column assessable boolean null;
comment on column public.session_items.assessable is
  'False when the item could not be answered for a reason that is not the candidate''s choice (M5-11). Never the reason. Null (rows from before M4) reads as true. No app role reads it.';
alter table public.responses add column active_ms int null check (active_ms >= 0);
comment on column public.responses.active_ms is
  'Time from the first edit to the end of the item, without pauses and credited outages, by the server''s clock (M5 spec 4.6). Null for rows from before M4.';
grant insert (assessable) on public.session_items to trace_worker;
grant insert (active_ms) on public.responses to trace_worker;
-- session_items has had a column list for `authenticated` and trace_quality_worker since M3b (20261222110000:93-97), so
-- `assessable` is closed to both without a revoke. Which attempt counts is M5's question: M5-a grants `attempt`.
grant select (assessable) on public.session_items to trace_quality_worker;
-- responses: trace_quality_worker has SELECT on the whole table (20261014094801:1058), so it reads active_ms already.

-- 1c. Which set of rules a ruleset is made of (M4-2). Null and 'b1' mean today's. Nobody but the owner can write it yet; M4-a
-- adds the other pins and the move to 'b2'. It is here because the publish guard below, which M5 owns from now on, reads it.
alter table public.ruleset_versions add column integrity_bundle text null check (integrity_bundle in ('b1', 'b2'));

-- 1d. Whether the optional last question got an answer: written by the mirror (M4), read by M5's sweep, which could not see a
-- lost `probe_check` message otherwise.
alter table public.sessions add column probe_answered boolean null;
comment on column public.sessions.probe_answered is
  'Whether probe.json holds an answer (M4 spec 4.2). Null: no probe, or a session from before M4. No app role reads it.';
grant insert (probe_answered), update (probe_answered) on public.sessions to trace_worker;
grant select (probe_answered) on public.sessions to trace_quality_worker;

-- 1e. Which scoring rules a test version is scored by (M5 spec 5.2). Null: the rule of its package version, as today. M5-b pins it
-- at publish; it is here because M4's private.cand_status reads it (a voice test without one promises no report date).
alter table public.test_versions add column scoring_version text null
  check (scoring_version in ('d1-scoring-v1', 'm1-scoring-v1', 'm5-scoring-v1'));

-- ===== 2. public.session_facts (M4 spec 5.2) =====
create table public.session_facts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete restrict,
  workspace_id uuid not null,
  session_id uuid not null,
  -- The session-wide item number that events and signals use, not session_items.position; null for the whole session.
  session_position int null check (session_position between 1 and 200),
  kind text not null check (kind in ('grader_instruction', 'second_speaker', 'probe_consistency')),
  value int not null,
  source_version text not null,
  created_at timestamptz not null default now(),
  ordinal bigint generated always as identity,
  unique (org_id, id),
  constraint session_facts_once unique nulls not distinct (org_id, session_id, kind, session_position, source_version),
  -- A bounded whole number is all that can cross (rule 1): a count, a duration, one of three words.
  constraint session_facts_value check (case kind
    when 'grader_instruction' then value between 1 and 50
    when 'second_speaker' then value between 0 and 3600000
    when 'probe_consistency' then value between 0 and 2
  end),
  -- A fixed list per kind; a new source is a migration.
  constraint session_facts_source check (case kind
    when 'grader_instruction' then source_version in ('injection-v1')
    when 'second_speaker' then source_version in ('stt-v1')
    when 'probe_consistency' then source_version in ('consistency-v1')
  end),
  -- Each of the three is about one item. The column stays nullable for a later kind about the whole session.
  constraint session_facts_per_item check (kind not in ('grader_instruction', 'second_speaker', 'probe_consistency')
    or session_position is not null),
  foreign key (org_id, session_id, workspace_id) references public.sessions (org_id, id, workspace_id) on delete restrict
);
comment on table public.session_facts is
  'Neutral facts from the quality side for the integrity side (rule 1): fixed kinds, counts and durations, never a score. The row with the highest ordinal per kind and item counts; a correction is a new source_version.';
create index session_facts_workspace_idx on public.session_facts (org_id, workspace_id);
alter table public.session_facts enable row level security;

create function private.session_facts_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state text;
begin
  if current_setting('role') is distinct from 'trace_quality_worker' then
    raise exception 'TRACE_GUARD: session facts are written by the scoring worker only' using errcode = '42501';
  end if;
  if new.workspace_id is not null then
    raise exception 'TRACE_GUARD: the workspace is copied from the session' using errcode = '42501';
  end if;
  select s.workspace_id, s.state into new.workspace_id, v_state
  from public.sessions as s where s.org_id = new.org_id and s.id = new.session_id;
  if not found then
    raise exception 'TRACE_GUARD: session not found' using errcode = '23503';
  end if;
  if v_state not in ('submitted', 'auto_submitted') then
    raise exception 'TRACE_GUARD: only a submitted session has facts' using errcode = '42501';
  end if;
  if private.withdrawn_under_lock(new.org_id, new.session_id) then
    raise exception 'TRACE_GUARD: a withdrawn candidate has no new facts' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke execute on function private.session_facts_guard() from public, anon, authenticated, service_role;
create trigger session_facts_guard before insert on public.session_facts
  for each row execute function private.session_facts_guard();
create trigger session_facts_append_only before update or delete on public.session_facts
  for each row execute function private.session_notes_append_only();
create trigger session_facts_no_truncate before truncate on public.session_facts
  for each statement execute function private.session_notes_append_only();
alter table public.session_facts enable always trigger session_facts_guard;
alter table public.session_facts enable always trigger session_facts_append_only;
alter table public.session_facts enable always trigger session_facts_no_truncate;
-- As session_disconnects (20261211010000:267-290): the owner keeps UPDATE on one column, which foreign key checks need, and
-- TRUNCATE, so that TRUNCATE consents CASCADE ends at the append-only triggers and not at a permission error.
revoke update, delete on public.session_facts from postgres;
grant update (kind) on public.session_facts to postgres;

-- workspace_id is not granted: a supplied value fails loudly. The two roles are the whole path, one way.
grant insert (id, org_id, session_id, session_position, kind, value, source_version) on public.session_facts to trace_quality_worker;
grant select on public.session_facts to trace_integrity_worker;
create policy session_facts_insert_quality_worker on public.session_facts for insert to trace_quality_worker
  with check (org_id = (select private.job_org_id()));
create policy session_facts_select_integrity_worker on public.session_facts for select to trace_integrity_worker
  using (org_id = (select private.job_org_id()));
-- The writer cannot read the table, so it uses `on conflict do nothing` with no target and no RETURNING. That works without
-- SELECT under RLS; a named target or RETURNING is refused (rls_m4_facts, run on 2026-12-23).

-- ===== 3. private.seed_org in three parts =====
-- seed_org keeps the policy row and the notices v1 and v2; each side seeds its own rows in its own function. seed_org calls
-- both, so neither may ever name the other side's schema: seed_org_quality never names quality.* (MT-5b follows the calls).
-- Rows that only the library org has (M5's grader configs) are inserted by their migration, never here.
create function private.seed_org_integrity(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rules jsonb := '[{"family":"paste","id":"D1-PASTE","kinds":["paste","drop"],"severity":"medium","tier":"T3",'
    || '"validated":true},{"family":"input_origin","id":"D1-UNTRUSTED-INPUT","kinds":["untrusted_input"],'
    || '"severity":"hard","tier":"T3","untrusted":true,"validated":true},{"family":"focus","id":"D1-TAB-HIDDEN",'
    || '"kinds":["tab_hidden"],"minDurationMs":3000,"severity":"soft","tier":"T3","validated":false},'
    || '{"family":"focus","id":"D1-FULLSCREEN-EXIT","kinds":["fullscreen_exit"],"severity":"soft","tier":"T3",'
    || '"validated":false}]';
begin
  -- content_sha256 = SHA-256 of the canonical JSON (sorted keys) of the whole d1-v1 rule table
  -- (version, coverageFloorPermille, coveragePhotoMissingFactorPermille, families, rules), D1 spec 5.2.
  insert into integrity.band_rule_versions (org_id, version_no, families, coverage_floor_permille,
      coverage_photo_missing_factor_permille, rules, content_sha256)
    values (p_org_id, 1, array['paste', 'input_origin', 'focus'], 700, 750, v_rules,
      'c862bf653c6284fbb4d2319c923cd1c8aa28bcc40a2a61ccbc10d6e6af96ca0e')
    on conflict do nothing;
end
$$;
create function private.seed_org_quality(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_criteria jsonb := '[{"id":"c1","label":"Answers the question asked","max_points":4,'
    || '"anchors":{"0":"Does not answer","2":"Partly answers","4":"Fully answers"}}]';
begin
  insert into public.rubric_versions (org_id, rubric_key, version_no, criteria, content_sha256)
    values (p_org_id, 'default', 1, v_criteria, encode(sha256(convert_to(v_criteria::text, 'UTF8')), 'hex'))
    on conflict do nothing;
end
$$;
revoke execute on function private.seed_org_integrity(uuid), private.seed_org_quality(uuid)
  from public, anon, authenticated, service_role;
-- seed_org (from 20261222120000).
create or replace function private.seed_org(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:seed_org
-- m4:seed_org
declare
  v_notice text := 'Synthetic D1 candidate notice, version 1. This assessment records an Answer Quality score and, '
    || 'separately, integrity signals with evidence. No decision is made automatically. You may respond to any '
    || 'integrity flag before a decision is made.';
  -- NOTICE V2 TEXT
  v_notice_en text := $notice$Before you start: exactly what is recorded

{{fiduciaryName}} uses Trace for this test. You will see the same report as the employer, and you can respond to anything it shows. A person makes every decision.

[[record]] We record
- your answers, as you type or choose them, and the time of each change
- your spoken answers, in voice questions only: the microphone is on only while you record an answer, and for a short sound check that stays on your device. We also note how long you prepared, and how soon you began to speak
- one photo at the start, with the background blurred on your device before it is sent
{{recordedSignals}}
- the text in your scratchpad, which is kept with your answers and never graded
- notes you add with one tap, such as "someone entered the room", and when you open the help panel
- each time you open the test or log in to it again, breaks in your connection, and the results of the device check: your browser, the speed of your device and connection, how you type, and whether a camera and a microphone work
- a request for an accommodation or extra time: the employer sees that an accommodation was applied and how much extra time was asked for, never which accommodation or why
{{notedSignals}}

[[never]] We never
- guess your emotions, stress or personality
- create a face or voice template
- record your full session on video, or send any other picture or sound from your camera or microphone
- reject you automatically
- train models on your data

[[access]] Who sees it, and for how long
- {{fiduciaryName}} decides why your data is used. Its hiring team sees your report. Trace runs the test on its behalf and uses the data only for that.
- Photos are deleted 30 days after the decision.
- Voice answers are kept until 30 days after the decision, and for 90 days at most.
- Records of what happened during the test are kept for 12 months.

[[rights]] Your rights
- You will see the same report as the employer and can respond to anything it shows.
- You can withdraw at any time with the Withdraw button. Closing this page or losing power does not withdraw you: you can come back with your link.
- If you withdraw, the test ends, no result is produced after that, and your answers and recordings are deleted within 30 days.
- You can ask to see, correct or delete your data, or complain about how it is used: write to {{grievanceContact}}.

[[full]] Full notice
Who is responsible: {{fiduciaryName}} is responsible for your data in this test (the data fiduciary). Trace processes it on its behalf (the data processor).
Why the data is used: to check your answers, to show whether something during the test needs a person to look at it, and to give you and the employer the same report. It is not used for anything else.
Two separate results: the quality of your answers and the notes about how the test went are kept apart. One never changes the other.
If something needs a closer look: a person reviews it. Before any decision that relies on it, you are told what it is and have 72 hours to respond, and a different person makes the final decision.
What leaves your device: your answers, your scratchpad, the start photo, your voice answers and the events listed above. Everything else from your camera and microphone stays on your device.
Pasted text: only the length and time of a paste are recorded as an event. Text you are allowed to paste becomes part of your answer.
Contact details: your name, your email address and, if the employer gave it, your phone number come from the employer and are used to send you the test link, one-time codes and messages about this test.
Your choice: taking part is your choice. If you do not agree, do not continue. Contact the employer if you want another way to be assessed.
Complaints: write to {{grievanceContact}}. If you are not satisfied with the answer, you can complain to the Data Protection Board of India.
This test is only for people aged 18 or over.$notice$;
  v_notice_hi text := $notice$शुरू करने से पहले: ठीक-ठीक क्या रिकॉर्ड होता है

{{fiduciaryName}} इस टेस्ट के लिए Trace का उपयोग करता है। आपको वही रिपोर्ट दिखेगी जो नियोक्ता को दिखती है, और उसमें दिखाई गई किसी भी बात पर आप जवाब दे सकते हैं। हर फ़ैसला एक व्यक्ति करता है।

[[record]] हम क्या रिकॉर्ड करते हैं
- आपके उत्तर, जैसे-जैसे आप उन्हें लिखते या चुनते हैं, और हर बदलाव का समय
- आपके बोले गए उत्तर, केवल आवाज़ वाले प्रश्नों में: माइक्रोफ़ोन केवल उत्तर रिकॉर्ड करते समय चालू रहता है, और एक छोटी आवाज़ जाँच के लिए, जो आपके डिवाइस पर ही रहती है। हम यह भी दर्ज करते हैं कि आपने कितनी देर तैयारी की और कितनी जल्दी बोलना शुरू किया
- शुरू में एक फ़ोटो, जिसका बैकग्राउंड भेजने से पहले आपके डिवाइस पर ही धुंधला कर दिया जाता है
{{recordedSignals}}
- आपके स्क्रैचपैड का टेक्स्ट, जो आपके उत्तरों के साथ रखा जाता है और जिस पर कभी अंक नहीं दिए जाते
- एक टैप से जोड़े गए आपके नोट, जैसे "कोई कमरे में आया", और आपने सहायता पैनल कब खोला
- आप हर बार जब टेस्ट खोलते हैं या उसमें फिर से लॉग इन करते हैं, आपके कनेक्शन में आई रुकावटें, और डिवाइस जाँच के नतीजे: आपका ब्राउज़र, आपके डिवाइस और कनेक्शन की गति, आप कैसे टाइप करते हैं, और कैमरा व माइक्रोफ़ोन काम करते हैं या नहीं
- विशेष सुविधा या अतिरिक्त समय का अनुरोध: नियोक्ता को केवल यह दिखता है कि कोई सुविधा दी गई और कितना अतिरिक्त समय माँगा गया, यह कभी नहीं कि कौन-सी सुविधा या क्यों
{{notedSignals}}

[[never]] हम कभी नहीं करते
- आपकी भावनाओं, तनाव या व्यक्तित्व का अनुमान लगाना
- चेहरे या आवाज़ का टेम्पलेट बनाना
- आपके पूरे सत्र का वीडियो रिकॉर्ड करना, या आपके कैमरे या माइक्रोफ़ोन से कोई और तस्वीर या आवाज़ भेजना
- आपको अपने-आप अस्वीकार करना
- आपके डेटा पर मॉडल को प्रशिक्षित करना

[[access]] इसे कौन देखता है, और कितने समय तक
- आपके डेटा का उपयोग क्यों हो, यह {{fiduciaryName}} तय करता है। उसकी भर्ती टीम आपकी रिपोर्ट देखती है। Trace उसकी ओर से टेस्ट चलाता है और डेटा का उपयोग केवल इसी के लिए करता है।
- फ़ोटो फ़ैसले के 30 दिन बाद हटा दी जाती हैं।
- आवाज़ वाले उत्तर फ़ैसले के 30 दिन बाद तक, और ज़्यादा से ज़्यादा 90 दिन तक रखे जाते हैं।
- टेस्ट के दौरान क्या हुआ, इसके रिकॉर्ड 12 महीने तक रखे जाते हैं।

[[rights]] आपके अधिकार
- आपको वही रिपोर्ट दिखेगी जो नियोक्ता को दिखती है, और उसमें दिखाई गई किसी भी बात पर आप जवाब दे सकते हैं।
- आप "सहमति वापस लें" बटन से किसी भी समय अपनी सहमति वापस ले सकते हैं। यह पेज बंद करने या बिजली जाने से सहमति वापस नहीं होती: आप अपने लिंक से वापस आ सकते हैं।
- सहमति वापस लेने पर टेस्ट समाप्त हो जाता है, उसके बाद कोई नतीजा नहीं बनता, और आपके उत्तर और रिकॉर्डिंग 30 दिनों के भीतर हटा दी जाती हैं।
- आप अपना डेटा देखने, सुधारने या हटाने के लिए कह सकते हैं, या उसके उपयोग के बारे में शिकायत कर सकते हैं: {{grievanceContact}} पर लिखें।

[[full]] पूरी सूचना
कौन ज़िम्मेदार है: इस टेस्ट में आपके डेटा के लिए {{fiduciaryName}} ज़िम्मेदार है (डेटा फ़िड्यूशरी)। Trace उसकी ओर से डेटा को प्रोसेस करता है (डेटा प्रोसेसर)।
डेटा का उपयोग क्यों होता है: आपके उत्तरों को जाँचने के लिए, यह दिखाने के लिए कि टेस्ट के दौरान किसी बात को एक व्यक्ति के देखने की ज़रूरत है या नहीं, और आपको और नियोक्ता को एक ही रिपोर्ट देने के लिए। इसका उपयोग किसी और काम के लिए नहीं होता।
दो अलग नतीजे: आपके उत्तरों की गुणवत्ता और टेस्ट कैसा रहा, इसके नोट अलग-अलग रखे जाते हैं। एक से दूसरा कभी नहीं बदलता।
अगर किसी बात को ध्यान से देखना ज़रूरी हो: एक व्यक्ति उसे देखता है। उस पर आधारित किसी भी फ़ैसले से पहले आपको बताया जाता है कि वह क्या है और जवाब देने के लिए 72 घंटे मिलते हैं, और अंतिम फ़ैसला कोई दूसरा व्यक्ति करता है।
आपके डिवाइस से क्या बाहर जाता है: आपके उत्तर, आपका स्क्रैचपैड, शुरू की फ़ोटो, आपके आवाज़ वाले उत्तर और ऊपर लिखी घटनाएँ। आपके कैमरे और माइक्रोफ़ोन का बाकी सब कुछ आपके डिवाइस पर ही रहता है।
पेस्ट किया गया टेक्स्ट: घटना के रूप में केवल पेस्ट की लंबाई और समय रिकॉर्ड होता है। जिस टेक्स्ट को पेस्ट करने की अनुमति है, वह आपके उत्तर का हिस्सा बन जाता है।
संपर्क जानकारी: आपका नाम, ईमेल पता और, अगर नियोक्ता ने दिया हो, फ़ोन नंबर नियोक्ता से मिलता है और इसका उपयोग आपको टेस्ट का लिंक, एक बार के कोड और इस टेस्ट के बारे में संदेश भेजने के लिए होता है।
आपकी मर्ज़ी: भाग लेना आपकी मर्ज़ी है। अगर आप सहमत नहीं हैं, तो आगे न बढ़ें। अगर आप किसी और तरीके से मूल्यांकन चाहते हैं, तो नियोक्ता से संपर्क करें।
शिकायतें: {{grievanceContact}} पर लिखें। अगर आप जवाब से संतुष्ट नहीं हैं, तो आप भारतीय डेटा संरक्षण बोर्ड से शिकायत कर सकते हैं।
यह टेस्ट केवल 18 वर्ष या उससे अधिक उम्र के लोगों के लिए है।$notice$;
begin
  insert into public.notice_versions (org_id, notice_key, version, language, body_template, template_sha256)
    select p_org_id, 'candidate-notice', n.version, n.language, n.body, encode(sha256(convert_to(n.body, 'UTF8')), 'hex')
    from (values (1, 'en', v_notice), (2, 'en', v_notice_en), (2, 'hi', v_notice_hi)) as n(version, language, body)
    on conflict do nothing;
  perform private.seed_org_integrity(p_org_id);
  perform private.seed_org_quality(p_org_id);
  -- The legal name starts as the org's name, on one line and without what the notice refuses (orgs.name allows it): invisible
  -- marks go first, so removing one cannot join two halves of a marker; the rest becomes a space. A name
  -- with nothing left becomes the slug, so creating an org never fails here.
  insert into public.org_policies (org_id, fiduciary_legal_name)
    select o.id, case when x.name ~ '[[:alnum:]]' then x.name else o.slug end
    from public.orgs as o
    cross join lateral (select btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(o.name,
      '[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufff8\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0000-\U000e0fff]', '', 'g'), '([\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]{5})[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]+', '\1', 'g'),
      '[\u0001-\u001f\u007f-\u009f\u2028\u2029]|\{\{|\}\}|\[\[|\]\]', ' ', 'g'), '\s+', ' ', 'g')) as name) as x
    where o.id = p_org_id
    on conflict do nothing;
end
$$;

-- ===== 4. The sweep =====
-- 4a. The stages of both milestones. A mark is a hint for 3 hours, never a state.
alter table private.sweep_marks drop constraint sweep_marks_stage_check;
alter table private.sweep_marks add constraint sweep_marks_stage_check check (stage in (
  'session_mirror', 'quality_score', 'integrity_band',
  'media_check', 'match_keys', 'match_compare',
  'scoring_fast', 'transcribe', 'grade', 'probe_check', 'speaking', 'scoring_final'));

-- 4b. private.sweep_mark (from 20261222090000:32-67): the two scoring roles may mark too, each its own side's stages. The jobs
-- cron goes on marking as trace_worker, which keeps the three stages it has today.
-- sweep_mark (from 20261222090000).
create or replace function private.sweep_mark(p_marks jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
-- m4:sweep_mark
declare
  v_marked int;
begin
  if jsonb_typeof(p_marks) is distinct from 'array' then
    raise exception 'TRACE_GUARD: sweep marks are an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_marks) > 500 then
    raise exception 'TRACE_GUARD: too many sweep marks' using errcode = '22023';
  end if;
  if (current_setting('role') = 'trace_quality_worker' and exists (
    select 1 from jsonb_to_recordset(p_marks) as x(stage text)
    where x.stage is null or x.stage not in ('quality_score', 'scoring_fast', 'transcribe', 'grade', 'probe_check',
      'speaking', 'scoring_final')
  )) or (current_setting('role') = 'trace_integrity_worker' and exists (
    select 1 from jsonb_to_recordset(p_marks) as x(stage text)
    where x.stage is null or x.stage not in ('integrity_band', 'media_check', 'match_keys', 'match_compare')
  )) or (current_setting('role') = 'trace_worker' and exists (
    -- The cron marks the three it replays through the mirror queue, as before; the new ones are marked by their side alone. A
    -- stage nobody knows is the table's to refuse, as before.
    select 1 from jsonb_to_recordset(p_marks) as x(stage text)
    where x.stage in ('media_check', 'match_keys', 'match_compare', 'scoring_fast', 'transcribe', 'grade', 'probe_check',
      'speaking', 'scoring_final')
  )) then
    raise exception 'TRACE_GUARD: a worker marks the stages of its own side' using errcode = '42501';
  end if;
  insert into private.sweep_marks as m (org_id, session_id, stage, marked_at)
  select s.org_id, s.session_id, s.stage, now()
  from (
    select distinct i.id, x.org_id, x.session_id, x.stage
    from jsonb_to_recordset(p_marks) as x(org_id uuid, session_id uuid, stage text)
    join public.invitations as i on i.org_id = x.org_id and i.session_id = x.session_id
  ) as s
  order by s.id, s.stage
  on conflict (org_id, session_id, stage) do update set marked_at = excluded.marked_at;
  get diagnostics v_marked = row_count;
  delete from private.sweep_marks as d
  using (
    select e.org_id, e.session_id, e.stage
    from private.sweep_marks as e
    where e.marked_at <= now() - interval '3 hours'
    for update skip locked
  ) as old
  where d.org_id = old.org_id and d.session_id = old.session_id and d.stage = old.stage;
  return v_marked;
end
$$;
grant execute on function private.sweep_mark(jsonb) to trace_quality_worker, trace_integrity_worker;

-- 4c. private.sweep_pending in three (from 20261222120000:2433-2531). Each lists one stage, oldest first, and takes its own
-- limit; the cron takes one row of each in turn, as the old round-robin did (workers/jobs/src/sweep/pending.ts). The old
-- function is dropped and not kept as a wrapper: M4 and M5 will read integrity.* and quality.* in theirs, and one function
-- that reaches both breaks rule 1 (MT-5b).
create function private.sweep_pending_mirror(p_limit int)
returns table (org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.org_id, p.session_id, p.ruleset_version_id, p.stage
  from (
    -- A started invitation without a sessions row has no policy yet: conn-v1, the only one, gives the credit cap.
    select i.org_id, i.session_id, v.ruleset_version_id, 'session_mirror'::text as stage, i.started_at as age_at
    from public.invitations as i
    join public.test_versions as v on v.org_id = i.org_id and v.id = i.test_version_id
    where i.status = 'started'
      and i.session_id is not null
      and i.started_at is not null
      and i.started_at
        + make_interval(secs => v.total_time_seconds + v.total_time_seconds * coalesce((
            select x.granted_pct from public.extra_time_requests as x where x.org_id = i.org_id and x.invitation_id = i.id
          ), 0) / 100 + (select c.credit_max_seconds from private.conn_policy('conn-v1') as c) + 60 + 900)
        + interval '15 minutes' < now()
      and not exists (select 1 from public.sessions as s where s.org_id = i.org_id and s.id = i.session_id)
      and not exists (
        select 1 from private.sweep_marks as m
        where m.org_id = i.org_id and m.session_id = i.session_id and m.stage = 'session_mirror' and m.marked_at > now() - interval '3 hours'
      )
    union all
    -- The first bound lets sessions_in_progress_deadline_idx serve the scan; the second is the exact one.
    select s.org_id, s.id, s.ruleset_version_id, 'session_mirror'::text, s.server_deadline_at
    from public.sessions as s
    cross join lateral private.conn_policy(s.connectivity_policy) as c
    where s.state = 'in_progress'
      and s.server_deadline_at < now() - interval '31 minutes'
      and s.server_deadline_at + make_interval(secs => c.credit_max_seconds + 60 + 900) + interval '15 minutes' < now()
      and not exists (
        select 1 from private.sweep_marks as m
        where m.org_id = s.org_id and m.session_id = s.id and m.stage = 'session_mirror' and m.marked_at > now() - interval '3 hours'
      )
  ) as p
  order by p.age_at, p.org_id, p.session_id
  limit greatest(coalesce(p_limit, 0), 0)
$$;

create function private.sweep_pending_scoring(p_limit int)
returns table (org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.org_id, s.id, s.ruleset_version_id, 'quality_score'::text
  from public.sessions as s
  where s.state in ('submitted', 'auto_submitted')
    and coalesce(s.submitted_at, s.server_deadline_at) + interval '15 minutes' < now()
    and not exists (
      select 1 from public.withdrawal_requests as w where w.org_id = s.org_id and w.invitation_id = s.invitation_id
    )
    and not exists (select 1 from public.quality_cards as q where q.org_id = s.org_id and q.session_id = s.id)
    -- M3b W1-1: until M5 scores speech and typing, a test with such a section gets no quality score.
    and not exists (
      select 1 from public.sections as v
      where v.org_id = s.org_id and v.test_version_id = s.test_version_id and v.format in ('voice', 'typing')
    )
    and not exists (
      select 1 from private.sweep_marks as m
      where m.org_id = s.org_id and m.session_id = s.id and m.stage = 'quality_score' and m.marked_at > now() - interval '3 hours'
    )
  order by coalesce(s.submitted_at, s.server_deadline_at), s.org_id, s.id
  limit greatest(coalesce(p_limit, 0), 0)
$$;

create function private.sweep_pending_integrity(p_limit int)
returns table (org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.org_id, s.id, s.ruleset_version_id, 'integrity_band'::text
  from public.sessions as s
  where s.state in ('submitted', 'auto_submitted')
    and coalesce(s.submitted_at, s.server_deadline_at) + interval '15 minutes' < now()
    and not exists (
      select 1 from public.withdrawal_requests as w where w.org_id = s.org_id and w.invitation_id = s.invitation_id
    )
    and (
      not exists (
        select 1 from public.integrity_cards as c
        where c.org_id = s.org_id and c.session_id = s.id and c.ruleset_version_id = s.ruleset_version_id
      )
      or (
        exists (
          select 1 from public.integrity_cards as c
          where c.org_id = s.org_id and c.session_id = s.id and c.review_state = 'awaiting_quality'
        )
        and exists (select 1 from public.quality_cards as q where q.org_id = s.org_id and q.session_id = s.id)
      )
    )
    and not exists (
      select 1 from private.sweep_marks as m
      where m.org_id = s.org_id and m.session_id = s.id and m.stage = 'integrity_band' and m.marked_at > now() - interval '3 hours'
    )
  order by coalesce(s.submitted_at, s.server_deadline_at), s.org_id, s.id
  limit greatest(coalesce(p_limit, 0), 0)
$$;
drop function private.sweep_pending(int);
revoke execute on function private.sweep_pending_mirror(int), private.sweep_pending_scoring(int), private.sweep_pending_integrity(int)
  from public, anon, authenticated, service_role;
grant execute on function private.sweep_pending_mirror(int) to trace_worker;
grant execute on function private.sweep_pending_scoring(int) to trace_quality_worker;
grant execute on function private.sweep_pending_integrity(int) to trace_integrity_worker;

-- ===== 5. Job scopes (from 20261014094801:1096-1103) =====
alter policy idempotency_keys_select_quality_worker on public.idempotency_keys
  using (scope in ('quality_score', 'scoring_fast', 'transcribe', 'grade', 'probe_check', 'speaking', 'scoring_final')
    and org_id = (select private.job_org_id()));
alter policy idempotency_keys_insert_quality_worker on public.idempotency_keys
  with check (scope in ('quality_score', 'scoring_fast', 'transcribe', 'grade', 'probe_check', 'speaking', 'scoring_final')
    and org_id = (select private.job_org_id()));
alter policy idempotency_keys_select_integrity_worker on public.idempotency_keys
  using (scope in ('integrity_band', 'media_check', 'match_keys', 'match_compare') and org_id = (select private.job_org_id()));
alter policy idempotency_keys_insert_integrity_worker on public.idempotency_keys
  with check (scope in ('integrity_band', 'media_check', 'match_keys', 'match_compare') and org_id = (select private.job_org_id()));

-- ===== 6. responses_guard (from 20261222110000:2045-2081) =====
-- responses_guard (from 20261222110000).
create or replace function private.responses_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:responses_guard
-- m4:responses_guard
declare
  v_format public.section_format;
  v_served timestamptz;
begin
  if tg_op = 'UPDATE' then
    raise exception 'TRACE_GUARD: responses are insert-only' using errcode = '42501';
  end if;
  if current_setting('role') is distinct from 'trace_worker' then
    raise exception 'TRACE_GUARD: responses are written by the mirror only' using errcode = '42501';
  end if;
  select i.format, si.served_at into v_format, v_served
  from public.session_items as si
  join public.item_versions as i on i.org_id = si.org_id and i.id = si.item_version_id
  where si.org_id = new.org_id and si.id = new.session_item_id and si.session_id = new.session_id;
  if not found then
    raise exception 'TRACE_GUARD: session item not found' using errcode = '23503';
  end if;
  if v_served is null then
    raise exception 'TRACE_GUARD: an item that was not served has no response' using errcode = '42501';
  end if;
  if v_format = 'voice' then
    raise exception 'TRACE_GUARD: a voice answer is a recording, not a response' using errcode = '42501';
  end if;
  if (v_format in ('written', 'typing')) is distinct from (new.answer_kind = 'text') then
    raise exception 'TRACE_GUARD: the answer kind does not match the item format' using errcode = '42501';
  end if;
  return new;
end
$$;

-- ===== 7. test_versions_guard (from 20261222110000:1446-1839). M5 owns this function from here on. =====
-- test_versions_guard (from 20261222110000).
create or replace function private.test_versions_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:test_versions_guard
-- m4:test_versions_guard
declare
  v_ws uuid;
  v_band uuid;
  v_uid uuid := (select auth.uid());
  v_member uuid;
  v_role public.org_role;
  v_settings jsonb;
  v_catalog text;
  v_bundle text;
  v_v2 boolean;
  v_timed int;
  v_sections int;
begin
  if tg_op = 'INSERT' then
    -- Lock the test row: serialises version_no assignment and the one-open-draft rule with other inserts.
    select t.workspace_id into v_ws
    from public.tests as t where t.org_id = new.org_id and t.id = new.test_id for no key update;
    if not found then
      raise exception 'TRACE_GUARD: test not found' using errcode = '23503';
    end if;
    if new.status is distinct from 'draft' then
      raise exception 'TRACE_GUARD: a test version starts as a draft' using errcode = '42501';
    end if;
    new.workspace_id := v_ws;
    new.created_by := case when private.is_operator() then new.created_by else v_uid end;  -- as tests_guard (m-1)
    new.published_at := null;
    new.published_by := null;
    if new.version_no is null then
      select coalesce(max(v.version_no), 0) + 1 into new.version_no
      from public.test_versions as v where v.org_id = new.org_id and v.test_id = new.test_id;
    end if;
    -- The M1 columns are set by test_versions_m1_insert (below), so this insert path still runs on a D1-shaped row.
    return new;
  end if;

  -- UPDATE (DELETE has its own trigger).
  if new.id is distinct from old.id or new.org_id is distinct from old.org_id
    or new.workspace_id is distinct from old.workspace_id or new.test_id is distinct from old.test_id
    or new.version_no is distinct from old.version_no or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at
    or new.ruleset_version_id is distinct from old.ruleset_version_id
    or (new.notice_version_id is distinct from old.notice_version_id
      and not (old.status = 'draft' and new.status = 'draft'
        and current_setting('trace.bundle_move', true) is not distinct from new.id::text)) then
    raise exception 'TRACE_GUARD: test version id, org, workspace, test, number, creator and pins are immutable'
      using errcode = '42501';
  end if;

  if old.status = 'retired' then
    if new is distinct from old then
      raise exception 'TRACE_GUARD: a retired test version is terminal' using errcode = '42501';
    end if;
    return new;
  end if;

  if old.status = 'published' then
    if new.status = 'published' then
      -- Even an identical update is refused, so a second (racing) publisher gets an error, not a silent no-op.
      raise exception 'TRACE_GUARD: a published test version is frozen' using errcode = '42501';
    elsif new.status = 'retired' then
      if new.total_time_seconds is distinct from old.total_time_seconds
        or new.quality_cutoff is distinct from old.quality_cutoff
        or new.content_sha256 is distinct from old.content_sha256
        or new.published_at is distinct from old.published_at
        or new.published_by is distinct from old.published_by
        -- R5-33: the M1 columns freeze with the version.
        or new.min_pool_ratio is distinct from old.min_pool_ratio
        or new.package_version is distinct from old.package_version
        or new.role_template_version_id is distinct from old.role_template_version_id
        -- M4 bridge: what the version is scored by freezes too, and M5-b pins it at publish.
        or new.scoring_version is distinct from old.scoring_version then
        raise exception 'TRACE_GUARD: a published test version is frozen' using errcode = '42501';
      end if;
      return new;
    end if;
    raise exception 'TRACE_GUARD: status change not allowed' using errcode = '42501';
  end if;

  -- old.status = 'draft'
  new.min_pool_ratio := old.min_pool_ratio;
  new.package_version := old.package_version;
  new.role_template_version_id := old.role_template_version_id;
  if new.status = 'draft' then
    new.published_at := null;
    new.published_by := null;
    return new;
  end if;
  if new.status <> 'published' then
    raise exception 'TRACE_GUARD: status change not allowed' using errcode = '42501';
  end if;

  -- Publish. The row lock taken before this trigger fired serialises concurrent publishes of this version; the
  -- tests row lock also serialises against a concurrent draft insert (M0b D9 pattern).
  perform 1 from public.tests as t where t.org_id = new.org_id and t.id = new.test_id for no key update;
  if new.content_sha256 is null then
    raise exception 'TRACE_GUARD: publish needs the content hash' using errcode = '42501';
  end if;
  if new.ruleset_version_id is null or new.notice_version_id is null then
    raise exception 'TRACE_GUARD: publish needs the pinned ruleset and notice' using errcode = '42501';
  end if;
  select r.band_rule_version_id, r.settings, r.catalog_version, r.integrity_bundle
    into v_band, v_settings, v_catalog, v_bundle
  from public.ruleset_versions as r where r.org_id = new.org_id and r.id = new.ruleset_version_id
  for share;
  if v_band is null then
    raise exception 'TRACE_GUARD: publish needs a ruleset with a band rule version' using errcode = '42501';
  end if;
  if not exists (select 1 from public.sections as s where s.org_id = new.org_id and s.test_version_id = new.id) then
    raise exception 'TRACE_GUARD: publish needs at least one section' using errcode = '42501';
  end if;
  -- B-15: a spoken question always comes from a pool, so a retake can ask another one. Checked before the next rule,
  -- which would only say that the section has no item (a voice item is never inline).
  if exists (
    select 1 from public.sections as s
    where s.org_id = new.org_id and s.test_version_id = new.id and s.format = 'voice' and s.pool_id is null
  ) then
    raise exception 'TRACE_GUARD: a voice section draws from a pool' using errcode = '42501';
  end if;
  -- R2-1: replaces D1's "every section has an item": an inline section has its items, a pool section has none of its
  -- own and draws from its pool.
  if exists (
    select 1 from public.sections as s
    where s.org_id = new.org_id and s.test_version_id = new.id and s.pool_id is null
      and not exists (select 1 from public.item_versions as i where i.org_id = s.org_id and i.section_id = s.id)
  ) then
    raise exception 'TRACE_GUARD: every section needs at least one item' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.sections as s
    where s.org_id = new.org_id and s.test_version_id = new.id and s.pool_id is not null
      and exists (select 1 from public.item_versions as i where i.org_id = s.org_id and i.section_id = s.id)
  ) then
    raise exception 'TRACE_GUARD: a section either serves its own items or draws from one pool' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.sections as s
    join public.pools as p on p.org_id = s.org_id and p.id = s.pool_id
    where s.org_id = new.org_id and s.test_version_id = new.id and (p.status <> 'active' or p.format <> s.format)
  ) then
    raise exception 'TRACE_GUARD: a section draws from an active pool of its format' using errcode = '42501';
  end if;
  -- E4 (a pool section needs at least draw_count approved items) is checked on the written snapshot below (DB-M1-9), so
  -- a pool change committed between a check and the snapshot cannot leave a section short.
  if exists (
    select 1 from public.item_versions as i
    where i.org_id = new.org_id and i.test_version_id = new.id and i.format = 'mcq'
      and not exists (
        select 1
        from public.item_answer_keys as k, jsonb_array_elements(i.options) as o
        where k.org_id = i.org_id and k.item_version_id = i.id and o ->> 'id' = k.key ->> 'option_id'
      )
  ) then
    raise exception 'TRACE_GUARD: every multiple-choice item needs a valid answer key' using errcode = '42501';
  end if;
  -- The same for the approved pool items a pool section can draw (each variant of a parameterised item).
  if exists (
    select 1 from public.sections as s
    join public.pool_items as pi on pi.org_id = s.org_id and pi.pool_id = s.pool_id
    join public.item_versions as i on i.org_id = pi.org_id and i.id = pi.item_version_id
    where s.org_id = new.org_id and s.test_version_id = new.id and i.status = 'approved' and i.format = 'mcq'
      and ((not i.is_parameterised and not exists (
              select 1 from public.item_answer_keys as k, jsonb_array_elements(i.options) as o
              where k.org_id = i.org_id and k.item_version_id = i.id and o ->> 'id' = k.key ->> 'option_id'))
        or (i.is_parameterised and (
              not exists (select 1 from public.item_variants as v where v.org_id = i.org_id and v.item_version_id = i.id)
              or exists (
                select 1 from public.item_variants as v
                where v.org_id = i.org_id and v.item_version_id = i.id
                  and not exists (select 1 from public.item_variant_keys as vk
                                  where vk.org_id = v.org_id and vk.item_variant_id = v.id)))))
  ) then
    raise exception 'TRACE_GUARD: every multiple-choice item needs a valid answer key' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.item_versions as i
    where i.org_id = new.org_id and i.test_version_id = new.id and i.format = 'written'
      and i.rubric_version_id is null
  ) or exists (
    -- Carried Medium (defence in depth): the same for the approved written pool items a pool section can draw.
    select 1 from public.sections as s
    join public.pool_items as pi on pi.org_id = s.org_id and pi.pool_id = s.pool_id
    join public.item_versions as i on i.org_id = pi.org_id and i.id = pi.item_version_id
    where s.org_id = new.org_id and s.test_version_id = new.id and i.status = 'approved' and i.format = 'written'
      and i.rubric_version_id is null
  ) then
    raise exception 'TRACE_GUARD: every written item needs a rubric' using errcode = '42501';
  end if;

  -- Package version (R3-1): v2 when the version uses any M1 feature or has settings; a v1 draft publishes as D1.
  v_v2 := v_settings is not null
    or exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id
        and (s.pool_id is not null or s.navigation is not null or s.shuffle_items or s.shuffle_options
          or s.paste_rule is not null or s.blueprint is not null)
    )
    or exists (
      select 1 from public.item_versions as i
      where i.org_id = new.org_id and i.test_version_id = new.id and i.media is not null
    );
  -- R5-34: a draft without settings cannot dodge the org's admin locks.
  if v_settings is null and exists (select 1 from public.org_integrity_locks as l where l.org_id = new.org_id) then
    raise exception 'TRACE_GUARD: settings required while admin locks exist' using errcode = '42501';
  end if;
  if v_v2 and v_settings is null then
    raise exception 'TRACE_GUARD: a version that uses M1 features needs its integrity settings' using errcode = '42501';
  end if;
  if v_settings is not null then
    -- E16: a lock added after the settings were saved is enforced at publish.
    perform private.integrity_settings_check(new.org_id, v_settings, v_catalog);
  end if;

  if v_v2 then
    select count(*), count(s.time_limit_seconds) into v_sections, v_timed
    from public.sections as s where s.org_id = new.org_id and s.test_version_id = new.id;
    if exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.navigation is null
    ) then
      raise exception 'TRACE_GUARD: every section of a version 2 test has its navigation' using errcode = '42501';
    end if;
    -- DB-M1-1 (rule 3, fairness): the candidate's paste rule and the band input come from one setting. A written section
    -- names its paste rule and it equals the settings' paste_written (a paste rule without settings is refused above).
    if exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.format = 'written' and s.paste_rule is null
    ) then
      raise exception 'TRACE_GUARD: a written section of a version 2 test has its paste rule' using errcode = '42501';
    end if;
    if exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.format = 'written'
        and s.paste_rule is distinct from v_settings ->> 'paste_written'
    ) then
      raise exception 'TRACE_GUARD: a written section''s paste rule follows the test''s paste setting'
        using errcode = '42501';
    end if;
    -- R2-13 / Q26: weights sum to 100.
    if (select sum(s.weight) from public.sections as s where s.org_id = new.org_id and s.test_version_id = new.id) <> 100 then
      raise exception 'TRACE_GUARD: section weights must sum to 100' using errcode = '42501';
    end if;
    -- M1-11: every section timed or none; when timed, the total is their sum.
    if v_timed not in (0, v_sections) then
      raise exception 'TRACE_GUARD: either every section is timed or none is' using errcode = '42501';
    end if;
    if v_timed = v_sections and new.total_time_seconds <> (
      select sum(s.time_limit_seconds) from public.sections as s where s.org_id = new.org_id and s.test_version_id = new.id
    ) then
      raise exception 'TRACE_GUARD: the total time is the sum of the section times' using errcode = '42501';
    end if;
    -- R5-9: a candidate is served at most 100 items.
    -- W0-13: a voice item counts twice, since each may be retaken once and a mirror message holds 100 served rows.
    if (select coalesce(sum(s.draw_count * case when s.format = 'voice' then 2 else 1 end), 0) from public.sections as s
        where s.org_id = new.org_id and s.test_version_id = new.id and s.pool_id is not null)
      + (select count(*) from public.item_versions as i where i.org_id = new.org_id and i.test_version_id = new.id) > 100 then
      raise exception 'TRACE_GUARD: a candidate is served at most 100 items' using errcode = '42501';
    end if;
    -- DB-M1-12 (§5 SectionDraft.blueprint, M1-10): strata quotas belong to a pool section and sum to its draw.
    if exists (
      select 1 from public.sections as s
      cross join lateral (
        select case when jsonb_typeof(s.blueprint -> 'strata') = 'array' then s.blueprint -> 'strata' else '[]'::jsonb end
          as strata
      ) as b
      where s.org_id = new.org_id and s.test_version_id = new.id and s.blueprint is not null
        and (s.pool_id is null
          or jsonb_typeof(s.blueprint -> 'strata') is distinct from 'array'
          or exists (
            -- Carried Low: every quota is a whole number of at least 1.
            select 1 from jsonb_array_elements(b.strata) as e
            cross join lateral (
              select case when jsonb_typeof(e -> 'count') = 'number' then (e ->> 'count')::numeric end as n
            ) as q
            where q.n is null or q.n < 1 or q.n <> trunc(q.n)
          )
          or (select coalesce(sum(case when jsonb_typeof(e -> 'count') = 'number' then (e ->> 'count')::numeric end), 0)
              from jsonb_array_elements(b.strata) as e) <> s.draw_count)
    ) then
      raise exception 'TRACE_GUARD: a section''s strata quotas sum to its draw' using errcode = '42501';
    end if;
    -- R3-3: an item may appear in only one section of a version.
    if exists (
      select x.item_version_id from (
        select pi.item_version_id
        from public.sections as s
        join public.pool_items as pi on pi.org_id = s.org_id and pi.pool_id = s.pool_id
        join public.item_versions as i on i.org_id = pi.org_id and i.id = pi.item_version_id and i.status = 'approved'
        where s.org_id = new.org_id and s.test_version_id = new.id
        union all
        select i.id from public.item_versions as i where i.org_id = new.org_id and i.test_version_id = new.id
      ) as x
      group by x.item_version_id having count(*) > 1
    ) then
      raise exception 'TRACE_GUARD: an item may appear in only one section' using errcode = '42501';
    end if;
    -- The snapshot (R3-2): what each section can serve, with the exposure frozen for the weighted draw.
    perform set_config('trace.publishing', new.id::text, true);
    insert into public.section_pool_snapshot (org_id, section_id, item_version_id, workspace_id, test_id, test_version_id,
        exposure_at_publish)
      select s.org_id, s.id, i.id, s.workspace_id, s.test_id, s.test_version_id,
        (select count(*) from public.item_exposure_events as e where e.org_id = i.org_id and e.item_id = i.item_id)
      from public.sections as s
      join public.pool_items as pi on pi.org_id = s.org_id and pi.pool_id = s.pool_id
      join public.item_versions as i on i.org_id = pi.org_id and i.id = pi.item_version_id and i.status = 'approved'
      where s.org_id = new.org_id and s.test_version_id = new.id
      union all
      select s.org_id, s.id, i.id, s.workspace_id, s.test_id, s.test_version_id,
        (select count(*) from public.item_exposure_events as e where e.org_id = i.org_id and e.item_id = i.item_id)
      from public.sections as s
      join public.item_versions as i on i.org_id = s.org_id and i.section_id = s.id
      where s.org_id = new.org_id and s.test_version_id = new.id and s.pool_id is null;
    perform set_config('trace.publishing', '', true);
    -- E4 on the snapshot just written (DB-M1-9): a pool section holds at least draw_count items.
    if exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.pool_id is not null
        and s.draw_count > (
          select count(*) from public.section_pool_snapshot as sp where sp.org_id = s.org_id and sp.section_id = s.id
        )
    ) then
      raise exception 'TRACE_GUARD: the pool has fewer approved items than the section draws' using errcode = '42501';
    end if;
    -- B-17, B-18, W0-16: a retake asks a question no draw of the session holds, so a voice pool keeps at least one spare
    -- question. Bank items are counted, not their versions.
    if exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.format = 'voice'
        and s.draw_count >= (
          select count(distinct i.item_id)
          from public.section_pool_snapshot as sp
          join public.item_versions as i on i.org_id = sp.org_id and i.id = sp.item_version_id
          where sp.org_id = s.org_id and sp.section_id = s.id
        )
    ) then
      raise exception 'TRACE_GUARD: a voice section draws fewer items than its pool holds' using errcode = '42501';
    end if;
    -- E22 (DB-M1-12): a package holds at most 5,000 items (R5-9), which also bounds min_pool_ratio (numeric(6, 2)).
    if (select count(*) from public.section_pool_snapshot as sp
        where sp.org_id = new.org_id and sp.test_version_id = new.id) > 5000 then
      raise exception 'TRACE_GUARD: a version holds at most 5,000 items' using errcode = '42501';
    end if;
    new.min_pool_ratio := (
      select min(round((select count(*) from public.section_pool_snapshot as sp
                        where sp.org_id = s.org_id and sp.section_id = s.id)::numeric / s.draw_count, 2))
      from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.pool_id is not null
    );
    if exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.format = 'typing'
    ) and v_bundle is distinct from 'b2' then
      raise exception 'TRACE_GUARD: a typing section needs the current integrity settings' using errcode = '42501';
    end if;
    -- TestPackageV3 = v2 plus the voice kind (B-15); a version without a voice section stays v2. Bundle b2 is package 4,
    -- whatever its sections are (M4, ruling B-7).
    new.package_version := case when v_bundle = 'b2' then 4 when exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.format = 'voice'
    ) then 3 else 2 end;
  else
    new.min_pool_ratio := null;
    new.package_version := 1;
  end if;

  new.published_at := now();
  new.published_by := v_uid;

  -- The ruleset freezes with the version (Q20).
  update public.ruleset_versions
    set published_at = new.published_at
    where org_id = new.org_id and id = new.ruleset_version_id and published_at is null;

  -- The creator is assigned automatically so they can view evidence (R-15). as_role = the highest of
  -- org_owner | admin | recruiter that their membership holds; skipped if the membership is no longer active, or
  -- is scoped to another workspace than the test's (M-1). Only on the test's first publish (DB review m1 m-2): a
  -- later version's publish never re-adds a creator that an owner or admin unassigned.
  select m.id,
    case
      when 'org_owner' = any (m.roles) then 'org_owner'::public.org_role
      when 'admin' = any (m.roles) then 'admin'::public.org_role
      when 'recruiter' = any (m.roles) then 'recruiter'::public.org_role
    end
  into v_member, v_role
  from public.tests as t
  join public.memberships as m on m.org_id = t.org_id and m.user_id = t.created_by and m.status = 'active'
  where t.org_id = new.org_id and t.id = new.test_id
    and (m.workspace_id is null or m.workspace_id = t.workspace_id)
    and not exists (
      select 1 from public.test_versions as v
      where v.org_id = new.org_id and v.test_id = new.test_id and v.id <> new.id and v.published_at is not null
    );
  if v_member is not null and v_role is not null then
    insert into public.assignments (org_id, membership_id, test_id, as_role)
      values (new.org_id, v_member, new.test_id, v_role)
      on conflict (org_id, membership_id, test_id) do nothing;
  end if;
  return new;
end
$$;
alter table public.test_versions drop constraint test_versions_package_version_check;
alter table public.test_versions add constraint test_versions_package_version_check check (package_version in (1, 2, 3, 4));
-- test_versions_snapshot_digest (from 20261222110000).
create or replace function private.test_versions_snapshot_digest()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:test_versions_snapshot_digest
-- m4:test_versions_snapshot_digest
declare
  v_digest text;
begin
  if tg_op = 'INSERT' then
    new.snapshot_digest := null;
    return new;
  end if;
  if old.status <> 'draft' then
    if new.snapshot_digest is distinct from old.snapshot_digest then
      raise exception 'TRACE_GUARD: a published test version is frozen' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.status is distinct from 'published' or coalesce(new.package_version, 1) not in (2, 3, 4) then
    new.snapshot_digest := null;
    return new;
  end if;
  if new.snapshot_digest is null then
    raise exception 'TRACE_GUARD: publish needs the snapshot digest' using errcode = '42501';
  end if;
  select private.snapshot_digest_of(array_agg(sp.section_id::text || ':' || sp.item_version_id::text))
    into v_digest
  from public.section_pool_snapshot as sp
  where sp.org_id = new.org_id and sp.test_version_id = new.id;
  if v_digest is distinct from new.snapshot_digest then
    raise exception 'TRACE_GUARD: the package was built from another snapshot' using errcode = '40001';
  end if;
  return new;
end
$$;

-- The CLI sends a file as one transaction. Were it not so, the setting would be gone by now and this file would be half applied
-- after a failure: then stop here.
do $$
begin
  if current_setting('lock_timeout') <> '5s' then
    raise exception 'TRACE_GUARD: this migration did not run as one transaction' using errcode = '25000';
  end if;
end
$$;

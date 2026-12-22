-- M3b-a, candidate side (specs/m3b-candidate-experience.md 5, W0-1 to W0-8; the founder's answers in 1.9). Runs after
-- m3b_enums and m3b_runtime.
--  1. org_policies, org_policy_versions (B-31). 2. The v2 notices, seed_org, create_org (B-3, DB-3, W0-2).
--  3. Message purpose extra_time and the Hindi templates (B-42). 4. accommodations (B-10). 5. extra_time_requests, the SLA
--  and the reminder outbox (B-11, W0-4). 6. The reschedule for extra time (DB-8). 7. Withdrawal: consents,
--  withdrawal_requests, invitations and what follows them (3.6). 8. The two claims readers (W0-5, W0-8). 9. The sweep.
-- Error contract as M3a: a guard refuses with 42501 'TRACE_GUARD: <reason>', an append-only table with P0001.
-- A function this file re-derives starts with the line "-- m3b:<name>" (12, rls_m3b_bodies_live).

-- drop_check(table, definition): drops the one constraint of a table that has exactly this definition, or stops (the M3a
-- pattern: a constraint is replaced by what it says, never by a guessed name). Dropped at the end of this file.
create function private.m3b_drop_constraint(p_table regclass, p_def text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_names name[];
begin
  select coalesce(array_agg(c.conname), '{}') into v_names
  from pg_catalog.pg_constraint as c
  where c.conrelid = p_table and pg_catalog.pg_get_constraintdef(c.oid) = p_def;
  if cardinality(v_names) <> 1 then
    raise exception 'M3b-a: expected one constraint % on %, found %', p_def, p_table, v_names;
  end if;
  execute format('alter table %s drop constraint %I', p_table, v_names[1]);
end
$$;
revoke execute on function private.m3b_drop_constraint(regclass, text) from public, anon, authenticated, service_role;

-- ===== 1. org_policies and its history (B-31, SEC-8) =====
-- What the candidate notice says about the employer, its support contact, and the extra time that needs no decision. One row
-- per org, created by private.seed_org. The notice prints the name and the grievance contact, so both refuse what the
-- renderer refuses (control and separator characters, {{ }} [[ ]]) and the direction characters that could make a printed
-- name read as another. The addresses also refuse what a mailto link would read (? & # %).
create table public.org_policies (
  org_id uuid primary key references public.orgs (id) on delete restrict,
  extra_time_auto_approve_max_pct smallint not null default 25 check (extra_time_auto_approve_max_pct between 0 and 25),
  fiduciary_legal_name text not null
    constraint org_policies_legal_name_check check (
      char_length(fiduciary_legal_name) between 1 and 200
      and fiduciary_legal_name = btrim(fiduciary_legal_name)
      and fiduciary_legal_name ~ '[^\s\u00a0\u1680\u2000-\u200d\u202f\u205f\u3000\ufeff]'
      and fiduciary_legal_name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]|\{\{|\}\}|\[\[|\]\]'
    ),
  grievance_contact text null
    constraint org_policies_grievance_contact_check check (
      char_length(grievance_contact) <= 254
      and grievance_contact ~ '^[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$'
    ),
  support_email text null
    constraint org_policies_support_email_check check (
      char_length(support_email) <= 254
      and support_email ~ '^[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$'
    ),
  support_whatsapp text null check (support_whatsapp ~ '^\+[1-9][0-9]{7,14}$'),
  version int not null default 1 check (version >= 1),
  updated_at timestamptz not null default now(),
  updated_by uuid null
);
comment on table public.org_policies is
  'Employer facts the candidate sees (notice, support) and the automatic extra time. Business contacts, never a candidate''s.';
alter table public.org_policies enable row level security;

-- Every version of the fields a candidate was shown, so the exact text of a consent can be rendered again after an edit.
create table public.org_policy_versions (
  org_id uuid not null references public.orgs (id) on delete restrict,
  version int not null check (version >= 1),
  fiduciary_legal_name text not null,
  grievance_contact text null,
  support_email text null,
  support_whatsapp text null,
  created_at timestamptz not null default now(),
  primary key (org_id, version)
);
alter table public.org_policy_versions enable row level security;

create function private.org_policies_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'TRACE_GUARD: an org policy is never deleted' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    -- No role holds INSERT: only private.seed_org gets here.
    new.version := 1;
    new.updated_at := now();
    new.updated_by := null;
    return new;
  end if;
  if (new.org_id, new.version, new.updated_at, new.updated_by)
    is distinct from (old.org_id, old.version, old.updated_at, old.updated_by) then
    raise exception 'TRACE_GUARD: the policy version, author and time are set by the database' using errcode = '42501';
  end if;
  if not private.is_operator() and not (old.org_id = any (private.my_org_ids('{org_owner,admin}'))) then
    raise exception 'TRACE_GUARD: owner or admin required' using errcode = '42501';
  end if;
  new.version := old.version + 1;
  new.updated_at := now();
  new.updated_by := (select auth.uid());
  return new;
end
$$;
revoke execute on function private.org_policies_guard() from public, anon, authenticated, service_role;

-- AFTER, so a version is recorded only for a row that was written. The audit names the fields, never a value.
create function private.org_policies_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed jsonb;
begin
  insert into public.org_policy_versions (org_id, version, fiduciary_legal_name, grievance_contact, support_email,
      support_whatsapp)
    values (new.org_id, new.version, new.fiduciary_legal_name, new.grievance_contact, new.support_email,
      new.support_whatsapp);
  if tg_op = 'UPDATE' then
    select coalesce(jsonb_agg(n.key order by n.key), '[]') into v_changed
    from jsonb_each(to_jsonb(new)) as n join jsonb_each(to_jsonb(old)) as o on o.key = n.key
    where n.value is distinct from o.value and n.key not in ('version', 'updated_at', 'updated_by');
    perform private.audit(new.org_id, 'org_policies.updated', 'org_policies', new.org_id,
      jsonb_build_object('changed', v_changed, 'version', new.version));
  end if;
  return null;
end
$$;
revoke execute on function private.org_policies_history() from public, anon, authenticated, service_role;

create function private.org_policy_versions_append_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'TRACE_APPEND_ONLY' using errcode = 'P0001';
end
$$;
revoke execute on function private.org_policy_versions_append_only() from public, anon, authenticated, service_role;

create trigger org_policies_guard before insert or update or delete on public.org_policies
  for each row execute function private.org_policies_guard();
create trigger org_policies_history after insert or update on public.org_policies
  for each row execute function private.org_policies_history();
create trigger org_policy_versions_append_only before update or delete on public.org_policy_versions
  for each row execute function private.org_policy_versions_append_only();
create trigger org_policy_versions_no_truncate before truncate on public.org_policy_versions
  for each statement execute function private.org_policy_versions_append_only();
alter table public.org_policies enable always trigger org_policies_guard;
alter table public.org_policies enable always trigger org_policies_history;
alter table public.org_policy_versions enable always trigger org_policy_versions_append_only;
alter table public.org_policy_versions enable always trigger org_policy_versions_no_truncate;
-- The consents recipe (D1 NOTES D-3): the owner cannot rewrite history; one column stays updatable for the FK checks.
revoke update, delete, truncate on public.org_policy_versions from postgres;
grant update (org_id) on public.org_policy_versions to postgres;

grant select on public.org_policies to authenticated;
grant update (extra_time_auto_approve_max_pct, fiduciary_legal_name, grievance_contact, support_email, support_whatsapp)
  on public.org_policies to authenticated;
create policy org_policies_select_staff on public.org_policies for select to authenticated
  using (org_id = any ((select private.my_org_ids('{org_owner,admin,recruiter}'))::uuid[]));
create policy org_policies_update_admin on public.org_policies for update to authenticated
  using (org_id = any ((select private.my_org_ids('{org_owner,admin}'))::uuid[]))
  with check (org_id = any ((select private.my_org_ids('{org_owner,admin}'))::uuid[]));
grant select on public.org_policy_versions to authenticated;
create policy org_policy_versions_select_admin on public.org_policy_versions for select to authenticated
  using (org_id = any ((select private.my_org_ids('{org_owner,admin}'))::uuid[]));

-- ===== 2. The v2 notices, seed_org and create_org =====
select private.m3b_drop_constraint('public.notice_versions', 'CHECK ((language = ''en''::text))');
select private.m3b_drop_constraint('public.notice_versions', 'UNIQUE (org_id, notice_key, version)');
alter table public.notice_versions
  add constraint notice_versions_language_check check (language in ('en', 'hi')),
  add constraint notice_versions_key_version_language_key unique (org_id, notice_key, version, language);

-- seed_org (from 20261014151833:821-853; new: the policy row and notice v2 in both languages). Still idempotent. The Hindi
-- text is a draft until a native reviewer and counsel approve it (F-M3b-6, required before M8). The two v2 texts are the
-- files docs/progress/m3b-wave0-drafts/notice/candidate-notice-v2.{en,hi}.txt, byte for byte.
create or replace function private.seed_org(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
  -- m3b:seed_org
declare
  v_notice text := 'Synthetic D1 candidate notice, version 1. This assessment records an Answer Quality score and, '
    || 'separately, integrity signals with evidence. No decision is made automatically. You may respond to any '
    || 'integrity flag before a decision is made.';
  -- NOTICE V2 TEXT
  v_notice_en text := $notice$Before you start: exactly what is recorded

{{fiduciaryName}} uses Trace for this test. You will see the same report as the employer, and you can respond to anything it shows. A person makes every decision.

[[record]] We record
- your answers, as you type or choose them, and the time of each change
- your spoken answers, in voice questions only: the microphone is on only while you record an answer
- one photo at the start, with the background blurred on your device before it is sent
{{recordedSignals}}
- the text in your scratchpad, which is kept with your answers and never graded
- notes you add with one tap, such as "someone entered the room", and when you open the help panel
- breaks in your connection, and the results of the device check: your browser, the speed of your device and connection, how you type, and whether a camera and a microphone work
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
Contact details: your name and email address come from the employer and are used to send you the test link, one-time codes and messages about this test.
Your choice: taking part is your choice. If you do not agree, do not continue. Contact the employer if you want another way to be assessed.
Complaints: write to {{grievanceContact}}. If you are not satisfied with the answer, you can complain to the Data Protection Board of India.
This test is only for people aged 18 or over.$notice$;
  v_notice_hi text := $notice$शुरू करने से पहले: ठीक-ठीक क्या रिकॉर्ड होता है

{{fiduciaryName}} इस टेस्ट के लिए Trace का उपयोग करता है। आपको वही रिपोर्ट दिखेगी जो नियोक्ता को दिखती है, और उसमें दिखाई गई किसी भी बात पर आप जवाब दे सकते हैं। हर फ़ैसला एक व्यक्ति करता है।

[[record]] हम क्या रिकॉर्ड करते हैं
- आपके उत्तर, जैसे-जैसे आप उन्हें लिखते या चुनते हैं, और हर बदलाव का समय
- आपके बोले गए उत्तर, केवल आवाज़ वाले प्रश्नों में: माइक्रोफ़ोन केवल उत्तर रिकॉर्ड करते समय चालू रहता है
- शुरू में एक फ़ोटो, जिसका बैकग्राउंड भेजने से पहले आपके डिवाइस पर ही धुंधला कर दिया जाता है
{{recordedSignals}}
- आपके स्क्रैचपैड का टेक्स्ट, जो आपके उत्तरों के साथ रखा जाता है और जिस पर कभी अंक नहीं दिए जाते
- एक टैप से जोड़े गए आपके नोट, जैसे "कोई कमरे में आया", और आपने सहायता पैनल कब खोला
- आपके कनेक्शन में आई रुकावटें, और डिवाइस जाँच के नतीजे: आपका ब्राउज़र, आपके डिवाइस और कनेक्शन की गति, आप कैसे टाइप करते हैं, और कैमरा व माइक्रोफ़ोन काम करते हैं या नहीं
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
संपर्क जानकारी: आपका नाम और ईमेल पता नियोक्ता से मिलता है और इसका उपयोग आपको टेस्ट का लिंक, एक बार के कोड और इस टेस्ट के बारे में संदेश भेजने के लिए होता है।
आपकी मर्ज़ी: भाग लेना आपकी मर्ज़ी है। अगर आप सहमत नहीं हैं, तो आगे न बढ़ें। अगर आप किसी और तरीके से मूल्यांकन चाहते हैं, तो नियोक्ता से संपर्क करें।
शिकायतें: {{grievanceContact}} पर लिखें। अगर आप जवाब से संतुष्ट नहीं हैं, तो आप भारतीय डेटा संरक्षण बोर्ड से शिकायत कर सकते हैं।
यह टेस्ट केवल 18 वर्ष या उससे अधिक उम्र के लोगों के लिए है।$notice$;
  v_rules jsonb := '[{"family":"paste","id":"D1-PASTE","kinds":["paste","drop"],"severity":"medium","tier":"T3",'
    || '"validated":true},{"family":"input_origin","id":"D1-UNTRUSTED-INPUT","kinds":["untrusted_input"],'
    || '"severity":"hard","tier":"T3","untrusted":true,"validated":true},{"family":"focus","id":"D1-TAB-HIDDEN",'
    || '"kinds":["tab_hidden"],"minDurationMs":3000,"severity":"soft","tier":"T3","validated":false},'
    || '{"family":"focus","id":"D1-FULLSCREEN-EXIT","kinds":["fullscreen_exit"],"severity":"soft","tier":"T3",'
    || '"validated":false}]';
  v_criteria jsonb := '[{"id":"c1","label":"Answers the question asked","max_points":4,'
    || '"anchors":{"0":"Does not answer","2":"Partly answers","4":"Fully answers"}}]';
begin
  insert into public.notice_versions (org_id, notice_key, version, language, body_template, template_sha256)
    select p_org_id, 'candidate-notice', n.version, n.language, n.body, encode(sha256(convert_to(n.body, 'UTF8')), 'hex')
    from (values (1, 'en', v_notice), (2, 'en', v_notice_en), (2, 'hi', v_notice_hi)) as n(version, language, body)
    on conflict do nothing;
  -- content_sha256 = SHA-256 of the canonical JSON (sorted keys) of the whole d1-v1 rule table
  -- (version, coverageFloorPermille, coveragePhotoMissingFactorPermille, families, rules), §5.2.
  insert into integrity.band_rule_versions (org_id, version_no, families, coverage_floor_permille,
      coverage_photo_missing_factor_permille, rules, content_sha256)
    values (p_org_id, 1, array['paste', 'input_origin', 'focus'], 700, 750, v_rules,
      'c862bf653c6284fbb4d2319c923cd1c8aa28bcc40a2a61ccbc10d6e6af96ca0e')
    on conflict do nothing;
  insert into public.rubric_versions (org_id, rubric_key, version_no, criteria, content_sha256)
    values (p_org_id, 'default', 1, v_criteria, encode(sha256(convert_to(v_criteria::text, 'UTF8')), 'hex'))
    on conflict do nothing;
  -- The legal name starts as the org's name, on one line and without what the notice refuses (orgs.name allows it); a name
  -- with nothing left becomes the slug, so creating an org never fails here.
  insert into public.org_policies (org_id, fiduciary_legal_name)
    select o.id, case when x.name ~ '[^\s\u00a0\u1680\u2000-\u200d\u202f\u205f\u3000\ufeff]' then x.name else o.slug end
    from public.orgs as o
    cross join lateral (select btrim(regexp_replace(regexp_replace(o.name,
      '[\u0001-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]|\{\{|\}\}|\[\[|\]\]', ' ', 'g'), '\s+', ' ', 'g')) as name) as x
    where o.id = p_org_id
    on conflict do nothing;
end
$$;
revoke execute on function private.seed_org(uuid) from public, anon, authenticated, service_role;
select private.seed_org(o.id) from public.orgs as o;

-- W0-2: a new version still pins notice v1 (from 20261014151833:880-910; new: "n.version = 1" instead of the newest). Today's
-- gateway cannot fill the v2 placeholders; the lead moves the pin to 2 with stream D2.
create or replace function private.test_versions_ruleset_seed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
  -- m3b:test_versions_ruleset_seed
declare
  v_band uuid;
  v_notice uuid;
  v_rs uuid;
begin
  select b.id into v_band from integrity.band_rule_versions as b
  where b.org_id = new.org_id order by b.version_no desc limit 1;
  select n.id into v_notice from public.notice_versions as n
  where n.org_id = new.org_id and n.notice_key = 'candidate-notice' and n.language = 'en' and n.version = 1;
  if v_band is null or v_notice is null then
    raise exception 'TRACE_GUARD: the org has no seeded band rule version or notice' using errcode = '42501';
  end if;
  insert into public.ruleset_versions (org_id, workspace_id, test_id, version_no, band_rule_version_id, signal_settings)
    values (new.org_id, new.workspace_id, new.test_id, new.version_no, v_band,
      '{"paste":{"enabled":true},"drop":{"enabled":true},"untrusted_input":{"enabled":true},'
      '"tab_hidden":{"enabled":true},"fullscreen_exit":{"enabled":true}}'::jsonb)
    returning id into v_rs;
  new.ruleset_version_id := v_rs;
  new.notice_version_id := v_notice;
  return new;
end
$$;
revoke execute on function private.test_versions_ruleset_seed() from public, anon, authenticated, service_role;

-- create_org (from 20261012075545:958-997; DROP + CREATE: with CREATE OR REPLACE the new parameters would leave two
-- overloads and an ambiguous call). They are last and optional, so today's six-argument call keeps its meaning. What is given
-- becomes version 2 of the policy that seed_org made.
drop function private.create_org(text, text, public.org_kind, uuid, text, uuid);
create function private.create_org(
  p_name text,
  p_slug text,
  p_kind public.org_kind,
  p_owner_user_id uuid,
  p_display_name text,
  p_request_id uuid,
  p_fiduciary_legal_name text default null,
  p_grievance_contact text default null,
  p_support_email text default null,
  p_support_whatsapp text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
  -- m3b:create_org
declare
  v_prev text := current_setting('trace.request_id', true);
  v_org uuid;
  v_ws uuid;
  v_member uuid;
begin
  if not private.is_operator() then
    raise exception 'TRACE_OPERATOR_ONLY' using errcode = '42501';
  end if;
  perform set_config('trace.request_id', p_request_id::text, true);
  insert into public.orgs (kind, name, slug) values (p_kind, p_name, p_slug) returning id into v_org;
  if coalesce(p_fiduciary_legal_name, p_grievance_contact, p_support_email, p_support_whatsapp) is not null then
    update public.org_policies as p
    set fiduciary_legal_name = coalesce(p_fiduciary_legal_name, p.fiduciary_legal_name),
      grievance_contact = p_grievance_contact, support_email = p_support_email, support_whatsapp = p_support_whatsapp
    where p.org_id = v_org;
  end if;
  insert into public.workspaces (org_id, name, kind, is_default)
    values (v_org, 'Default', 'default', true) returning id into v_ws;
  insert into public.memberships (org_id, user_id, roles, display_name, status)
    values (v_org, p_owner_user_id, '{org_owner,admin}', p_display_name, 'active')
    returning id into v_member;
  perform private.audit(v_org, 'org.create', 'orgs', v_org,
    jsonb_build_object('kind', p_kind, 'default_workspace_id', v_ws,
      'first_membership_id', v_member));
  perform set_config('trace.request_id', coalesce(v_prev, ''), true);
  return v_org;
end
$$;
revoke execute on function private.create_org(text, text, public.org_kind, uuid, text, uuid, text, text, text, text)
  from public, anon, authenticated, service_role;

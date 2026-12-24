-- M3b-a, candidate side (specs/m3b-candidate-experience.md 5, W0-1 to W0-8; the founder's answers in 1.9). Runs after
-- m3b_enums and m3b_runtime.
--  1. org_policies and its history (B-31). 2. The v2 notices, seed_org, create_org (B-3, DB-3, W0-2). 3. The message purpose
--  extra_time and the templates (B-42). 4. accommodations (B-10). 5. extra_time_requests, the SLA job and the reminder outbox
--  (B-11, W0-4). 6. consents (B-27, W0-3). 7. withdrawal_requests (3.6). 8. invitations and what follows them. 9. The
--  reschedule for extra time (DB-8). 10. The two claims readers (W0-5, W0-8). 11. The sweep (DB-6).
-- Error contract as M3a: a guard refuses with 42501 'TRACE_GUARD: <reason>', an append-only table with P0001.
-- A function re-derived from an earlier migration starts with the line "-- m3b:<name>" (12, rls_m3b_bodies_live).
set local lock_timeout = '5s';

-- m3b_drop_constraint(table, definition): drops the one constraint of a table that has exactly this definition, or stops (the M3a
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
-- renderer refuses (packages/shared/src/notice-field.ts), as far as this regex dialect goes (it knows no Unicode properties, so
-- blocks are listed): control and separator characters, {{ }} [[ ]], everything invisible, a name without a letter or a digit,
-- and marks stacked so high that they cover the lines around them. U+200C and U+200D stay: Hindi needs them. The addresses are plain
-- ASCII and also refuse what a mailto link would read (? & # %).
create table public.org_policies (
  org_id uuid primary key references public.orgs (id) on delete restrict,
  extra_time_auto_approve_max_pct smallint not null default 25 check (extra_time_auto_approve_max_pct between 0 and 25),
  fiduciary_legal_name text not null
    constraint org_policies_legal_name_check check (
      char_length(fiduciary_legal_name) between 1 and 200
      and fiduciary_legal_name = btrim(fiduciary_legal_name)
      and fiduciary_legal_name ~ '[[:alnum:]]'
      and fiduciary_legal_name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufff8\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0000-\U000e0fff]|\{\{|\}\}|\[\[|\]\]'
      and fiduciary_legal_name !~ '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]{6}'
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
-- The support contact, for the help panel of the test (B-25): sessionGrant hands it to the session. Nothing else of the row.
grant select (org_id, support_email, support_whatsapp) on public.org_policies to trace_api;
create policy org_policies_select_api on public.org_policies for select to trace_api
  using (org_id = (select private.api_org_id()));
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

-- ===== 3. Messages: the purpose extra_time and the templates (B-42, DB-9) =====
select private.m3b_drop_constraint('public.outbound_messages',
  'CHECK ((purpose = ANY (ARRAY[''invite''::text, ''reminder''::text, ''reschedule''::text])))');
select private.m3b_drop_constraint('public.outbound_messages',
  'CHECK ((idempotency_key ~ ''^[0-9a-f-]{36}:(invite:[0-9]{1,5}|reminder:[0-9]{1,9}:[0-9]{1,12}|reschedule:[0-9a-f-]{36})$''::text))');
select private.m3b_drop_constraint('public.message_templates',
  'CHECK ((purpose = ANY (ARRAY[''invite''::text, ''reminder''::text, ''reschedule''::text, ''otp''::text])))');
alter table public.outbound_messages
  add constraint outbound_messages_purpose_check check (purpose in ('invite', 'reminder', 'reschedule', 'extra_time')),
  add constraint outbound_messages_idempotency_key_check check (idempotency_key ~
    '^[0-9a-f-]{36}:(invite:[0-9]{1,5}|reminder:[0-9]{1,9}:[0-9]{1,12}|reschedule:[0-9a-f-]{36}|extra_time:[0-9a-f-]{36})$');
alter table public.message_templates
  add constraint message_templates_purpose_check check (purpose in ('invite', 'reminder', 'reschedule', 'otp', 'extra_time'));

-- The Hindi texts are drafts: no native reviewer has approved them yet (F-M3b-6; required before M8). They name the
-- equipment in Hindi instead of using {{equipment_note}}, whose text is English. The extra_time message says that there is
-- news and where to read it: never the outcome, a percentage or the subject of the request, since an email may be read by
-- others. It has no link of its own, like a reminder. Invite version 2 corrects version 1, which announced still pictures
-- during the test: it names what notice v2 names. The Hindi invite is new and starts at the same number. The version with
-- the practice link (plan §3.2 step 1) comes with a lead migration, once the renderer knows the variable and the page exists.
insert into public.message_templates (org_id, purpose, channel, language, version, subject_template, body_template,
    body_sha256)
select o.id, t.purpose, 'email', t.language, t.version, t.subject, t.body, encode(sha256(convert_to(t.body, 'UTF8')), 'hex')
from public.orgs as o
cross join (values
  ('extra_time', 'en', 1, 'News about your {{test_name}} test from {{org_name}}',
   'Hello {{candidate_first_name}},

There is news about the request you made for your {{test_name}} test from {{org_name}}.

To read it, open the link in the latest email you have about this test. You will get a one-time code by email when you open the link.

You do not need to reply to this email.'),
  ('extra_time', 'hi', 1, 'आपके {{test_name}} टेस्ट के बारे में सूचना, {{org_name}} की ओर से',
   'नमस्ते {{candidate_first_name}},

{{org_name}} के {{test_name}} टेस्ट के लिए आपने जो अनुरोध किया था, उसके बारे में नई जानकारी है।

उसे पढ़ने के लिए, इस टेस्ट के बारे में मिले सबसे नए ईमेल का लिंक खोलें। लिंक खोलने पर आपको ईमेल से एक बार का कोड मिलेगा।

आपको इस ईमेल का जवाब देने की ज़रूरत नहीं है।'),
  ('reminder', 'hi', 1, 'याद दिलाना: {{org_name}} की ओर से आपका {{test_name}} टेस्ट',
   'नमस्ते {{candidate_first_name}},

यह {{org_name}} के {{test_name}} टेस्ट की याद दिलाने के लिए है।

कब: {{starts_at_ist}}
पूरा करने का अंतिम समय: {{deadline_ist}}
अवधि: {{duration_minutes}} मिनट
आपको चाहिए: वेबकैम वाला लैपटॉप या डेस्कटॉप कंप्यूटर, और स्थिर इंटरनेट कनेक्शन।

अपने निमंत्रण ईमेल का लिंक खोलें, या नियोक्ता से लिंक दोबारा भेजने के लिए कहें।'),
  ('reschedule', 'hi', 1, '{{org_name}} की ओर से आपके {{test_name}} टेस्ट का नया समय',
   'नमस्ते {{candidate_first_name}},

{{org_name}} के {{test_name}} टेस्ट का समय बदल गया है।

कब: {{starts_at_ist}}
पूरा करने का अंतिम समय: {{deadline_ist}}
अवधि: {{duration_minutes}} मिनट
आपको चाहिए: वेबकैम वाला लैपटॉप या डेस्कटॉप कंप्यूटर, और स्थिर इंटरनेट कनेक्शन।

अपना टेस्ट यहाँ खोलें (इस टेस्ट के लिए पहले भेजे गए लिंक अब काम नहीं करेंगे):
{{invite_url}}'),
  ('invite', 'en', 2, 'Your {{test_name}} test from {{org_name}}',
   'Hello {{candidate_first_name}},

{{org_name}} has invited you to take the {{test_name}} test.

When: {{starts_at_ist}}
Last time to finish: {{deadline_ist}}
Duration: {{duration_minutes}} minutes
You need: {{equipment_note}}, and a steady internet connection.

What is recorded: your answers, one photo at the start and, in voice questions, your spoken answer. You will see the full list before you start. You will see the same report as the employer.

Open your test here (this link replaces any earlier link for this test):
{{invite_url}}

You will get a one-time code by email when you open the link.'),
  ('invite', 'hi', 2, '{{org_name}} की ओर से आपका {{test_name}} टेस्ट',
   'नमस्ते {{candidate_first_name}},

{{org_name}} ने आपको {{test_name}} टेस्ट देने के लिए आमंत्रित किया है।

कब: {{starts_at_ist}}
पूरा करने का अंतिम समय: {{deadline_ist}}
अवधि: {{duration_minutes}} मिनट
आपको चाहिए: वेबकैम वाला लैपटॉप या डेस्कटॉप कंप्यूटर, और स्थिर इंटरनेट कनेक्शन।

क्या रिकॉर्ड होता है: आपके उत्तर, शुरू में एक फ़ोटो, और आवाज़ वाले प्रश्नों में आपका बोला गया उत्तर। शुरू करने से पहले आपको पूरी सूची दिखाई जाएगी। आपको वही रिपोर्ट दिखेगी जो नियोक्ता को दिखती है।

अपना टेस्ट यहाँ खोलें (इस टेस्ट के लिए पहले भेजे गए लिंक अब काम नहीं करेंगे):
{{invite_url}}

लिंक खोलने पर आपको ईमेल से एक बार का कोड मिलेगा।')
) as t(purpose, language, version, subject, body)
where o.kind = 'trace_library';

-- ===== 4. accommodations (B-7, B-10) =====
-- The two checks every candidate write of this file shares. cand_invitation: the claims' own invitation, locked, or one
-- refusal in the same words whatever is wrong (DB-10). FOR NO KEY UPDATE: a second click, a withdrawal and the session's
-- own insert (FOR SHARE) wait for it.
create function private.cand_invitation(p_org uuid, p_invitation uuid, p_typs text[])
returns public.invitations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invitations;
begin
  if p_org is distinct from private.cand_org_id() or p_invitation is distinct from private.cand_invitation_id()
    or private.cand_typ() is null or not (private.cand_typ() = any (p_typs)) then
    raise exception 'TRACE_GUARD: the invitation is outside the claims' using errcode = '42501';
  end if;
  select i.* into v_inv from public.invitations as i where i.org_id = p_org and i.id = p_invitation for no key update;
  if not found or v_inv.candidate_id is distinct from private.cand_candidate_id() then
    raise exception 'TRACE_GUARD: the invitation is outside the claims' using errcode = '42501';
  end if;
  return v_inv;
end
$$;
revoke execute on function private.cand_invitation(uuid, uuid, text[]) from public, anon, authenticated, service_role;

-- cand_lobby_open: the rules step is open: consent given, link and drive window open (DB-S-4), test not started.
create function private.cand_lobby_open(p_inv public.invitations)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if now() >= p_inv.expires_at or private.consent_grant_exp(p_inv.org_id, p_inv.id) <= now() then
    raise exception 'TRACE_GUARD: the invitation is outside the claims' using errcode = '42501';
  end if;
  if p_inv.status <> 'otp_verified' or p_inv.started_at is not null
    or not exists (
      select 1 from public.consents as c
      where c.org_id = p_inv.org_id and c.invitation_id = p_inv.id and c.event = 'granted'
    )
    or exists (select 1 from public.sessions as s where s.org_id = p_inv.org_id and s.invitation_id = p_inv.id) then
    raise exception 'TRACE_GUARD: the invitation is not ready for this answer' using errcode = '42501';
  end if;
end
$$;
revoke execute on function private.cand_lobby_open(public.invitations) from public, anon, authenticated, service_role;

-- What the candidate declared, as a ciphertext the gateway cannot read (SEC-7). Nothing in the clear says how many kinds
-- there are (W0-23). Nobody in the database reads it back: the org
-- sees only sessions.accommodation_applied. No audit row: org admins read the audit log.
create table public.accommodations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete restrict,
  workspace_id uuid not null,
  invitation_id uuid not null,
  candidate_id uuid not null,
  payload_ct text not null check (char_length(payload_ct) <= 2048 and payload_ct ~ '^v1\.[0-9]+\.[A-Za-z0-9_-]+$'),
  key_version int not null check (key_version >= 1),
  declaration_id uuid not null unique,
  declared_at timestamptz not null,
  unique (org_id, invitation_id),
  foreign key (org_id, invitation_id, workspace_id) references public.invitations (org_id, id, workspace_id)
    on delete restrict
);
comment on table public.accommodations is
  'Self-declared accommodations (B-10): ciphertext only, written by the candidate gateway, read by no role.';
create index accommodations_workspace_idx on public.accommodations (org_id, workspace_id);
alter table public.accommodations enable row level security;

create function private.accommodations_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invitations;
begin
  if current_setting('role') is distinct from 'trace_candidate' then
    raise exception 'TRACE_GUARD: only the candidate declares an accommodation' using errcode = '42501';
  end if;
  v_inv := private.cand_invitation(new.org_id, new.invitation_id, '{lobby}');
  if new.workspace_id is not null or new.candidate_id is not null or new.declared_at is not null then
    raise exception 'TRACE_GUARD: the scope and the time are set by the database' using errcode = '42501';
  end if;
  -- The same declaration again (a retry) is a no-op at any later step; the gateway reads the state from cand_lobby. Another
  -- one meets the unique constraint (B-10): ciphertexts cannot be compared.
  if exists (
    select 1 from public.accommodations as a
    where a.org_id = new.org_id and a.invitation_id = new.invitation_id and a.declaration_id = new.declaration_id
  ) then
    return null;
  end if;
  perform private.cand_lobby_open(v_inv);
  new.workspace_id := v_inv.workspace_id;
  new.candidate_id := v_inv.candidate_id;
  new.declared_at := now();
  return new;
end
$$;
revoke execute on function private.accommodations_guard() from public, anon, authenticated, service_role;

create function private.accommodations_append_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'TRACE_APPEND_ONLY' using errcode = 'P0001';
end
$$;
revoke execute on function private.accommodations_append_only() from public, anon, authenticated, service_role;
create trigger accommodations_guard before insert on public.accommodations
  for each row execute function private.accommodations_guard();
create trigger accommodations_append_only before update or delete on public.accommodations
  for each row execute function private.accommodations_append_only();
create trigger accommodations_no_truncate before truncate on public.accommodations
  for each statement execute function private.accommodations_append_only();
alter table public.accommodations enable always trigger accommodations_guard;
alter table public.accommodations enable always trigger accommodations_append_only;
alter table public.accommodations enable always trigger accommodations_no_truncate;
revoke update, delete, truncate on public.accommodations from postgres;

grant insert (id, org_id, invitation_id, payload_ct, key_version, declaration_id)
  on public.accommodations to trace_candidate;
create policy accommodations_insert_candidate on public.accommodations for insert to trace_candidate
  with check (
    org_id = (select private.cand_org_id())
    and invitation_id = (select private.cand_invitation_id())
    and candidate_id = (select private.cand_candidate_id())
    and (select private.cand_typ()) = 'lobby'
  );

-- ===== 5. extra_time_requests (B-11, §1.9 F-M3b-2, §3.5) =====
-- One request per invitation, with the policy's automatic amount as it was then. Silence never approves: an approval carries
-- a member's id, by CHECK as well as by the guard, so no job, trigger, default or operator can grant more than
-- policy_max_pct. Every equality on a nullable column uses "is not distinct from", so NULL never passes a CHECK (SR3-5).
create table public.extra_time_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete restrict,
  workspace_id uuid not null,
  drive_id uuid null,
  invitation_id uuid not null,
  candidate_id uuid not null,
  requested_pct smallint not null check (requested_pct in (25, 50, 75, 100)),
  choice text not null check (choice in ('auto', 'ask', 'start_now')),
  policy_max_pct smallint not null check (policy_max_pct between 0 and 25),
  status text not null check (status in ('auto_approved', 'pending', 'approved', 'denied', 'expired')),
  granted_pct smallint null,
  requested_at timestamptz not null,
  decision_due_at timestamptz null,
  decided_at timestamptz null,
  decided_by uuid null,
  decided_by_kind text null check (decided_by_kind in ('policy', 'member', 'sla')),
  reminded_at timestamptz null,
  reschedule_used_at timestamptz null,
  unique (org_id, id),
  unique (org_id, invitation_id),
  foreign key (org_id, invitation_id, workspace_id) references public.invitations (org_id, id, workspace_id)
    on delete restrict,
  foreign key (org_id, drive_id, workspace_id) references public.drives (org_id, id, workspace_id) on delete restrict,
  constraint extra_time_pending_undecided check ((status = 'pending') = (decided_by_kind is null)),
  constraint extra_time_decided_when check ((decided_by_kind is null) = (decided_at is null)),
  constraint extra_time_granted_when_decided check ((status = 'pending') = (granted_pct is null)),
  constraint extra_time_decided_by_member check ((decided_by is not null) = (decided_by_kind is not distinct from 'member')),
  constraint extra_time_auto check (status <> 'auto_approved' or (
    choice in ('auto', 'start_now') and decided_by_kind is not distinct from 'policy'
    and granted_pct is not distinct from (case choice when 'auto' then requested_pct else policy_max_pct end))),
  constraint extra_time_approved check (status <> 'approved' or (
    granted_pct is not distinct from requested_pct and decided_by_kind is not distinct from 'member')),
  constraint extra_time_denied check (status <> 'denied' or (
    granted_pct is not distinct from policy_max_pct and decided_by_kind is not distinct from 'member')),
  constraint extra_time_expired check (status <> 'expired' or (
    granted_pct is not distinct from policy_max_pct and decided_by_kind is not distinct from 'sla')),
  constraint extra_time_policy_kind check (decided_by_kind is distinct from 'policy' or status = 'auto_approved'),
  constraint extra_time_sla_kind check (decided_by_kind is distinct from 'sla' or status = 'expired'),
  constraint extra_time_asked check (status = 'auto_approved' or choice = 'ask'),
  constraint extra_time_choice_auto check (choice <> 'auto' or (requested_pct <= policy_max_pct and decision_due_at is null)),
  constraint extra_time_choice_above check (choice = 'auto' or requested_pct > policy_max_pct),
  constraint extra_time_due check (
    (choice <> 'ask' or decision_due_at is not null)
    and (decision_due_at is null or decision_due_at = requested_at + interval '47 hours 55 minutes')),
  constraint extra_time_reschedule check (reschedule_used_at is null or (choice = 'ask' and status <> 'pending'))
);
comment on column public.extra_time_requests.decision_due_at is
  'requested_at + 47 h 55 min, so the job that runs every minute always closes a request inside 48 h (B-11).';
create index extra_time_requests_workspace_idx on public.extra_time_requests (org_id, workspace_id, status);
create index extra_time_requests_drive_idx on public.extra_time_requests (org_id, drive_id, status);
create index extra_time_requests_due_idx on public.extra_time_requests (decision_due_at) where status = 'pending';
create index extra_time_requests_remind_idx on public.extra_time_requests (requested_at)
  where status = 'pending' and reminded_at is null;
alter table public.extra_time_requests enable row level security;

-- The caller is the role setting, never current_user (the owner inside a DEFINER). The job's two writes and the reschedule
-- come from DEFINER functions, so each also needs that function's transaction-local marker (DB2-2).
create function private.extra_time_requests_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := current_setting('role');
  v_inv public.invitations;
  v_changed text[];
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'TRACE_GUARD: an extra-time request is never deleted' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if v_role is distinct from 'trace_candidate' then
      raise exception 'TRACE_GUARD: only the candidate asks for extra time' using errcode = '42501';
    end if;
    v_inv := private.cand_invitation(new.org_id, new.invitation_id, '{lobby}');
    if num_nonnulls(new.workspace_id, new.drive_id, new.candidate_id, new.policy_max_pct, new.status, new.granted_pct,
        new.requested_at, new.decision_due_at, new.decided_at, new.decided_by, new.decided_by_kind, new.reminded_at,
        new.reschedule_used_at) > 0 then
      raise exception 'TRACE_GUARD: the state of a request is set by the database' using errcode = '42501';
    end if;
    perform private.cand_lobby_open(v_inv);
    new.workspace_id := v_inv.workspace_id;
    new.drive_id := v_inv.drive_id;
    new.candidate_id := v_inv.candidate_id;
    new.requested_at := now();
    select p.extra_time_auto_approve_max_pct into new.policy_max_pct
    from public.org_policies as p where p.org_id = new.org_id;
    if new.choice = 'ask' then
      new.status := 'pending';
      new.decision_due_at := new.requested_at + interval '47 hours 55 minutes';
    else
      new.status := 'auto_approved';
      new.granted_pct := case new.choice when 'auto' then new.requested_pct else new.policy_max_pct end;
      new.decided_by_kind := 'policy';
      new.decided_at := now();
    end if;
    return new;
  end if;

  select coalesce(array_agg(n.key), '{}') into v_changed
  from jsonb_each(to_jsonb(new)) as n join jsonb_each(to_jsonb(old)) as o on o.key = n.key
  where n.value is distinct from o.value;

  if v_role = 'trace_candidate' then
    -- The row is locked before the invitation, as in the member's decision and the job (DB-15).
    v_inv := private.cand_invitation(old.org_id, old.invitation_id, '{lobby}');
    if old.status <> 'pending' or v_changed <> array['choice'] or new.choice is distinct from 'start_now' then
      raise exception 'TRACE_GUARD: the candidate may only choose to start now' using errcode = '42501';
    end if;
    perform private.cand_lobby_open(v_inv);
    new.status := 'auto_approved';
    new.granted_pct := old.policy_max_pct;
    new.decided_by_kind := 'policy';
    new.decided_at := now();
    return new;

  elsif v_role = 'authenticated' then
    if (select auth.uid()) is null
      or not (old.workspace_id = any (private.my_workspace_ids('{org_owner,admin,recruiter}'))) then
      raise exception 'TRACE_GUARD: only a member of the workspace decides' using errcode = '42501';
    end if;
    if old.status <> 'pending' or v_changed <> array['status'] or new.status not in ('approved', 'denied') then
      raise exception 'TRACE_GUARD: a member may only approve or deny a request' using errcode = '42501';
    end if;
    -- An approval after the start would promise time nobody can use. FOR SHARE, after this row (DB-15), holds back a change of
    -- the invitation, a start included. A session row that is being inserted at this moment is not seen (it takes FOR SHARE
    -- too); the api refuses a start while a request is pending, and a session's extra time is fixed when it is stored.
    if new.status = 'approved' then
      select i.* into v_inv from public.invitations as i
      where i.org_id = old.org_id and i.id = old.invitation_id for share;
      if v_inv.started_at is not null
        or exists (select 1 from public.sessions as s where s.org_id = old.org_id and s.invitation_id = old.invitation_id) then
        raise exception 'TRACE_GUARD: the test has already started' using errcode = '42501';
      end if;
    end if;
    new.granted_pct := case new.status when 'approved' then old.requested_pct else old.policy_max_pct end;
    new.decided_by_kind := 'member';
    new.decided_by := (select auth.uid());
    new.decided_at := now();
    return new;

  elsif v_role = 'trace_worker' then
    if current_setting('trace.extra_time_sla', true) is not distinct from 'on' and old.status = 'pending' then
      if v_changed = array['status'] and new.status = 'expired' and now() >= old.decision_due_at then
        new.granted_pct := old.policy_max_pct;
        new.decided_by_kind := 'sla';
        new.decided_at := now();
        return new;
      end if;
      if v_changed = array['reminded_at'] and old.reminded_at is null and now() >= old.requested_at + interval '24 hours' then
        new.reminded_at := now();
        return new;
      end if;
    end if;
    raise exception 'TRACE_GUARD: the job may only close a due request or record its reminder' using errcode = '42501';

  elsif v_role = 'trace_api' then
    if current_setting('trace.extra_time_reschedule', true) is not distinct from 'on'
      and v_changed = array['reschedule_used_at'] and old.reschedule_used_at is null then
      new.reschedule_used_at := now();
      return new;
    end if;
  end if;
  raise exception 'TRACE_GUARD: this role cannot change an extra-time request' using errcode = '42501';
end
$$;
revoke execute on function private.extra_time_requests_guard() from public, anon, authenticated, service_role;

-- Audit, and for a drive row the neutral message about a member's or the job's decision, in the same transaction. The
-- invitation is locked FOR SHARE before its status and the drive's are read: a withdrawal or a drive's cancellation is
-- either seen here, or waits and then cancels the planned message. Only what the messaging worker would send is planned: an
-- otp_verified invitation (withdrawn, expired, revoked, started ones get none) of a scheduled drive (M2-REV-1).
create function private.extra_time_requests_after()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invitations;
begin
  if tg_op = 'INSERT' then
    perform private.audit(new.org_id, 'extra_time.requested', 'extra_time_requests', new.id,
      jsonb_build_object('invitation_id', new.invitation_id, 'requested_pct', new.requested_pct, 'choice', new.choice,
        'status', new.status),
      new.workspace_id, 'candidate', p_candidate_id => new.candidate_id);
    return null;
  end if;
  if new.reminded_at is distinct from old.reminded_at then
    perform private.audit(new.org_id, 'extra_time.reminded', 'extra_time_requests', new.id,
      jsonb_build_object('invitation_id', new.invitation_id), new.workspace_id, 'system');
  end if;
  if new.status is not distinct from old.status then
    return null;
  end if;
  if new.decided_by_kind = 'member' then
    perform private.audit(new.org_id, 'extra_time.decided', 'extra_time_requests', new.id,
      jsonb_build_object('invitation_id', new.invitation_id, 'requested_pct', new.requested_pct, 'status', new.status,
        'granted_pct', new.granted_pct, 'decided_by_kind', new.decided_by_kind),
      new.workspace_id);
  else
    perform private.audit(new.org_id, 'extra_time.decided', 'extra_time_requests', new.id,
      jsonb_build_object('invitation_id', new.invitation_id, 'requested_pct', new.requested_pct, 'status', new.status,
        'granted_pct', new.granted_pct, 'decided_by_kind', new.decided_by_kind),
      new.workspace_id, case new.decided_by_kind when 'policy' then 'candidate' else 'system' end::public.actor_kind,
      p_candidate_id => case new.decided_by_kind when 'policy' then new.candidate_id end);
  end if;
  if new.drive_id is not null and new.decided_by_kind in ('member', 'sla') then
    select i.* into v_inv from public.invitations as i
    where i.org_id = new.org_id and i.id = new.invitation_id for share;
    if v_inv.status = 'otp_verified' and exists (
      select 1 from public.drives as d where d.org_id = new.org_id and d.id = new.drive_id and d.status = 'scheduled'
    ) and not exists (
      select 1 from public.withdrawal_requests as w where w.org_id = new.org_id and w.invitation_id = new.invitation_id
    ) then
      perform private.plan_one(v_inv, 'extra_time', new.id::text);
    end if;
  end if;
  return null;
end
$$;
revoke execute on function private.extra_time_requests_after() from public, anon, authenticated, service_role;

create trigger extra_time_requests_guard before insert or update or delete on public.extra_time_requests
  for each row execute function private.extra_time_requests_guard();
create trigger extra_time_requests_no_truncate before truncate on public.extra_time_requests
  for each statement execute function private.extra_time_requests_guard();
create trigger extra_time_requests_after after insert or update on public.extra_time_requests
  for each row execute function private.extra_time_requests_after();
alter table public.extra_time_requests enable always trigger extra_time_requests_guard;
alter table public.extra_time_requests enable always trigger extra_time_requests_no_truncate;
alter table public.extra_time_requests enable always trigger extra_time_requests_after;

grant insert (id, org_id, invitation_id, requested_pct, choice) on public.extra_time_requests to trace_candidate;
grant update (choice) on public.extra_time_requests to trace_candidate;
grant select (id, org_id, invitation_id, requested_pct, choice, policy_max_pct, status, granted_pct, requested_at,
  decision_due_at, decided_at) on public.extra_time_requests to trace_candidate;
grant select on public.extra_time_requests to authenticated;
grant update (status) on public.extra_time_requests to authenticated;
-- For sessionGrant and the candidate's own ExtraTimeState: what was asked, when, and the outcome, never who decided.
grant select (id, org_id, invitation_id, requested_pct, requested_at, status, granted_pct, policy_max_pct, choice,
  decision_due_at) on public.extra_time_requests to trace_api;
create policy extra_time_requests_insert_candidate on public.extra_time_requests for insert to trace_candidate
  with check (
    org_id = (select private.cand_org_id())
    and invitation_id = (select private.cand_invitation_id())
    and candidate_id = (select private.cand_candidate_id())
    and (select private.cand_typ()) = 'lobby'
  );
create policy extra_time_requests_select_candidate on public.extra_time_requests for select to trace_candidate
  using (
    org_id = (select private.cand_org_id())
    and invitation_id = (select private.cand_invitation_id())
    and candidate_id = (select private.cand_candidate_id())
    and (select private.cand_typ()) in ('lobby', 'session', 'portal')
  );
create policy extra_time_requests_update_candidate on public.extra_time_requests for update to trace_candidate
  using (
    status = 'pending'
    and org_id = (select private.cand_org_id())
    and invitation_id = (select private.cand_invitation_id())
    and candidate_id = (select private.cand_candidate_id())
    and (select private.cand_typ()) = 'lobby'
  )
  with check (
    org_id = (select private.cand_org_id())
    and invitation_id = (select private.cand_invitation_id())
    and candidate_id = (select private.cand_candidate_id())
    and (select private.cand_typ()) = 'lobby'
  );
create policy extra_time_requests_select_staff on public.extra_time_requests for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids('{org_owner,admin,recruiter}'))::uuid[]));
create policy extra_time_requests_update_staff on public.extra_time_requests for update to authenticated
  using (status = 'pending'
    and workspace_id = any ((select private.my_workspace_ids('{org_owner,admin,recruiter}'))::uuid[]))
  with check (workspace_id = any ((select private.my_workspace_ids('{org_owner,admin,recruiter}'))::uuid[]));
create policy extra_time_requests_select_api on public.extra_time_requests for select to trace_api
  using (org_id = (select private.api_org_id()));

-- extra_time_sla (I-M3b-4): closes what nobody decided. Cross-org by design, like the sweep. Lock order: the request rows
-- (due first, skipping locked ones: a member or the candidate is deciding), then their invitations in id order, as
-- invitations_follow_end and drives_cancel_messages lock many of them, then the update and its messages.
create function private.extra_time_sla(p_limit int)
returns table (request_id uuid, org_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  if current_setting('role') is distinct from 'trace_worker' then
    raise exception 'TRACE_GUARD: the extra-time job runs as the worker' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'TRACE_BAD_INPUT: the limit is 1 to 500' using errcode = '22023';
  end if;
  select array_agg(x.id) into v_ids
  from (
    select r.id from public.extra_time_requests as r
    where r.status = 'pending' and r.decision_due_at <= now()
    order by r.decision_due_at, r.id
    limit p_limit
    for update skip locked
  ) as x;
  if v_ids is null then
    return;
  end if;
  perform 1 from public.invitations as i
  where i.id in (select r.invitation_id from public.extra_time_requests as r where r.id = any (v_ids))
  order by i.id
  for share;
  perform set_config('trace.extra_time_sla', 'on', true);
  return query
    update public.extra_time_requests as r set status = 'expired' where r.id = any (v_ids) returning r.id, r.org_id;
  perform set_config('trace.extra_time_sla', '', true);
end
$$;
revoke execute on function private.extra_time_sla(int) from public, anon, authenticated, service_role;
grant execute on function private.extra_time_sla(int) to trace_worker;

-- The reminder outbox (W0-4): one row per person and request. Ids and times only; the address is read when a row is claimed.
create table private.extra_time_reminder_sends (
  org_id uuid not null,
  request_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  claim_id uuid null,
  attempts smallint not null default 0 check (attempts >= 0),
  -- When the row may next be claimed: now, the end of a lease, or the end of the wait after a failed send.
  available_at timestamptz not null default now(),
  sent_at timestamptz null,
  closed_at timestamptz null,
  created_at timestamptz not null default now(),
  primary key (request_id, user_id),
  foreign key (org_id, request_id) references public.extra_time_requests (org_id, id) on delete cascade,
  check (sent_at is null or closed_at is null)
);
comment on table private.extra_time_reminder_sends is
  'Outbox of the one reminder about a pending extra-time request (W0-4). Written by the extra_time_reminder functions only.';
create index extra_time_reminder_sends_org_idx on private.extra_time_reminder_sends (org_id, request_id);
create index extra_time_reminder_sends_user_idx on private.extra_time_reminder_sends (user_id);
create index extra_time_reminder_sends_due_idx on private.extra_time_reminder_sends (available_at)
  where sent_at is null and closed_at is null;
alter table private.extra_time_reminder_sends enable row level security;
revoke all on private.extra_time_reminder_sends from public, anon, authenticated, service_role;

-- extra_time_recipients: who may decide in a workspace, by the rule of my_workspace_ids (which knows only the caller), with a
-- confirmed address and no ban in force. No grant: only the reminder function reads it.
create function private.extra_time_recipients(p_org uuid, p_workspace uuid)
returns table (user_id uuid, email text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, u.email::text
  from public.memberships as m
  join public.orgs as o on o.id = m.org_id
  join auth.users as u on u.id = m.user_id
  where m.org_id = p_org and m.status = 'active' and o.status = 'active'
    and m.roles && '{org_owner,admin,recruiter}'::public.org_role[]
    and (m.workspace_id is null or m.workspace_id = p_workspace)
    and u.email is not null and u.email_confirmed_at is not null and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now())
$$;
revoke execute on function private.extra_time_recipients(uuid, uuid) from public, anon, authenticated, service_role;

-- extra_time_reminders: (1) each request pending for 24 hours gets reminded_at, once, and in the same statement's
-- transaction one outbox row per person who may decide; (2) unsent rows are claimed for 10 minutes and given to the worker
-- with the address. A row whose request is no longer pending, whose candidate withdrew or started, whose invitation was
-- revoked or expired, or whose person may no longer decide is closed instead. Both steps skip locked rows; outbox rows are
-- locked after requests and nothing locks a request while it holds an outbox row, so the order cannot form a cycle.
create function private.extra_time_reminders(p_limit int)
returns table (request_id uuid, org_id uuid, user_id uuid, claim_id uuid, email text, org_name text, workspace_name text,
  decision_due_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_row record;
  v_email text;
begin
  if current_setting('role') is distinct from 'trace_worker' then
    raise exception 'TRACE_GUARD: the extra-time job runs as the worker' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'TRACE_BAD_INPUT: the limit is 1 to 500' using errcode = '22023';
  end if;
  select array_agg(x.id) into v_ids
  from (
    select r.id from public.extra_time_requests as r
    join public.invitations as i on i.org_id = r.org_id and i.id = r.invitation_id
    where r.status = 'pending' and r.reminded_at is null and r.requested_at <= now() - interval '24 hours'
      and i.status not in ('withdrawn', 'revoked', 'expired')
      and not exists (select 1 from public.withdrawal_requests as w where w.org_id = r.org_id and w.invitation_id = r.invitation_id)
      -- An approval is refused once the test has started, so nobody is asked for one.
      and i.started_at is null
      and not exists (select 1 from public.sessions as z where z.org_id = r.org_id and z.invitation_id = r.invitation_id)
      -- With nobody to remind, the request is left for the next run.
      and exists (select 1 from private.extra_time_recipients(r.org_id, r.workspace_id))
    order by r.requested_at, r.id
    limit p_limit
    for update of r skip locked
  ) as x;
  if v_ids is not null then
    insert into private.extra_time_reminder_sends (org_id, request_id, user_id)
    select r.org_id, r.id, d.user_id
    from public.extra_time_requests as r
    cross join lateral private.extra_time_recipients(r.org_id, r.workspace_id) as d
    where r.id = any (v_ids)
    order by r.id, d.user_id;
    perform set_config('trace.extra_time_sla', 'on', true);
    update public.extra_time_requests as r set reminded_at = now() where r.id = any (v_ids);
    perform set_config('trace.extra_time_sla', '', true);
  end if;

  for v_row in
    select s.request_id as req, s.user_id as usr, s.org_id as org, r.status, r.workspace_id, r.decision_due_at as due,
      i.status in ('withdrawn', 'revoked', 'expired') or exists (
        select 1 from public.withdrawal_requests as x where x.org_id = i.org_id and x.invitation_id = i.id
      ) or i.started_at is not null or exists (
        select 1 from public.sessions as z where z.org_id = i.org_id and z.invitation_id = i.id
      ) as inv_closed, o.name as org_label, w.name as workspace_label
    from private.extra_time_reminder_sends as s
    join public.extra_time_requests as r on r.org_id = s.org_id and r.id = s.request_id
    join public.invitations as i on i.org_id = r.org_id and i.id = r.invitation_id
    join public.orgs as o on o.id = r.org_id
    join public.workspaces as w on w.org_id = r.org_id and w.id = r.workspace_id
    where s.sent_at is null and s.closed_at is null and s.available_at <= now()
    order by s.available_at, s.request_id, s.user_id
    limit p_limit
    for update of s skip locked
  loop
    select d.email into v_email
    from private.extra_time_recipients(v_row.org, v_row.workspace_id) as d where d.user_id = v_row.usr;
    if v_email is null or v_row.status <> 'pending' or v_row.inv_closed then
      update private.extra_time_reminder_sends as s set closed_at = now(), claim_id = null
      where s.request_id = v_row.req and s.user_id = v_row.usr;
      continue;
    end if;
    update private.extra_time_reminder_sends as s
    set claim_id = gen_random_uuid(), attempts = least(s.attempts + 1, 1000), available_at = now() + interval '10 minutes'
    where s.request_id = v_row.req and s.user_id = v_row.usr
    returning s.claim_id into claim_id;
    request_id := v_row.req;
    org_id := v_row.org;
    user_id := v_row.usr;
    email := v_email;
    org_name := v_row.org_label;
    workspace_name := v_row.workspace_label;
    decision_due_at := v_row.due;
    return next;
  end loop;
end
$$;
revoke execute on function private.extra_time_reminders(int) from public, anon, authenticated, service_role;
grant execute on function private.extra_time_reminders(int) to trace_worker;

-- extra_time_reminder_result: the outcome of one claimed send. False when that claim no longer holds. After a failure the row
-- waits 2, 4, 8 ... at most 60 minutes.
create function private.extra_time_reminder_result(p_request uuid, p_user uuid, p_claim uuid, p_sent boolean)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if current_setting('role') is distinct from 'trace_worker' then
    raise exception 'TRACE_GUARD: the extra-time job runs as the worker' using errcode = '42501';
  end if;
  if p_sent is null then
    raise exception 'TRACE_BAD_INPUT: sent is true or false' using errcode = '22023';
  end if;
  update private.extra_time_reminder_sends as s
  set claim_id = null,
    sent_at = case when p_sent then now() end,
    available_at = case when p_sent then s.available_at
      else now() + make_interval(mins => least((2 ^ least(s.attempts, 6))::int, 60)) end
  where s.request_id = p_request and s.user_id = p_user and s.claim_id = p_claim and s.sent_at is null and s.closed_at is null;
  return found;
end
$$;
revoke execute on function private.extra_time_reminder_result(uuid, uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function private.extra_time_reminder_result(uuid, uuid, uuid, boolean) to trace_worker;

-- ===== 6. Withdrawal (B-27, §3.6): consents =====
select private.m3b_drop_constraint('public.consents', 'CHECK ((event = ''granted''::text))');
select private.m3b_drop_constraint('public.consents', 'CHECK ((language = ''en''::text))');
alter table public.consents
  add constraint consents_event_check check (event in ('granted', 'withdrawn')),
  add constraint consents_language_check check (language in ('en', 'hi')),
  -- No default: a withdrawal copies the language of the consent, and a default would hide that nobody named one.
  alter column language drop default,
  -- SEC-8: which policy version and which renderer make the exact text of rendered_sha256 again. Null on older rows.
  add column org_policies_version int null,
  add column renderer text null check (renderer in ('notice-v1', 'notice-v2')),
  add constraint consents_rendered_from check ((org_policies_version is null) = (renderer is null)),
  add constraint consents_org_policy_version_fk foreign key (org_id, org_policies_version)
    references public.org_policy_versions (org_id, version) on delete restrict;
create index consents_org_policy_version_idx on public.consents (org_id, org_policies_version);

-- withdrawal_requests: the record that the candidate withdrew, at every stage; M7 deletes from it (status). A session or an
-- invitation that is already closed keeps its state: the row here is the marker (3.6).
create table public.withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete restrict,
  workspace_id uuid not null,
  invitation_id uuid not null,
  candidate_id uuid not null,
  session_id uuid null,
  stage text not null check (stage in ('lobby', 'in_test', 'after_end')),
  requested_at timestamptz not null,
  status text not null default 'recorded' check (status in ('recorded', 'processing', 'done')),
  unique (org_id, invitation_id),
  foreign key (org_id, invitation_id, workspace_id) references public.invitations (org_id, id, workspace_id)
    on delete restrict,
  foreign key (org_id, invitation_id, session_id) references public.invitations (org_id, id, session_id) on delete restrict
);
create index withdrawal_requests_workspace_idx on public.withdrawal_requests (org_id, workspace_id);
create index withdrawal_requests_session_idx on public.withdrawal_requests (org_id, session_id);
alter table public.withdrawal_requests enable row level security;

-- consents_guard (from 20261222090000:156-238; new: the withdrawn branches, both v2 languages, the policy version and the
-- renderer, W0-3). The invitation is locked FOR UPDATE as before.
create or replace function private.consents_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:consents_guard
declare
  v_role text := current_setting('role');
  v_status public.invitation_status;
  v_inviter boolean;
  v_self boolean;
  v_ws uuid;
  v_test uuid;
  v_tv uuid;
  v_candidate uuid;
  v_expires timestamptz;
  v_key text;
  v_version int;
  v_language text;
  v_contact text;
  v_granted public.consents;
begin
  if v_role = 'trace_candidate' then
    -- A portal token may only withdraw.
    if new.org_id is distinct from private.cand_org_id() or new.invitation_id is distinct from private.cand_invitation_id()
      or private.cand_typ() is null
      or not (private.cand_typ() = 'lobby' or (private.cand_typ() = 'portal' and new.event = 'withdrawn')) then
      raise exception 'TRACE_GUARD: consent is outside the claims' using errcode = '42501';
    end if;
    select i.status, i.adult_confirmed_by_inviter, i.adult_self_declared, i.workspace_id, i.test_id, i.test_version_id,
        i.candidate_id, i.expires_at
      into v_status, v_inviter, v_self, v_ws, v_test, v_tv, v_candidate, v_expires
    from public.invitations as i where i.org_id = new.org_id and i.id = new.invitation_id for update;
    if not found or v_candidate is distinct from private.cand_candidate_id() then
      raise exception 'TRACE_GUARD: consent is outside the claims' using errcode = '42501';
    end if;
    -- A replayed consent (double click, retry) is a no-op at any later step: the gateway re-reads the stored row.
    if exists (
      select 1 from public.consents as c
      where c.org_id = new.org_id and c.invitation_id = new.invitation_id and c.event = new.event
    ) then
      return null;
    end if;
    -- No new consent once the link has expired or the grant it would mint has already ended (DB-S-4). A withdrawal has no
    -- such limit: it is possible at any time after consent (DPDP s.6).
    if new.event is distinct from 'withdrawn'
      and (now() >= v_expires or private.consent_grant_exp(new.org_id, new.invitation_id) <= now()) then
      raise exception 'TRACE_GUARD: consent is outside the claims' using errcode = '42501';
    end if;
  elsif v_role = 'trace_worker' then
    -- The mirror of a withdrawal the SessionDO recorded.
    if new.org_id is distinct from (select private.job_org_id()) or new.event is distinct from 'withdrawn' then
      raise exception 'TRACE_GUARD: the mirror records only a withdrawal in its org' using errcode = '42501';
    end if;
    perform 1 from public.invitations as i where i.org_id = new.org_id and i.id = new.invitation_id for update;
    if not found then
      raise exception 'TRACE_GUARD: invitation not found' using errcode = '23503';
    end if;
    if exists (
      select 1 from public.consents as c
      where c.org_id = new.org_id and c.invitation_id = new.invitation_id and c.event = new.event
    ) then
      return null;
    end if;
  else
    if v_role is distinct from 'trace_api' then
      raise exception 'TRACE_GUARD: consents are recorded by the api only' using errcode = '42501';
    end if;
    -- The org comes first: without it, the replay no-op below would tell an api call scoped to no org (or another org)
    -- whether a consent exists (lead fix 2026-10-14, rls_d1_api "api without an api org cannot insert").
    if new.org_id is distinct from (select private.api_org_id()) then
      raise exception 'TRACE_GUARD: the consent is outside the api org' using errcode = '42501';
    end if;
    if new.event is distinct from 'granted' then
      raise exception 'TRACE_GUARD: the api records only a granted consent' using errcode = '23514';
    end if;
    -- A replayed consent (double click, retry) is a no-op at any later step: the api re-reads the stored row.
    if exists (
      select 1 from public.consents as c
      where c.org_id = new.org_id and c.invitation_id = new.invitation_id and c.event = new.event
    ) then
      return null;
    end if;
    -- FOR SHARE: a concurrent status change (NO KEY UPDATE) waits for this insert.
    select i.status, i.adult_confirmed_by_inviter, i.adult_self_declared, i.workspace_id, i.test_id, i.test_version_id
      into v_status, v_inviter, v_self, v_ws, v_test, v_tv
    from public.invitations as i where i.org_id = new.org_id and i.id = new.invitation_id for share;
    if not found then
      raise exception 'TRACE_GUARD: invitation not found' using errcode = '23503';
    end if;
  end if;

  if new.event = 'withdrawn' then
    -- I-M3b-8: it follows a granted consent and is a copy of what that one says.
    select c.* into v_granted from public.consents as c
    where c.org_id = new.org_id and c.invitation_id = new.invitation_id and c.event = 'granted';
    if not found then
      raise exception 'TRACE_GUARD: a withdrawal needs a granted consent' using errcode = '23514';
    end if;
    if num_nonnulls(new.workspace_id, new.test_id, new.test_version_id, new.ruleset_version_id, new.notice_version_id,
        new.rendered_sha256, new.language, new.org_policies_version, new.renderer) > 0 then
      raise exception 'TRACE_GUARD: a withdrawal copies the consent it ends' using errcode = '42501';
    end if;
    -- W0-24: the request comes first, for every role. It is what stops messages, reminders and scoring; a consent marked
    -- withdrawn alone would stop nothing.
    if not exists (
      select 1 from public.withdrawal_requests as w where w.org_id = new.org_id and w.invitation_id = new.invitation_id
    ) then
      raise exception 'TRACE_GUARD: the withdrawal is requested first' using errcode = '42501';
    end if;
    new.workspace_id := v_granted.workspace_id;
    new.test_id := v_granted.test_id;
    new.test_version_id := v_granted.test_version_id;
    new.ruleset_version_id := v_granted.ruleset_version_id;
    new.notice_version_id := v_granted.notice_version_id;
    new.rendered_sha256 := v_granted.rendered_sha256;
    new.language := v_granted.language;
    new.org_policies_version := v_granted.org_policies_version;
    new.renderer := v_granted.renderer;
    new.occurred_at := now();
    return new;
  end if;

  if v_status <> 'otp_verified' then
    raise exception 'TRACE_GUARD: consent needs an otp_verified invitation' using errcode = '42501';
  end if;
  if v_inviter is false or v_self is not true then
    raise exception 'TRACE_GUARD: consent needs both adult answers' using errcode = '42501';
  end if;
  -- The pinned notice, in any language it exists in (DB-3): same key and version as the row the test version pins.
  select n.notice_key, n.version into v_key, v_version
  from public.test_versions as v
  join public.notice_versions as n on n.org_id = v.org_id and n.id = v.notice_version_id
  where v.org_id = new.org_id and v.id = v_tv;
  select n.language into v_language from public.notice_versions as n
  where n.org_id = new.org_id and n.id = new.notice_version_id and n.notice_key = v_key and n.version = v_version;
  if not found then
    raise exception 'TRACE_GUARD: consent uses the pinned notice of the test version' using errcode = '42501';
  end if;
  if new.language is distinct from v_language then
    raise exception 'TRACE_GUARD: the consent is in the language of its notice' using errcode = '23514';
  end if;
  if new.org_policies_version is not null or new.renderer is not null then
    raise exception 'TRACE_GUARD: the policy version and the renderer are set by the database' using errcode = '42501';
  end if;
  -- FOR SHARE pins the version that is current now until this commits. It need not be the one the candidate read: an edit may
  -- have landed after the text was rendered. The gateway compares the two after its insert and rolls back when they differ
  -- (stream D2, pre-flight 4).
  select p.version, p.grievance_contact into new.org_policies_version, v_contact
  from public.org_policies as p where p.org_id = new.org_id for share;
  new.renderer := case when v_version = 1 then 'notice-v1' else 'notice-v2' end;
  if new.renderer = 'notice-v2' and v_contact is null then
    raise exception 'TRACE_GUARD: the notice needs a grievance contact' using errcode = '42501';
  end if;
  new.workspace_id := v_ws;
  new.test_id := v_test;
  new.occurred_at := now();
  return new;
end
$$;
revoke execute on function private.consents_guard() from public, anon, authenticated, service_role;

-- consent_mints_session (from 20261211020000:620-639; new: only a granted consent mints; a withdrawal is audited as the
-- candidate's act whoever records it).
create or replace function private.consent_mints_session()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:consent_mints_session
declare
  v_candidate uuid;
begin
  if new.event = 'withdrawn' then
    select i.candidate_id into v_candidate
    from public.invitations as i where i.org_id = new.org_id and i.id = new.invitation_id;
    perform private.audit(new.org_id, 'consent.withdrawn', 'consents', new.id,
      jsonb_build_object('invitation_id', new.invitation_id), new.workspace_id, 'candidate', p_candidate_id => v_candidate);
    return null;
  end if;
  if current_setting('role') is distinct from 'trace_candidate' then
    return null;
  end if;
  update public.invitations as i
  set session_id = gen_random_uuid(), session_grant_exp = private.consent_grant_exp(new.org_id, new.invitation_id)
  where i.org_id = new.org_id and i.id = new.invitation_id and i.session_id is null;
  perform private.audit(new.org_id, 'consent.granted', 'consents', new.id,
    jsonb_build_object('invitation_id', new.invitation_id, 'notice_version_id', new.notice_version_id,
      'ruleset_version_id', new.ruleset_version_id),
    new.workspace_id, 'candidate', p_candidate_id => private.cand_candidate_id());
  return null;
end
$$;
revoke execute on function private.consent_mints_session() from public, anon, authenticated, service_role;

-- The lobby policy of M3a covers both events; this one lets a portal token (the status page) insert a withdrawal only.
create policy consents_withdraw_candidate on public.consents for insert to trace_candidate
  with check (
    event = 'withdrawn'
    and org_id = (select private.cand_org_id())
    and invitation_id = (select private.cand_invitation_id())
    and (select private.cand_typ()) = 'portal'
  );
grant insert (id, org_id, invitation_id, event) on public.consents to trace_worker;
create policy consents_withdraw_worker on public.consents for insert to trace_worker
  with check (event = 'withdrawn' and org_id = (select private.job_org_id()));

-- ===== 7. withdrawal_requests: guard, effect, access =====
-- The stage comes from the rows, never from the caller:
--   candidate   lobby      never started: otp_verified, or expired or revoked after the consent (W0-27: a revoked invitation
--                          stays revoked, DPDP s.6 allows a withdrawal at any time); lobby or portal token.
--               after_end  started, submitted, or a session row exists; portal token only (the app is on the status page).
--   mirror      in_test    the session row is withdrawn.
--               after_end  the session row is submitted or suspended (the start may never have reached invitations, §3.6).
-- Locks: the invitation only.
-- withdrawal_stage_of: the stage that a session row proves; null for a running session, or none.
create function private.withdrawal_stage_of(p_state text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_state = 'withdrawn' then 'in_test'
    when p_state in ('submitted', 'auto_submitted', 'suspended_awaiting_reschedule') then 'after_end' end
$$;
revoke execute on function private.withdrawal_stage_of(text) from public, anon, authenticated, service_role;

create function private.withdrawal_requests_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := current_setting('role');
  v_inv public.invitations;
  v_state text;
  v_withdrawn_at timestamptz;
begin
  if tg_op = 'UPDATE' then
    -- The one correction (private.withdrawal_requests_follow_session): lobby to what the session row, once it is there, proves:
    -- in_test when it was withdrawn, after_end when it had ended. Nothing else of a request changes before M7.
    if v_role = 'trace_worker' and old.stage = 'lobby'
      and to_jsonb(new) - '{stage,session_id}'::text[] = to_jsonb(old) - '{stage,session_id}'::text[]
      and exists (
        select 1 from public.sessions as s
        where s.org_id = new.org_id and s.invitation_id = new.invitation_id and s.id = new.session_id
          and new.stage = private.withdrawal_stage_of(s.state)
      ) then
      return new;
    end if;
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'TRACE_GUARD: a withdrawal is recorded once and kept' using errcode = '42501';
  end if;
  if v_role = 'trace_candidate' then
    v_inv := private.cand_invitation(new.org_id, new.invitation_id, '{lobby,portal}');
    if new.requested_at is not null then
      raise exception 'TRACE_GUARD: the stage, scope and state of a withdrawal are set by the database' using errcode = '42501';
    end if;
  elsif v_role = 'trace_worker' then
    if new.org_id is distinct from (select private.job_org_id()) then
      raise exception 'TRACE_GUARD: not the job org' using errcode = '42501';
    end if;
    select i.* into v_inv from public.invitations as i
    where i.org_id = new.org_id and i.id = new.invitation_id for no key update;
    if not found then
      raise exception 'TRACE_GUARD: invitation not found' using errcode = '23503';
    end if;
  else
    raise exception 'TRACE_GUARD: only the candidate withdraws' using errcode = '42501';
  end if;
  if num_nonnulls(new.workspace_id, new.candidate_id, new.session_id, new.stage) > 0 or new.status <> 'recorded' then
    raise exception 'TRACE_GUARD: the stage, scope and state of a withdrawal are set by the database' using errcode = '42501';
  end if;
  -- A repeated request (a retry, or the mirror after the gateway) is a no-op.
  if exists (
    select 1 from public.withdrawal_requests as w where w.org_id = new.org_id and w.invitation_id = new.invitation_id
  ) then
    return null;
  end if;
  if not exists (
    select 1 from public.consents as c
    where c.org_id = new.org_id and c.invitation_id = new.invitation_id and c.event = 'granted'
  ) then
    raise exception 'TRACE_GUARD: a withdrawal needs a granted consent' using errcode = '23514';
  end if;
  select s.state, s.withdrawn_at into v_state, v_withdrawn_at
  from public.sessions as s where s.org_id = new.org_id and s.invitation_id = new.invitation_id;
  if v_role = 'trace_candidate' then
    if v_inv.started_at is null and v_state is null and v_inv.status in ('otp_verified', 'expired', 'revoked') then
      new.stage := 'lobby';
    elsif private.cand_typ() = 'portal' and (v_inv.started_at is not null or v_state is not null) then
      new.stage := 'after_end';
    end if;
  else
    new.stage := private.withdrawal_stage_of(v_state);
  end if;
  if new.stage is null then
    raise exception 'TRACE_GUARD: no withdrawal at this stage' using errcode = '42501';
  end if;
  new.workspace_id := v_inv.workspace_id;
  new.candidate_id := v_inv.candidate_id;
  new.session_id := v_inv.session_id;
  -- The mirror brings the DO's time; never a later one than now.
  new.requested_at := least(coalesce(new.requested_at, v_withdrawn_at, now()), now());
  return new;
end
$$;
revoke execute on function private.withdrawal_requests_guard() from public, anon, authenticated, service_role;

-- At every stage nothing more is sent (W0-24): planned messages are cancelled here, since only some stages change the
-- invitation's status. A lobby withdrawal also closes the invitation: trace_candidate holds no UPDATE of status
-- (invitations_guard checks the request that this trigger follows). The other stages leave the status alone or to the mirror.
create function private.withdrawal_requests_apply()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.audit(new.org_id, 'withdrawal.recorded', 'withdrawal_requests', new.id,
    jsonb_build_object('invitation_id', new.invitation_id, 'stage', new.stage),
    new.workspace_id, 'candidate', p_candidate_id => new.candidate_id);
  update public.outbound_messages as m set status = 'cancelled'
  where m.org_id = new.org_id and m.invitation_id = new.invitation_id and m.status = 'planned';
  if new.stage = 'lobby' then
    update public.invitations as i set status = 'withdrawn'
    where i.org_id = new.org_id and i.id = new.invitation_id and i.status = 'otp_verified';
  end if;
  return null;
end
$$;
revoke execute on function private.withdrawal_requests_apply() from public, anon, authenticated, service_role;

create trigger withdrawal_requests_guard before insert or update or delete on public.withdrawal_requests
  for each row execute function private.withdrawal_requests_guard();
create trigger withdrawal_requests_no_truncate before truncate on public.withdrawal_requests
  for each statement execute function private.withdrawal_requests_guard();
create trigger withdrawal_requests_apply after insert on public.withdrawal_requests
  for each row execute function private.withdrawal_requests_apply();
alter table public.withdrawal_requests enable always trigger withdrawal_requests_guard;
alter table public.withdrawal_requests enable always trigger withdrawal_requests_no_truncate;
alter table public.withdrawal_requests enable always trigger withdrawal_requests_apply;

-- After an outage a withdrawal from the status page can be recorded before the start and the session are known here, and is
-- then derived as lobby. sessions_guard still stores such a session once it has ended; its row shows that the test was over,
-- or that the candidate had withdrawn in it, so the request is corrected (DB 2 of the Wave 0 review, and its re-review). The session stays unscored: the request exists. Locks: the request
-- only (the session's insert holds the invitation FOR SHARE).
create function private.withdrawal_requests_follow_session()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stage text := private.withdrawal_stage_of(new.state);
  v_id uuid;
begin
  if v_stage is null then
    return null;
  end if;
  update public.withdrawal_requests as w set stage = v_stage, session_id = new.id
  where w.org_id = new.org_id and w.invitation_id = new.invitation_id and w.stage = 'lobby'
  returning w.id into v_id;
  if v_id is not null then
    perform private.audit(new.org_id, 'withdrawal.stage_corrected', 'withdrawal_requests', v_id,
      jsonb_build_object('invitation_id', new.invitation_id, 'stage', v_stage), new.workspace_id, 'system');
  end if;
  return null;
end
$$;
revoke execute on function private.withdrawal_requests_follow_session() from public, anon, authenticated, service_role;
create trigger sessions_correct_withdrawal after insert on public.sessions
  for each row execute function private.withdrawal_requests_follow_session();
alter table public.sessions enable always trigger sessions_correct_withdrawal;

grant insert (id, org_id, invitation_id) on public.withdrawal_requests to trace_candidate;
grant insert (id, org_id, invitation_id, requested_at) on public.withdrawal_requests to trace_worker;
grant select (id, org_id, invitation_id, stage, status, requested_at) on public.withdrawal_requests
  to trace_candidate, trace_worker;
grant select (id, org_id, workspace_id, invitation_id, stage, status, requested_at) on public.withdrawal_requests
  to authenticated;
create policy withdrawal_requests_insert_candidate on public.withdrawal_requests for insert to trace_candidate
  with check (
    org_id = (select private.cand_org_id())
    and invitation_id = (select private.cand_invitation_id())
    and candidate_id = (select private.cand_candidate_id())
    and (select private.cand_typ()) in ('lobby', 'portal')
  );
create policy withdrawal_requests_select_candidate on public.withdrawal_requests for select to trace_candidate
  using (
    org_id = (select private.cand_org_id())
    and invitation_id = (select private.cand_invitation_id())
    and candidate_id = (select private.cand_candidate_id())
    and (select private.cand_typ()) in ('lobby', 'session', 'portal')
  );
create policy withdrawal_requests_insert_worker on public.withdrawal_requests for insert to trace_worker
  with check (org_id = (select private.job_org_id()));
create policy withdrawal_requests_select_worker on public.withdrawal_requests for select to trace_worker
  using (org_id = (select private.job_org_id()));
create policy withdrawal_requests_select_staff on public.withdrawal_requests for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids('{org_owner,admin,recruiter}'))::uuid[]));

-- ===== 8. invitations: withdrawn, the extra-time move, the token cap =====
-- DB-22: a candidate who withdrew may be invited again, to the drive or to the test: that is the recruiter's choice.
drop index public.invitations_one_live_drive_email;
create unique index invitations_one_live_drive_email on public.invitations (org_id, drive_id, email_bidx)
  where drive_id is not null and status not in ('revoked', 'withdrawn');
drop index public.invitations_one_live_contact;
create unique index invitations_one_live_contact on public.invitations (org_id, test_id, contact_email)
  where status not in ('revoked', 'withdrawn');

-- invitations_guard (from 20261211020000:214-524; new: withdrawn is terminal, with an arm for the candidate and one for the
-- mirror; the extra-time move; the session_grant_exp cap).
create or replace function private.invitations_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:invitations_guard
declare
  v_role text := current_setting('role');
  v_old_rank int;
  v_new_rank int;
  v_changed text[];
  v_live_grant boolean;
  -- The move of private.reschedule_for_extra_time: its marker, and the request it has just used up in this transaction
  -- (extra_time_requests_guard sets that time), so the marker alone opens nothing.
  v_extra boolean := v_role = 'trace_api' and current_setting('trace.extra_time_reschedule', true) is not distinct from 'on'
    and exists (
      select 1 from public.extra_time_requests as r
      where r.org_id = old.org_id and r.invitation_id = old.id and r.choice = 'ask' and r.status <> 'pending'
        and r.reschedule_used_at = now()
    );
begin
  select coalesce(array_agg(n.key), '{}') into v_changed
  from jsonb_each(to_jsonb(new)) as n join jsonb_each(to_jsonb(old)) as o on o.key = n.key
  where n.value is distinct from o.value;
  -- R5-42: callers cannot be identified inside a DEFINER, so the rule is value-based: expires_at may move forward to
  -- exactly the drive end + 7 days (what the drives/slots trigger writes), for a drive row: alone, or (M2-REV-20) in one
  -- write with the next plan_no that leaves reminders_stale set (already set, and so not a change, when a second
  -- extension comes before the messaging worker's pass).
  if v_changed @> array['expires_at'] and new.drive_id is not null and new.expires_at > old.expires_at
    and new.expires_at = private.drive_end(new.org_id, new.drive_id) + interval '7 days'
    and (
      v_changed = array['expires_at']
      or (v_changed <@ array['expires_at', 'plan_no', 'reminders_stale']
          and new.plan_no = old.plan_no + 1 and new.reminders_stale)
    ) then
    return new;
  end if;
  -- M2-REV-20: private.replan_stale_reminders clears the mark, alone, once it has re-planned the reminders.
  if v_changed = array['reminders_stale'] and old.reminders_stale
    and (v_role = 'trace_messaging_worker' or private.is_operator()) then
    return new;
  end if;
  if v_changed && array['id', 'org_id', 'workspace_id', 'test_id', 'test_version_id', 'candidate_id', 'candidate_label',
      'contact_email', 'adult_confirmed_by_inviter', 'expires_at', 'created_by', 'created_at', 'drive_id', 'upload_id',
      'upload_row_no', 'candidate_ref_id', 'email_bidx', 'phone_bidx', 'language', 'channels',
      'shared_contact_confirmed_by', 'plan_no', 'reminders_stale']
    or (v_role is distinct from 'trace_messaging_worker' and v_changed && array['link_token_hash', 'token_version']) then
    raise exception 'TRACE_GUARD: invitation identity, pin, contact and inviter answer are immutable'
      using errcode = '42501';
  end if;
  -- An update that changes nothing is a no-op (a retried sessionStarted with the stored started_at, L-17).
  if v_changed = '{}' then
    return new;
  end if;
  if old.status in ('submitted', 'expired', 'revoked', 'blocked_age', 'withdrawn') then
    raise exception 'TRACE_GUARD: the invitation is in a terminal state' using errcode = '42501';
  end if;
  -- Set-once columns.
  if (old.session_id is not null and new.session_id is distinct from old.session_id)
    or (old.started_at is not null and new.started_at is distinct from old.started_at)
    or (old.adult_self_declared is not null and new.adult_self_declared is distinct from old.adult_self_declared)
    or (old.age_block_source is not null and new.age_block_source is distinct from old.age_block_source) then
    raise exception 'TRACE_GUARD: session_id, started_at and the age answer are set once' using errcode = '42501';
  end if;
  -- session_grant_exp (R5-5, R5-41, R5-65 e, R5-66 a, b): defaulted when session_id is set alone (old code, every
  -- fixture), else set by trace_api with or after session_id, forward only, never past now() + 18,300 s (B-14: the token
  -- cap of 18,000 s, with 100 percent extra time, plus 300 s between the Worker's clock and this transaction's now()).
  if old.session_id is null and new.session_id is not null and new.session_grant_exp is null then
    new.session_grant_exp := now() + interval '16200 seconds';
  elsif new.session_grant_exp is distinct from old.session_grant_exp then
    if new.session_id is null then
      raise exception 'TRACE_GUARD: session_grant_exp needs the session id' using errcode = '42501';
    end if;
    if v_extra then
      -- DB2-6: the grant is computed again for the new slot, which may be the earlier one.
      if new.session_grant_exp is distinct from private.consent_grant_exp(new.org_id, new.id) then
        raise exception 'TRACE_GUARD: session_grant_exp follows the new slot' using errcode = '42501';
      end if;
    elsif old.session_grant_exp is not null
      and (new.session_grant_exp is null or new.session_grant_exp < old.session_grant_exp) then
      raise exception 'TRACE_GUARD: session_grant_exp moves forward only' using errcode = '42501';
    end if;
    if new.session_grant_exp > now() + interval '18300 seconds' then
      raise exception 'TRACE_GUARD: session_grant_exp is past the cap' using errcode = '42501';
    end if;
    -- M3a (DB-3, R5-42's value rule): the candidate path sets it once, with the session id its consent mints, and only to
    -- the formula value (null for a D1 row, so never explicitly there).
    if v_role = 'trace_candidate' then
      if old.session_id is not null
        or new.session_grant_exp is distinct from private.consent_grant_exp(new.org_id, new.id) then
        raise exception 'TRACE_GUARD: session_grant_exp follows the consent' using errcode = '42501';
      end if;
    elsif v_role is distinct from 'trace_api' then
      raise exception 'TRACE_GUARD: only the api sets session_grant_exp' using errcode = '42501';
    end if;
    if new.drive_id is not null and old.status not in ('otp_verified', 'started') then
      raise exception 'TRACE_GUARD: session_grant_exp moves only for a consented or started invitation'
        using errcode = '42501';
    end if;
  end if;
  -- R4-4: a grant is live while its expiry has not passed or a sessions row exists; no revoke or expiry strands it.
  v_live_grant := old.session_id is not null and (
    old.session_grant_exp is null or now() <= old.session_grant_exp
    or exists (select 1 from public.sessions as s where s.org_id = old.org_id and s.invitation_id = old.id)
  );
  -- R4-2: every slot move bumps plan_no, so reminders planned for an earlier visit to a slot never collide.
  if new.slot_id is distinct from old.slot_id then
    new.plan_no := old.plan_no + 1;
    -- M2-FIX-N1 (R2-22): lock the old and the new slot in id order here, BEFORE the row is written. The immediate FK
    -- invitations_slot_fk check (an AFTER RI trigger that fires before invitations_book by name) takes FOR KEY SHARE on
    -- the target slot; without this, two opposite moves (s1 -> s2 and s2 -> s1) each key-share their own target and
    -- then deadlock on invitations_book's id-ordered FOR UPDATE. FOR UPDATE (not NO KEY UPDATE) so that a concurrent
    -- FK check waits here instead of slipping in. Covers the staff move, reschedule_invitation and self_reschedule.
    -- Only the invitation's own drive's slots (A-review sec F2): this runs before the role checks, so a slot of another
    -- drive or workspace is never locked on behalf of a caller who is refused below (the FK refuses that move anyway).
    perform 1 from public.slots as s
    where s.org_id = new.org_id and s.drive_id = new.drive_id
      and s.id in (old.slot_id, new.slot_id)
    order by s.id
    for update;
  end if;

  if v_role = 'authenticated' then
    -- D1: revoke from created|sent; M2 drive rows also from otp_verified (R3-3), and slot moves (reschedule_invitation)
    -- and the "Resend invite" counter (R3-1).
    if not (v_changed <@ array['status', 'slot_id', 'invite_resend_no'])
      or ('status' = any (v_changed) and v_changed && array['slot_id', 'invite_resend_no'])
      or (new.drive_id is null and v_changed && array['slot_id', 'invite_resend_no']) then
      raise exception 'TRACE_GUARD: org users may only revoke an invitation' using errcode = '42501';
    end if;
    if 'status' = any (v_changed) then
      if new.status <> 'revoked' or (old.status not in ('created', 'sent')
                                     and not (new.drive_id is not null and old.status = 'otp_verified')) then
        raise exception 'TRACE_GUARD: org users may revoke only a created or sent invitation' using errcode = '42501';
      end if;
      if new.drive_id is not null and v_live_grant then
        raise exception 'TRACE_GUARD: a live session grant blocks this change' using errcode = '42501';
      end if;
      return new;
    end if;
    -- M2-REV-1: a slot move or a resend plans and sends a message, so it needs a scheduled drive; a revoke (above) does
    -- not (R5-59 "Revoke all invitations not yet started" runs on a cancelled drive).
    if not exists (
      select 1 from public.drives as d where d.org_id = new.org_id and d.id = new.drive_id and d.status = 'scheduled'
    ) then
      raise exception 'TRACE_GUARD: the drive is not scheduled' using errcode = '42501';
    end if;
    if 'slot_id' = any (v_changed) then
      if old.status not in ('created', 'sent') then
        raise exception 'TRACE_GUARD: only a created or sent invitation can be moved' using errcode = '42501';
      end if;
      if new.slot_id is null then
        raise exception 'TRACE_GUARD: a scheduled-mode drive invitation needs a slot' using errcode = '42501';
      end if;
    end if;
    if 'invite_resend_no' = any (v_changed)
      and (new.invite_resend_no <> old.invite_resend_no + 1 or old.status not in ('created', 'sent')) then
      raise exception 'TRACE_GUARD: a resend bumps the counter by one for a created or sent invitation'
        using errcode = '42501';
    end if;
    return new;

  elsif v_role = 'trace_api' then
    -- M2 self-reschedule (private.self_reschedule, M2-11): the slot moves only with the one-time counter.
    if v_changed && array['slot_id', 'self_reschedules_used'] and v_extra then
      -- B-11, DB-8: does not use up the self-reschedule, and a live grant of a test that never started does not block it.
      if v_changed <> array['slot_id'] or new.slot_id is null or old.status <> 'otp_verified' or old.started_at is not null
        or exists (select 1 from public.sessions as s where s.org_id = old.org_id and s.invitation_id = old.id) then
        raise exception 'TRACE_GUARD: the extra-time move is for a test that has not started' using errcode = '42501';
      end if;
      return new;
    end if;
    if v_changed && array['slot_id', 'self_reschedules_used'] then
      if new.drive_id is null or not (v_changed <@ array['slot_id', 'self_reschedules_used'])
        or not ('slot_id' = any (v_changed)) or new.slot_id is null
        or old.self_reschedules_used <> 0 or new.self_reschedules_used <> 1
        or old.status not in ('created', 'sent', 'otp_verified') then
        raise exception 'TRACE_GUARD: the api moves a slot only through the one self-reschedule' using errcode = '42501';
      end if;
      -- R4-4 (Wave 2 B2 review DB-B2-3): a live session grant blocks the self-reschedule here too, not only in the api.
      if v_live_grant then
        raise exception 'TRACE_GUARD: a live session grant blocks this change' using errcode = '42501';
      end if;
      return new;
    end if;
    -- Rule 9: a self-declared minor always blocks, whatever status the caller sent.
    if new.adult_self_declared is false and old.adult_self_declared is null then
      new.status := 'blocked_age';
      new.age_block_source := 'self_declared';
    end if;
    if new.age_block_source is distinct from old.age_block_source
      and not (new.status = 'blocked_age' and new.age_block_source = 'self_declared'
               and new.adult_self_declared is false) then
      raise exception 'TRACE_GUARD: age_block_source follows the self-declared answer' using errcode = '42501';
    end if;
    if new.status is distinct from old.status then
      v_old_rank := case old.status
        when 'created' then 1 when 'sent' then 2 when 'otp_verified' then 3 when 'started' then 4 end;
      v_new_rank := case new.status
        when 'created' then 1 when 'sent' then 2 when 'otp_verified' then 3 when 'started' then 4
        when 'submitted' then 5 end;
      if new.status in ('sent', 'otp_verified', 'started') then
        if v_new_rank <= v_old_rank then
          raise exception 'TRACE_GUARD: invitation status moves forward only' using errcode = '42501';
        end if;
      elsif new.status = 'expired' then
        if new.drive_id is null then
          -- L-32: a lazy expiry lands only before consent minted the session id (D1 rows, R5-48).
          if old.session_id is not null or new.session_id is not null then
            raise exception 'TRACE_GUARD: an invitation with a session cannot expire' using errcode = '42501';
          end if;
        else
          -- R3-3, R4-4: drive rows expire from created|sent|otp_verified, and with a session id only after the grant.
          if old.status not in ('created', 'sent', 'otp_verified') then
            raise exception 'TRACE_GUARD: the api cannot set this invitation status' using errcode = '42501';
          end if;
          if v_live_grant then
            raise exception 'TRACE_GUARD: a live session grant blocks this change' using errcode = '42501';
          end if;
        end if;
      elsif new.status = 'blocked_age' then
        if new.adult_self_declared is not false then
          raise exception 'TRACE_GUARD: blocked_age needs a self-declared minor' using errcode = '42501';
        end if;
      else
        raise exception 'TRACE_GUARD: the api cannot set this invitation status' using errcode = '42501';
      end if;
      if new.status = 'started' then
        -- L-12/L-17: only via sessionStarted after SessionDO.start acknowledged: session id, consent, adult answers
        -- and the DO's started_at.
        if new.session_id is null or new.started_at is null then
          raise exception 'TRACE_GUARD: started needs the session id and the DO start time' using errcode = '42501';
        end if;
        if new.adult_self_declared is not true or new.adult_confirmed_by_inviter is false then
          raise exception 'TRACE_GUARD: started needs an adult self-declaration' using errcode = '42501';
        end if;
        if not exists (
          select 1 from public.consents as c where c.org_id = new.org_id and c.invitation_id = new.id
        ) then
          raise exception 'TRACE_GUARD: started needs a consent' using errcode = '42501';
        end if;
      end if;
    end if;
    if new.started_at is distinct from old.started_at and not (new.status = 'started' and old.status <> 'started') then
      raise exception 'TRACE_GUARD: started_at is set only with the started transition' using errcode = '42501';
    end if;
    if new.session_id is distinct from old.session_id and not exists (
      select 1 from public.consents as c where c.org_id = new.org_id and c.invitation_id = new.id
    ) then
      raise exception 'TRACE_GUARD: the session id is minted only after consent' using errcode = '42501';
    end if;
    return new;

  elsif v_role = 'trace_worker' then
    -- The mirror sets submitted only, from any non-terminal state, once the sessions row is submitted (L-35; M3a: the row
    -- exists from the start, and a suspended one waits for its reschedule, rule 2). No sweep ever expires an invitation
    -- (R5-6). M3b: withdrawn, once the session row is; sessionStarted can be lost, so also from otp_verified (DB2-7).
    if new.status = 'withdrawn' and v_changed = array['status'] and old.status in ('otp_verified', 'started')
      and exists (
        select 1 from public.sessions as s
        where s.org_id = new.org_id and s.invitation_id = new.id and s.state = 'withdrawn'
      ) then
      return new;
    end if;
    if new.session_id is distinct from old.session_id or new.started_at is distinct from old.started_at
      or new.adult_self_declared is distinct from old.adult_self_declared
      or new.age_block_source is distinct from old.age_block_source
      or new.status is distinct from 'submitted' or v_changed && array['slot_id', 'session_grant_exp'] then
      raise exception 'TRACE_GUARD: the mirror may only set submitted' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.sessions as s
      where s.org_id = new.org_id and s.invitation_id = new.id and s.state in ('submitted', 'auto_submitted')
    ) then
      raise exception 'TRACE_GUARD: submitted needs a submitted session' using errcode = '42501';
    end if;
    return new;

  elsif v_role = 'trace_messaging_worker' then
    -- Reached only through private.rotate_link_for_send / private.record_send (DEFINER; no UPDATE grant, R5-42):
    -- rotate the link (token_version + 1) and move a drive row created -> sent (R2-4, R2-16, R3-6).
    if new.drive_id is null or not (v_changed <@ array['link_token_hash', 'token_version', 'status']) then
      raise exception 'TRACE_GUARD: the messaging worker may only rotate the link and mark a drive invitation sent'
        using errcode = '42501';
    end if;
    if ('link_token_hash' = any (v_changed)) <> ('token_version' = any (v_changed))
      or ('token_version' = any (v_changed) and new.token_version <> old.token_version + 1) then
      raise exception 'TRACE_GUARD: a link rotation bumps token_version by one' using errcode = '42501';
    end if;
    if 'status' = any (v_changed) and not (old.status = 'created' and new.status = 'sent') then
      raise exception 'TRACE_GUARD: the messaging worker may only mark a created invitation sent' using errcode = '42501';
    end if;
    return new;

  elsif v_role = 'trace_candidate' then
    -- M3b: withdrawn, written by private.withdrawal_requests_apply() for the lobby stage. No expiry or window check: a
    -- candidate may withdraw at any time (DPDP s.6), also from the status page.
    if v_changed = array['status'] and new.status = 'withdrawn' then
      if new.org_id is distinct from private.cand_org_id() or new.id is distinct from private.cand_invitation_id()
        or new.candidate_id is distinct from private.cand_candidate_id()
        or private.cand_typ() is null or private.cand_typ() not in ('lobby', 'portal') then
        raise exception 'TRACE_GUARD: the invitation is outside the claims' using errcode = '42501';
      end if;
      if old.status <> 'otp_verified' or old.started_at is not null or not exists (
        select 1 from public.withdrawal_requests as w
        where w.org_id = new.org_id and w.invitation_id = new.id and w.stage = 'lobby'
      ) then
        raise exception 'TRACE_GUARD: the invitation is not ready for this answer' using errcode = '42501';
      end if;
      return new;
    end if;
    -- M3a candidate gateway (A-16 to A-18, DB2-3): only the candidate's own invitation, only under a lobby token. RLS and
    -- the column grants say so too; this also holds inside a SECURITY DEFINER function. A NULL claim refuses (DB-12).
    if new.org_id is distinct from private.cand_org_id() or new.id is distinct from private.cand_invitation_id()
      or new.candidate_id is distinct from private.cand_candidate_id() or private.cand_typ() is distinct from 'lobby' then
      raise exception 'TRACE_GUARD: the invitation is outside the claims' using errcode = '42501';
    end if;
    -- A lobby token lives longer than its link or drive window may (DB-S-4): both end here, in the same words. A D1 row has
    -- no window (null).
    if now() >= new.expires_at or private.consent_grant_exp(new.org_id, new.id) <= now() then
      raise exception 'TRACE_GUARD: the invitation is outside the claims' using errcode = '42501';
    end if;
    -- Both writes below come after the one-time code and before the start.
    if old.status is distinct from 'otp_verified' or new.adult_confirmed_by_inviter is false then
      raise exception 'TRACE_GUARD: the invitation is not ready for this answer' using errcode = '42501';
    end if;
    if 'adult_self_declared' = any (v_changed) and v_changed <@ array['adult_self_declared', 'status', 'age_block_source'] then
      -- (a) The age answer, once (rule 9): a minor is blocked whatever else the statement says; an adult answer changes
      -- nothing else.
      if new.adult_self_declared is false then
        new.status := 'blocked_age';
        new.age_block_source := 'self_declared';
        return new;
      end if;
      if new.adult_self_declared is true and v_changed = array['adult_self_declared'] then
        return new;
      end if;
    elsif 'session_id' = any (v_changed) and v_changed <@ array['session_id', 'session_grant_exp'] then
      -- (b) The session id, minted by private.consent_mints_session(). The set-once rule above refuses a second one; a
      -- drive row takes the grant the formula gives, so the default above (now() + 16,200 s) is for D1 rows alone.
      if old.session_id is null and new.adult_self_declared is true
        and (new.drive_id is null or new.session_grant_exp is not distinct from private.consent_grant_exp(new.org_id, new.id))
        and exists (
          select 1 from public.consents as c
          where c.org_id = new.org_id and c.invitation_id = new.id and c.event = 'granted'
        ) then
        return new;
      end if;
    end if;
    raise exception 'TRACE_GUARD: the candidate may only answer the age question' using errcode = '42501';
  end if;

  raise exception 'TRACE_GUARD: this role cannot change an invitation' using errcode = '42501';
end
$$;
revoke execute on function private.invitations_guard() from public, anon, authenticated, service_role;

-- invitations_book (from 20261027050000:1194-1229; new: a withdrawn invitation gives its seat back).
create or replace function private.invitations_book()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:invitations_book
declare
  v_old_live boolean;
  v_new_live boolean := new.status not in ('revoked', 'expired', 'blocked_age', 'withdrawn');
begin
  if tg_op = 'INSERT' then
    if new.slot_id is not null and v_new_live then
      perform private.book_slot_seat(new.org_id, new.drive_id, new.slot_id);
    end if;
    return null;
  end if;
  v_old_live := old.status not in ('revoked', 'expired', 'blocked_age', 'withdrawn');
  if new.slot_id is not distinct from old.slot_id then
    if old.slot_id is not null and v_old_live and not v_new_live then
      update public.slots as s set booked = s.booked - 1 where s.org_id = old.org_id and s.id = old.slot_id;
    end if;
    return null;
  end if;
  perform 1 from public.slots as s where s.org_id = new.org_id and s.id in (old.slot_id, new.slot_id)
    order by s.id for update;
  if old.slot_id is not null and v_old_live then
    update public.slots as s set booked = s.booked - 1 where s.org_id = old.org_id and s.id = old.slot_id;
  end if;
  if new.slot_id is not null and v_new_live then
    perform private.book_slot_seat(new.org_id, new.drive_id, new.slot_id);
  end if;
  return null;
end
$$;
revoke execute on function private.invitations_book() from public, anon, authenticated, service_role;

-- plan_messages (from 20261027060000:364-420; new: a withdrawal cancels what is planned).
create or replace function private.plan_messages()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:plan_messages
declare
  v_event uuid;
  v_scheduled boolean;
begin
  if new.drive_id is null then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.status in ('revoked', 'expired', 'blocked_age', 'withdrawn') then
    if old.status is distinct from new.status then
      update public.outbound_messages as m set status = 'cancelled'
      where m.org_id = new.org_id and m.invitation_id = new.id and m.status = 'planned';
    end if;
    return null;
  end if;
  -- M2-REV-1: only a scheduled drive gets new messages (a closed or cancelled one plans nothing, whoever moved the row);
  -- cancelling planned messages, above and on a slot move below, always runs.
  select d.status = 'scheduled' into v_scheduled
  from public.drives as d where d.org_id = new.org_id and d.id = new.drive_id;
  v_scheduled := coalesce(v_scheduled, false);
  if tg_op = 'INSERT' then
    if new.status = 'created' and v_scheduled then
      perform private.plan_one(new, 'invite', new.invite_resend_no::text);
      perform private.plan_reminders(new);
    end if;
    return null;
  end if;
  if new.slot_id is distinct from old.slot_id then
    update public.outbound_messages as m set status = 'cancelled'
    where m.org_id = new.org_id and m.invitation_id = new.id and m.purpose = 'reminder' and m.status = 'planned';
    if v_scheduled then
      perform private.plan_reminders(new);
      -- The reschedule event of this move (written by the invitations_reschedule_event trigger, which fires first:
      -- triggers of one event fire in name order). R3-12: one event per move.
      select e.id into v_event from public.reschedule_events as e
      where e.org_id = new.org_id and e.invitation_id = new.id and e.from_slot_id = old.slot_id
        and e.to_slot_id = new.slot_id
      order by e.occurred_at desc, e.id desc limit 1;
      if v_event is not null then
        perform private.plan_one(new, 'reschedule', v_event::text);
      end if;
    end if;
  end if;
  if new.invite_resend_no is distinct from old.invite_resend_no and v_scheduled then
    perform private.plan_one(new, 'invite', new.invite_resend_no::text);
  end if;
  return null;
end
$$;
revoke execute on function private.plan_messages() from public, anon, authenticated, service_role;

-- W0-24: nothing is planned for a candidate who withdrew. The status alone does not say it: after the end the invitation keeps
-- its own, and it still reads otp_verified when the start never reached Postgres.
-- plan_reminders, plan_one, replan_stale_reminders (from 20261027060000; new: the withdrawal request).
create or replace function private.plan_reminders(p_inv public.invitations)
returns void
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:plan_reminders
declare
  v_anchor timestamptz;
  v_offsets interval[];
begin
  select d.reminder_offsets, case when d.mode = 'scheduled' then s.starts_at else d.deadline_at end
    into v_offsets, v_anchor
  from public.drives as d
  left join public.slots as s on s.org_id = p_inv.org_id and s.id = p_inv.slot_id
  where d.org_id = p_inv.org_id and d.id = p_inv.drive_id;
  insert into public.outbound_messages (org_id, workspace_id, drive_id, invitation_id, template_id, channel, purpose,
      idempotency_key, scheduled_for)
  select p_inv.org_id, p_inv.workspace_id, p_inv.drive_id, p_inv.id,
    (select t.id from private.message_template('reminder', 'email', p_inv.language) as t), 'email', 'reminder',
    p_inv.id::text || ':reminder:' || p_inv.plan_no || ':' || floor(extract(epoch from v_anchor - o.o))::bigint,
    v_anchor - o.o
  from unnest(v_offsets) as o(o)
  where v_anchor - o.o > now()
    and not exists (
      select 1 from public.withdrawal_requests as w where w.org_id = p_inv.org_id and w.invitation_id = p_inv.id
    )
  on conflict (org_id, idempotency_key) do nothing;
end
$$;
revoke execute on function private.plan_reminders(public.invitations) from public, anon, authenticated, service_role;

create or replace function private.plan_one(p_inv public.invitations, p_purpose text, p_key text)
returns void
language sql
security definer
set search_path = ''
as $$
-- m3b:plan_one
  insert into public.outbound_messages (org_id, workspace_id, drive_id, invitation_id, template_id, channel, purpose,
      idempotency_key, scheduled_for)
  select p_inv.org_id, p_inv.workspace_id, p_inv.drive_id, p_inv.id,
    (select t.id from private.message_template(p_purpose, 'email', p_inv.language) as t), 'email', p_purpose,
    p_inv.id::text || ':' || p_purpose || ':' || p_key, now()
  where not exists (
    select 1 from public.withdrawal_requests as w where w.org_id = p_inv.org_id and w.invitation_id = p_inv.id
  )
  on conflict (org_id, idempotency_key) do nothing
$$;
revoke execute on function private.plan_one(public.invitations, text, text) from public, anon, authenticated, service_role;

create or replace function private.replan_stale_reminders(p_limit int)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
-- m3b:replan_stale_reminders
declare
  v_ids uuid[];
  v_inv public.invitations;
begin
  if current_setting('role') is distinct from 'trace_messaging_worker' and not private.is_operator() then
    raise exception 'TRACE_GUARD: the re-plan runs as the messaging worker' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'TRACE_BAD_INPUT: the re-plan limit is 1 to 1000' using errcode = '22023';
  end if;
  select array_agg(s.id) into v_ids
  from (
    select i.id from public.invitations as i
    where i.reminders_stale and i.status in ('created', 'sent', 'otp_verified')
    order by i.id
    limit p_limit
    for update skip locked
  ) as s;
  if v_ids is null then
    return 0;
  end if;
  update public.outbound_messages as m set status = 'cancelled'
  from public.invitations as i
  where i.id = any (v_ids) and m.org_id = i.org_id and m.invitation_id = i.id
    and m.purpose = 'reminder' and m.status = 'planned';
  for v_inv in
    select i.* from public.invitations as i
    join public.drives as d on d.org_id = i.org_id and d.id = i.drive_id
    where i.id = any (v_ids) and d.status = 'scheduled'
      and not exists (select 1 from public.withdrawal_requests as w where w.org_id = i.org_id and w.invitation_id = i.id)
    order by i.id
  loop
    perform private.plan_reminders(v_inv);
  end loop;
  update public.invitations as i set reminders_stale = false where i.id = any (v_ids);
  return cardinality(v_ids);
end
$$;
revoke execute on function private.replan_stale_reminders(int) from public, anon, authenticated, service_role;
grant execute on function private.replan_stale_reminders(int) to trace_messaging_worker;

-- outbound_messages_audit (from 20261211020000:647-671; new: the mirror's withdrawal also cancels messages).
create or replace function private.outbound_messages_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:outbound_messages_audit
declare
  v_role text := current_setting('role');
begin
  if new.status is distinct from old.status
    and v_role in ('trace_messaging_worker', 'trace_api', 'trace_candidate', 'trace_worker') then
    perform private.audit(new.org_id, 'message.' || new.status, 'outbound_messages', new.id,
      jsonb_build_object('invitation_id', new.invitation_id, 'purpose', new.purpose, 'old_status', old.status)
        || case when new.last_error_code is not null then jsonb_build_object('error_code', new.last_error_code)
                else '{}'::jsonb end,
      new.workspace_id,
      case when v_role = 'trace_candidate' then 'candidate' else 'system' end::public.actor_kind,
      p_candidate_id => case when v_role = 'trace_candidate' then (
        select i.candidate_id from public.invitations as i where i.org_id = new.org_id and i.id = new.invitation_id
      ) end);
  end if;
  return null;
end
$$;
revoke execute on function private.outbound_messages_audit() from public, anon, authenticated, service_role;

-- ===== 9. The reschedule for extra time (B-11, DB-8, DB2-6) =====
select private.m3b_drop_constraint('public.reschedule_events',
  'CHECK ((reason_code = ANY (ARRAY[''candidate_self''::text, ''recruiter''::text, ''slot_cancelled''::text])))');
alter table public.reschedule_events add constraint reschedule_events_reason_code_check
  check (reason_code in ('candidate_self', 'recruiter', 'slot_cancelled', 'extra_time'));

-- invitations_reschedule_event (from 20261027050000:1281-1300; new: the reason extra_time, for the move of the function
-- below: its marker, which any trace_api session could set, and the request it has just used up, which none can).
create or replace function private.invitations_reschedule_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:invitations_reschedule_event
declare
  v_candidate boolean := current_setting('role') = 'trace_api';
  v_extra boolean;
begin
  if old.slot_id is not null and new.slot_id is not null and new.slot_id is distinct from old.slot_id then
    v_extra := v_candidate and current_setting('trace.extra_time_reschedule', true) is not distinct from 'on'
      and exists (
        select 1 from public.extra_time_requests as r
        where r.org_id = new.org_id and r.invitation_id = new.id and r.reschedule_used_at = now()
      );
    insert into public.reschedule_events (org_id, workspace_id, invitation_id, actor_kind, actor_user_id, from_slot_id,
        to_slot_id, reason_code)
      values (new.org_id, new.workspace_id, new.id, case when v_candidate then 'candidate' else 'org_user' end,
        case when v_candidate then null else (select auth.uid()) end, old.slot_id, new.slot_id,
        case when v_extra then 'extra_time' when v_candidate then 'candidate_self' else 'recruiter' end);
  end if;
  return null;
end
$$;
revoke execute on function private.invitations_reschedule_event() from public, anon, authenticated, service_role;

-- reschedule_for_extra_time: one move, after the decision of a request the candidate put to the employer, before the test
-- starts. It is not the self-reschedule: that one stays unused, and the drive's self-reschedule setting and its two-hour rule
-- do not apply, since the decision may come after the slot (E14). The session grant minted for the old slot does not block it
-- and is computed again for the new one. Locks: the request, the invitation, then (in the guard) the two slots in id order.
create function private.reschedule_for_extra_time(p_org uuid, p_invitation uuid, p_slot uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request uuid;
  v_choice text;
  v_decision text;
  v_used timestamptz;
  v_drive uuid;
  v_old_slot uuid;
  v_status public.invitation_status;
  v_started timestamptz;
begin
  if p_org is null or p_org is distinct from private.api_org_id() then
    raise exception 'TRACE_GUARD: not the api org' using errcode = '42501';
  end if;
  select r.id, r.choice, r.status, r.reschedule_used_at into v_request, v_choice, v_decision, v_used
  from public.extra_time_requests as r where r.org_id = p_org and r.invitation_id = p_invitation
  for update;
  if not found or v_choice <> 'ask' or v_decision = 'pending' then
    raise exception 'TRACE_GUARD: no decided extra-time request' using errcode = '42501';
  end if;
  if v_used is not null then
    raise exception 'TRACE_GUARD: reschedule_used' using errcode = '42501';
  end if;
  select i.drive_id, i.slot_id, i.status, i.started_at into v_drive, v_old_slot, v_status, v_started
  from public.invitations as i where i.org_id = p_org and i.id = p_invitation
  for update;
  if not found or v_drive is null or v_old_slot is null or v_status <> 'otp_verified' or v_started is not null
    or exists (select 1 from public.sessions as s where s.org_id = p_org and s.invitation_id = p_invitation) then
    raise exception 'TRACE_GUARD: invitation not found' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.drives as d where d.org_id = p_org and d.id = v_drive and d.status = 'scheduled'
  ) then
    raise exception 'TRACE_GUARD: the drive is not scheduled' using errcode = '42501';
  end if;
  if p_slot is not distinct from v_old_slot or not exists (
    select 1 from public.slots as s where s.org_id = p_org and s.id = p_slot and s.drive_id = v_drive
  ) then
    raise exception 'TRACE_GUARD: slot not in drive' using errcode = '42501';
  end if;
  perform set_config('trace.extra_time_reschedule', 'on', true);
  update public.extra_time_requests as r set reschedule_used_at = now() where r.id = v_request;
  update public.invitations as i set slot_id = p_slot where i.org_id = p_org and i.id = p_invitation;
  -- A second statement: the formula reads the slot from the row.
  update public.invitations as i set session_grant_exp = private.consent_grant_exp(p_org, p_invitation)
  where i.org_id = p_org and i.id = p_invitation and i.session_id is not null;
  perform set_config('trace.extra_time_reschedule', '', true);
  return p_slot;
end
$$;
revoke execute on function private.reschedule_for_extra_time(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function private.reschedule_for_extra_time(uuid, uuid, uuid) to trace_api;

-- ===== 10. The two claims readers (W0-5, W0-8) =====
-- cand_lobby (from 20261211020000:143-174; DROP + CREATE, since its result type changes). The eleven M3a columns stay first
-- and in order, so today's gateway statement reads the same. What the notice is rendered from: both languages of the pinned
-- version (Hindi is null for v1), the employer block at its current version, the frozen settings (settings and
-- settings_catalog_version are null for a D1 test). What the rules step needs: the automatic extra time and the state of the
-- candidate's own request.
drop function private.cand_lobby();
create function private.cand_lobby()
returns table (
  status public.invitation_status,
  adult_confirmed_by_inviter boolean,
  adult_self_declared boolean,
  expires_at timestamptz,
  session_id uuid,
  test_version_id uuid,
  ruleset_version_id uuid,
  notice_version_id uuid,
  notice_body_template text,
  total_time_seconds int,
  consent_id uuid,
  notice_version int,
  notice_hi_id uuid,
  notice_hi_body_template text,
  org_policies_version int,
  fiduciary_legal_name text,
  grievance_contact text,
  support_email text,
  support_whatsapp text,
  signal_settings jsonb,
  extra_time_auto_max_pct smallint,
  accommodations_declared boolean,
  extra_time_status text,
  extra_time_requested_pct smallint,
  extra_time_granted_pct smallint,
  extra_time_decision_due_at timestamptz,
  settings jsonb,
  settings_catalog_version text,
  has_voice_section boolean
)
language sql
stable
security definer
set search_path = ''
as $$
-- m3b:cand_lobby
  select i.status, i.adult_confirmed_by_inviter, i.adult_self_declared, i.expires_at, i.session_id, v.id,
    v.ruleset_version_id, n.id, n.body_template, v.total_time_seconds, c.id,
    n.version, h.id, h.body_template,
    p.version, p.fiduciary_legal_name, p.grievance_contact, p.support_email, p.support_whatsapp,
    r.signal_settings, p.extra_time_auto_approve_max_pct,
    exists (select 1 from public.accommodations as a where a.org_id = i.org_id and a.invitation_id = i.id),
    x.status, x.requested_pct, x.granted_pct, x.decision_due_at,
    r.settings, r.catalog_version,
    exists (
      select 1 from public.sections as s where s.org_id = v.org_id and s.test_version_id = v.id and s.format = 'voice'
    )
  from public.invitations as i
  join public.test_versions as v on v.org_id = i.org_id and v.id = i.test_version_id
  join public.ruleset_versions as r on r.org_id = v.org_id and r.id = v.ruleset_version_id
  join public.notice_versions as n on n.org_id = v.org_id and n.id = v.notice_version_id
  join public.org_policies as p on p.org_id = i.org_id
  left join public.notice_versions as h on h.org_id = n.org_id and h.notice_key = n.notice_key and h.version = n.version
    and h.language = 'hi'
  left join public.consents as c on c.org_id = i.org_id and c.invitation_id = i.id and c.event = 'granted'
  left join public.extra_time_requests as x on x.org_id = i.org_id and x.invitation_id = i.id
  where (select private.cand_typ()) = 'lobby'
    and i.org_id = (select private.cand_org_id())
    and i.id = (select private.cand_invitation_id())
    and i.candidate_id = (select private.cand_candidate_id())
$$;
revoke execute on function private.cand_lobby() from public, anon, authenticated, service_role;
grant execute on function private.cand_lobby() to trace_candidate;

-- cand_status (B-29): what the status page shows, for the invitation a portal token names. Nothing for a blocked invitation,
-- or one with no granted consent; a revoked one is shown so that its candidate can withdraw (W0-27). Rule 5: only the
-- candidate's own rows; no staff id, score, band or flag is read. The receipt reference is given once the test is submitted. voice_answers name a question by its running number among
-- the test's voice questions (a position restarts in each section), so both attempts share it and an unanswered question
-- keeps its own.
create function private.cand_status()
returns table (
  test_title text,
  invitation_status public.invitation_status,
  consent_language text,
  session_state text,
  submitted_at timestamptz,
  receipt_ref text,
  report_release_due_at timestamptz,
  extra_time_status text,
  extra_time_requested_pct smallint,
  extra_time_granted_pct smallint,
  extra_time_decision_due_at timestamptz,
  withdrawal_status text,
  withdrawal_requested_at timestamptz,
  start_photo_stored boolean,
  voice_answers jsonb,
  support_email text,
  support_whatsapp text
)
language sql
stable
security definer
set search_path = ''
as $$
  select t.name, i.status, c.language, s.state, s.submitted_at,
    case when s.state in ('submitted', 'auto_submitted') then s.receipt_ref end,
    -- W1-1: until M5 scores speech, a test with a voice section has no Answer Quality result, so no date is promised. Nor is
    -- one after a withdrawal: no result is produced then.
    case when w.id is null and not exists (
      select 1 from public.sections as v where v.org_id = i.org_id and v.test_version_id = i.test_version_id and v.format = 'voice'
    ) then s.report_release_due_at end,
    x.status, x.requested_pct, x.granted_pct, x.decision_due_at,
    w.status, w.requested_at,
    exists (
      select 1 from public.media_objects as m where m.org_id = s.org_id and m.session_id = s.id and m.kind = 'start_photo'
    ),
    coalesce((
      select jsonb_agg(jsonb_build_object('number', si.position + (
          select coalesce(sum(b.draw_count), 0)::int from public.sections as b
          where b.org_id = sec.org_id and b.test_version_id = sec.test_version_id and b.format = 'voice' and b.position < sec.position
        ), 'attempt', si.attempt, 'durationMs', m.duration_ms,
        'complete', m.complete) order by sec.position, si.position, si.attempt)
      from public.media_objects as m
      join public.session_items as si on si.org_id = m.org_id and si.id = m.session_item_id
      join public.sections as sec on sec.org_id = si.org_id and sec.id = si.section_id
      where m.org_id = s.org_id and m.session_id = s.id and m.kind = 'voice_answer_audio'
    ), '[]'::jsonb),
    p.support_email, p.support_whatsapp
  from public.invitations as i
  join public.tests as t on t.org_id = i.org_id and t.id = i.test_id
  join public.org_policies as p on p.org_id = i.org_id
  join public.consents as c on c.org_id = i.org_id and c.invitation_id = i.id and c.event = 'granted'
  left join public.sessions as s on s.org_id = i.org_id and s.invitation_id = i.id
  left join public.extra_time_requests as x on x.org_id = i.org_id and x.invitation_id = i.id
  left join public.withdrawal_requests as w on w.org_id = i.org_id and w.invitation_id = i.id
  where (select private.cand_typ()) = 'portal'
    and i.org_id = (select private.cand_org_id())
    and i.id = (select private.cand_invitation_id())
    and i.candidate_id = (select private.cand_candidate_id())
    and i.status <> 'blocked_age'
$$;
revoke execute on function private.cand_status() from public, anon, authenticated, service_role;
grant execute on function private.cand_status() to trace_candidate;

-- ===== 11. sweep_pending =====
-- sweep_pending (from 20261222090000:75-151; new, L5 and DB-6). The mirror branches wait for the granted extra time (the
-- session's own deadline already holds it) and for the voice settle window, 900 s after the end (B-20), in which an honest
-- session has not sent its final mirror yet. Nothing is scored or banded for a candidate who withdrew (I-M3b-1), and a
-- test with a voice section is not scored before M5 (W1-1).
create or replace function private.sweep_pending(p_limit int)
returns table (org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)
language sql
stable
security definer
set search_path = ''
as $$
-- m3b:sweep_pending
  select q.org_id, q.session_id, q.ruleset_version_id, q.stage
  from (
    select p.*, row_number() over (partition by p.stage order by p.age_at, p.org_id, p.session_id) as rn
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
    union all
    select s.org_id, s.id, s.ruleset_version_id, 'quality_score'::text, coalesce(s.submitted_at, s.server_deadline_at)
    from public.sessions as s
    where s.state in ('submitted', 'auto_submitted')
      and coalesce(s.submitted_at, s.server_deadline_at) + interval '15 minutes' < now()
      and not exists (
        select 1 from public.withdrawal_requests as w where w.org_id = s.org_id and w.invitation_id = s.invitation_id
      )
      and not exists (select 1 from public.quality_cards as q where q.org_id = s.org_id and q.session_id = s.id)
      -- W1-1: until M5 scores speech, a test with a voice section gets no quality score.
      and not exists (
        select 1 from public.sections as v
        where v.org_id = s.org_id and v.test_version_id = s.test_version_id and v.format = 'voice'
      )
      and not exists (
        select 1 from private.sweep_marks as m
        where m.org_id = s.org_id and m.session_id = s.id and m.stage = 'quality_score' and m.marked_at > now() - interval '3 hours'
      )
    union all
    select s.org_id, s.id, s.ruleset_version_id, 'integrity_band'::text, coalesce(s.submitted_at, s.server_deadline_at)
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
    ) as p
  ) as q
  order by q.rn, q.stage, q.age_at, q.org_id, q.session_id
  limit greatest(coalesce(p_limit, 0), 0)
$$;
revoke execute on function private.sweep_pending(int) from public, anon, authenticated, service_role;
grant execute on function private.sweep_pending(int) to trace_worker;

drop function private.m3b_drop_constraint(regclass, text);

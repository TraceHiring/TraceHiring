-- M3b B-42, plan §3.2 step 1: the invitation tells the candidate about the practice test. It has no address of its own: the page
-- that the invitation link opens offers it before any code is asked for, also while the test is not open yet. So one more
-- link, which could be mistaken for the test's, is not needed. The Hindi text is a draft like every other (F-M3b-6).
set local lock_timeout = '5s';
insert into public.message_templates (org_id, purpose, channel, language, version, subject_template, body_template,
    body_sha256)
select o.id, 'invite', 'email', t.language, 3, t.subject, t.body, encode(sha256(convert_to(t.body, 'UTF8')), 'hex')
from public.orgs as o
cross join (values
  ('en', 'Your {{test_name}} test from {{org_name}}',
   'Hello {{candidate_first_name}},

{{org_name}} has invited you to take the {{test_name}} test.

When: {{starts_at_ist}}
Last time to finish: {{deadline_ist}}
Duration: {{duration_minutes}} minutes
You need: {{equipment_note}}, and a steady internet connection.

What is recorded: your answers, one photo at the start and, in voice questions, your spoken answer. You will see the full list before you start. You will see the same report as the employer.

Open your test here (this link replaces any earlier link for this test):
{{invite_url}}

The same page has a short practice test. You can try it before the start time and as often as you like: nothing you do there is saved or sent.

You will get a one-time code by email when you start the real test.'),
  ('hi', '{{org_name}} की ओर से आपका {{test_name}} टेस्ट',
   'नमस्ते {{candidate_first_name}},

{{org_name}} ने आपको {{test_name}} टेस्ट देने के लिए आमंत्रित किया है।

कब: {{starts_at_ist}}
पूरा करने का अंतिम समय: {{deadline_ist}}
अवधि: {{duration_minutes}} मिनट
आपको चाहिए: वेबकैम वाला लैपटॉप या डेस्कटॉप कंप्यूटर, और स्थिर इंटरनेट कनेक्शन।

क्या रिकॉर्ड होता है: आपके उत्तर, शुरू में एक फ़ोटो, और आवाज़ वाले प्रश्नों में आपका बोला गया उत्तर। शुरू करने से पहले आपको पूरी सूची दिखाई जाएगी। आपको वही रिपोर्ट दिखेगी जो नियोक्ता को दिखती है।

अपना टेस्ट यहाँ खोलें (इस टेस्ट के लिए पहले भेजे गए लिंक अब काम नहीं करेंगे):
{{invite_url}}

उसी पेज पर एक छोटा अभ्यास टेस्ट भी है। उसे आप शुरू होने के समय से पहले और जितनी बार चाहें, आज़मा सकते हैं: वहाँ आप जो करते हैं, वह न सहेजा जाता है, न भेजा जाता है।

असली टेस्ट शुरू करते समय आपको ईमेल से एक बार का कोड मिलेगा।')
) as t(language, subject, body)
where o.kind = 'trace_library';

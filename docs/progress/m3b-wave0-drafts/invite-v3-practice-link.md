# Invite version 3: the practice link (B-42, plan §3.2 step 1)

Draft for a lead migration. It can go live only when both hold:

- `workers/jobs/src/messaging/render.ts` fills `{{practice_url}}` (add it to `BODY_VARIABLES`; today's renderer fails every
  invite that contains it), and
- the practice page exists at that address.

The migration also has to:

- add `practice_url` to the CHECK on `message_templates.body_template` that lists the allowed variables (M2,
  `20261027060000`), and
- insert both rows as `purpose = 'invite'`, `channel = 'email'`, `version = 3` for the library org, with `body_sha256` of the
  text. `private.message_template()` gives out the newest version, so inserting them makes them live.

They are version 2 plus the practice paragraph. The Hindi text is a draft until a native reviewer approves it (F-M3b-6).

## English

Subject: `Your {{test_name}} test from {{org_name}}`

```text
Hello {{candidate_first_name}},

{{org_name}} has invited you to take the {{test_name}} test.

When: {{starts_at_ist}}
Last time to finish: {{deadline_ist}}
Duration: {{duration_minutes}} minutes
You need: {{equipment_note}}, and a steady internet connection.

What is recorded: your answers, one photo at the start and, in voice questions, your spoken answer. You will see the full list before you start. You will see the same report as the employer.

Try the practice test first, if you like. Nothing in it is recorded or sent:
{{practice_url}}

Open your test here (this link replaces any earlier link for this test):
{{invite_url}}

You will get a one-time code by email when you open the link.
```

## Hindi

Subject: `{{org_name}} की ओर से आपका {{test_name}} टेस्ट`

```text
नमस्ते {{candidate_first_name}},

{{org_name}} ने आपको {{test_name}} टेस्ट देने के लिए आमंत्रित किया है।

कब: {{starts_at_ist}}
पूरा करने का अंतिम समय: {{deadline_ist}}
अवधि: {{duration_minutes}} मिनट
आपको चाहिए: वेबकैम वाला लैपटॉप या डेस्कटॉप कंप्यूटर, और स्थिर इंटरनेट कनेक्शन।

क्या रिकॉर्ड होता है: आपके उत्तर, शुरू में एक फ़ोटो, और आवाज़ वाले प्रश्नों में आपका बोला गया उत्तर। शुरू करने से पहले आपको पूरी सूची दिखाई जाएगी। आपको वही रिपोर्ट दिखेगी जो नियोक्ता को दिखती है।

चाहें तो पहले अभ्यास टेस्ट दें। उसमें कुछ भी रिकॉर्ड नहीं होता और न ही भेजा जाता है:
{{practice_url}}

अपना टेस्ट यहाँ खोलें (इस टेस्ट के लिए पहले भेजे गए लिंक अब काम नहीं करेंगे):
{{invite_url}}

लिंक खोलने पर आपको ईमेल से एक बार का कोड मिलेगा।
```

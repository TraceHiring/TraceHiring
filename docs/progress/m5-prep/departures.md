# M5: where the build differs from the plan, in plain words

For the founder. You approved the M5 spec from a summary on 2026-12-22 and asked for this list before the parts are built.
**Already accepted by you, not repeated below:** Claude through the India profile that uses Mumbai and Hyderabad (F-M5-1), and voice questions that could not be assessed are left out and marked "partial" (F-M5-2).
**Founder, 2026-12-23** (in the supervisor's chat; passed on by the supervisor). Staff may play voice answers from M6 on; for M5 nothing changes. For all other rows: they are built with the defaults of the third column. The founder was shown a summary with links to both lists and did not object. The BUILD chats need not ask again; a **new** departure from the plan still goes to the founder first.

We build what the third column says. "Part" is the piece of work that must wait if you say no.

## 1. Your choice makes a real difference

| # | The plan says | We build | Why | If you say no | Part |
| --- | --- | --- | --- | --- | --- |
| 1 | Text aimed at the grader raises a Review signal (§5 E) | The signal, and also: a short such sentence is cut out before the grader reads the answer. If there is much of it, or it is spoken in a voice answer, no machine grades that answer and a person must. The screen for that comes with M6; until then the result says "score not available yet". A spoken one raises no signal yet. (F-M5-8) | The score must not change because of such a sentence. In speech, a transcript error could look like one | We send the full text to the grader, and a clever sentence may then change a score | T1, T3 |
| 2 | The grader never sees the candidate's name (§7.1) | We remove sign-offs, "my name is …", e-mail addresses and phone numbers. A name in the middle of a sentence can remain. (F-M5-11) | No program finds every name without also deleting ordinary words | We need a name-finding service, or a person who reads each answer first; both cost time and money | T1, T3 |
| 3 | A set of 300 human-graded answers is run again on every rubric change (§7.1) | Yes for Trace's own rubrics. A rubric a customer writes is allowed and carries the label "not calibrated". (F-M5-9) | Nobody has 300 graded answers for a customer's own rubric | Customers can use only Trace's rubrics | T4 |
| 4 | Speaking level A2 to C1 for voice answers (§7.1) | We compute it but hide it from recruiters until it agrees with human raters. (F-M5-3) **It never enters the score.** Points for a voice answer come only from what was said, not from how well it was spoken. For a voice role this means: until then a person judges fluency by listening, which staff can do from M6 on | A wrong level is unfair and hard to take back | Recruiters see an unproven level | T3, T4 |
| 5 | The level uses fluency, **pronunciation** and grammar (§7.1) | Pronunciation is not measured in the product, only in the study | The available measure falls with accent, so it could mark down a region | We measure it before we know whether it is fair | T1, T3 |
| 6 | Typing speed and accuracy give a score (§7.1) | Not for people who type with assistive tools: that question is "not assessed" and the result is "partial". (F-M5-10) In a test with typing, "partial" next to "accommodation applied" can let a recruiter guess that the person uses assistive tools | A speed norm made for a keyboard is unfair to them | They get a low score, or need a norm of their own | T1, T3 |
| 7 | The typing score is measured against a role benchmark (§7.1) | Starting values for both beta roles: 15 to 35 words a minute, 90 % accuracy. The value sits on each typing question and a customer can change it. (F-M5-6) | We found no reliable published norm for these roles | Give us other values; it is a small change | T4 |
| 8 | Rubrics with criteria and examples (§7.1), checked by a paid expert (§4) | Seeded rubrics are drafts. A published test cannot use them until an expert approves them. (F-M5-5) | A bad rubric is a bad score for everybody | Unchecked rubrics grade beta candidates | T4 |
| 9 | (nothing) | The patterns that find such sentences, and the grader's instructions, are in our public repository. (F-M5-4) | The repository is public on purpose; the risk is small in a closed beta | We move them to a private package now | T1, T2 |
| 18 | Questions and answer keys are checked by an expert or a second person (§4, §7.1) | A question typed straight into a test, not taken from the question bank, is graded by the customer's own rubric **without a second person's approval**. We refuse forbidden criteria and our own unapproved drafts, and the result says "not calibrated" wherever the score is shown | Such questions have no approval step today; if we asked for one now, no test with such a question could be published | Customers use questions from the bank only, until an approval step for typed-in questions is built | T4 |

## 2. Smaller differences

| # | The plan says | We build | Why | If you say no |
| --- | --- | --- | --- | --- |
| 10 | Scoring runs on AWS servers (§8.1) | Cloudflare Workers and queues | Settled in ADR-027 | Reopen ADR-027 |
| 11 | Claude and an Indian speech-to-text vendor (§8.1) | Both run as stand-ins ("mocks") until your AWS steps (F-M5-7), the 300 answers and the vendor choice (ABH-86) are done | No access and no contract yet | Nothing to change. Claude's stand-in goes when those steps are done. **The one for speech stays until somebody builds the connection to the vendor you choose; no milestone has that work yet** (A5-42) |
| 12 | Extra grading "near band edges" (§4) and "within 5 points of a cutoff" (§7.1) | Only the cutoff rule, on the total score. Then every machine-graded question of that person is graded twice more, and the middle value counts | A quality score has no bands; the cutoff decides about the total | More grading and more cost in every test |
| 13 | Simple scores ready in 30 s (§7.1) | Each section shows "ready" or "being graded". The total appears once, when all is in | An early total could cross a cutoff and start an integrity review for the wrong person | A total that can still change is shown |
| 14 | 30 s "after submit" (build order); "after evidence is complete" (§12) | The clock starts when the last recording has arrived | A slow upload is not our scoring time | The target fails for voice on slow networks |
| 15 | Percentiles leave out people with extra time or an accommodation (§7.1) | They also leave out "partial" results. The numbers are ready in M5; the screen comes with M6 | A partial score cannot be ranked fairly | Partial results get a rank |
| 16 | A follow-up question in voice answers (§4) | It is recorded for people, who can play it from M6 on; it is neither transcribed nor scored | It is there for integrity, not for quality; some people do not get one | Follow-ups count in the score, and people without one need a special rule |
| 17 | (nothing) | Limits: at most 20 machine-graded questions in a test and a daily number of grading calls for each customer | A mistake must not cause an endless bill | No limit, or other numbers |

## 3. Not proved in M5
These gates of the plan need people, a vendor or real load. They stay open and are checked before M8, not dropped: machine grades within ±10 points of human grades; the speaking level against human raters; word errors by accent; fairness by native language; speed with the real vendors; the machine check of the last question (does the explanation fit the answer); the "text aimed at the grader" tests on the real model.

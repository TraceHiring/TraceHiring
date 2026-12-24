# Spec — M8 part 6 · Work that only people can do, with waiting times

Part of `specs/m8-beta-gate.md`. **[official]** = stated by the provider on its page, read 2026-12-23 · **[vendor]** = said by a reseller · **[est]** = our estimate, to be replaced by the first real answer.
**The founder's answers of 2026-12-24, morning and noon, are in** (`m8-beta-gate.md` §8.1). The expert stands first, because rubrics and questions wait for this person. The 300 answers and Claude at AWS (P-7, P-11) are wanted early, but **they no longer hold up the first candidate**: until they are ready, people grade.
Prices in rupees are estimates unless a source is named. This is not legal or tax advice.

## 1. The list
| Id | What | The smallest thing the closed beta needs | What can come later | Waiting time | Cost |
| --- | --- | --- | --- | --- | --- |
| P-6 | **Assessment expert, hired by the founder.** First in the line: questions, rubrics and the 300 answers all wait for this person | approves the rubrics of the first job and the Hindi patterns; checks the questions of P-5; sets the rules for the graders of P-7 | norms by region; the second job | to find one: 1 to 3 weeks [est]; first rubrics 1 week [est] | with P-5; get offers |
| P-7 | **300 written answers graded by people** (M5): the yardstick for Claude. Condition of way (a) only (`m8-beta-gate.md` §7.5) | nothing: way (b) works without it. For way (a): 300 answers for the run, 30 others to repair the rubric, and more for trying prompts, about 400 in all, in English and Hindi, by adults who agree in writing. Who grades them and how: §6. No names in the set; it lies in the private place M5 names, never in the repository | again for each new rubric, prompt or model; spoken answers when a vendor is there | after P-6 and the written questions: 2 to 4 weeks [est]; about 20 hours for the expert and 10 for a second person (low confidence, §6) | graders' time, and pay for about 40 to 50 writers |
| P-20 | **Graders for the first drive**, by name (way b, and for spoken answers in both ways) | enough for the drive inside 5 working days: 50 people about 9 hours [est], `m8-beta-gate.md` §7.4; they read the languages of the test and do not check the integrity of the same people. Each is a member of the partner's org with an assignment, paid graders too (M6) | more for each larger drive | – | the partner's people, or paid |
| P-11 | **Claude on Amazon Bedrock** (ABH-87, F-M5-7). Condition of way (a) only | nothing. For way (a): ✋ the steps of `docs/infra/bedrock.md` (M5): payment, plan, retention `none` and logging off in Mumbai **and** Hyderabad, test call, own key, quota | quotas for larger drives | access: up to 15 minutes [official]. Payment method: AWS names no time for its answer. **Quota for a new account: may be below the list, a raise can be refused, no time stated** [official] | with use; the daily limit is still to be named (F-M8-1) |
| P-21 | **AWS account off the Free plan** (R-92) | ✋ read the end date and the credits on the start page of the console, set a budget alert, then upgrade | – | minutes; **at the latest before 2027-04-11** | the upgrade is free, use is billed from then on [official] |
| P-1 | **Design partner** (ABH-91) | one signed letter; the partner names 2 reviewers, 1 recruiter, 1 contact and a first drive of 50 to 200 people | more partners | weeks, the longest and least sure [est] | – |
| P-2 | **Amazon SES out of the sandbox** (F-5), mail events (F-4), keys (F-2, F-3) | approval for about 5 mails a second and 50,000 a day | higher rate | first answer within 96 hours, longer if they ask back [official]; a raise up to 24 h | 0.16 USD for 1,000 |
| P-3 | **Counsel** (ABH-89) with the **DPDP check** (ABH-82) | written answers to the 11 questions of §2, notice and reasons approved in both languages | EU, UK, full contract set | 2 to 4 weeks from the first letter [est] | 25,000 to 1,00,000 rupees [est] |
| P-4 | **Hindi reader** (native, used to interface texts) | every sentence a candidate reads | staff screens, more languages | 1 to 2 weeks for 3 to 5 working days [est]; **two rounds**, because M4, M6 and M7 add texts | [est] 10,000 to 25,000 rupees |
| P-5 | **Question writers and a second expert** (ABH-84) | 250 questions for one job, see §3 | 350 for the second job, then 3,000, then 6,500 | 4 to 8 weeks [est] | the largest sum of the list; get offers |
| P-8 | **500 study sessions** (plan §6) | F-M8-6. Without it typing patterns, faces and similarity stay information; three things already raise the band unproven (blocked paste, input by a program, text aimed at the grader), as you accepted in December | **the study: before paid customers** (founder, 2026-12-24) | 6 to 10 weeks after M4 is on staging [est] | payment for 500 people |
| P-9 | **Tester with NVDA**, best a person who uses it daily; and 5 recruiters for one timed hour | one run in English and in Hindi, **before the first real candidate** (founder, 2026-12-24); one session with 5 people | external audit, Phase 2 | 1 to 2 weeks to find them [est] | small |
| P-10 | **Accountant** | nothing: the beta is free (founder, 2026-12-24) | one approved sample invoice, before the first paying customer | 1 week [est] | small |
| P-12 | **Speech vendor** (ABH-86) | nothing: people listen and grade (founder, 2026-12-24). The choice runs meanwhile | contract and adapter before paid pilots; second vendor | trial 1 week, contract and answers on deletion 2 to 4 weeks [est] | Sarvam about 29 rupees an hour, 35 with separation of speakers, before GST [official] |
| P-13 | **Support mailbox**, grievance officer, second person on call | the mailbox works (founder, 2026-12-24); one mail answered; a named person in the notice; **one trusted person** who can stop a drive, in the hours of booked drives (founder, 2026-12-24); the name is still missing | support hours | days | – |
| P-14 | **SMS (DLT) and WhatsApp** (ABH-83) | nothing: e-mail only (founder, 2026-12-24) | both | DLT 2 to 3 weeks in all [vendor]; WhatsApp up to 14 working days, starting at 250 people a day | DLT about 5,900 rupees [vendor] |
| P-15 | **Razorpay** (F-M7-4) | test keys for R-56; live only with F-M8-10 | live payments | about 3 to 4 working days; minutes with a KYC record [official page and secondary] | fee for each payment |
| P-16 | **AWS: 64 processors in Mumbai** for the load test; needs P-21 first | the processors | – | a new account has 5; no time stated | about 12 USD for a day of the test |
| P-17 | **Accounts** of `m8-production.md` §2, steps 1, 2, 4 (with the machine account for the chats); Better Stack; a second domain | all | – | hours; the domain move a few days | F-M8-1 |
| P-18 | **Devices** | a 4 GB laptop, the founder's Android phone, one Apple device: **an iPhone can be borrowed for about 40 minutes** (founder, 2026-12-24), so its list is written before it is there | a Mac for Safari on a laptop; more devices | days | borrow |
| P-19 | EU AI Act file, skeleton (ABH-90) | a first version that Claude writes | the rest, before the EU | none | – |

## 2. Questions for counsel (P-3)
1. **DPDP Rule 8(3), from about 13 May 2027:** does "at least one year" mean all personal data, or only data kept for the purposes of the Seventh Schedule, which are purposes of the State? An example in the rule keeps data even after the account was closed. Does it bind the employer, Trace or both for test data? Our periods are shorter (F-M7-1).
2. May answers, pictures, recordings and the link between a person and the random ids be erased **on request** within that year? And what does rule 6(1)(e) add for logs?
3. Withdrawal of consent while a legal hold runs (F-M7-14).
4. Notice versions 2, 3 and 4 ("Claude or a person" grades written answers, people listen to and grade spoken ones; the employer checks people without a camera at the next interview; security logs end by a fixed date) and the texts of an integrity notice, its reasons and its result, in both languages.
5. The sentence on places: database in Mumbai; answers of a test in Singapore until deletion; files, Worker logs and PDFs in Asia-Pacific or elsewhere at Cloudflare; security logs in Mumbai; error reports in Germany; alerts; model in Mumbai and Hyderabad. **The founder accepts this place only if the notice says it and you have read it** (F-M8-3, 2026-12-24).
6. **CERT-In directions of 2022:** do they bind us, from which day, and who is liable? (Counsel gets the facts about us in a private letter, not from this page.) The report within 6 hours, the contact person to be named. Our list of what is kept for 180 days (`m8-operations.md` §3.1): is it enough, the gaps and the network addresses included?
7. May we rely on FAQ 35 (logs abroad, if they can be produced in reasonable time) for logs that our providers hold outside India?
8. **For which data are we fiduciary and for which processor?** What must the contract with an employer say about periods, sub-processors, and who tells whom in a breach (our reading: the employer tells people and Board, we give the facts)?
9. May the employer keep a voice recording; may staff listen to it (your answer of 2026-12-23).
10. What a candidate who was blocked as under 18 by mistake may demand. For the beta the person stays blocked in that drive (founder, 2026-12-24).
11. **Have the rules or their dates changed since 13 November 2025?** (ABH-82; a shorter time was proposed in January 2026, nothing notified was found.) Asked again in the week before the gate.

## 3. The question bank (P-5)
**Founder, 2026-12-24 (F-M8-8): 250 for one job first.** Which job, the first partner decides; the expert needs that answer first.
| Size | What it carries |
| --- | --- |
| 250 reviewed questions for **one** role [est]: 200 multiple choice, 20 written, 10 typing texts, 20 voice with 3 follow-ups each | the plan's rule of 10 questions in the pool for each one served, for a test of 20 + 2 + 1 + 2. One role, a few drives; then the pool is known |
| **about 600 for both roles** (plan-conflicts #13) | during the beta |
| 3,000 | before pilots |
Work: Claude drafts, a paid expert accepts, changes or refuses each one, a second person checks the key. At least 40 % of the number questions as variants. Nothing copied. **An empty bank stops the beta even when all code is ready.**

## 4. The order that wastes no time
**Now, with M3b to M7 still being built** (nothing here needs code):
1. **P-6**: the founder hires the expert. Rubrics, questions and the lesson for graders wait for this person.
2. **P-21**: look at the end date of the AWS plan. **P-11**: the test call and, if it is refused for the payment, the request to AWS. **P-16** (processors) after the upgrade.
3. **P-1**: write to three possible partners this week. Everything else can be ready and M8 still may not start without this signature. It also says which job comes first.
4. **P-3**: find counsel, send §2 and the drafts of the notice. The answers to questions 1 and 2 can cost a new part of the product, and M7 wants them before it builds.
5. **P-5**: with the expert, 20 trial questions first, **the 20 written ones before the rest**: graders practise on them and P-7 needs them.
6. **P-7**: as soon as rubrics and written questions are approved. It needs no code: answers and points can be collected before M5 is on staging.
7. **P-2**: ask Amazon. It costs nothing, and every mail test waits for it. Not in the week of the domain move.
8. **P-13**: name the trusted person and the grievance officer. **P-20**: ask the partner in the first talk who grades.
9. **P-12**: compare speech vendors in the quiet hours; no contract before the founder's yes.

**The longest chain now:** partner → first job → expert → rubrics and questions → Hindi → counsel's word on the notice. No source gives its length, so no date is named here (§4.1). Each purchase or contract is asked first (F-M8-1).

**When M4 is on staging:** P-18; the study P-8 may begin, it no longer holds the gate and is too late to give the answers of P-7.
**When M6 is on staging:** second round of P-4, P-9, the partner's reviewers try the console (R-74).
**When M7 is on staging:** P-15 (test keys), P-17, then M8.

### 4.1 What must exist before the first candidate, in order
**Time** holds only what a provider's page or the founder has said; "none" means that nobody has said it, and the [est] figures of §1 are not used here. Steps with the same letter can run side by side.
On 2026-12-24 the founder said of the messages to the lawyer, the Hindi reader, the question writer and the partner: "we will do it later" (build-notes §0). So A1, A3, B1 and C1 have no start date. **Claude is not in this list any more:** its line stands in §4.2 and runs beside it.
| Step | What must exist | Who | Waits for | Time, and who says so |
| --- | --- | --- | --- | --- |
| A1 | Design partner has signed. This also fixes the first job | founder | – | none |
| A2 | Assessment expert is hired | founder | budget yes for this contract | none |
| A3 | Counsel is found and has the eleven questions of §2 | founder; Claude writes the letter | – | none |
| A4 | AWS account is off the Free plan (R-92) | founder | – | the plan ends six months after the start or with the credits [official]: **at the latest 2027-04-11** |
| A5 | Amazon SES out of the sandbox | founder asks, AWS decides | – | first answer within 96 hours, longer if AWS asks back [official] |
| A6 | The trusted person and the grievance officer are named (the mailbox works) | founder | – | none |
| B1 | Rubrics of the first job approved; its written questions first, then the rest of the 250 | Claude drafts, writer and expert decide | A1, A2 | none |
| B2 | Graders for the first drive are named and have had their lesson | founder, partner; expert | A1, B1 | none |
| C1 | Every sentence for candidates is right in Hindi, the notice included | Hindi reader | final texts of M4, M6, M7; A3 for the notice | none |
| D1 | M3b fixed and merged, then M4, then M5, M6 (screen where people listen, read and grade), M7 | Claude; founder's yes for each merge into `main` | – | none |
| E1 | Paid plans, staging whole, security logs, load test, settings, drills, security, accessibility with NVDA (M8 BUILD 1 to 5) | Claude; founder for purchases and some evenings; a tester for NVDA | A1, A4, A5, B2, D1 | none for the whole. The load test needs two green runs on different days, the clean-up up to 8 days for the logs (`m8-load-test.md`) |
| E2 | **A written and a spoken answer go from the candidate to a person's grade and a finished score on staging** (way b, `m8-beta-gate.md` §7.5). If Claude has passed by the freeze, way (a) instead for the written ones. **Done inside E1**, after staging is whole and before the freeze | Claude; graders of B2 | B2, D1 | none |
| F1 | Notice and contract say where data lie, who grades, who checks people without a camera and when logs end; counsel has read them | Claude writes, counsel | A3, DC-M8-3 | none |
| F2 | What is still open in `m8-beta-gate.md` §8.1 is answered | founder | – | none |
| G1 | Production: accounts, domain, secrets, security logs, rehearsal, wipe | founder with Claude | E1 | none; name servers can take days, no page read gives a fixed time |
| H1 | Review in a fresh chat: PASS | Claude, a chat that built nothing | all above | none |
| H2 | Founder's yes, the switch, **own people first**, then the first drive of at most 50 | founder | H1 | none; one yes for each step (F-M8-14) |

**So the start date still cannot be computed today,** but two unknowns are gone from it: AWS's answer on Claude and the calibration. What decides now is A1, A2, A3 and B1 on the side of people, and D1 on the side of the code. Ask first for the expert's offer (days for rubrics and 250 questions).

### 4.2 Claude's own line, beside the list
It may end before the freeze (then way a) or after the first drives (then a switch with the founder's yes, `m8-beta-gate.md` §7.5). Nothing of §4.1 waits for it.
| Step | What | Who | Waits for | Time, and who says so |
| --- | --- | --- | --- | --- |
| K1 | Test call; if the payment is refused, the request to AWS | founder, steps in `docs/infra/bedrock.md` (M5) | – | none; AWS names no time for its answer |
| K2 | Access, retention `none`, logging off, own key, quota for the first drives | founder; AWS decides on the quota | K1, A4 | access up to 15 minutes [official]; **quota: no time, may be refused** [official] |
| K3 | 30 answers to repair the rubrics, then the 300, by adults who agreed in writing | founder finds the people | B1 | none |
| K4 | The 300 are graded, 100 of them twice (§6) | expert; second person (recommended, not confirmed) | K3 | about 20 and 10 hours of work, low confidence (research, not a promise of the expert) |
| K5 | Calibration passed, attacks on the real model fail. If it misses: better rubrics or prompts, and a full new run | Claude runs it; the expert looks at the misses | K2, K4, M5 | none |
| K6 | Switch from people to Claude | founder's yes | K5; a test version of which nobody has been graded yet | none |

## 5. Where the plan asks for something that cannot be ready soon
With the founder's answers of 2026-12-24:
| The plan or the build order | Why it is not ready soon | Row, and what was decided |
| --- | --- | --- |
| Machine grades proven on 300 human-graded answers before real candidates | the answers do not exist, and AWS may take long | F-M8-5: **no machine grade without it.** Until then people grade, and the beta may start |
| Speech to text with an Indian vendor | no vendor, and **no milestone builds the adapter** | F-M8-7: people listen; vendor before paid pilots |
| Detectors proven on 500 sessions | recruiting and labelling take weeks | F-M8-6: before paid customers |
| 600 reviewed questions | nobody writes yet | F-M8-8: 250 for one job first |
| Invitations by SMS and WhatsApp | registration | F-M8-4: e-mail only |
| Difficulty of variants within 0.1 | needs thousands of answers | F-M8-11: after the beta (M10) |
| Evidence files never lost | there is one place, no second copy | F-M8-9: protected against deletion, said openly; again before paid pilots |
| People without a camera are checked by a person, "a woman on request" | nobody to call | F-M8-16: the employer, at the next interview |
| 20,000 people graded by machine in 2 hours | the quota asked for needs about 140 minutes, and a new account may get less | F-M8-14: at most 2,000 in the first drives |

## 6. How Claude's grading is tested (R-75, way a)
**Status:** recommendation of supervisor 2 after research, told to the founder on 2026-12-24, no objection so far. The second person is **recommended, not confirmed.** The number 85 % within 10 points comes from the plan; every other threshold here is **a proposal that M5 checks** before the run, and nobody changes one after seeing results.

**Why people.** The standards for tests (AERA/APA/NCME; ITC/ATP 2022; the practice of ETS) compare a machine with people. No accepted way was found in which an AI makes the yardstick for an AI.
| Step | What |
| --- | --- |
| 1 | **The written questions of the first job share at most three rubrics**, about 100 answers for each, English and Hindi mixed. A question with another rubric is graded by people. Whoever grades must read both; if the expert does not read Hindi, somebody else grades those, and we say so |
| 2 | **30 other answers first:** expert and second person grade them, talk about the differences and repair the rubric. These 30 never count |
| 3 | The expert grades all 300 without seeing any other grade. The second person, trained and reading English and Hindi, grades a random 100 of them, also blind |
| 4 | **Are the people a yardstick at all?** If the two are not within 10 points in about 85 % of the 100, the rubric is repaired first and step 2 begins again |
| 5 | Claude runs on the configuration of the release. Prompts were tuned on other answers only |
| 6 | Passed, **for each rubric:** at least 85 % within 10 points · quadratic weighted kappa at least 0.70 and at most 0.10 below that of the two people · mean difference at most 0.15 standard deviations. And M5's own rule: n at least 300 and all its shares at least 85 % |
| 7 | After the start people go on: a random sample of each drive, and answers near the cutoff |
Claude may draft rubrics, run the comparison, look for odd grades and write variants of wording and attacks. Public sets of answers serve only for a first technical try, after their licences were read.

**What the numbers can and cannot say** (own arithmetic):
- 255 of 300 is 85 %; the 95 % range around it is about 80 to 89 %. So the run shows "met in this sample", not "proven". For one rubric with 85 of 100 the range is 77 to 91 %.
- **Claude has to be clearly better than 85 % to pass three rubrics.** If it is right in 85 % of all cases, all three pass this one limit with a chance of **at most** about 18 %; at 88 % about 63 %; at 90 % about 88 %; at 92 % about 98 %. M5 asks for 85 % on each of its three ways of grading, and kappa and mean difference come on top, so the real chances are lower. A miss at 86 % is therefore no surprise, and no reason to touch the limit.
- The 100 double grades are about 33 for each rubric. That is too few to compare kappa rubric by rubric; **our proposal: the two people are compared over all 100 together.** M5 decides it with the other thresholds.
- Time: about 3 minutes an answer, so roughly 20 hours for the expert and 10 for the second person, talks included. Low confidence: the 30 of step 2 are timed, and the offer is corrected.
The thresholds of step 6 follow Williamson et al. 2012 as ETS reports them; the paper itself was not opened.

**Sources:** https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html · https://docs.aws.amazon.com/bedrock/latest/userguide/quotas.html · https://docs.aws.amazon.com/bedrock/latest/userguide/quotas-runtime.html · https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html ·
https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html (2026-12-24) · DPDP Rules 2025, an unofficial copy: https://dpdpa.com/DPDP_Rules_2025_English_only.pdf (2026-12-24) ·
https://docs.aws.amazon.com/ec2/latest/instancetypes/ec2-instance-quotas.html · https://docs.sarvam.ai/api/getting-started/pricing · https://developer.exotel.com/docs/sms-support/dlt-entity-registration ·
https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits · https://razorpay.com/docs/payments/set-up

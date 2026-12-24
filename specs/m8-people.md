# Spec — M8 part 6 · Work that only people can do, with waiting times

Part of `specs/m8-beta-gate.md`. **[official]** = stated by the provider on its page, read 2026-12-23 · **[vendor]** = said by a reseller · **[est]** = our estimate, to be replaced by the first real answer.
**The founder's answers of 2026-12-24 are in** (`m8-beta-gate.md` §8.1): the first three rows of the list moved to the top, because Claude grades written answers from day one.
Prices in rupees are estimates unless a source is named. This is not legal or tax advice.

## 1. The list
| Id | What | The smallest thing the closed beta needs | What can come later | Waiting time | Cost |
| --- | --- | --- | --- | --- | --- |
| P-6 | **Assessment expert, hired by the founder.** First in the line: questions, rubrics and the 300 answers all wait for this person | approves the rubrics of the first job and the Hindi patterns; checks the questions of P-5; sets the rules for the graders of P-7 | norms by region; the second job | to find one: 1 to 3 weeks [est]; first rubrics 1 week [est] | with P-5; get offers |
| P-7 | **300 written answers graded by people** (M5). **Condition of the gate** (F-M8-5, founder 2026-12-24) | about 400 answers to written questions of the first job, in English and Hindi, by adults who agree in writing: **300 for the run, the rest for trying things out**, so that nobody tunes on the yardstick. Graded by the expert (founder, 2026-12-24). **Our proposal, not decided:** a second grader who does not see the first one's points, and a third where they differ, because one person's grades are a weak yardstick. No names in the set; it lies in the private place M5 names, never in the repository | again for each new rubric, prompt or model; spoken answers when a vendor is there | after P-6 and the written questions: 2 to 4 weeks [est]; 40 to 55 grading hours [est] | graders' time, and pay for about 40 to 50 writers |
| P-11 | **Claude on Amazon Bedrock** (ABH-87, F-M5-7). **Condition of the gate** (F-M8-5) | ✋ access, retention `none` and logging off in Mumbai **and** Hyderabad, own key, a quota that carries a drive of 2,000 | quotas for larger drives | access: up to 15 minutes [official]. **Quota for a new account: may be far below the list, a raise can be refused, no time stated** [official] | with use; the daily limit is still to be named (F-M8-1) |
| P-1 | **Design partner** (ABH-91) | one signed letter; the partner names 2 reviewers, 1 recruiter, 1 contact and a first drive of 50 to 200 people | more partners | weeks, the longest and least sure [est] | – |
| P-2 | **Amazon SES out of the sandbox** (F-5), mail events (F-4), keys (F-2, F-3) | approval for about 5 mails a second and 50,000 a day | higher rate | first answer within 96 hours, longer if they ask back [official]; a raise up to 24 h | 0.16 USD for 1,000 |
| P-3 | **Counsel** (ABH-89) with the **DPDP check** (ABH-82) | written answers to the 10 questions of §2, notice and reasons approved in both languages | EU, UK, full contract set | 2 to 4 weeks from the first letter [est] | 25,000 to 1,00,000 rupees [est] |
| P-4 | **Hindi reader** (native, used to interface texts) | every sentence a candidate reads | staff screens, more languages | 1 to 2 weeks for 3 to 5 working days [est]; **two rounds**, because M4, M6 and M7 add texts | [est] 10,000 to 25,000 rupees |
| P-5 | **Question writers and a second expert** (ABH-84) | 250 questions for one job, see §3 | 350 for the second job, then 3,000, then 6,500 | 4 to 8 weeks [est] | the largest sum of the list; get offers |
| P-8 | **500 study sessions** (plan §6) | F-M8-6. Without it typing patterns, faces and similarity stay information; three things already raise the band unproven (blocked paste, input by a program, text aimed at the grader), as you accepted in December | **the study: before paid customers** (founder, 2026-12-24) | 6 to 10 weeks after M4 is on staging [est] | payment for 500 people |
| P-9 | **Tester with NVDA**, best a person who uses it daily; and 5 recruiters for one timed hour | one run in English and in Hindi, **before the first real candidate** (founder, 2026-12-24); one session with 5 people | external audit, Phase 2 | 1 to 2 weeks to find them [est] | small |
| P-10 | **Accountant** | nothing: the beta is free (founder, 2026-12-24) | one approved sample invoice, before the first paying customer | 1 week [est] | small |
| P-12 | **Speech vendor** (ABH-86) | nothing: people listen and grade (founder, 2026-12-24). The choice runs meanwhile | contract and adapter before paid pilots; second vendor | trial 1 week, contract and answers on deletion 2 to 4 weeks [est] | Sarvam about 29 rupees an hour, 35 with separation of speakers, before GST [official] |
| P-13 | **Support mailbox**, grievance officer, second person on call | one mail answered; a named person in the notice; **one trusted person** who can stop a drive, in the hours of booked drives (founder, 2026-12-24); the name is still missing | support hours | days | – |
| P-14 | **SMS (DLT) and WhatsApp** (ABH-83) | nothing: e-mail only (founder, 2026-12-24) | both | DLT 2 to 3 weeks in all [vendor]; WhatsApp up to 14 working days, starting at 250 people a day | DLT about 5,900 rupees [vendor] |
| P-15 | **Razorpay** (F-M7-4) | test keys for R-56; live only with F-M8-10 | live payments | about 3 to 4 working days; minutes with a KYC record [official page and secondary] | fee for each payment |
| P-16 | **AWS: 64 processors in Mumbai** for the load test; move to the paid plan | both | – | a new account has 5; no time stated | about 12 USD for a day of the test |
| P-17 | **Accounts** of `m8-production.md` §2, steps 1, 2, 4 (with the machine account for the chats); Better Stack; a second domain | all | – | hours; the domain move a few days | F-M8-1 |
| P-18 | **Devices** | a 4 GB laptop, the founder's Android phone, one Apple device for an hour | more devices | days | borrow |
| P-19 | EU AI Act file, skeleton (ABH-90) | a first version that Claude writes | the rest, before the EU | none | – |

## 2. Questions for counsel (P-3)
1. Does DPDP Rule 8(3) (keep for at least a year) bind the employer and Trace for test data, and from when? Our periods are shorter (F-M7-1).
2. Withdrawal of consent while a legal hold runs (F-M7-14).
3. Notice versions 2, 3 and 4 (Claude grades written answers, people listen to and grade spoken ones) and the texts of an integrity notice, its reasons and its result, in both languages.
4. The sentence on places: database in Mumbai; answers of a test in Singapore until deletion; files, Worker logs and PDFs in Asia-Pacific or elsewhere at Cloudflare; error reports in Germany; alerts; model in Mumbai and Hyderabad. **The founder accepts this place only if the notice says it and you have read it** (F-M8-3, 2026-12-24).
5. **CERT-In directions of 2022:** do they bind us as a sole proprietor or company, the report within 6 hours, logs for 180 days, the contact person to be named, and is it enough that logs lie abroad and can be produced in reasonable time? None of our papers has this yet.
6. Logs with ids kept for 180 days or a year although a person asked for deletion: allowed, demanded, and what must the receipt say (F-M8-17)?
7. The contract with the employer: who is fiduciary, who processor, the list of sub-processors, who tells whom in a breach (our reading: the employer tells people and Board, we give the facts).
8. May the employer keep a voice recording; may staff listen to it (your answer of 2026-12-23).
9. What a candidate who was blocked as under 18 by mistake may demand.
10. **Have the rules or their dates changed since 13 November 2025?** (ABH-82; a shorter time was proposed in January 2026, nothing notified was found.) Asked again in the week before the gate.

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
1. **P-6**: the founder hires the expert. Everything about grading waits for this person: rubrics and written questions → P-7 → the calibration → the gate.
2. **P-11**: the AWS steps for Claude, the quota first. It can be refused, so ask twice if needed. **P-16** (processors) in the same hour.
3. **P-1**: write to three possible partners this week. Everything else can be ready and M8 still may not start without this signature. It also says which job comes first.
4. **P-3**: find counsel, send §2 and the drafts of the notice. The answer to question 1 can cost a new part of the product, and M7 wants it before it builds.
5. **P-5**: with the expert, 20 trial questions first, **the 20 written ones before the rest**, because P-7 needs them.
6. **P-7**: as soon as rubrics and written questions are approved. It needs no code: answers and points can be collected before M5 is on staging.
7. **P-2**: ask Amazon. It costs nothing, and every mail test waits for it. Not in the week of the domain move.
8. **P-13**: test the mailbox (10 minutes). Name the trusted person.
9. **P-12**: compare speech vendors in the quiet hours; no contract before the founder's yes.

**The longest chain:** expert → rubrics and written questions → 300 answers → grading → calibration. No source gives its length, so no date is named here (§4.1). Each purchase or contract is asked first (F-M8-1).

**When M4 is on staging:** P-18; the study P-8 may begin, it no longer holds the gate and is too late to give the answers of P-7.
**When M6 is on staging:** second round of P-4, P-9, the partner's reviewers try the console (R-74).
**When M7 is on staging:** P-15 (test keys), P-17, then M8.

### 4.1 What must exist before the first candidate, in order
Because Claude grades written answers from day one (F-M8-5). **Time** holds only what a provider's page or the founder has said; "none" means that nobody has said it, and the [est] figures of §1 are not used here. Steps with the same letter can run side by side.
**The people's chain (A to E) and the code chain (the rest) meet at step E2.** On 2026-12-24 the founder said of the messages to the lawyer, the Hindi reader, the question writer and the partner: "we will do it later" (build-notes §0). So A1, A3, B1 and C2 have no start date either.
| Step | What must exist | Who | Waits for | Time, and who says so |
| --- | --- | --- | --- | --- |
| A1 | Design partner has signed. This also fixes the first job | founder | – | none |
| A2 | Assessment expert is hired | founder | budget yes for this contract | none |
| A3 | Counsel is found and has the ten questions of §2 | founder; Claude writes the letter | – | none |
| A4 | Claude in AWS: access, the `in.` profile, retention `none`, logging off, own key | founder; exact commands from M5 BUILD 1 | M5 BUILD 1 for the commands | access: set up in the background, up to 15 minutes [official]; the rest: none |
| A5 | Quota for Claude that carries the first drives | founder asks, AWS decides | A4 | **AWS names no time and may refuse**; it prefers accounts that already use their quota [official] |
| A6 | Amazon SES out of the sandbox | founder asks, AWS decides | – | first answer within 96 hours, longer if AWS asks back [official] |
| A7 | Mailbox answers; the trusted person and the grievance officer are named | founder | – | none |
| B1 | Rubrics of the first job approved; its written questions approved first, then the rest of the 250 | Claude drafts, writer and expert decide | A1, A2 | none |
| C1 | 300 written answers (and some more for trying out) by adults who agreed in writing | founder finds the people | B1 | none |
| C2 | Every sentence for candidates is right in Hindi, the notice included | Hindi reader | final texts of M4, M6, M7; A3 for the notice | none |
| D1 | The 300 answers are graded by people | the expert (founder, 2026-12-24); a second grader is our proposal | C1 | none |
| D2 | M3b fixed and merged, then M4, then M5 (real connection to Claude, calibration tool), M6 (screen where people listen and grade), M7 | Claude; founder's yes for each merge into `main` | – | none |
| E1 | Paid plans, staging whole, load test, settings, drills, security, accessibility with NVDA (M8 BUILD 1 to 5) | Claude; founder for purchases and some evenings; a tester for NVDA | A1, D2, A6 | none for the whole. The load test needs two green runs on different days, the clean-up up to 8 days for the logs (`m8-load-test.md`) |
| E2 | **Claude passes the calibration** on the configuration of the release, and the attacks on the real model fail. If it misses 85 %: better rubrics or prompts, and a full new run | Claude runs it; the expert looks at the misses | A4, A5, D1, M5; before the freeze of E1 | none |
| E3 | A spoken answer goes from the recording to a person's grade and a finished score on staging | Claude; one person grades | M5, M6 | none |
| F1 | Notice and contract say where data lie, that Claude grades written and people grade spoken answers; counsel has read them | Claude writes, counsel | A3, DC-M8-3 | none |
| F2 | The questions still open in `m8-beta-gate.md` §8.1 are answered | founder | – | none |
| G1 | Production: accounts, domain, secrets, rehearsal, wipe | founder with Claude | F2 (F-M8-15), E1 | none; name servers can take days, no page read gives a fixed time |
| H1 | Review in a fresh chat: PASS | Claude, a chat that built nothing | all above | none |
| H2 | Founder's yes, the switch, **own people first**, then the first drive of at most 50 | founder | H1 | none; one yes for each step (F-M8-14) |

**So the start date cannot be computed today.** Two providers' times are known, and both are short. What decides the date is A1, A2, A5, B1, C1 and D1. The first useful numbers are the offer of the expert (days for rubrics and for grading 300 answers) and the answer of AWS to the quota; ask for both first.

## 5. Where the plan asks for something that cannot be ready soon
With the founder's answers of 2026-12-24:
| The plan or the build order | Why it is not ready soon | Row, and what was decided |
| --- | --- | --- |
| Machine grades proven on 300 human-graded answers before real candidates | the answers do not exist | F-M8-5: **required before the beta** |
| Speech to text with an Indian vendor | no vendor, and **no milestone builds the adapter** | F-M8-7: people listen; vendor before paid pilots |
| Detectors proven on 500 sessions | recruiting and labelling take weeks | F-M8-6: before paid customers |
| 600 reviewed questions | nobody writes yet | F-M8-8: 250 for one job first |
| Invitations by SMS and WhatsApp | registration | F-M8-4: e-mail only |
| Difficulty of variants within 0.1 | needs thousands of answers | F-M8-11: default, not asked; blocks the gate |
| 20,000 people graded by machine in 2 hours | the quota asked for needs about 140 minutes, and a new account may get less | F-M8-14: at most 2,000 in the first drives |

**Sources:** https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html · https://docs.aws.amazon.com/bedrock/latest/userguide/quotas.html · https://docs.aws.amazon.com/bedrock/latest/userguide/quotas-runtime.html · https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html ·
https://docs.aws.amazon.com/ec2/latest/instancetypes/ec2-instance-quotas.html · https://docs.sarvam.ai/api/getting-started/pricing · https://developer.exotel.com/docs/sms-support/dlt-entity-registration ·
https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits · https://razorpay.com/docs/payments/set-up

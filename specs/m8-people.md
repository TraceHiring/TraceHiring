# Spec — M8 part 6 · Work that only people can do, with waiting times

Part of `specs/m8-beta-gate.md`. **[official]** = stated by the provider on its page, read 2026-12-23 · **[vendor]** = said by a reseller · **[est]** = our estimate, to be replaced by the first real answer.
Prices in rupees are estimates unless a source is named. This is not legal or tax advice.

## 1. The list
| Id | What | The smallest thing the closed beta needs | What can come later | Waiting time | Cost |
| --- | --- | --- | --- | --- | --- |
| P-1 | **Design partner** (ABH-91) | one signed letter; the partner names 2 reviewers, 1 recruiter, 1 contact and a first drive of 50 to 200 people | more partners | weeks, the longest and least sure [est] | – |
| P-2 | **Amazon SES out of the sandbox** (F-5), mail events (F-4), keys (F-2, F-3) | approval for about 5 mails a second and 50,000 a day | higher rate | first answer within 96 hours, longer if they ask back [official]; a raise up to 24 h | 0.16 USD for 1,000 |
| P-3 | **Counsel** (ABH-89) with the **DPDP check** (ABH-82) | written answers to the 10 questions of §2, notice and reasons approved in both languages | EU, UK, full contract set | 2 to 4 weeks from the first letter [est] | 25,000 to 1,00,000 rupees [est] |
| P-4 | **Hindi reader** (native, used to interface texts) | every sentence a candidate reads | staff screens, more languages | 1 to 2 weeks for 3 to 5 working days [est]; **two rounds**, because M4, M6 and M7 add texts | [est] 10,000 to 25,000 rupees |
| P-5 | **Question writers and a second expert** (ABH-84) | see §3 | 3,000, then 6,500 questions | 4 to 8 weeks [est] | the largest sum of the list; get offers |
| P-6 | **Rubric expert** | approves the seeded rubrics of the two roles and the Hindi patterns | norms by region | 1 week [est]; can be the expert of P-5 | with P-5 |
| P-7 | **300 answers graded by people** (M5) | F-M8-5. If machine grades are wanted at the beta: 300 real answers, 2 graders each, a third where they differ | again for each new rubric or model | about 30 to 40 grading hours [est]; the answers must exist first | graders' time |
| P-8 | **500 study sessions** (plan §6) | F-M8-6. Without it typing patterns, faces and similarity stay information; three things already raise the band unproven (blocked paste, input by a program, text aimed at the grader), as you accepted in December | the study, before pilots end | 6 to 10 weeks after M4 is on staging [est] | payment for 500 people |
| P-9 | **Tester with NVDA**, best a person who uses it daily; and 5 recruiters for one timed hour | one run in English and in Hindi; one session with 5 people | external audit, Phase 2 | 1 to 2 weeks to find them [est] | small |
| P-10 | **Accountant** | one approved sample invoice; **not needed if the beta is free** (F-M8-10) | automatic invoices | 1 week [est] | small |
| P-11 | **Claude on Amazon Bedrock** (ABH-87, F-M5-7) | access, retention `none` and logging off in Mumbai **and** Hyderabad, own key | quotas for drives above 2,000 | access: minutes. **Quota for a new account: may be far below the list, a raise can be refused, no time stated** [official] | with use |
| P-12 | **Speech vendor** (ABH-86) | F-M8-7 | second vendor | trial 1 week, contract and answers on deletion 2 to 4 weeks [est] | Sarvam about 29 rupees an hour, 35 with separation of speakers, before GST [official] |
| P-13 | **Support mailbox**, grievance officer, second person on call | one mail answered; a named person in the notice; a second person who can stop a drive | support hours | days | – |
| P-14 | **SMS (DLT) and WhatsApp** (ABH-83) | nothing, if F-M8-4 is a yes | both | DLT 2 to 3 weeks in all [vendor]; WhatsApp up to 14 working days, starting at 250 people a day | DLT about 5,900 rupees [vendor] |
| P-15 | **Razorpay** (F-M7-4) | test keys for R-56; live only with F-M8-10 | live payments | about 3 to 4 working days; minutes with a KYC record [official page and secondary] | fee for each payment |
| P-16 | **AWS: 64 processors in Mumbai** for the load test; move to the paid plan | both | – | a new account has 5; no time stated | about 12 USD for a day of the test |
| P-17 | **Accounts** of `m8-production.md` §2, steps 1, 2, 4 (with the machine account for the chats); Better Stack; a second domain | all | – | hours; the domain move a few days | F-M8-1 |
| P-18 | **Devices** | a 4 GB laptop, the founder's Android phone, one Apple device for an hour | more devices | days | borrow |
| P-19 | EU AI Act file, skeleton (ABH-90) | a first version that Claude writes | the rest, before the EU | none | – |

## 2. Questions for counsel (P-3)
1. Does DPDP Rule 8(3) (keep for at least a year) bind the employer and Trace for test data, and from when? Our periods are shorter (F-M7-1).
2. Withdrawal of consent while a legal hold runs (F-M7-14).
3. Notice versions 2, 3 and 4 and the texts of an integrity notice, its reasons and its result, in both languages.
4. The sentence on places: database in Mumbai; answers of a test in Singapore until deletion; files, Worker logs and PDFs in Asia-Pacific or elsewhere at Cloudflare; error reports in Germany; alerts; model in Mumbai and Hyderabad (F-M8-3).
5. **CERT-In directions of 2022:** do they bind us as a sole proprietor or company, the report within 6 hours, logs for 180 days, the contact person to be named, and is it enough that logs lie abroad and can be produced in reasonable time? None of our papers has this yet.
6. Logs with ids kept for 180 days or a year although a person asked for deletion: allowed, demanded, and what must the receipt say (F-M8-17)?
7. The contract with the employer: who is fiduciary, who processor, the list of sub-processors, who tells whom in a breach (our reading: the employer tells people and Board, we give the facts).
8. May the employer keep a voice recording; may staff listen to it (your answer of 2026-12-23).
9. What a candidate who was blocked as under 18 by mistake may demand.
10. **Have the rules or their dates changed since 13 November 2025?** (ABH-82; a shorter time was proposed in January 2026, nothing notified was found.) Asked again in the week before the gate.

## 3. The question bank (P-5)
| Size | What it carries |
| --- | --- |
| 250 reviewed questions for **one** role [est]: 200 multiple choice, 20 written, 10 typing texts, 20 voice with 3 follow-ups each | the plan's rule of 10 questions in the pool for each one served, for a test of 20 + 2 + 1 + 2. One role, a few drives; then the pool is known |
| **about 600 for both roles** (plan-conflicts #13) | the agreed beta |
| 3,000 | before pilots |
Work: Claude drafts, a paid expert accepts, changes or refuses each one, a second person checks the key. At least 40 % of the number questions as variants. Nothing copied. **An empty bank stops the beta even when all code is ready.**

## 4. The order that wastes no time
**Now, with M3b to M7 still being built** (nothing here needs code):
1. **P-1**: write to three possible partners this week. Everything else can be ready and M8 still may not start without this signature.
2. **P-3**: find counsel, send §2 and the drafts of the notice. The answer to question 1 can cost a new part of the product, and M7 wants it before it builds.
3. **P-5 with P-6**: find writers and the expert; 20 trial questions first.
4. **P-2**: ask Amazon. It costs nothing, and every mail test waits for it. Not in the week of the domain move.
5. **P-16, P-11**: ask for the processors and the model quota; both can be refused, so ask twice if needed.
6. **P-13**: test the mailbox (10 minutes). Name the second person.
7. **P-14** only if F-M8-4 is answered with no.

**When M4 is on staging:** P-7 and P-8 (people are recruited once for both: a session of the study also gives written answers to grade), P-18.
**When M6 is on staging:** second round of P-4, P-9, the partner's reviewers try the console (R-74).
**When M7 is on staging:** P-10, P-15, P-17, then M8.

## 5. Where the plan asks for something that cannot be ready soon
Said plainly, without deciding it:
| The plan or the build order | Why it is not ready soon | Row |
| --- | --- | --- |
| Machine grades proven on 300 human-graded answers before real candidates | the answers do not exist | F-M8-5 |
| Speech to text with an Indian vendor | no vendor, and **no milestone builds the adapter** | F-M8-7 |
| Detectors proven on 500 sessions | recruiting and labelling take weeks | F-M8-6 |
| 600 reviewed questions | nobody writes yet | F-M8-8 |
| Invitations by SMS and WhatsApp | registration | F-M8-4 |
| Difficulty of variants within 0.1 | needs thousands of answers | F-M8-11 |
| 20,000 people graded by machine in 2 hours | the quota asked for needs about 140 minutes, and a new account may get less | F-M8-5, F-M8-14 |

**Sources:** https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html · https://docs.aws.amazon.com/bedrock/latest/userguide/quotas.html ·
https://docs.aws.amazon.com/ec2/latest/instancetypes/ec2-instance-quotas.html · https://docs.sarvam.ai/api/getting-started/pricing · https://developer.exotel.com/docs/sms-support/dlt-entity-registration ·
https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits · https://razorpay.com/docs/payments/set-up

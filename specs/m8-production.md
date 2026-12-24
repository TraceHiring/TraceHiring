# Spec — M8 part 5 · Production set-up (a plan only)

Part of `specs/m8-beta-gate.md`, stream **R**. **Nothing here is created before the founder says yes to F-M8-1 and F-M8-15.** (F-M8-1: yes in principle on 2026-12-24, asked again before each purchase; F-M8-15: yes on the same day, at the beginning of BUILD 6; the second name is asked again before it is bought.) Names only, never values. Settled before: production has its own
Cloudflare account and its own Supabase organisation (Q55); deploys only from CI (Q56); AWS is one account (Q4).

## 1. What there will be
| Thing | Staging (exists) | Production (new) |
| --- | --- | --- |
| Cloudflare | founder's account, Free today | second account, Workers Paid, own spending stop. Two people with full rights, second factor enforced, the login address **not** on our own domain |
| Domain | `*.workers.dev`, `*.pages.dev` | `tracehiring.tech` and its names. A custom name for a Worker needs the domain **in the same account**, so the domain moves (§3) |
| Supabase | org on Free, project `trace-staging` | second organisation, Pro, project in Mumbai, recovery window 7 days, size Small at the start, larger 48 h before a drive |
| AWS | user `trace-staging-app`, one key, mail in the sandbox | in the same account: own users for production (mail and keys · model), own encryption key, own mail identity and events. **Leaving the mail sandbox counts for the whole account and region, so staging leaves it too:** staging's user may send only to the provider's simulator and the founder's address, and is refused production's identity and key; proven in step 14. **The account is on the Free plan, which ends after six months or with the credits; AWS then closes the account with key, mail identity and log store in it. Paid plan before the first real candidate, at the latest before 2027-04-11 (R-92).** Also here: the store for security logs, own bucket, own login that can only add files (`m8-operations.md` §3.1) |
| Sentry | two projects, EU | two more projects, same rules: no addresses, no bodies |
| Better Stack | – | one account: checks for both, the page shows production only |
| GitHub | environment `staging` | environment `production`: only `main`, own secrets, approval by the founder. **The founder's own account, which owns the repository, is signed in on the phone only. For a change of settings the founder signs in for that step, in a browser profile that no tool can use, and signs out. The chats use one machine account with the right to write and nothing more**: no settings, no environments, no approvals. Administrators may not skip the approval; who starts a run cannot approve it. GitHub allows one free account for a person and one for a machine; read the terms again before the step. Checked by an attempt that is refused |
| Razorpay | test mode | none: the beta is free (founder, 2026-12-24) |
| Speech, model | stand-ins; the real model only for the runs of R-13 and R-75 | way (a): Claude for written answers, only with a passed calibration; way (b): people, and no model is connected (`m8-beta-gate.md` §7.5); **no speech vendor**, people listen (founder, 2026-12-24) |

**Names:** `app.` recruiter · `test.` candidate · `edge.` and `api.` Workers · `status.` status page · `mail.` return address (exists). Candidate and recruiter apps stay on separate origins.

**Where data are.** The database is in Mumbai. The answers of a test are in session objects, and Cloudflare creates those for people in India **mostly in Singapore** (public measurement; ours is DC-M8-3); it offers no place in India. **They stay there until the
person's data are deleted, up to 12 months**, because the object keeps its copy. Files, logs of the Workers and the maker of PDFs are "Asia-Pacific" or wherever Cloudflare runs them. Error reports go to Germany, alerts to the alert service (codes and ids). The plan names only the
database and the files; the notice today says nothing about places (C-49). Notice, contract and sales text must say all of it: **F-M8-3**.

## 2. Order of the set-up
Each step ends with a check that can be read back. ✋ = only the founder.
| # | Step | Check |
| --- | --- | --- |
| 1 | ✋ Create the Cloudflare account, second factor, second full member, Workers Paid, spending alert and stop | read back with a read-only token |
| 2 | ✋ Create the Supabase organisation and project (Mumbai), Pro, recovery window | version 17, region, window shown |
| 3 | Settings of the database project from a written list: only `public` exposed, sign-ups off, second factor on, session length and idle time, leaked-password check, limits, redirect addresses, encrypted connections forced | `scripts/ops/auth-settings-check.mjs` (**new**) compares both environments with the list (R-37) |
| 4 | ✋ Machine account for the chats, founder's login off the working tools; GitHub environment `production` with approval, `main` only | `gh api` read back with the machine account; a refused change of a setting |
| 5 | Workflow `deploy-production.yml` (**new**): manual, takes a commit that was green on staging, refuses an older one (R-66), order of `m8-release.md` §5 | `check-workflows` pins it; a refused run |
| 6 | `env.production` blocks in the four `wrangler.jsonc` (api, jobs, edge, log keeper): own names, no demo outbox, no stand-in, no `workers.dev`, own numbers for the rate limits, queues, dead letters, buckets, locks | binding test; `check-no-demo-outbox`; mocks refuse `production` already |
| 7 | **Code that opens production** (R-67): the mail factory allows `ses` there; production mails **only the founder's address on the list until step 16**; keys only from the named encryption key; headers of both apps built from the production names and no `workers.dev` in them (A-AUD-31) | factory and header tests |
| 8 | First deploy: migrations, checks, then it stops at the bindings, as staging did | expected stop |
| 9 | ✋ with the lead: login roles and database bindings by the ops script. Its production twin asks for the project's name, checks the certificate, and never prints a password | nine or more ids, caching off read back |
| 10 | ✋ Secrets of §4 | names listed by `check-production-secrets.mjs` (**new**) |
| 11 | Move the domain (§3), names, certificates | headers served, old address gone |
| 12 | Second deploy, smoke, synthetic flow in `trace-internal`, release and rollback rehearsal (AT-M8-V09) | green |
| 12b | **Wipe** database, files, objects and queues of the rehearsal; locked prefixes that cannot be emptied are listed. The command refuses for ever once `real_candidates` is on. Then steps 8 to 10 again | counts are zero |
| 13 | Backups: recovery window active for 24 h and at most 14 days, first daily copy opened, journal writes; **security logs arrive, then their lock is switched on** | R-20, R-21, R-83, R-87 |
| 14 | Try staging keys on production and the other way round | all refused (R-65) |
| 15 | Final settings review by a fresh reviewer | no open finding |
| 16 | ✋ Founder's yes. `ops_real_candidates_set`, which also opens the mail for other addresses. First real org made by the audited script, with a grievance contact | audit rows |

**What was checked is what opens:** steps 13 to 15 come after the wipe. After step 16 nobody wipes or tries things there; a restore only as `restore.md` says.

## 3. The domain
`tracehiring.tech` lies in the account that serves staging and the demo. To move it: export the records, switch off DNSSEC, add it in the new account, set the records (mail: DKIM, return address,
SPF, DMARC; the demo; `status.`; without records nobody uses), order certificates **first**, then change the name servers, switch DNSSEC on again and remove the old zone; both are checked. While the new side waits, it does not serve. **Do it before any real mail or person depends on it, and never in the
same week as the approval of Amazon SES, which checks these records.** Staging then needs a name of its own: a second cheap domain, or it stays on `workers.dev`. The load test wants a real name
(`m8-load-test.md` §7), so a second domain is the recommendation (about 10 to 15 USD a year, [est]).

## 4. Secrets of production (names only)
| Where | Names | Made by | Changed |
| --- | --- | --- | --- |
| api | `CANDIDATE_TOKEN_PRIVATE_JWK`, `MEDIA_LINK_HMAC_KEY`, `MEMBER_INVITE_PEPPER`, `AWS_WORKERS_ACCESS_KEY_ID`, `AWS_WORKERS_SECRET_ACCESS_KEY`, `FINGERPRINT_KEY` (M4), payment secrets (M7) | founder, with the scripts | candidate key every 6 months and at once when exposed; AWS keys every 90 days |
| jobs | `SUPABASE_SECRET_KEY_JOBS`, `MEMBER_INVITE_PEPPER`, the AWS pair, model key, alert key, `FINGERPRINT_KEY` | founder | the same |
| edge | **none**, as today | – | – |
| log keeper | the pair of an AWS login that may only put files into the log bucket | founder | every 90 days |
| Database bindings | one login for each role, password only inside the binding | script | every 6 months, two logins for each role so that nobody waits |
| GitHub `production` | `CLOUDFLARE_API_TOKEN` (owned by the account, only our Workers, Pages, buckets, queues; end date), `SUPABASE_PRODUCTION_DB_URL` (migrations only) | founder | token yearly |
| GitHub `staging` | the two AWS keys go: nothing reads them (R-34) | founder deletes | |
A copy of what cannot be made again (the private key does not belong to it: a new one is made) lies in the founder's password manager, and the second person knows how to reach it.

## 5. Who may do what
Nobody works on production by hand in a normal week. Reading logs: founder and the lead chat with a read-only token. Database by hand: only the founder, only in an incident, **through the break-glass record of M6** (ticket, at most 4 hours, seen by the tenant), and in the private production log. The second full member of the
Cloudflare account is for emergencies; that login lies sealed. The token of a chat reads Worker logs and nothing else, above all no files: whoever can open the bucket sees pictures without a name on them and without an audit row (rule 8). A Claude chat holds
no production secret, starts and approves no production run, and never opens candidate data. Staff of Trace reach tenant data only through the break-glass way of M6 (ticket, 4 hours, seen by the tenant).

## 6. First deploy, rollback, cost
Release, rollback and their limits: `m8-release.md` §5, §6. For the very first weeks: one release a week at the most, never on the day of a drive.
| Monthly cost, small beta, before tax | USD |
| --- | --- |
| Cloudflare, two accounts | 10 |
| Supabase production: plan, Small, recovery 7 days | about 130 |
| Supabase staging, Pro only in the months of M8 (with recovery for the drills) | 0 to 125 |
| Better Stack | 34 (29 paid yearly) |
| Mail, model, speech | with use: mail 0.16 for 1,000; written test at most 3.2 rupees; speech: nothing in the beta |
| Security logs in Mumbai | under 1 |
| **Fixed** | **about 175 to 300**, 15,000 to 26,000 rupees at 88 rupees; the plan expects about 55,000 rupees (§13) |
Prices read on 2026-12-23: https://supabase.com/pricing.md · https://developers.cloudflare.com/workers/platform/pricing/ · https://betterstack.com/pricing · https://aws.amazon.com/ses/pricing/ ·
moving a domain: https://developers.cloudflare.com/fundamentals/manage-domains/move-domain/ (2026-11-10) · rights: https://developers.cloudflare.com/fundamentals/reference/best-practices/ (2026-10-28).

## 7. Acceptance tests
| AT | Proves | Kind |
| --- | --- | --- |
| AT-M8-R10 | No name, key, address or stand-in of staging is in a production build or binding, and the other way round | CI |
| AT-M8-R11 | The production workflow refuses: a branch, a commit that was not green on staging, an older commit without `rollback`, any commit below the security floor, a run without approval, an approval by the one who started it | CI, one refused run |
| AT-M8-R12 | Production sends one real mail to the founder; stand-ins, demo outbox and a foreign encryption key are refused there | unit, PRODUCTION |
| AT-M8-R13 | Settings of both environments equal the list; caching off; private buckets; locks active | script |
| AT-M8-R14 | Change of a database password under load: no failed call, the old login is refused afterwards | STAGING |
| AT-M8-R15 | Keys of one environment are refused by the other; staging cannot mail a third person or use production's mail identity and key | PRODUCTION, before step 16 |

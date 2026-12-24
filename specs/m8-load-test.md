# Spec — M8 part 2 · Load test (ABH-81)

Part of `specs/m8-beta-gate.md`; the order of work, the owners and the founder rows are there. **[code]** was read on
`trace/m3b/integration` on 2026-12-23, **[web]** is an official page with its date in §9, **[est]** is arithmetic from those two
and must be replaced by a measurement. M4 to M7 are not built: BUILD 1 of M8 re-derives every number marked [code].

## 1. What must be proved
| # | Target | Source | Run |
| --- | --- | --- | --- |
| L-T1 | 20,000 concurrent sessions in one drive | plan §12, build-order M8 | L4 |
| L-T2 | 50,000 concurrent sessions across the platform | plan §12 | **moved to M13** (founder, 2026-12-24, F-M8-2); not a target of M8 |
| L-T3 | 20,000 starts within 60 s, and no login code in the start minute | plan §5 B, §12; deferred from M2 and M3a | L4 |
| L-T4 | 5,000 event batches a second sustained, 15,000 in a burst | plan §12 | L4, L5 |
| L-T5 | Acknowledgement p95 under 300 ms within India | plan §12 | L2, L4, L5 |
| L-T6 | Autosave: **online, no edit stays unacknowledged for more than 5 s**; every acknowledged edit is in the final answer; a buffer of 10 min offline arrives; the last batch counts up to deadline + 60 s and not after | plan §12 | all runs, §6.3 |
| L-T7 | Timer: automatic submit at the deadline, also when 20,000 deadlines fall into one minute: the clock shown differs by at most 1 s from the server's, and every session is final at most 30 s after the 60 s of grace | plan §12; the 30 s are ours | L6 |
| L-T8 | Report without a machine grade (band, MCQ, typing) p95 under 30 s after the evidence is complete | plan §12; the D1 miss of 72.1 s on staging; AT-M5-01 | L2, L4, L6 |
| L-T9 | Machine grades p95 15 min, 2 h for a booked drive of 5,000 or more; speech to text p95 under 5 min | plan §12; AT-M5-02, 03 | L2, L4 with the simulated vendor; §5 for the real one |
| L-T10 | AT-M3a-27: 2,000 sessions start over 10 min, a batch every 10 s for 30 min, then submit | postponed by the founder on 2026-12-22 | L2 |
| L-T11 | Candidate page load p95 under 3 s on 4G | plan §12 | L1, browser with a throttled network |
| L-T12 | A release in the middle of running tests loses nothing | `specs/m8-release.md` | L7 |
| L-T13 | 2,000 invitations in under 10 min on staging, and at the rate the mail provider granted | plan §5 B; M2-02, M2-03 | L2 day, against the provider's simulator |
| L-T14 | A stuck person is on the live monitor within 60 s in a drive of 20,000 | plan §5 H; R-11 | L4 |
| L-T15 | Similar answers are found for the whole drive: 20,000 people within 10 min, at most 300 ms p95 for each (M4's own numbers); 60 sessions from one address in a lab drive give no address or device flag | m4 DC-M4-7, AT-M4-14; R-10 | L4, L7 |
| L-T16 | After an outage the sweep brings back 20,000 lost results within 30 min | R-16; the number is ours | L7 at 2,000, then on the data of L4 |
| L-T17 | Cost for each format at most the plan's: MCQ 0.6, written 3, voice 10.5 rupees | plan §12 | L4, from the bills |
Not here: event capture p99 under 50 ms and the real 4 GB laptop are device checks (register), code runs are M9 and M13.

## 2. Facts that shape the test
| Fact | Source | Consequence |
| --- | --- | --- |
| The app sends a batch every 2 s while there is something to send, and a sign of life every 10 s | [code] `apps/candidate/src/test/outbox.ts`, `heartbeatSeconds` | A person who types makes 0.5 batches a second, a person who reads makes 0.1. The old estimate of one per 10 s (DC-M3a-3) is the lower edge only |
| One batch writes about 8 rows in the session object | spec m3a DC-M3a-3, counted from code, never measured | Rows written are the largest cost |
| The recovery sweep takes 50 rows a minute | [code] `workers/jobs/src/queue/sweep.ts` | **[est]** After an outage that lost 20,000 results it needs 6.7 hours; R-16 raises it, L7 measures it |
| A start makes **three** database transactions: `sessionGrant` (12 round trips) and `sessionStarted` (6) through `api_login`, and the "started" message through `jobs_mirror_login`, which locks the same invitation row | [code] `service.ts`, `routes-session.ts`, `session-core.ts:1678`, `mirror/writes.ts` | 333 starts a second are 1,000 transactions a second |
| Each of these logins has at most 5 database connections; staff routes of the api share `api_login` | [code] ADR-031 amendment 1 | **[est] At 2 ms a round trip `api_login` carries about 280 transactions a second, so 140 starts a second: 20,000 starts take about 140 s, not 60.** L-T3 cannot pass with today's setting |
| The final message makes about 22 round trips and **reads R2 while the transaction is open**; mirror, quality and integrity follow each other, each with 5 connections | [code] `mirror/handler.ts` | **[est]** At 0.15 s for each, 20,000 results that end in one minute need about 10 min with 5 connections and 100 s with 30, for the first stage alone. L-T8 needs a change of code (read R2 **before** the transaction) and more connections |
| Hyperdrive allows about 20 connections in one configuration on Free and up to 1,500 on Paid | [web] W5 | The setting can be raised on Paid; the database is then the limit |
| Link routes: 1,000 calls per 10 s, per route and Cloudflare location | [code] `workers/edge/wrangler.jsonc` | The lobby run must stay below it from one location, and shows what honest people meet |
| Codes on staging land in one outbox per org that keeps 200 entries and lists 50 | [code] `services/api/src/modules/outbox/outbox-store.ts` | The generator reads it once a second and logs in at most 25 people a second for each org |
| Session objects of people in India are created in Singapore, not in India | [web] W2, and a public measurement page | Adds about 35 to 75 ms to each acknowledgement; also a privacy statement, F-M8-3 |
| Free plan: 100,000 Worker requests, object requests and object rows written a day | [web] W1, W2 | Not even L2 can run on Free; it would stop within minutes, and every other Worker of the account with it |

## 3. Traffic model
A synthetic candidate is a state machine, not a browser. It uses the zod contracts of `packages/shared`, the real login, the real
start and the real event protocol: sequence numbers, serve nonces, splices, resend after a lost answer.

| Parameter | Value | Why |
| --- | --- | --- |
| Test | 45 min; 20 MCQ, 2 written, 1 typing, 2 voice items of 60 s; a pool of at least 10 times the items served | Shape of the BPO Voice template |
| Time spent typing | 40 % (0.5 batches/s), the rest reading or choosing (0.1/s) | Mean 0.26/s, so 20,000 sessions make **5,200 batches a second**: the plan's sustained target |
| Edge cases, on purpose | 200 stuck people (page open, nothing sent) · 20 pairs with copied written answers · one lab drive of 60 behind one address | for L-T14 and L-T15 |
| Batches of one session | about 700; about 5,600 object rows | [est] |
| Media | start photo, 8 stills, 2 voice answers in parts, after M4 and M3b | about 0.6 MB; rule 8 list only; synthetic pictures and tones |
| Mistakes on purpose | 1 % lose the network for 20 s to 5 min, 0.5 % for 10 min with typing before the pause, 1 % come back on another device, 0.5 % send a batch twice, 0.5 % never finish; at the deadline 0.5 % send their last batch 30 to 55 s late (must count) and 0.5 % 65 s late (must not) | Without them the test is too friendly |
| Finish | 70 % spread over the last 15 min, 30 % by the deadline (L4); 100 % by the deadline (L6) | L6 is the worst case of a drive that starts together |

Typed text comes from a fixed synthetic corpus; names are `Load 00001`; addresses end in `@example.test`, the only ones the
staging outbox takes. No real person, no real voice (CLAUDE.md, "No PII").

## 4. Runs, in this order
Each run starts only when the one before is green and its data are saved.
| Run | Size | What it answers |
| --- | --- | --- |
| **L0** calibration | the generator against an empty Worker, at the full rate | Is the generator itself the limit? It must stay under 70 % CPU with event loop delay p99 under 20 ms |
| **L1** smoke | 50 sessions, one of them a real browser | Protocol right, clean-up works, page load on 4G |
| **L2** AT-M3a-27 | 2,000 sessions as written there, then once more with the model of §3 | Cost of one start, of one batch, CPU, rows, connections per login |
| **L3** steps | 5,000, then 10,000, 15 min each | Where the curve bends. The settings of §7 are fixed here |
| **L4** the drive | 20,000 logins in the 30 min before; 20,000 starts within 60 s; 45 min | L-T1, T3, T4, T5, T8, T9 |
| **L5** burst | in L4: for 60 s all 20,000 sessions send one batch every 1.33 s. The app itself sends at most every 2 s, so this is faster than real life and still under the object's limit of 5 a second | 15,000 batches a second for 60 s. Beside it one case where all come back at once: 20 s of silence, then everybody |
| **L6** common deadline | 20,000 deadlines in one minute | L-T7, L-T8 |
| **L7** trouble under load | at 2,000 sessions: a release of every part and a rollback; database logins refused for 5 min; delivery of the queue paused for 10 min; 500 sessions from one IP address with every limit on | L-T12, plan §11 #10, #38, #39 |
| **L8** platform | 50,000 sessions in 5 orgs, steady state 15 min | L-T2. **Not in M8: moved to M13** (founder, 2026-12-24). The numbers below stay for that day |
Repeat L4 with L5 and L6 on another day. A gate needs **two green runs in a row on the same commit and settings**; one lucky run is no proof. L0 to L3 come before the freeze (`m8-beta-gate.md` §2, M8-7); after it L1, L2 and L4 to L7 run on the release candidate.

## 5. What the load test cannot prove, and what proves it instead
- **Real grading and speech vendors at drive size.** Load runs use the simulated vendor with real delays and refusals (AT-M5-02, 03).
  The real vendors get their own run of 200 sessions with synthetic answers, inside the quota granted; for more, the quota paper of
  the vendor and the bucket test of M5 are the evidence. A drive above the proven size is not booked.
- **Real email at drive size.** Nothing goes to invented addresses at a real provider: it harms the sender's name. Amazon SES has
  a simulator for this; M2's measurement (2,000 invites in 10 min) is repeated against it.
- **Networks of candidates.** The generators sit in a data centre in Mumbai. Slow lines are covered by the throttled browser of L1
  and by M3b's upload measurement at 512 kbit/s.

## 6. How it is built and run
### 6.1 Generator
**Decision M8-L1: an in-house Node program, `scripts/load/`, not k6 or a paid service.** AT-M3a-27 already names
`scripts/load/m3a-sessions.mjs`. The protocol (splices, nonces, resend, encrypted login steps) exists in TypeScript and can be reused;
in k6 it would be written a second time and could drift. Logical sessions share one event loop, so 20,000 need a few GB instead of
the 20 to 100 GB that k6 documents (W7). Price: we must prove that the generator is not the limit (L0).
| File (**new**) | Does |
| --- | --- |
| `scripts/load/plan.mjs` | Pure: turns a scenario file and a seed into the exact schedule of each session. Unit tests: same seed, same schedule |
| `scripts/load/session.mjs` | One synthetic candidate: login, lobby, start, events, media, submit. Keeps a ledger of what was acknowledged |
| `scripts/load/run.mjs` | One shard: `--shard i/n`, `--start-at`, stop rules, one NDJSON file of numbers, no bodies, tokens or codes |
| `scripts/load/seed.mjs` | Makes orgs, test, drive, slot and invitations through the normal api, never by SQL |
| `scripts/load/verify.mjs` | After the run: compares the ledger with the stored results (§6.3) |
| `scripts/load/report.mjs` | Merges the shards into `test-results/m8-load-<run>.json` and a Markdown table |
| `scripts/load/clean.mjs` | Closes the load orgs through M7's `org_close` path and waits for the scan |
The programs refuse every target that is not on a fixed list of staging hosts, and every org whose name does not begin with
`load-`. A unit test pins both. Production is not on the list.

### 6.2 Where the load comes from
Four rented computers in Mumbai (EC2 `c7g.4xlarge`, 16 processors each) for about 3 hours a day; one `c7g.2xlarge` for L1 and L2.
AWS allows a load test against a target that expects it, without asking first (W8). A new AWS account may use only 5 processors, so **the request
for 64 is a founder step with a lead time** (P-row in `specs/m8-people.md`). Using EC2 needs ADR-044, because ADR-027 keeps AWS to
Bedrock, SES and keys; the ADR says "test tool, never part of the product", and the machines are deleted the same day.
Not chosen: the founder's PC (one home line, short memory), GitHub's machines (their terms bar undue burden and do not name load
tests), Grafana Cloud k6 (about 600 USD for one run of 20,000 for 45 min, W7, and the protocol twice).

### 6.3 No answer lost: the ledger check
Every session writes down the hash of the text after its last acknowledged edit, its choices, the number of events, and **the age of its oldest edit without an acknowledgement, once a second while it is online**. `verify.mjs` reads the results
through the reviewer api of the load org and compares. **Pass: no age above 5 s while online (each one is explained and counts as a miss), 0 differences in acknowledged edits, 0 sessions without an end state, 0 double
sessions, 0 double credits, and every session charged exactly once.** Sessions stopped by the test itself are listed, not dropped.

### 6.4 What is measured
| Where | What |
| --- | --- |
| Generator | for each route: count, p50, p95, p99, max, status and error code; start delay from the planned second; acknowledgement delay as the client sees it |
| Cloudflare | requests, CPU and wall time per Worker, errors, object rows and duration, queue backlog and its oldest message, retries, dead letters |
| Postgres | connections per login **and how long each is held for one job**, waiting time in Hyperdrive, waits for locks, amount of write-ahead log and checkpoints, connections of the Data API, waiting clients, transactions a second, CPU, disk, longest transaction, deadlocks, `pg_stat_statements` top 20 |
| Product | time from the last evidence to the finished report, per stage; sweep marks; alerts that fired, and those that should have |
Log tailing stays off during a run: Cloudflare warns that it restarts objects of a busy Worker (W2). Logs are sampled at 10 % in
L4 to L6; error lines are never sampled. The scan for personal data (R-29) therefore counts only on L2, which runs with full logs.

### 6.5 Logins of the generator
Codes are read through a staff route, so a rented machine needs a staff login. **One staff account for each load org, made for the run, handed over at the start in memory, never on disk, removed the same day.** The machines have no way in from outside, no AWS role, and their disks are deleted with them.

## 7. Settings to change before L3, and who may
| Setting | Now | For L3 and up | Who |
| --- | --- | --- | --- |
| Cloudflare plan of the staging account | Free | Workers Paid, 5 USD a month, then deploy again: old versions keep the free CPU limit | founder (F-M8-1) |
| Starts | share `api_login` and its 5 connections with staff | **an own login `api_start_login`** (same role, as the link login), 40 connections; `api_login` 10. Needs the paid plan: with M7 it is configuration number 11 | lead, ADR-031 amendment, database review |
| Mirror, quality, integrity logins | 5 each | 60, 30, 30 to begin with; the real number is rate × measured holding time | lead |
| Reading R2 inside the transaction | yes | before it (stream S, BUILD 1) | lead |
| Way to the database | session pooler | **decided in DC-M8-6 before L3.** In session mode a pooler may cap clients by its pool size, far below 40; Cloudflare advises the direct address | lead |
| Place where the api Worker runs | not set | near the database (`placement`), measured with and without | lead |
| Database size | Free project | the size that carries the sum of all connections at 70 % CPU, found in L3; §8 | founder |
| Address | `*.workers.dev`, which Cloudflare treats as a free website and does not advise for production | a host under our own domain for staging | founder: DNS |
| Protection against floods | on | the one allowed override for the staging zone, bot fight mode off there only, both back after the run | founder, 2 clicks with a list |
| Spending stop | none | Cloudflare 400 USD, alarm at 250, set from the upper estimate of two days (L8 would need 750, in M13); a budget alarm in AWS. **The Cloudflare stop halts every Worker of the account**, so staging and production never share an account | founder |

## 8. Cost and plan limits
Prices read on 2026-12-23 (§9). USD before tax. Rows are the driver: 1 USD for each million above 50 million a month.
| Item | L2 (2,000) | L4 to L6 (20,000, one day) | L8 (50,000) |
| --- | --- | --- | --- |
| Batches / object rows [est] | 1.4 M / 11 M | 14 M / 112 M | 12 M / 95 M in 15 min |
| Cloudflare, if quiet objects are not billed | 5 (the base price) | about 75 | about 100 |
| Cloudflare, if every object is billed for its whole life | about 20 | about 160 | about 170 |
| Rented computers and traffic | under 2 | about 12 | about 20 |
| Database | see the table below | the larger size for the days of the test | the same |
A second full day costs more than the first, because the included amounts are used up: about 115 to 200 USD. Plan **300 to 500 USD for
the whole load work without L8**, and stop at that sum. **The founder said yes in principle on 2026-12-24 and is asked before each purchase** (F-M8-1). Logs and tax are not in it.

**Database (Supabase, prices for a month, billed by the hour, so a large size for three days costs a tenth)** [S1, S2]
| Size | USD a month | Memory | Direct connections | Pooler clients | Good for |
| --- | --- | --- | --- | --- | --- |
| Free (Nano) | 0 | shared | 60 as for Micro at the most | 200 at the most | nothing beyond L1; the project pauses after a week without use |
| Micro / Small | 10 / 15 | 1 / 2 GB | 60 / 90 | 200 / 400 | L2 with today's 45 connections; the beta's first small drives |
| Large | 110 | 8 GB | 160 | 800 | L3 |
| XL / 2XL | 210 / 410 | 16 / 32 GB | 240 / 380 | 1,000 / 1,500 | L4 to L6: 2XL: the settings of §7 add up to about 200 connections (40 + 10 + 60 + 30 + 30, five others and M7's with 5 each), then the Data API and Supabase's own services, and twice one login during a change of password |
The plan itself (Pro) is 25 USD a month. Every size has the same disk by default, 3,000 operations a second; more must be bought and may be the first limit of L6.
Sizes up to 2XL work faster for a while and then fall back, so L4 runs the full 45 minutes. A change of size takes the database away for up to
2 minutes. **[est]** 2XL for three days is about 40 USD.

### Targets that the present plans cannot reach
| Target | Why not | What it needs |
| --- | --- | --- |
| Any run from L2 on | 100,000 requests and rows a day | Workers Paid |
| 20,000 starts in 60 s | 5 connections; a free project's small database | the settings of §7 and a larger database |
| Reports in 30 s when all end together | the same | the same; if L6 still misses, the choice is F-M8-13 |
| 20,000 real machine-graded candidates | no quota at the vendor yet | F-M5-7 and a quota for the booked size |

## 9. Stop rules and clean-up
**Stop at once** (the generator does it by itself; every shard polls one stop file, and the lead can create it):
errors above 2 % for 60 s · acknowledgement p95 above 2 s for 60 s · any lost acknowledged edit seen in the running sample check ·
database CPU above 90 % for 3 min, or free disk under 20 % · a dead letter that is not one of the planned faults · spending above 250 USD in
one day · anything unexpected on another project of the account. A stopped run is written down with its reason; it is a result, not a failure to hide.

**Clean-up, in this order: L4 to L7 → the measurements of R-07 and L-T16 on the filled database → the drill, if it uses these data → clean-up: rows, files and objects at most 48 hours later; the part about logs ends by itself after 8 days, as M7 says.** M7 closes an org only after 30 days of grace, so it needs a second,
narrow way (sentence for M7 in the register): an operator closes without grace, only an org that was marked as a load org **when it was made**, and never in a database where `real_candidates` was ever on. 20,000 people are 20,000 deletion jobs: at least 60 a minute, so under 6 hours; the search in the logs is done
once for a batch, not once for each person. Then M7's scan proves that rows, files and objects are gone; the lines of the audit log stay, as M7 says. This also closes the postponed check "deletion on staging with real R2, objects and
logs" at a size no other test reaches. Until it has run, 20,000 sessions hold about 20 GB in the objects, which costs money every month. Machines and staff logins go **the same day**; limits, flood rules and database size go back; the spending is written down.

**Sources, read 2026-12-23** (date = the page's own last change)
| Id | Page |
| --- | --- |
| W1 | https://developers.cloudflare.com/workers/platform/limits/ (2026-12-22), https://developers.cloudflare.com/workers/platform/pricing/ (2026-12-21) |
| W2 | https://developers.cloudflare.com/durable-objects/platform/pricing/ (2026-12-11), …/platform/limits/ (2026-12-22), …/reference/data-location/ (2026-06-26), …/platform/known-issues/ (2026-10-30); where objects are created: https://where.durableobjects.live/ (community page, live data) |
| W3 | https://developers.cloudflare.com/queues/platform/limits/ and …/pricing/ (2026-10-30): 5,000 messages a second for one queue, 250 consumers |
| W4 | https://developers.cloudflare.com/r2/pricing/ (2026-12-15); storage rises to 0.0185 USD a GB for contracts from 2027-01-01 |
| W5 | https://developers.cloudflare.com/hyperdrive/platform/limits/ (2026-12-15) |
| W6 | https://developers.cloudflare.com/ddos-protection/reference/simulate-ddos-attack/ (2026-04-15): no permission needed for our own zone in our own account; https://developers.cloudflare.com/workers/configuration/routing/workers-dev/ (2026-11-06) |
| W7 | https://grafana.com/docs/k6/latest/testing-guides/running-large-tests/, https://grafana.com/pricing/ (no date) |
| S1 | https://supabase.com/docs/guides/platform/compute-and-disk (2026-12-18) |
| S2 | https://supabase.com/pricing.md (no date), https://supabase.com/docs/guides/platform/free-project-pausing (2026-09-22) |
| W8 | https://aws.amazon.com/ec2/testing/ (no date); EC2 price file for Mumbai of 2026-12-22; default quota https://docs.aws.amazon.com/ec2/latest/instancetypes/ec2-instance-quotas.html |
**Not found on any official page, so measured in L2 and L3:** how many new objects a second Cloudflare creates (we need 333), the
threshold of its flood rules, and whether many requests from few addresses are slowed.

## 10. Acceptance tests
| AT | Proves | Kind |
| --- | --- | --- |
| AT-M8-L01 | Same seed gives the same schedule; the model of §3 gives 0.26 ± 0.02 batches a second | unit |
| AT-M8-L02 | The tools refuse a host off the list, an org without `load-`, a real-looking address; their files hold no token, code or text | unit |
| AT-M8-L03 | A synthetic session against the local stack ends with the same stored answer, chain and receipt as the browser's | local E2E, 5 sessions |
| AT-M8-L04 | The ledger check finds one edit removed on purpose, one double session, one double credit | unit with seeded faults |
| AT-M8-L05 | Every stop rule stops all shards within 10 s | local |
| AT-M8-L10 | L2 (also closes AT-M3a-27 with addresses in `@example.test`, and DC-M3a-2); L-T8, T10, T11 on the release candidate | STAGING, measured |
| AT-M8-L11 | L4 and L5 pass every target of §1, twice | STAGING, measured |
| AT-M8-L12 | L6 passes L-T7 and L-T8, twice | STAGING, measured |
| AT-M8-L13 | L7: no acknowledged edit lost, no wrong clock, no false integrity signal, no flag in the lab drive, alerts fire; L-T16 | STAGING, measured |
| AT-M8-L14 | Clean-up within 48 h: the scan finds nothing in rows, files and objects but audit lines, and after 8 days nothing in the logs; machines, logins and settings are back | STAGING |
| AT-M8-L15 | 2,000 invitations under 10 min on staging with the granted rate, against the simulator; one consumer stays one | STAGING, measured |
| AT-M8-L16 | L8: 50,000 sessions, L-T5 and L-T6 hold | STAGING, measured, **in M13** (F-M8-2) |
| AT-M8-L17 | L-T14 and L-T15 in L4; cost table of L-T17 | STAGING, measured |

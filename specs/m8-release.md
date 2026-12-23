# Spec — M8 part 3 · Releases that a running test survives

Part of `specs/m8-beta-gate.md`. Asked for by the supervisor on 2026-12-23 (register R-69), because nobody owned it. **[code]** = read on
`trace/m3b/integration`, **[web]** = official page, listed in §8. Stream **R**.

## 1. The problem
- A page, the edge, the api and the jobs each check what they receive, and **refuse a whole answer when it holds a field they do not know** [code:
  `workers/edge/src/rpc.ts`, `candidate-rpc.ts`, `apps/candidate/src/api.ts`, `apps/recruiter/src/api/client.ts`].
- A deploy is not one moment. The staging job runs migrations, api, jobs, edge, then the two apps, over some minutes. **A page that a candidate opened
  before keeps the old app for up to five hours**, the longest life of a session token.
- Session objects change to new code by themselves: an object keeps the old code until it rests, at most 5 minutes by default, and is then restarted.
  Memory is lost, storage is not, and a request in that moment fails [web].
- The candidate app loads some screens only when they are needed (help, withdrawal, status, practice, device check, photo) [code: `App.tsx`]. After a release their old
  files may be gone: the page host keeps them "up to one week" but they "can also disappear at any time", and answers a missing file with the start
  page [web]. The app has no handler for this [code: no error boundary, no `vite:preloadError`], so **a person who opens "Help" in a running test after a release can lose the screen**.
- On staging all this is accepted, because the data are synthetic. From the first real candidate on it is not.

## 2. The three ways, compared
| | (a) A switch that holds back new test versions | (b) Two releases: readers first, then writers | (c) Readers that ignore unknown fields |
| --- | --- | --- | --- |
| Idea | `b2`, `m5-scoring-v1` and later versions cannot be published until every part runs the new code | Release 1 can read the new field, release 2 sends it | An unknown field is dropped instead of refusing the answer |
| Protects | tests that are pinned to a version | every field, also those outside a test version | a running page against a newer server |
| Does not protect | the lobby, the status page, staff screens, queue messages | nothing, but only if everybody keeps to it | new **values** of a known field, removed fields, changed meanings |
| Effect on strict contracts and security | none | none | For **requests of a browser, queue messages and evidence files it would weaken us**: a forged or misspelt field would pass in silence. For **answers** the guard against a leak is the **sender**, who refuses to send what is not in the contract; the browser has the bytes anyway. That guard must stay strict |
| Rollback | **the only one that makes it easy:** while the switch is closed nothing on file needs the new code | needs one release back only | helps a little |
| Price | one table, one check at publish, one command | each change of a contract takes two releases | a rule for tests, a counter in the logs |

**Decision M8-V1: (b) is the rule for every contract. (a) is added for everything a test is pinned to, because it gives a time in which we can go back. (c) only
in the reader's own copy of an answer.** The shared contracts stay strict, every sender goes on refusing, and requests, queue messages and evidence files stay strict.

## 3. The rules
| # | Rule | Enforced by |
| --- | --- | --- |
| V-1 | A release may add an optional field or a new value only if the release **before** it can already read it. A new value of a list (a state, a step, an item kind) counts as a new field | AT-M8-V02: recorded answers of the last production release are read by the new code, and the other way round |
| V-2 | **Tolerant readers, narrowly.** The two apps and the edge read an answer with a derived copy of the contract that drops unknown keys. **Not** tolerant: what `sessionGrant` and `sessionStarted` answer (a limit that is dropped in silence would start a test without it), and every answer that comes in variants told apart by their keys. In test builds and on staging a dropped key fails the run; in production the edge and the api count it (`contract.unknown_field`, route only). The candidate app has no reporter by design and stays silent | AT-M8-V03, security review |
| V-3 | An unknown **value** in an answer shows "Please reload this page" and keeps the answers; it never ends a test | AT-M8-V03 |
| V-4 | The browser sends a new field only when an answer of the server offered it | contract test |
| V-5 | The jobs always read the messages and files of this release **and the one before** | AT-M8-V05 |
| V-6 | New test bundles and scoring versions start **closed**. Table `private.release_switches`: name, needed commit, opened by and when, and the `org_id` of Trace's library org, because every table has one (M7's pattern); row security on, no policy, all rights taken; one reader function for publishing, one operator function to open, with an audit row; a trigger refuses to close or delete. Publishing with a closed version answers `release_not_open`, and a new draft takes the newest open version. `scripts/ops/release-switch.mjs` opens one only when `/health` of the three Workers and `version.json` of both apps report the needed commit or a later one and the waiting time is over (24 hours). Local, CI and a fresh staging are seeded open | AT-M8-V06 |
| V-7 | **Migrations only add**, from a cut-off version on (older files stay as they are). A file has a header `-- release: expand` or `contract`. In `expand` the check refuses: drop, rename, change of a type, dynamic statements, a new check or trigger on an old table, a function whose result changes, and a revoke on anything that the same file did not create, **unless** a waiver in the file names the test that proves the old code still runs. A function replaced with the same signature needs no waiver. A text check cannot see everything, so **the real gate is this**: the last release's *code* runs on the new tables: its database tests (without the catalog tests) and every statement of its `sql-statements.snapshot.json`, prepared under its own role. `contract` is a release of its own, at the earliest 14 days later. **Exception: a security fix may take a right away at once**, with the founder's yes and both reviews; a rollback past it is then forbidden | `check-migrations.mjs`, CI job `compat`, AT-M8-V07 |
| V-8 | A change of the **classes** of session objects travels alone. No rollback goes past it [web] | reviewer line, workflow check |
| V-9 | The files of the last 14 days of releases are shipped again with each build; `assets/404.html` makes a missing file a clear error; the app catches it, keeps the answers and offers a reload, which goes on without a code. **Files of a release that was withdrawn for a security fault are left out**, and the edge can ask every page below a minimum build to reload (`reload_required`; the app sends its build with each request) | AT-M8-V04 |
| V-10 | Keys are not rotated on the day of a release: a rollback can bring back an old secret [web, not confirmed]. **An exposed key is changed at once, whatever the day** | runbook |
| V-11 | **Security floor.** A file in the repository names the oldest commit that may run in production. It moves up with each security fix; the workflow refuses anything older, also as a rollback. The file is read **from the tip of `main`**, never from the commit that is deployed | `check-workflows`, AT-M8-R11 |

## 4. What a release does to a running test
| Part | What happens | What the candidate notices |
| --- | --- | --- |
| Database | columns are added; short locks. Each file sets `lock_timeout`; whether that holds under the command we use is DC-M8-10. All files run in one command: a stop in the third leaves the first two, and the job is simply run again. An index on a large table is built apart | nothing: a running test does not need the database |
| jobs | messages wait some seconds, then go on | nothing |
| api | a start, a login or a resume in that second may fail and is tried again | at most a few seconds of waiting |
| edge | requests in flight may fail; the app sends the same events again under the same numbers, and the object drops doubles | "Saving…" for some seconds |
| Session object | restarts within 5 minutes; everything is in its storage, the clock is a stored time, the alarm stays | the same |
| Page that is open | goes on with the old app; its later screens come from the shipped old files | nothing |
| Page that is reloaded | loads the new app and goes on with the same test | nothing |

**When we release.** Even so, production is released only when no booked drive has a lobby, a start window or a running test. `scripts/ops/release-preflight.mjs`
(**new**) lists sessions in progress and the next slots; with somebody in a test it refuses, unless the reason is an incident and the founder says yes. Open
tests without a slot can always have somebody inside, so the rules of §3 are never optional.

**The delay of 5 minutes stays.** A longer one (up to 24 h) would keep old and new code side by side for hours and would slow down a rollback. A shorter one gains nothing.

## 5. Order of a production release
1. Preflight: green `main`, staging green on the same commit (R-53), no drive, restore point noted, switches closed.
2. Migrations (V-7), catalog checks.
3. jobs → api → edge → both apps. The jobs go first because they must read what the others send. The staging job runs api before jobs today: **stream R
   changes it, so that staging rehearses the order of production.**
4. Smoke: health, version, headers, a synthetic candidate from the invitation to the receipt in the org `trace-internal`, the key probe, the binding check.
5. Watch for 30 minutes: errors, `contract.unknown_field`, dead letters.
6. After the waiting time: open the switch, publish one internal test with the new version, then tell the customers.

## 6. Going back
| Situation | What to do |
| --- | --- |
| The switch is still closed | Deploy the last good commit in the order apps → edge → api → jobs. The database stays as it is: the old code runs on the wider tables (V-7). Nothing on file needs the new code |
| The switch was open and people hold such tests | **No rollback of the parts that read them.** Fix forward; close nothing; if the fault hurts running tests, tell the recruiters and move the next slot |
| Only an app is wrong | Deploy the older app alone; edge and api read both |
| The jobs are wrong | Pause delivery of the queue (`wrangler queues pause-delivery`), deploy, go on. Paused messages still expire, after 4 days on the paid plan. Nothing is lost: R2 holds the results, and the sweep sends them again |
| A migration is wrong | A new migration that repairs. Never `supabase migration down`, never a restore for this: a restore throws away the work of everybody since |
| Bad code inside session objects | Deploy with `--durable-objects-code-update-mode immediate`, else active objects may keep it for 5 minutes |
**A rollback is a deploy of an older commit through the workflow**, with the input `rollback: true`, a reason, and the founder's yes. The normal deploy refuses an older commit (R-66), and no way goes below the security floor (V-11).
After every deploy and rollback the key probe runs with `--retired` for each key that was ever exposed.
The button in the Cloudflare dashboard is the last way: it also brings back old variables, among them the key list, and probably old secrets. After it, every secret of that Worker is set again (`docs/infra/candidate-token-keys.md`).

## 7. Who builds what
| Piece | Owner |
| --- | --- |
| Table, publish check, commands, workflow order, old files, `compat` job in CI, `scripts/compat-e2e.mjs` | M8 stream R; the migration by the M8 lead |
| Dropping readers (V-2, V-3) and the reload screen (V-9) in both apps and the edge | M8 stream R, with a security review |
| Each later milestone (M9 and on) | keeps to §3; a `release` section in its spec |

**Nothing must be built earlier to protect real people**, because the first production release already holds everything up to M7. Four small texts keep it cheap; the
supervisor has passed them on (2026-12-23):
| To | Exact text |
| --- | --- |
| M4 | "Which bundle a new or saved draft takes is decided in one function, `private.current_integrity_bundle()`, and nowhere else. M8 lets it read a release switch. The test 'the answers of a `b1` test are the same byte for byte as before' stays in `pnpm verify`." |
| M5 | "Which scoring version a published test takes is decided in one function, `private.current_scoring_version()`, and nowhere else. A stage that meets a scoring version it does not know leaves the message in the queue and reports; it never guesses a score." |
| M6 | "A new state or value in an answer to staff or candidates is added in the reader first. A screen that meets a value it does not know shows 'Please reload this page' and offers no action." |
| M3b FIX or M4 | "Every file that can be needed between Start and the receipt (help, withdrawal dialog, voice, capture) is loaded before Start." |

## 8. Acceptance tests and sources
| AT | Proves | Kind |
| --- | --- | --- |
| AT-M8-V01 | Two builds side by side (`scripts/compat-e2e.mjs`): a test begun with the last release ends on the new one, and one begun on the new one (switch closed) ends on the last: same answers, time, receipt and band | local E2E, CI |
| AT-M8-V02 | Recorded requests, answers, messages and files of both releases are read by both | unit, CI |
| AT-M8-V03 | A reader drops an unknown field; **every sender still refuses to send one**; the grant, the start and answers in variants stay strict; an unknown value asks for a reload; an unknown field in a request, a message or an evidence file is refused | unit |
| AT-M8-V04 | An old page opens help, withdrawal and status after a release; with the file really gone it offers a reload and no typed word is lost | local E2E |
| AT-M8-V05 | Restart of the object in the middle of a batch, and again before its alarm: no double, no loss, right end | edge test, L7 |
| AT-M8-V06 | Publishing with a closed switch is refused; opening is refused while one part is old, too early, or without the right; closing and deleting are refused; each role denied | pgTAP, script test |
| AT-M8-V07 | Each forbidden statement turns the check red, a waiver without a test too; the last release's code and statements run on the new tables | script test, CI |
| AT-M8-V08 | L7 on staging: release and rollback with 2,000 running sessions | STAGING |
| AT-M8-V09 | Production before the first real person: release, rollback, release | PRODUCTION, synthetic |
**Tried on staging because no page settles it:** whether the restart error is marked as safe to repeat · whether a rollback brings back old secrets · what a pause does to a batch
in work · how long old page files really last. The installed wrangler 4.149 knows `code_update_strategy` and `pause-delivery` (read in the package, 2026-12-23).

**Sources, read 2026-12-23:** https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/ (2026-10-30) ·
https://developers.cloudflare.com/pages/configuration/serving-pages/ (2026-11-30) · https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/ (2026-11-19) ·
https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/ (2026-09-28) · https://developers.cloudflare.com/queues/configuration/pause-purge/ (2026-04-21) ·
https://supabase.com/docs/guides/local-development/declarative-database-schemas (no date) · https://martinfowler.com/bliki/ParallelChange.html ·
https://martinfowler.com/bliki/TolerantReader.html. **Not chosen:** rolling a Worker out by percentage. Several parts would then run in two versions at the same time, and the pages cannot do it.

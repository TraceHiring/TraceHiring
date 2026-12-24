# Candidate-token keys: rotation and emergency

Spec: `specs/m3a-session-authority.md` A-20 and SEC2-3; ADR-030. Staging only (there is no production yet). The
first key of an environment is made with `scripts/ops/candidate-token-key.mjs` (`scripts/ops/README.md`); every later
one with the steps below.

## What there is

| Thing | Where | Secret? |
| --- | --- | --- |
| Private key | Worker secret `CANDIDATE_TOKEN_PRIVATE_JWK` of `trace-api-staging`, nowhere else | Yes |
| Public list, one key or two | GitHub variable `CANDIDATE_TOKEN_PUBLIC_JWK` (environment `staging`); a deploy gives the same list to edge and api | No |
| Key id the api signs with | Inside the private key; the GitHub variable `CANDIDATE_TOKEN_KID` repeats it | No |
| Amnesty | GitHub variable `RELOGIN_AMNESTY_UNTIL`; empty or `0` is off | No |

- A key id (`kid`) is `d1-YYYY-MM`, or `d1-YYYY-MM-b` (any one lower-case letter) for a second key in one month. Never
  reuse one.
- **The api signs with the new key the moment its secret is set.** Every Worker must accept a key before that, so the
  list always changes first.
- In the list, the key named by `CANDIDATE_TOKEN_KID` comes first (the deploy check refuses anything else). Below,
  `[old, new]` means old first.

Checks:

- `scripts/check-deploy-vars.mjs --vars` runs in every staging deploy, on what the deploy is about to ship. It refuses
  a list without the signing kid, a kid that is not first, a private member in the list, and an amnesty more than 3
  hours ahead.
- `node scripts/ops/candidate-key-probe.mjs --env staging` reads what is live on both Workers. **Run it after every
  staging deploy, every rollback (the Cloudflare dashboard included) and every key change.** It exits 1 when edge and
  api disagree or the api signs with a key the edge does not accept. It compares key ids, not keys: one real candidate
  login on staging is the final proof.
- **Before every deploy that changes the list**, check the list against the key the api signs with now. The deploy
  check cannot see that key: it only compares the two GitHub variables. Set the variables, then run

  ```
  gh variable get CANDIDATE_TOKEN_PUBLIC_JWK --env staging | node scripts/ops/candidate-key-probe.mjs --env staging --ships -
  ```

  and deploy only if it says `OK to ship`. The steps below call this **the list check**.

## Planned rotation

Pick a time with no drive running. Use PowerShell or a terminal window; Git Bash without `winpty` is refused.

1. **Generate.** From the repository root, with `pnpm exec wrangler whoami` showing the Trace account:

   ```
   node scripts/ops/candidate-key-new.mjs --env staging --kid <new kid>
   ```

   It prints the new **public** key and waits. The private key is only in that window: leave it open.
2. **Deploy `[old, new]`.** In another window, set `CANDIDATE_TOKEN_PUBLIC_JWK` to the list of the key it holds now and
   the new one; leave `CANDIDATE_TOKEN_KID` alone. Run the list check, then the staging deploy, and wait for green.
3. **Put the new key on the api.** Back in the first window, type the new kid. The script checks that both Workers
   accept it, sets the secret, and waits until the api signs with it. Note the time. Run the probe.
4. Set `CANDIDATE_TOKEN_KID` to the new kid and `CANDIDATE_TOKEN_PUBLIC_JWK` to `[new, old]`, so that any other deploy
   in the meantime is right.
5. **Wait at least 18,060 s (5 h 1 min) after step 3.** A session token lives up to 18,000 s (a two-hour test with 100 % extra time), plus 60 s of clock skew.
   Sooner than that, people in a test are thrown out.
6. Set `CANDIDATE_TOKEN_PUBLIC_JWK` to `[new]`. Run the list check, and
   `node scripts/ops/candidate-key-probe.mjs --env staging --expect-signing <new kid>`. Both must pass.
7. **Deploy `[new]`.** Run the probe.

## Emergency: the private key is exposed

Anyone holding the key can make candidate tokens, so the old key must stop being accepted. Every live candidate then
logs in again with a code; the amnesty keeps that from using up a resume.

**Once an exposed key is off a list, never deploy a list that holds it again.**

**Two keys are live (a rotation is in its overlap)?** Do this first; with one key live, start at step 1.

- If `candidate-key-new` is still waiting in a window, type `quit` there.
- Run the probe: it names the key the api signs with. At once, with no wait, deploy that key alone, with the amnesty:
  set the three variables as in step 2 below, but to the signing key and its kid. Run the list check, deploy, run the
  probe.
- Was the exposed key the **other** one? It is now worthless: run the probe with `--retired <exposed kid>` and go on
  with step 4. Was it the **signing** one? Go on with step 1.

1. Steps 1 to 3 above, at once, whatever is running: deploy `[old, new]`, then put the new key on the api. Run the probe.
2. **Do not wait.** Set three variables: `CANDIDATE_TOKEN_KID` to the new kid, `CANDIDATE_TOKEN_PUBLIC_JWK` to
   `[new]`, and `RELOGIN_AMNESTY_UNTIL` to a time at most 3 hours ahead, in epoch seconds:

   ```
   node -e "console.log(Math.floor(Date.now() / 1000) + 10000)"
   ```

   (10,000 s leaves the deploy some minutes inside the 3-hour limit.)
3. Run the list check, then **deploy.** Edge and api both get `[new]`; from here the exposed key is worthless. Run

   ```
   node scripts/ops/candidate-key-probe.mjs --env staging --expect-signing <new kid> --retired <exposed kid>
   ```

   It fails as long as either Worker still knows the exposed key.
4. When the amnesty has passed, set `RELOGIN_AMNESTY_UNTIL` back to `0`. The next deploy ships it.
5. Record what happened (when, how it leaked, what the old key could have been used for) with the lead.

Going straight to `[new]` in one deploy is not faster: the api would sign with the old key until its secret is set,
and every login would fail in between.

## When something is wrong

**The probe says "different kids", or "the edge does not accept the kid the api signs with".** A Worker was rolled back
or a deploy stopped half way. Run the staging deploy again with the variables as they are: both Workers get the same
list. If the api's key itself is the old one, its list must hold that key again: deploy `[that key, new]` first.

**Never do that for an exposed key:** it would be accepted again. Either roll the api forward to the version that holds
the new key, or put a new key with `candidate-key-new.mjs --env staging --kid <another kid> --exposed`. That starts
although the Workers disagree, asks you to deploy the new key **alone**, with the amnesty, and then sets it. Logins fail
until it is done, as they already do. Skip the list check for that one deploy, which it would rightly refuse. Finish with the probe of Emergency step 3.

**A rollback in the Cloudflare dashboard** brings back that version's list, and for the api also its secret. Prefer a new
deploy of the older commit. After a dashboard rollback run the probe before anything else, with `--retired` for every
kid that was ever exposed.

**A failed secret put.** Run the probe. If the api still signs with the old kid, the new key is gone: deploy `[old]`
alone, then start again with another kid. **If the old key is exposed, do not deploy `[old]`:** start again at once with
another kid and `--exposed`. If it signs with the new kid, the put did work: go on with step 4.

**`candidate-key-new` says the secret is set, but the api does not sign with the new kid yet.** Wait a few minutes and run
the probe with `--expect-signing <new kid>`. When it passes, go on with step 4. Do not deploy `[new]` before that. If it
still fails after 10 minutes, treat it as a failed secret put.

**`candidate-key-new` says two keys are already live.** A rotation is unfinished: do its last steps first. If one of the
two is exposed, see Emergency.

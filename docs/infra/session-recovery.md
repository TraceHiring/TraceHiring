# A session whose results never arrived: alert and recovery

Spec: `specs/m3a-session-authority.md` §3.7, W1-14 and W1-19. For staging today; the same steps hold for production.

## What can happen

A candidate's session lives in its own Durable Object (`SessionDO`). When the session ends or is put on hold, the object
writes its evidence to R2 and sends a message to the mirror queue; the jobs Worker then fills the database. The object
retries for 24 hours (5 s, 15 s, 60 s, then every 5 minutes). After that it stops, logs `session.mirror_failed`, and
**keeps everything it holds**. If R2 took the files, the sweep replays them and nothing is lost. If R2 took nothing in
those 24 hours either, nothing outside the object says how the session ended.

## The alert

The jobs Worker's sweep runs every minute and lists every session that must be over (its deadline, all the time that
could have been given back, the grace, and 15 minutes more). If such a session has nothing usable in R2, the sweep
reports **`SessionStrandedError`** to Sentry (project `trace-workers`), usually within the hour and long before the object
gives up. It repeats at most every 3 hours per session until the session is recovered (sweep marks, W1-14).

| Signal | Where | Means |
| --- | --- | --- |
| `SessionStrandedError` | Sentry, project `trace-workers` | At least one session is over and has nothing to replay |
| `sweep.mirror_missing`, `sweep.mirror_invalid`, `sweep.mirror_mismatch` | Workers Logs of `trace-jobs-*` (level `warn`) | Which session: `orgId` and `data.sessionId` |
| `session.mirror_failed` | Workers Logs of `trace-edge-*` (level `error`) | The object has given up: it will not retry by itself |

The edge Worker has no error reporter by design (build-notes Q17), so `session.mirror_failed` is a log line only; the
Sentry error above covers the same sessions.

**Set up once per environment, before any real drive** (owner: founder and lead, at the M3a staging dispatch): a Sentry
issue alert on project `trace-workers` for events whose `error.type` equals `SessionStrandedError`, for new and for
returning issues, by email to the person on call, at most every 3 hours. Send Sentry's test notification and note the date
in `docs/infra/environments.md`.

## What to do

1. Find the session: Workers Logs of `trace-jobs-*`, event `sweep.mirror_missing`, fields `orgId` and `data.sessionId`.
2. Is R2 or the queue down? Check https://www.cloudflarestatus.com and the edge logs for `session.mirror_failed` with that
   `sessionId`.
   - **No `session.mirror_failed` yet:** the object is still retrying, every 5 minutes. Once R2 and the queue work again
     it recovers by itself. Do nothing to the session; check again after 10 minutes that `public.sessions` shows an end
     state for it.
   - **`session.mirror_failed` is there:** the object has stopped. Go on with step 3.
3. There is **no tool yet** that makes a stopped object deliver again. It is owed before the first real drive (owner:
   lead, M8 at the latest; `docs/milestones/M3a-summary.md`). Until then: never delete or migrate the `SessionDO`
   namespace, which holds the only copy, and tell the recruiter that the test is safe but delayed.
4. Never decide anything about the candidate from a missing result (rules 1 and 2): it is our fault, not a sign about
   them. If the test has to be taken again, the recruiter sends a new invitation.

## What the alert does not cover

- The database down: the sweep itself fails, which Sentry shows as an error of the scheduled run, and nothing is lost
  (the queue retries, then the sweep replays from R2).
- A session whose first messages were lost and whose invitation never became `started`: no sweep lists it. The line
  `session.mirror_failed` in the edge logs is then the only sign.

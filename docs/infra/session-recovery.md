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
reports **`SessionStrandedError`** to Sentry (project `trace-workers`): about 46 minutes after the session's deadline, long
before the object gives up. It repeats every 3 hours per session until the session is recovered (sweep marks, W1-14).

If the jobs Worker cannot even read R2, the sweep cannot tell whether a file is there: it then reports
**`SweepEnqueueError`** every minute instead, and `SessionStrandedError` only once reading works again. So an R2 outage
shows as `SweepEnqueueError` first.

| Signal | Where | Means |
| --- | --- | --- |
| `SessionStrandedError` | Sentry, project `trace-workers` | At least one session is over and has nothing to replay |
| `SweepEnqueueError` | Sentry, project `trace-workers` | The sweep could not read R2 or send to the queue; it tries again every minute |
| `SweepMarkError` | Sentry, project `trace-workers` | The sweep could not note what it has handled: until it can, it sends and reports the same sessions every minute, which is safe |
| `sweep.mirror_missing`, `sweep.mirror_invalid`, `sweep.mirror_mismatch` | Workers Logs of `trace-jobs-*` (level `warn`) | Which session: `orgId` and `data.sessionId` |
| `session.mirror_failed` | Workers Logs of `trace-edge-*` (level `error`) | The object has given up: it will not retry by itself |

The edge Worker has no error reporter by design (build-notes Q17), so `session.mirror_failed` is a log line only. The
Sentry error above covers the same sessions, with the exceptions at the end of this page.

**Set up once per environment, before any real drive** (owner: founder and lead, at the M3a staging dispatch): two Sentry
alerts on project `trace-workers`, by email to the person on call.

- `error.type` equals `SessionStrandedError`: on **every** event, by event count (1 or more in an hour), not "when a new
  issue is created". All of these errors are one Sentry issue, so an alert on new issues would stay silent about the
  second session.
- `error.type` equals `SweepEnqueueError`: 5 or more events in an hour.

Send Sentry's test notification for both and note the date in `docs/infra/environments.md`.

## What to do

1. Find the session: Workers Logs of `trace-jobs-*`, events `sweep.mirror_*`, fields `orgId` and `data.sessionId`. The
   event says which case it is.
2. **`sweep.mirror_missing`: nothing is in R2.** Is R2 or the queue down? Check https://www.cloudflarestatus.com and the
   edge logs for `session.mirror_failed` with that `sessionId`.
   - **No `session.mirror_failed`:** the object should still be retrying, every 5 minutes, and recovers by itself once R2
     and the queue work. Check after 15 minutes that `public.sessions` shows an end state. If it does not although both
     work, the object is not retrying (its alarm may be failing: look for errors of `trace-edge-*` at the same time):
     go on with step 4.
   - **`session.mirror_failed` is there:** the object has stopped. Go on with step 4.
3. **`sweep.mirror_invalid` or `sweep.mirror_mismatch`: a file is there and is wrong.** Waiting does not help: the object
   may count it as delivered. This is a fault in our code or a damaged file. Keep the R2 file as it is, do not edit or
   delete it, and go on with step 4.
4. A developer has to act: there is **no tool yet** that makes an object deliver again. It is owed before the first real
   drive (owner: lead, M8 at the latest; `docs/milestones/M3a-summary.md`). Until then: never delete or migrate the
   `SessionDO` namespace, which holds the complete copy, and tell the recruiter that the test is safe but delayed.
5. Never decide anything about the candidate from a missing result (rules 1 and 2): it is our fault, not a sign about
   them. If the test has to be taken again, the recruiter sends a new invitation.

## What the alert does not cover

- The database down: the sweep itself fails, which Sentry shows as an error of the scheduled run, and nothing is lost
  (the queue retries, then the sweep replays from R2).
- A session whose invitation never became `started`: no sweep lists it, so `SessionStrandedError` stays silent. Its start
  was stored by the object, but the API never recorded it, so **the candidate never got a session token and gave no
  answer**. What shows it instead:
  - its messages never left the object: `session.mirror_failed` in the edge logs;
  - its messages were delivered and refused: `queue.stage_failed` with that `sessionId` in the logs of `trace-jobs-*`, and
    the same error in Sentry, once per try. After 16 tries (about 2 hours) the message is in the dead-letter queue
    `trace-session-mirror-dlq-<env>`. That queue has no consumer, and Cloudflare deletes its messages after its
    retention time, so look at its size on every day with a drive (Cloudflare dashboard, Queues).

  What to do: in the database, the invitation is still `otp_verified`, has a `session_id`, and `public.sessions` has no
  row for it or one with no end. The object's clock started with that first try. While the test's time is not over,
  opening the link again goes on with the same session, and that start is recorded as usual. Once it is over, or the
  link has expired, the recruiter sends a new invitation: it is our fault, not the candidate's. Then find out why
  the API call failed (Workers Logs of `trace-api-*` at the start time). Never set the invitation to `started` by hand.
- A session on hold whose hold was recorded and whose late answers (the 15 minutes after the hold) were not: the database
  already shows it on hold, so no sweep lists it. Again only `session.mirror_failed` says it.

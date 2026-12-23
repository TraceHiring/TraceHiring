# M3a C4 writer brief: the candidate app (Wave 2)

Two writers share stream C4 (founder, 2026-12-22): **C4a** and **C4b**; your prompt says which you are. Goal: the candidate app survives an outage, a reload and a power cut without losing an
answer the candidate typed, shows honestly what is happening to their time, and handles a suspended session.

## Read first
1. `CLAUDE.md`; `docs/progress/m3a-wave0-drafts/writer-brief-common.md` (scope, method, commits; skip its Setup step 1 and
   lead decisions L1 to L5; use the co-author line given below).
2. `specs/m3a-session-authority.md`: §1.4 A-4 to A-7 and A-12, A-13; §1.7; §1.8 W1-6, W1-10 to W1-19 and **every W2 row**
   (they win over all other text); §3.2, §3.4, §3.6; §7; §9 E1, E2, E5, E9 to E13, E19, E20, E25 to E28; §14 AT-M3a-01, 02,
   30, 31.
3. The edge as merged: `workers/edge/src/session-core.ts` (`events`, `#running`, `#tail`, `#accept`, `attach`, `start`,
   `submit`), `routes-session.ts`, and the contracts in `packages/shared/src/contracts-candidate.ts`.
4. The app you change: `api.ts`, `App.tsx`, `flow.ts`, `session-store.ts`, `steps/RulesStep.tsx`, `copy.ts`, all of `test/`.

## Files you may change
`apps/candidate/src/**` except `photo/**`. Nothing else: contracts, edge, `package.json`, `e2e/**`, specs and docs are the
lead's; list what you need under “Lead asks”. In `candidate-guards.test.ts` and `security-hygiene.test.ts` you may add
assertions, never loosen one. `fake-indexeddb` is installed: import `fake-indexeddb/auto` in tests only.

### The split
| | C4a buffer and recovery | C4b screens and client |
| --- | --- | --- |
| Branch | `m3a/c4-buffer` | `m3a/c4-app` |
| Owns | `src/buffer/**` | everything else in `src/**` except `photo/**` and `buffer/**` |
| Items | 2, 4 and their tests | 1, 3, 5, 6, 7, 8 and their tests |

The seam is `src/buffer/types.ts` (lead's; neither writer edits it: a needed change is a message to the lead). C4b builds and
tests against small fakes of `SessionBuffer`, `OpenBuffer`, `DeleteStaleStores` and `Recover`, injected at one place
(`src/session-deps.ts`, C4b's), and wires the real ones when the lead says that `m3a/c4-buffer` is ready to be merged into
its branch. C4b then adds an integration test of the real buffer and recovery with the test page over a fake edge.

## What to build
1. **Client (`api.ts`).** `bufferKey(sessionToken, { key })` → `{ key }`. `start` and `attach` return `SessionStartAnswer`
   and `SessionAttachAnswer`: guards for the suspended start (with `tail` or null) and the suspended v1 and v2 views (no
   `streamId`, `items`, `answers`, `receipt`), and for `bufferKey` beside the view. Now required by the guards: an item's
   `nonce`, an ack's `ackStreamId` and `connectivity`, a view's `connectivity`. `suspended_awaiting_reschedule` is a session
   state. A `stream_closed` failure carries `ackSeq` and `streamId`; a body without them is `unexpected`.
2. **`buffer/`** (new; keep modules small):
   - `store.ts`: the only file that touches IndexedDB. Sealed records keyed by session, stream and `seq`; put, list per
     session in stream order (oldest stream first) then `seq`, delete up to a `seq`, replace a stream's records, delete a
     stream, wipe a session, delete sessions whose newest record is older than 4 h. Every call tolerates a browser that
     refuses IndexedDB (private mode, quota, blocked): it reports “not saving”, it never throws into the UI.
   - Crypto: AES-GCM, a 256-bit key generated in the browser and imported **non-extractable**, a random 96-bit IV per
     record, AAD exactly `sessionId|streamId|seq`. The raw key exists only while it is posted or imported: never in React
     state, storage, a log or an error. The server's answer is the key to use (another device may have set it, E25).
   - The buffer of a session: seals every unacknowledged event when it is queued, deletes what is acknowledged, caps at
     5 MB or 20,000 events. The stored records of a stream are always contiguous from its first unacknowledged event, with
     the same `seq` the edge will see: whenever the outbox drops or renumbers an unsent event, the stored copy changes in
     the same step. A record that does not decrypt ends that stream's usable tail; it is never sent.
3. **Outbox (`test/outbox.ts`).** `n` (the position's nonce) on every answer event. `seq` known when an event is queued.
   No compaction (W2-9). First event a heartbeat, after the held ones (W2-13). `stream_closed` and `suspended` end the
   stream with reasons of their own instead of retrying for ever. A batch waits for its records to be stored, at most 1 s
   (W2-10). Everything else its header describes stays: resend rules, refusals, 400/413, hand-over at a section transition
   (after a hand-over the old stream's stored records go, once the held events are stored under the new stream).
4. **Recovery**, one module used by all three callers (reload with a stored token; a new login on the same device; the open
   test page after an outage): the order of W2-8. Carry batches: at most 100 events, under the body cap, at most 4 a second,
   `{ streamId: <active>, origin: { streamId: <old> }, events }` on a running session, `streamId` = the origin on a
   suspended one. Answers to a carry:
   200 → delete up to `ackSeq` · `out_of_order` → go on from `ackSeq + 1` if the device has it, else drop that stream ·
   `stream_closed` naming the origin → drop that stream, never carry it again · `stream_closed` naming the active stream →
   attach again, keep the buffer · `suspended` → attach again and carry as a tail, or drop if the window is over ·
   `superseded` → “open in another window” · `closed` → the receipt through attach · 429 → wait `Retry-After` · network or
   503 → back off and go on · 400/413 → drop that stream (nothing of it can be delivered) and log a count only.
   On the open page the unacknowledged events in memory are carried even if the device could not store them.
   Another tab or device may be using the session: a superseded page stops and deletes nothing.
5. **Pause (`test/Test.tsx`, `Timer`, `SectionBar`).** W2-11. While paused the item is removed from the DOM, inputs and
   navigation are disabled, the clock does not run or announce, and §7's paused text shows as a polite status. On the first
   ack after a pause, or `stream_closed`: recovery, then the item returns on the same page and typing goes on. If
   `creditedSeconds` grew, show “Your time was paused for N min”. Also fix `timeUp`: it latches today and would auto-submit
   a session whose time was credited. A submit answered `stream_closed` or `suspended` goes the same way as an events batch,
   then the submit goes on if it was automatic or already confirmed.
6. **Suspended (`steps/SuspendedStep.tsx`, `flow.ts`, `App.tsx`, `RulesStep.tsx`).** §7's text; no score, outcome or
   rejection words. Reached from start, a reload, and mid-test. With a tail grant or an open window: attach, carry the tail,
   then the screen (show it at once if there is nothing to carry). A suspended view is never written over the stored
   session.
7. **Wipe** the session's store at the receipt and on a finished attach (W2-12); stale stores on app load. `bufferKey` never
   reaches `sessionStorage`: `saveSession` stores only its own three fields.
8. **Copy (`copy.ts`)**: §7's strings and the rules line of W2-14, word for word. “Keep this page open” when the device is
   not saving. English only.

## Tests (first, one commit per item; AT-M3a-31, the client half of AT-M3a-30)
- `buffer/buffer.test.ts`: round trip; two seals of one event differ; wrong session, stream or `seq` refused; tampered byte
  refused; raw records hold no typed text and no key; key not extractable; both caps; wipe at the receipt; a store of 3 h 59
  kept and of 4 h 01 deleted; refused IndexedDB tolerated; no key in the answer → posted again; another device's key adopted.
- `test/pause.test.tsx` (fake clock): item gone and inputs disabled at `tMaxAcked + 120 s`, not 1 s before; no pause when it
  would begin after the deadline; attach, carry, attach, unlock, in that order, on reconnect and on `stream_closed`; typing
  on after it on the same page; no auto-submit of a credited session; no section closes while paused.
- Recovery: each answer in item 4; a lost ack does not apply an edit twice; two older streams, oldest first; a carry cut
  short by another outage. Use a small fake edge that applies splices and dedupes by `seq` as `#accept` does, and compare
  its final text with what was typed. Add a property test (fast-check) over random edits, lost acks and outages: the final
  text equals the typed text.
- `steps/suspended.test.tsx`: the text, no outcome words, tail carried first, no token after the window.
- Every request body the fakes receive parses with the zod contracts (tests may import them).
- Existing tests stay; change an expectation only where a W2 ruling changes the behaviour, and say so in the commit body.

## Done when
`pnpm --filter @trace/candidate exec vitest run`, `typecheck` and `lint` are green, `pnpm --filter @trace/candidate build`
passes, and every item above has a test that fails without it. Commit at every green step on your branch, ending each
message with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Never push, never `--no-verify`, never run
supabase, `test:rls` or `pnpm verify`.

## Final report (under 600 words)
Final SHA; test counts; what was built per item; every existing expectation you changed and the ruling behind it; “Lead asks”,
“Choices”, “Questions”; anything not done or not tested.

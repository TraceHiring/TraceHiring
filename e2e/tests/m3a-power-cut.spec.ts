// AT-M3a-02 (specs/m3a-session-authority.md §14, A-12, A-13, E4, E19): a power cut on the device the candidate comes
// back to. The browser profile is a folder on disk: closing the browser and opening it on the same folder keeps
// IndexedDB and loses the tab with its sessionStorage and the in-memory key, as a power cut does.
//
// Variant A, in progress: `final.json` equals the typed text. The start answer after the cut shows what the edge had
// before the carry, so the rest can only have come from the device.
//
// Variant B, suspended inside the tail window. No R2 file holds the text of a suspended session, by design. Proven
// instead: `chain.ndjson` has one leaf per stored event, the hash of the whole event, salted for an answer with a secret
// of the session's object (FX-5), which the spec reads there. The spec makes the leaf of every edit the page sent and
// finds it in the chain; a refused edit has another leaf, and without the secret no leaf can be made. The edits found, in chain order, must
// make the typed text: before the return only the part typed online, afterwards all of it. `suspend.json`, the chain
// head and the `sessions` row have to agree with that chain.
//
// The resumes of variant B: the edge sends at most 3 codes in 10 minutes for one invitation (otp-core.ts), so three
// quick re-logins and the return are not possible. One quick re-login and two outages of just over 2 minutes use the
// three resumes.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { sha256Hex } from '../support/candidate.js';
import { OUTCOME_WORDS, visibleText, type CandidateUi } from '../support/candidate-ui.js';
import { poll, sleep } from '../support/http.js';
import {
  disconnectRows,
  expectChain,
  M3A_COPY,
  M3aRun,
  POLICY,
  setNetwork,
  typeAnswer,
  waitSessionRow,
  type ChainLine,
} from '../support/m3a.js';
import {
  addToAnswer,
  appliedEdits,
  applyEdit,
  expectAnswerShown,
  waitChoiceAcked,
  waitStart,
  waitTextAcked,
  type AppliedEvent,
} from '../support/m3a-devices.js';
import { MCQ_OPTIONS } from '../support/recruiter.js';
import { leafKeyOf } from '../support/session-object.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');

const SHAPE = { mcq: 1, written: 1, durationMinutes: 30 };
const ITEMS = 2;
const WRITTEN = 2;
/** One edit that inserts many characters, so that plain text in a stored record would be found. */
const PHRASE = ' and one phrase added in a single edit.';
/** apps/candidate/src/status/copy.ts: some changes were lost. */
const UNSAVED = 'Some of your latest changes may not have been saved.';

let run: M3aRun | undefined;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3A_POWER_CUT', 'E2E M3a power cut', SHAPE);
});
test.afterAll(() => run?.close());

// ---- the device ------------------------------------------------------------------------------------------------

interface Device {
  context: BrowserContext;
  /** The power goes, and the browser is opened again on the same profile. */
  cutAndRestore(): Promise<void>;
}

const powerOn = (folder: string): Promise<BrowserContext> =>
  chromium.launchPersistentContext(folder, {
    headless: true,
    viewport: { width: 1280, height: 720 },
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  });
const firstPage = async ({ context }: Device): Promise<Page> =>
  context.pages()[0] ?? (await context.newPage());

/** Runs `use` with a browser profile of its own, deleted afterwards: it holds a session token. */
const withDevice = async (use: (device: Device) => Promise<void>): Promise<void> => {
  const folder = mkdtempSync(path.join(tmpdir(), 'trace-e2e-device-'));
  try {
    const device: Device = {
      context: await powerOn(folder),
      async cutAndRestore() {
        await device.context.close();
        device.context = await powerOn(folder);
      },
    };
    try {
      await use(device);
    } finally {
      await device.context.close();
    }
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
};

/**
 * What the device keeps of a session, read raw. `odd`: another database or object
 * store, or a field or type a sealed record does not have (a key, say). The second database is the one for spoken answers
 * (M3b B-21): this test has none, so anything in it is odd.
 * `leaks`: one of `words` is in the clear in IndexedDB or web storage. `readable`: the scan does see what is in the
 * clear (the session id), so `leaks: false` means something.
 */
const deviceStore = (page: Page, sessionId: string, words: string[] = []) =>
  page.evaluate(
    async ({ sid, secrets }) => {
      const db = await new Promise<IDBDatabase | null>((resolve) => {
        const request = indexedDB.open('trace-candidate-buffer');
        // Not there: do not create it.
        request.onupgradeneeded = () => request.transaction?.abort();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      });
      if (db === null) {
        return { exists: false, rows: 0, edits: 0, odd: false, leaks: false, readable: false };
      }
      // Nowhere else to hide a key or a text: these two databases, these stores.
      const databases = (await indexedDB.databases()).map((d) => d.name).sort();
      const places = [...databases, ...db.objectStoreNames].join(' ');
      const spoken = await new Promise<IDBDatabase | null>((resolve) => {
        const request = indexedDB.open('trace-candidate-voice');
        request.onupgradeneeded = () => request.transaction?.abort();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      });
      const recordings = await Promise.all(
        [...(spoken?.objectStoreNames ?? [])].map(
          (name) =>
            new Promise<string>((resolve, reject) => {
              const request = spoken?.transaction(name).objectStore(name).count();
              if (request === undefined) return resolve('gone');
              request.onsuccess = () => resolve(`${name} ${request.result}`);
              request.onerror = () => reject(new Error('counting the recordings failed'));
            }),
        ),
      );
      spoken?.close();
      const all = (store: string) =>
        new Promise<Record<string, unknown>[]>((resolve, reject) => {
          const request = db.transaction(store).objectStore(store).getAll();
          request.onsuccess = () => resolve(request.result as Record<string, unknown>[]);
          request.onerror = () => reject(new Error('reading the device store failed'));
        });
      const mine = (row: Record<string, unknown>) => row['sessionId'] === sid;
      const everyRow = [...(await all('streams')), ...(await all('records'))];
      const streams = (await all('streams')).filter(mine);
      const records = (await all('records')).filter(mine);
      db.close();
      const latin = new TextDecoder('latin1');
      const plain = (value: unknown): string =>
        value instanceof ArrayBuffer || value instanceof Uint8Array
          ? latin.decode(value)
          : JSON.stringify(value);
      const dump = [
        ...[...streams, ...records].flatMap((row) => Object.values(row).map(plain)),
        JSON.stringify({ ...localStorage }),
        JSON.stringify({ ...sessionStorage }),
      ].join('\n');
      const only = (rows: Record<string, unknown>[], keys: string) =>
        rows.every((row) => Object.keys(row).every((key) => keys.split(' ').includes(key)));
      const sealed = records.every(
        ({ data, iv }) =>
          data instanceof ArrayBuffer && iv instanceof Uint8Array && iv.byteLength === 12,
      );
      return {
        exists: true,
        rows: streams.length + records.length,
        edits: records.filter((row) => row['edit'] === true).length,
        odd:
          places !== 'trace-candidate-buffer trace-candidate-voice records streams' ||
          recordings.join() !== 'pieces 0,takes 0' ||
          // This device has seen one session: a row of any other is something hidden.
          !everyRow.every(mine) ||
          !sealed ||
          !only(streams, 'sessionId streamId rank events bytes touched dropped') ||
          !only(records, 'sessionId streamId seq iv data edit'),
        leaks: secrets.some((word) => dump.includes(word)),
        readable: dump.includes(sid),
      };
    },
    { sid: sessionId, secrets: words },
  );

/** Offline, then a few keys and one long edit; returns once the device holds exactly those edits, sealed. */
const typeOffline = async (ui: CandidateUi, sessionId: string, word: string) => {
  const offlineAt = await setNetwork(ui.page, false);
  const keys = await typeAnswer(ui, ` ${word}`);
  await ui.page.keyboard.insertText(PHRASE);
  const edits = keys.length + 1;
  await expect
    .poll(async () => (await deviceStore(ui.page, sessionId)).edits, { timeout: 15_000 })
    .toBe(edits);
  const words = [PHRASE.trim(), 'answer.text', 'bufferKey'];
  const store = await deviceStore(ui.page, sessionId, words);
  expect(store).toMatchObject({ exists: true, odd: false, leaks: false, readable: true });
  return { offlineAt, typed: keys + PHRASE, edits };
};

// ---- what the page sent ----------------------------------------------------------------------------------------

/** The stream the page is sending on: that of its newest batch that carried nothing. */
const liveStream = (ui: CandidateUi): string => {
  const last = ui.net.batches.filter((b) => b.originId === null).at(-1);
  if (last === undefined) throw new Error('the page has sent no batch of its own');
  return last.streamId;
};

/** What the page carried of an older stream: how many events, how many text edits, how many refused. */
const carriedOf = (ui: CandidateUi, streamId: string) => {
  const batches = ui.net.batches.filter((b) => b.originId === streamId);
  const kinds = new Map(batches.flatMap((b) => b.events.map((e) => [e.seq, e.kind] as const)));
  return {
    sentOn: [...new Set(batches.map((b) => b.streamId))],
    events: kinds.size,
    edits: [...kinds.values()].filter((kind) => kind === 'answer.text').length,
    refused: batches.flatMap((b) => b.refusedSeqs).length,
  };
};

/** Question 1 answered and acknowledged, question 2 open. */
const answerChoice = async (ui: CandidateUi): Promise<void> => {
  await ui.option(MCQ_OPTIONS[1]).check();
  await waitChoiceAcked(ui, 1, 'b');
  await ui.button('Next question').click();
  await expect(ui.question(WRITTEN, ITEMS)).toBeVisible();
};

// ---- the chain -------------------------------------------------------------------------------------------------

/** §3.5, FX-5: the leaf of an applied answer edit: flat, keys sorted, the serve nonce as its hash, salted. */
const leafOf = (
  { n = '', ...event }: AppliedEvent,
  gseq: number,
  at: string,
  leafKey: string,
): string => {
  const salt = sha256Hex(`${leafKey}\n${gseq}`);
  const fields = { ...event, gseq, tServer: at, nSha256: sha256Hex(n), salt };
  const sorted = Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : 1));
  return sha256Hex(JSON.stringify(Object.fromEntries(sorted)));
};

/** The written answer from the edits the chain attests as applied, in the order the server stored them. */
const attestedText = (
  lines: readonly ChainLine[],
  uis: readonly CandidateUi[],
  leafKey: string,
): string => {
  const sent = appliedEdits(uis, WRITTEN);
  let text = '';
  for (const line of lines) {
    if (line.kind !== 'batch') continue;
    const { streamId, fromGseq, leaves } = line as unknown as {
      streamId: string;
      fromGseq: number;
      leaves: string[];
    };
    leaves.forEach((leaf, k) => {
      const at = sent.findIndex(
        (e) => e.streamId === streamId && leafOf(e, fromGseq + k, line.at, leafKey) === leaf,
      );
      if (at < 0) return;
      for (const edit of sent.splice(at, 1)) text = applyEdit(text, edit);
    });
  }
  return text;
};
const hasCarry = (lines: readonly ChainLine[], streamId: string): boolean =>
  lines.some((l) => l.kind === 'batch' && l['origin'] === true && l['streamId'] === streamId);
const lastGseq = (lines: readonly ChainLine[]): number =>
  Math.max(0, ...lines.map((l) => (typeof l['toGseq'] === 'number' ? l['toGseq'] : 0)));

// ---- variant A -------------------------------------------------------------------------------------------------

const inProgress = (m3a: M3aRun) =>
  withDevice(async (device) => {
    const invitation = await m3a.invite('power-cut-a');
    const before = await m3a.candidate(await firstPage(device));
    const { sessionId } = (await m3a.enter(before, invitation)).view;
    const codeAt = Date.now();
    await answerChoice(before);
    const online = await addToAnswer(before, 'Typed while online');
    await waitTextAcked([before], WRITTEN, online);
    const cut = liveStream(before);
    const offline = await typeOffline(before, sessionId, 'offline words');
    const typed = online + offline.typed;
    await device.cutAndRestore();

    const after = await m3a.candidate(await firstPage(device));
    await m3a.comeBack(after, invitation, codeAt);
    const { view } = await waitStart(after);
    expect(view.sessionId).toBe(sessionId);
    // Answered before anything was carried: the edge had the online part and nothing of the rest.
    const had = view.answers.find((a) => a.position === WRITTEN)?.text;
    expect(had === online).toBe(true);
    await expect(after.question(1, ITEMS)).toBeVisible({ timeout: 30_000 });
    await expect(after.option(MCQ_OPTIONS[1])).toBeChecked();
    await after.button('Next question').click();
    await expectAnswerShown(after, typed);
    await expect(after.page.getByText(M3A_COPY.notRestored)).toHaveCount(0);
    expect(carriedOf(after, cut)).toMatchObject({ edits: offline.edits, refused: 0 });

    const whole = typed + (await addToAnswer(after, ' Then a little more.'));
    await waitTextAcked([before, after], WRITTEN, whole);
    await after.submit();
    // The store is there and has nothing of this session, not even the marks of its streams.
    await expect
      .poll(async () => {
        const { exists, rows } = await deviceStore(after.page, sessionId);
        return { exists, rows };
      })
      .toEqual({ exists: true, rows: 0 });

    const row = await waitSessionRow(sessionId, 'final', 60_000, (r) => r.state !== 'in_progress');
    expect(row).toMatchObject({
      state: 'submitted',
      submit_kind: 'candidate',
      relogin_count: 1,
      // The quick return consumed a resume and gave no time (A-5).
      credited_resumes: 1,
      credited_seconds: 0,
      outage_count: 0,
      paused_edit_refusals: 0,
      nonce_mismatches: 0,
      clock_regressions: 0,
    });
    expect(disconnectRows(sessionId)).toEqual([]);
    const final = await m3a.finalAnswers(sessionId);
    expect([...final.keys()]).toEqual([1, WRITTEN]);
    expect(final.get(1)?.choice === 'b').toBe(true);
    expect(final.get(WRITTEN)?.text === whole).toBe(true);
    const lines = await m3a.chain(sessionId);
    expectChain(sessionId, lines, row.chain_head);
    expect(hasCarry(lines, cut)).toBe(true);
    expect(attestedText(lines, [before, after], leafKeyOf(sessionId)) === whole).toBe(true);
    // The chain alone tells nobody what was typed.
    expect(attestedText(lines, [before, after], '0'.repeat(64))).toBe('');
  });

// ---- variant B -------------------------------------------------------------------------------------------------

interface Authority {
  chainHead: string;
  chainLength: number;
  lastEventSeq: number;
  tails: { streamId: string; events: number; delaySeconds: number }[];
}
const suspension = async (m3a: M3aRun, sessionId: string) => {
  const { state, authority } = await m3a.suspension(sessionId);
  return { state, authority: authority as unknown as Authority };
};

/** Offline until the server has to count an outage, then back on the same page: uses one resume. */
const creditedOutage = async (ui: CandidateUi, resumes: number): Promise<void> => {
  const offlineAt = await setNetwork(ui.page, false);
  await sleep(offlineAt + (POLICY.pauseAfterSeconds + 2) * 1_000 - Date.now());
  await setNetwork(ui.page, true);
  await poll('the credited outage', { timeoutMs: 45_000, everyMs: 200 }, () => {
    const last = ui.net.attaches.at(-1)?.view.connectivity?.creditedResumes;
    return Promise.resolve(last === resumes ? true : undefined);
  });
};

const suspendedInTheTailWindow = (m3a: M3aRun) =>
  withDevice(async (device) => {
    const invitation = await m3a.invite('power-cut-b');
    const first = await m3a.candidate(await firstPage(device));
    const { sessionId } = (await m3a.enter(first, invitation)).view;
    const firstCodeAt = Date.now();
    await answerChoice(first);
    let online = await addToAnswer(first, 'Typed on the first page');
    await waitTextAcked([first], WRITTEN, online);

    await creditedOutage(first, 1);
    await expectAnswerShown(first, online);
    // A new tab has no stored session: the candidate logs in again, which uses the second resume.
    const tab = await device.context.newPage();
    await first.page.close();
    const second = await m3a.candidate(tab);
    await m3a.comeBack(second, invitation, firstCodeAt);
    const secondCodeAt = Date.now();
    expect((await waitStart(second)).view.connectivity.creditedResumes).toBe(2);
    await expect(second.question(1, ITEMS)).toBeVisible({ timeout: 30_000 });
    await second.button('Next question').click();
    await expectAnswerShown(second, online);
    await creditedOutage(second, POLICY.resumesMax);
    await expectAnswerShown(second, online);

    online += await addToAnswer(second, ', then on the second');
    await waitTextAcked([first, second], WRITTEN, online);
    const cut = liveStream(second);
    const offline = await typeOffline(second, sessionId, 'offline');
    const typed = online + offline.typed;
    await device.cutAndRestore();

    await sleep(offline.offlineAt + POLICY.pauseAfterSeconds * 1_000 - Date.now());
    const stopped = await waitSessionRow(
      sessionId,
      'suspended',
      90_000,
      (r) => r.state !== 'in_progress',
    );
    expect(stopped.state).toBe('suspended_awaiting_reschedule');
    const early = await suspension(m3a, sessionId);
    const earlyLines = await m3a.chain(sessionId);
    expectChain(sessionId, earlyLines, early.authority.chainHead);
    // Nothing typed after the network went has reached the server.
    const leafKey = leafKeyOf(sessionId);
    expect(attestedText(earlyLines, [first, second], leafKey) === online).toBe(true);
    expect(early.authority.tails.some((t) => t.streamId === cut)).toBe(false);

    const back = await m3a.candidate(await firstPage(device));
    await m3a.comeBack(back, invitation, secondCodeAt);
    await expect(back.heading(M3A_COPY.onHold)).toBeVisible({ timeout: 30_000 });
    expect(await visibleText(back.page)).not.toMatch(OUTCOME_WORDS);
    await expect(back.page.getByText(UNSAVED)).toHaveCount(0);
    await expect(back.page.getByText(M3A_COPY.notRestored)).toHaveCount(0);
    await expect(back.page.getByLabel('Your answer')).toHaveCount(0);
    // A tail grant, not a session: no live view, and an attach that opens no stream.
    expect(back.net.state.start === null).toBe(true);
    expect(back.net.attaches.length).toBeGreaterThan(0);
    for (const { view } of back.net.attaches) {
      expect(view.state).toBe('suspended_awaiting_reschedule');
      expect(view.streamId).toBeUndefined();
    }
    const carried = carriedOf(back, cut);
    expect(carried).toMatchObject({ sentOn: [cut], edits: offline.edits, refused: 0 });
    expect((await deviceStore(back.page, sessionId)).edits).toBe(0);

    // A later tail batch is written at most a minute after the one before.
    const tailEvents = ({ tails }: Authority) =>
      tails.filter((t) => t.streamId === cut).reduce((sum, t) => sum + t.events, 0);
    const late = await poll('the tail', { timeoutMs: 90_000, everyMs: 1_000 }, async () => {
      const now = await suspension(m3a, sessionId);
      return tailEvents(now.authority) >= carried.events ? now : undefined;
    });
    expect(late.state).toBe('suspended_awaiting_reschedule');
    expect(tailEvents(late.authority)).toBe(carried.events);
    for (const tail of late.authority.tails) {
      expect(tail.delaySeconds).toBeGreaterThanOrEqual(0);
      expect(tail.delaySeconds).toBeLessThanOrEqual(POLICY.tailWindowSeconds);
    }
    const lines = await m3a.chain(sessionId);
    expectChain(sessionId, lines, late.authority.chainHead);
    expect(lines.length).toBe(late.authority.chainLength);
    expect(lastGseq(lines)).toBe(late.authority.lastEventSeq);
    expect(late.authority.lastEventSeq).toBeGreaterThan(early.authority.lastEventSeq);
    expect(hasCarry(lines, cut)).toBe(true);
    expect(attestedText(lines, [first, second, back], leafKey) === typed).toBe(true);

    const row = await waitSessionRow(
      sessionId,
      'the tail mirrored',
      60_000,
      (r) => r.chain_head === late.authority.chainHead,
    );
    expect(row).toMatchObject({
      state: 'suspended_awaiting_reschedule',
      submit_kind: null,
      submitted_at: null,
      // The login on the suspended session counts nothing.
      relogin_count: 1,
      credited_resumes: POLICY.resumesMax,
      outage_count: 3,
      paused_edit_refusals: 0,
      nonce_mismatches: 0,
      clock_regressions: 0,
    });
    const outages = disconnectRows(sessionId);
    expect(outages.map((o) => [o.seq, o.credited, o.ended_by])).toEqual([
      [1, true, 'contact'],
      [2, true, 'contact'],
      [3, false, 'suspend'],
    ]);
    const credited = outages.filter((o) => o.credited).reduce((sum, o) => sum + o.seconds, 0);
    expect(row.credited_seconds).toBe(credited);
    expect(Date.parse(row.server_deadline_at) - Date.parse(row.started_at)).toBe(
      (SHAPE.durationMinutes * 60 + credited) * 1_000,
    );
    // Suspended exactly 2 minutes after the last contact, which was just before the network went.
    const last = outages[2];
    const suspendedAt = Date.parse(row.suspended_at ?? '');
    const lastContact = Date.parse(last?.started_at ?? '');
    expect(last?.seconds).toBe(POLICY.pauseAfterSeconds);
    expect(Date.parse(last?.ended_at ?? '')).toBe(suspendedAt);
    expect(suspendedAt - lastContact).toBe(POLICY.pauseAfterSeconds * 1_000);
    expect(lastContact).toBeLessThanOrEqual(offline.offlineAt + 1_000);
    expect(lastContact).toBeGreaterThan(offline.offlineAt - 20_000);
    // It waits for a person: nobody submitted it.
    expect((await m3a.evidence(sessionId, 'final.json')) === null).toBe(true);
  });

test('AT-M3a-02: what was typed before a power cut is kept, in progress and on hold', async () => {
  test.setTimeout(660_000);
  if (run === undefined) throw new Error('the run is not open');
  const m3a = run;
  // Side by side: variant B mostly waits for real time to pass. Both always run to their end.
  const ends = await Promise.allSettled([
    test.step('A: back within the limits', () => inProgress(m3a)),
    test.step('B: back when suspended, inside the tail window', () =>
      suspendedInTheTailWindow(m3a)),
  ]);
  const failures = ends.flatMap((end) => (end.status === 'rejected' ? [String(end.reason)] : []));
  expect(failures).toEqual([]);
});

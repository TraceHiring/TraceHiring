// What the M3b specs about spoken answers share (specs/m3b-candidate-experience.md B-15 to B-21, §4.4): the copy they wait for, a
// recording made the way a person does it, every piece the page sent with what the edge answered, and proof read from where
// the server keeps it: the recordings in the local R2 bucket and their rows in the database. Local stack only, synthetic
// sound only; no message here holds a token, a link or a code.
import { expect, type Locator, type Page, type Request } from '@playwright/test';
import { createHash } from 'node:crypto';
import { cameraRecord, type CandidateUi } from './candidate-ui.js';
import { readDb } from './db.js';
import { env, poll, sleep } from './http.js';
import type { M3aRun } from './m3a.js';
import type { Invitation } from './recruiter.js';

/** apps/candidate/src/voice/copy.ts, test/copy.ts and status/copy.ts, typed by hand: a change to that copy is a change here. */
export const VOICE_COPY = {
  ready: 'I’m ready',
  stop: 'Stop and save',
  saved: 'Saved',
  cut: /^This recording stopped when the page was closed or reloaded\./,
  again: 'Record again with a new question',
  interruptedOffer:
    'The connection was lost while you were speaking. What you said until then is saved. If you like, you can record your answer again once, with a new question.',
  slowOffer: /^Saving this answer is taking longer than it should/,
  uploadSending: 'Your spoken answers are still being saved. Keep this page open.',
  uploadDone: 'Your spoken answers are saved.',
} as const;

/** The integrity presets (supabase/migrations/20261023020000_m1_tests.sql), as `PUT …/tests/:id/integrity` takes them. */
const COMMON = {
  ...{ calibration_warmup: 'on', typing_provenance: 'on', explain_probe: 'off' },
  ...{ integrity_review_scope: 'shortlist_only', accommodations: 'on', id_verification: 'off' },
} as const;
export const STANDARD = {
  presetKey: 'standard',
  values: {
    ...COMMON,
    ...{ burst_after_tab: 'on', fullscreen_tab_focus: 'warn_first', single_screen: 'off' },
    ...{ camera_face_presence: 'on', mic_speech_presence: 'off', question_copy: 'on' },
    paste_written: 'allowed_logged',
  },
} as const;
export const STRICT = {
  presetKey: 'strict',
  values: {
    ...COMMON,
    ...{ burst_after_tab: 'on', fullscreen_tab_focus: 'on', single_screen: 'on' },
    ...{ camera_face_presence: 'on', mic_speech_presence: 'on', question_copy: 'on' },
    ...{ explain_probe: 'on', paste_written: 'blocked' },
  },
} as const;

export const sha256Of = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

// ---- what the page sends ---------------------------------------------------------------------------------------------

/** One `PUT /v1/session/voice/:position/:attempt/:chunk`; a piece that is sent again is here again. */
export interface Piece {
  position: number;
  attempt: number;
  chunk: number;
  mime: string;
  /** What the page says the body hashes to. */
  sha256: string;
  body: Buffer;
  sentAt: number;
  /** When the answer was here, and its status; null while there is none, or when the request failed. */
  answeredAt: number | null;
  status: number | null;
  /** From the first byte on its way to the first byte of the answer. */
  tookMs: number | null;
}
/** An attempt as the edge last told the page (`voice[]` of an ack or a view). */
export interface AttemptView {
  position: number;
  attempt: number;
  state: string;
  retakeOffered: boolean;
}
export interface VoiceWatch {
  pieces: Piece[];
  /** Every list the edge sent, oldest first. */
  views: AttemptView[][];
}

const PIECE_PATH = /^\/v1\/session\/voice\/(\d+)\/(\d+)\/(\d+)$/;

/** Call before the first navigation. It goes on over reloads. */
export const watchVoice = (page: Page): VoiceWatch => {
  const pieces: Piece[] = [];
  const views: AttemptView[][] = [];
  const byRequest = new Map<Request, Piece>();
  page.on('request', (req) => {
    if (req.method() !== 'PUT') return;
    const [, position, attempt, chunk] = PIECE_PATH.exec(new URL(req.url()).pathname) ?? [];
    if (position === undefined) return;
    const piece: Piece = {
      ...{ position: Number(position), attempt: Number(attempt), chunk: Number(chunk) },
      mime: req.headers()['content-type'] ?? '',
      sha256: req.headers()['x-chunk-sha256'] ?? '',
      body: req.postDataBuffer() ?? Buffer.alloc(0),
      ...{ sentAt: Date.now(), answeredAt: null, status: null, tookMs: null },
    };
    byRequest.set(req, piece);
    pieces.push(piece);
  });
  page.on('response', (res) => {
    const req = res.request();
    const piece = byRequest.get(req);
    if (piece !== undefined) {
      piece.answeredAt = Date.now();
      piece.status = res.status();
      const { requestStart, responseStart } = req.timing();
      if (requestStart >= 0 && responseStart >= 0) piece.tookMs = responseStart - requestStart;
      return;
    }
    const path = new URL(res.url()).pathname;
    if (res.status() !== 200 || !/^\/v1\/session\/(events|attach|start)$/.test(path)) return;
    void res
      .json()
      .then((body: unknown) => {
        const { voice, view } = body as {
          voice?: AttemptView[];
          view?: { voice?: AttemptView[] };
        };
        const told = voice ?? view?.voice;
        if (told !== undefined) views.push(told);
      })
      .catch(() => undefined);
  });
  return { pieces, views };
};

/** The pieces of one recording that the edge took, in order, each once. */
export const takenPieces = (watch: VoiceWatch, position: number, attempt = 1): Piece[] => {
  const taken = new Map<number, Piece>();
  for (const p of watch.pieces) {
    if (p.position === position && p.attempt === attempt && p.status === 200) taken.set(p.chunk, p);
  }
  return [...taken.values()].sort((a, b) => a.chunk - b.chunk);
};

// ---- recording -------------------------------------------------------------------------------------------------------

export const voiceItem = (page: Page): Locator => page.getByTestId('voice-item');

/** "I'm ready", and the recording runs. */
export const beginRecording = async (ui: CandidateUi): Promise<void> => {
  await ui.button(VOICE_COPY.ready).click();
  await expect(voiceItem(ui.page)).toHaveAttribute('data-phase', 'recording');
};

/** Waits until the clock of the running recording shows at least so many seconds. */
export const recordUntil = async (ui: CandidateUi, seconds: number): Promise<void> => {
  const clock = ui.page.getByTestId('voice-clock');
  await expect
    .poll(
      async () => {
        const [, m, s] =
          /^Recording, (\d+):(\d\d) of /.exec((await clock.textContent()) ?? '') ?? [];
        return m === undefined ? -1 : Number(m) * 60 + Number(s);
      },
      { timeout: (seconds + 15) * 1_000, intervals: [250] },
    )
    .toBeGreaterThanOrEqual(seconds);
};

/** "Stop and save"; returns when it was pressed. */
export const stopRecording = async (ui: CandidateUi): Promise<number> => {
  const at = Date.now();
  await ui.button(VOICE_COPY.stop).click();
  return at;
};

export const expectSaved = (ui: CandidateUi, timeout = 30_000): Promise<void> =>
  expect(voiceItem(ui.page).getByText(VOICE_COPY.saved, { exact: true })).toBeVisible({ timeout });

/** From "I'm ready" to "Saved". */
export const answerBySpeaking = async (ui: CandidateUi, seconds: number): Promise<number> => {
  await beginRecording(ui);
  await recordUntil(ui, seconds);
  const stoppedAt = await stopRecording(ui);
  await expectSaved(ui);
  return stoppedAt;
};

/** No camera and no microphone is on in this page. */
export const expectAllTracksOff = async (page: Page): Promise<void> => {
  const live = async () =>
    (await cameraRecord(page)).tracks.filter((t) => t.readyState !== 'ended').map((t) => t.kind);
  await expect.poll(live).toEqual([]);
};

// ---- what the server keeps -------------------------------------------------------------------------------------------

const objectsUrl = () =>
  `${env('E2E_EDGE_URL')}/cdn-cgi/local/explorer/api/r2/buckets/trace-evidence-dev/objects`;

/** The keys under a prefix of the evidence bucket. */
export const storedKeys = async (prefix: string): Promise<string[]> => {
  const res = await fetch(`${objectsUrl()}?prefix=${encodeURIComponent(prefix)}&per_page=200`);
  if (res.status !== 200) throw new Error(`listing the bucket: HTTP ${res.status}`);
  const list = (await res.json()) as {
    result: { key: string }[];
    result_info: { is_truncated: string };
  };
  if (list.result_info.is_truncated === 'true') throw new Error('listing the bucket: too many');
  return list.result.map((o) => o.key).sort();
};

/** An object's bytes, or null while it is not there. */
export const storedBytes = async (key: string): Promise<Buffer | null> => {
  const res = await fetch(`${objectsUrl()}/${encodeURIComponent(key)}`);
  if (res.status === 404) return null;
  if (res.status !== 200) throw new Error(`reading a stored object: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
};

/** A recording as the database has it: the row in `media_objects` with the place and the attempt of its question. */
export interface VoiceRow {
  r2_key: string;
  sha256: string;
  bytes: number;
  mime: string;
  duration_ms: number;
  complete: boolean;
  /** In the section's own draw. */
  position: number;
  attempt: number;
  section_id: string;
  item_version_id: string;
  retake_reason: string | null;
  /** When the row was written. */
  created_at: string;
}
export const voiceRows = (sessionId: string): VoiceRow[] =>
  readDb(
    `select to_jsonb(x) from (
       select m.r2_key, m.sha256, m.bytes, m.mime, m.duration_ms, m.complete, m.created_at,
              i.position, i.attempt, i.section_id, i.item_version_id, i.retake_reason
       from public.media_objects m
       join public.session_items i on i.org_id = m.org_id and i.id = m.session_item_id
       where m.session_id = :'sid' and m.kind = 'voice_answer_audio'
       order by i.position, i.attempt) x;`,
    { sid: sessionId },
    'reading the recordings',
  ).map((line) => JSON.parse(line) as VoiceRow);

/** The rows once there are so many: they come with the session's last message. */
export const waitVoiceRows = (
  sessionId: string,
  count: number,
  timeoutMs = 60_000,
): Promise<VoiceRow[]> =>
  poll(`${count} recordings in the database`, { timeoutMs, everyMs: 1_000 }, async () => {
    const rows = voiceRows(sessionId);
    return rows.length >= count ? rows : undefined;
  });

/** WebM files begin with this (B-17 b). */
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);

/**
 * The stored recording is what the page recorded: the object holds the taken pieces one after the other, byte for byte, under the
 * key of its place, and its row has that hash and size.
 */
export const expectStoredWhole = async (
  ids: { orgId: string; sessionId: string },
  row: VoiceRow,
  pieces: readonly Piece[],
): Promise<void> => {
  const place = `${row.section_id}-${row.position}-${row.attempt}`;
  expect(row.r2_key).toBe(`media/${ids.orgId}/${ids.sessionId}/voice/${place}.webm`);
  expect(row).toMatchObject({ complete: true, mime: 'audio/webm;codecs=opus' });
  expect(pieces.map((p) => p.chunk)).toEqual(pieces.map((_p, k) => k));
  for (const p of pieces) expect(sha256Of(p.body)).toBe(p.sha256);
  const whole = Buffer.concat(pieces.map((p) => p.body));
  const object = await storedBytes(row.r2_key);
  if (object === null) throw new Error('the recording is not in the bucket');
  expect(object.subarray(0, 4).equals(WEBM)).toBe(true);
  expect(object.length).toBe(whole.length);
  expect(sha256Of(object)).toBe(sha256Of(whole));
  expect(row).toMatchObject({ sha256: sha256Of(object), bytes: object.length });
};

/** When a recording was whole, by the clock of the session's object: from the chain, which is written at the very end. */
export const completeAt = async (
  run: M3aRun,
  sessionId: string,
  position: number,
  attempt = 1,
): Promise<number> => {
  const line = (await run.chain(sessionId, 60_000)).find(
    ({ kind, data }) =>
      kind === 'voice_complete' && data?.['position'] === position && data['attempt'] === attempt,
  );
  if (line === undefined) throw new Error('the recording was never complete');
  return Date.parse(line.at);
};

/** What the edge said last of an attempt. */
export const attemptNow = (watch: VoiceWatch, position: number, attempt: number) =>
  watch.views.at(-1)?.find((a) => a.position === position && a.attempt === attempt);

// ---- a slow or absent network ----------------------------------------------------------------------------------------

/** 512 kbit/s in bytes, the gate's upload speed (AT-M3b-01, DC-M3b-1). */
export const UPLOAD_BYTES_PER_SECOND = 64_000;

/**
 * Holds this page's upload to the gate's speed, and takes the network away and gives it back. One switch for both: Playwright's
 * `setOffline` sets the same thing in Chromium and would lift the limit.
 */
export const slowUpload = async (page: Page): Promise<{ online(on: boolean): Promise<void> }> => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  const online = async (on: boolean): Promise<void> => {
    await cdp.send('Network.emulateNetworkConditions', {
      ...{ offline: !on, latency: 0, downloadThroughput: -1 },
      uploadThroughput: UPLOAD_BYTES_PER_SECOND,
    });
  };
  await online(true);
  return { online };
};

/**
 * DC-M3b-1 against the local edge: how long 1 MiB takes from this page, as four pieces of the largest size. They name no
 * question, so the edge reads each one and refuses it.
 */
export const measureUpload = (page: Page, sessionToken: string) =>
  page.evaluate(
    async ({ origin, token }) => {
      const body = new Uint8Array(262_144);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
      const hash = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
      const statuses: number[] = [];
      const from = performance.now();
      for (let k = 0; k < 4; k += 1) {
        const res = await fetch(`${origin}/v1/session/voice/999/1/${k}`, {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'audio/webm;codecs=opus',
            'x-chunk-sha256': hash,
          },
          body,
        });
        await res.text();
        statuses.push(res.status);
      }
      return { bytes: 4 * body.length, ms: Math.round(performance.now() - from), statuses };
    },
    { origin: new URL(env('E2E_EDGE_URL')).origin, token: sessionToken },
  );

/** No piece of this attempt reaches the edge until the returned function is called. Everything else does. */
export const holdPieces = async (page: Page, position: number, attempt: number) => {
  const pieces = new RegExp(`/v1/session/voice/${position}/${attempt}/\\d+$`);
  await page.route(pieces, (route) => route.abort('connectionfailed'));
  return () => page.unroute(pieces);
};

/** The question's own text. */
export const prompt = async (page: Page): Promise<string> => {
  const text = page.getByText(/\[synthetic\] .* tell the caller/);
  await expect(text).toBeVisible();
  return (await text.textContent()) ?? '';
};

// ---- the status page (B-29, AT-M3b-20) ---------------------------------------------------------------------------------

/** "1 minute 5 seconds", as the page words a length (apps/candidate/src/status/StatusFacts.tsx). */
const lengthOf = (ms: number): string => {
  const all = Math.round(ms / 1_000);
  const [m, s] = [Math.floor(all / 60), all % 60];
  const words = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  return [m > 0 ? words(m, 'minute') : '', s > 0 || m === 0 ? words(s, 'second') : '']
    .filter(Boolean)
    .join(' ');
};

/**
 * From the last screen of a test to the status page. The edge sends a new code at the earliest 30 s after the last one, so this
 * may wait for that.
 */
export const openStatus = async (
  run: M3aRun,
  ui: CandidateUi,
  invitation: Invitation,
  lastCodeAt: number,
): Promise<void> => {
  await ui.button('Check your status or withdraw').click();
  await sleep(Math.max(0, lastCodeAt + 31_000 - Date.now()));
  await run.sendCode(ui, invitation);
  await expect(ui.page.getByRole('term').filter({ hasText: 'What is stored' })).toBeVisible();
};

/** The page names the start photo and every recording, and these are exactly the objects that the bucket holds of the session. */
export const expectInventory = async (
  page: Page,
  ids: { orgId: string; sessionId: string },
  rows: readonly VoiceRow[],
): Promise<void> => {
  const media = `media/${ids.orgId}/${ids.sessionId}/`;
  expect(await storedKeys(media)).toEqual(
    [`${media}start_photo.jpg`, ...rows.map((r) => r.r2_key)].sort(),
  );
  const lines = rows.map(
    (r) =>
      `Spoken answer ${r.position}${r.attempt === 1 ? '' : ', recorded again'}: ` +
      `${lengthOf(r.duration_ms)}, ${r.complete ? 'complete' : 'a part is missing'}`,
  );
  expect(await page.getByRole('definition').getByRole('listitem').allTextContents()).toEqual([
    'Your start photo',
    ...lines,
  ]);
};

// ---- the consent gate (B-22, AT-M3b-02) --------------------------------------------------------------------------------

export interface DeviceCall {
  what: string;
  /** By the page's clock, which is this computer's. */
  at: number;
}

/**
 * Every way to a camera, a microphone or a sound that the page takes, over every document of it. Call before the first
 * navigation. `cameraRecord` has the tracks.
 */
export const watchDevices = async (page: Page): Promise<DeviceCall[]> => {
  const calls: DeviceCall[] = [];
  await page.exposeFunction('__e2eDeviceCall', (what: string, at: number) => {
    calls.push({ what, at });
  });
  await page.addInitScript(() => {
    const told = (what: string) => {
      const tell = (globalThis as unknown as Record<string, unknown>)['__e2eDeviceCall'];
      void (tell as (what: string, at: number) => Promise<void>)(what, Date.now());
    };
    const wrap = (owner: object | undefined, name: string) => {
      if (owner === undefined) return;
      const methods = owner as Record<string, (...args: unknown[]) => unknown>;
      const original = methods[name]?.bind(owner);
      if (original === undefined) throw new Error(`no ${name} to watch`);
      methods[name] = (...args) => {
        told(name);
        return original(...args);
      };
    };
    wrap(navigator.mediaDevices, 'getUserMedia');
    wrap(navigator.mediaDevices, 'enumerateDevices');
    wrap(navigator.permissions, 'query');
    wrap(MediaRecorder, 'isTypeSupported');
    for (const name of ['MediaRecorder', 'AudioContext', 'OfflineAudioContext'] as const) {
      const original = globalThis[name] as unknown as new (...args: unknown[]) => object;
      (globalThis as unknown as Record<string, unknown>)[name] = new Proxy(original, {
        construct(target, args: unknown[], self) {
          told(name);
          return Reflect.construct(target, args, self) as object;
        },
      });
    }
  });
  return calls;
};

/** "Start the check" on the device check, until the sound check has heard the microphone. The camera stays on. */
export const runDeviceCheck = async (ui: CandidateUi): Promise<void> => {
  await ui.button('Start the check').click();
  await expect(
    ui.page.getByText('The camera works. This picture stays on your device.', { exact: true }),
  ).toBeVisible();
  await expect(
    ui.page.getByText('The microphone works: we heard a sound. It is off now.', { exact: true }),
  ).toBeVisible({ timeout: 30_000 });
};

/** Help, "Withdraw from this test", the box and "Withdraw": the withdrawn screen. */
export const withdrawHere = async (ui: CandidateUi): Promise<void> => {
  await ui.button('Help').click();
  await ui.button('Withdraw from this test').click();
  const dialog = ui.page.getByRole('dialog');
  await dialog.getByLabel('I understand').check();
  await dialog.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(ui.heading('You have withdrawn from this test')).toBeVisible({ timeout: 30_000 });
};

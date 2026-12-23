// What the M3b specs about spoken answers share (specs/m3b-candidate-experience.md B-15 to B-21, §4.4): the copy they wait for, a
// recording made the way a person does it, every piece the page sent with what the edge answered, and proof read from where
// the server keeps it: the recordings in the local R2 bucket and their rows in the database. Local stack only, synthetic
// sound only; no message here holds a token, a link or a code.
import { expect, type Locator, type Page, type Request } from '@playwright/test';
import { createHash } from 'node:crypto';
import { cameraRecord, type CandidateUi } from './candidate-ui.js';
import { readDb } from './db.js';
import { env, poll } from './http.js';

/** apps/candidate/src/voice/copy.ts, test/copy.ts and status/copy.ts, typed by hand: a change to that copy is a change here. */
export const VOICE_COPY = {
  ready: 'I’m ready',
  stop: 'Stop and save',
  saved: 'Saved',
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
}
export const voiceRows = (sessionId: string): VoiceRow[] =>
  readDb(
    `select to_jsonb(x) from (
       select m.r2_key, m.sha256, m.bytes, m.mime, m.duration_ms, m.complete,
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

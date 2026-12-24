// What the M3a specs share (specs/m3a-session-authority.md §14; BUILD 4): one recruiter, test and candidates per spec
// file, the network switch, slow typing, and proof read from where the server keeps it: `final.json`, `chain.ndjson`
// and `suspend.json` in the local R2 bucket, `sessions` and `session_disconnects` in the database. What the page saw
// (`net`) shows how something happened; only these show that an answer is kept.
// Local stack only. No message here holds a token, a link, a code or an answer (Playwright's own step titles and page
// snapshots do hold typed text: it is synthetic).
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, request as playwright, type APIRequestContext, type Page } from '@playwright/test';
import { signInWithTotp } from './auth.js';
import { requestOtp, type Edge } from './candidate.js';
import { CandidateUi, type StartAnswer } from './candidate-ui.js';
import { readDb } from './db.js';
import { env, jsonOf, poll, requireLocalHosts, sleep } from './http.js';
import { outboxReader, type OutboxReader } from './outbox.js';
import {
  createPublishedTest,
  inviteCandidate,
  type Invitation,
  type PublishedTest,
  type RecruiterCtx,
  type TestShape,
} from './recruiter.js';

/** The connectivity policy conn-v1 (packages/shared/src/connectivity-policy.ts), typed by hand: e2e imports no code. */
export const POLICY = {
  pauseAfterSeconds: 120,
  creditMaxSeconds: 1_800,
  resumesMax: 3,
  pausedEditToleranceSeconds: 15,
  tailWindowSeconds: 900,
} as const;

/** The candidate copy these specs wait for (test/copy.ts and status/copy.ts of apps/candidate/src); a change to that copy is a change here. */
export const M3A_COPY = {
  paused: 'Connection lost. Your time is paused.',
  connectionLost: 'Connection lost.',
  savedHere: 'Your answers are saved on this device.',
  keepOpen: 'Keep this page open',
  pausedFor: /^Your time was paused for \d+ min$/,
  notRestored: 'Some of your latest changes could not be restored. Please check your answers.',
  onHold: 'Your test is on hold',
  submitted: 'Your test is submitted',
  superseded: 'This test is open in another window. Continue there, or close this window.',
} as const;

const EVIDENCE_BUCKET = 'trace-evidence-dev';
/** wrangler's local explorer, on the edge session's origin (it also runs the scheduled handler, DC-M2-6). */
const EXPLORER = '/cdn-cgi/local/explorer/api';

type EvidenceFile =
  'final.json' | 'events.ndjson' | 'chain.ndjson' | 'mirror.json' | 'suspend.json';

export interface SessionRow {
  state: string;
  submit_kind: string | null;
  consent_id: string;
  started_at: string;
  server_deadline_at: string;
  submitted_at: string | null;
  suspended_at: string | null;
  mirror_seq: number;
  credited_seconds: number;
  credited_resumes: number;
  relogin_count: number;
  stream_count: number;
  outage_count: number;
  outage_seconds_total: number;
  paused_edit_refusals: number;
  nonce_mismatches: number;
  clock_regressions: number;
  chain_head: string | null;
  chain_length: number;
}
export interface DisconnectRow {
  seq: number;
  started_at: string;
  ended_at: string;
  seconds: number;
  credited: boolean;
  ended_by: 'contact' | 'suspend';
  label: string;
}
export interface FinalAnswer {
  kind: 'text' | 'choice';
  text?: string;
  choice?: string | null;
  sha256: string;
}
export interface ChainLine {
  n: number;
  kind: string;
  at: string;
  prev: string;
  hash: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
/** Keys sorted, no spaces: §3.5's canonical JSON, written again here so that it checks the product's own. */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
};

/** Throws unless every line links to the one before and the last one is `head` (§3.5). */
export const expectChain = (
  sessionId: string,
  lines: readonly ChainLine[],
  head: string | null,
) => {
  expect(lines.length).toBeGreaterThan(0);
  let prev = sha256(`trace.chain.v1\n${sessionId}`);
  lines.forEach((line, i) => {
    const { prev: linePrev, hash, ...entry } = line;
    if (linePrev !== prev) throw new Error(`chain line ${i + 1}: wrong previous hash`);
    if (sha256(`trace.chain.v1\n${prev}\n${canonical(entry)}`) !== hash) {
      throw new Error(`chain line ${i + 1}: wrong hash`);
    }
    prev = hash;
  });
  expect(prev === head).toBe(true);
};

/**
 * One candidate at a time asks for a code, over every worker process: the demo outbox is org-wide and candidate labels
 * repeat from test to test, so two requests at once could not be told apart (support/outbox.ts).
 */
const inOtpTurn = async <T>(turn: () => Promise<T>): Promise<T> => {
  const lock = path.join(tmpdir(), `trace-e2e-otp-${env('E2E_ORG_ID')}`);
  await poll('the turn to ask for a code', { timeoutMs: 120_000, everyMs: 250 }, async () => {
    try {
      mkdirSync(lock);
      return true;
    } catch {
      try {
        // A worker that died in its turn: no turn takes a minute and a half.
        if (Date.now() - statSync(lock).mtimeMs > 90_000) rmSync(lock, { recursive: true });
      } catch {
        // gone meanwhile
      }
      return undefined;
    }
  });
  try {
    return await turn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
};

/** The recruiter side of one spec file: signed in, with one published test. */
export class M3aRun {
  private constructor(
    private readonly request: APIRequestContext,
    readonly ctx: RecruiterCtx,
    readonly test: PublishedTest,
    readonly items: number,
    readonly outbox: OutboxReader,
  ) {}

  /**
   * `user`: the key of the spec's own recruiter in scripts/e2e-local.mjs USERS. The run has its own request context, so
   * it can be opened in `beforeAll` and used by every test of the file (a fixture cannot); `close` it in `afterAll`.
   * `publish`: how the test is made, for a spec that needs another kind than a plain one.
   */
  static async open(
    user: `M3A_${string}` | `M3B_${string}`,
    name: string,
    shape: TestShape,
    publish: typeof createPublishedTest = createPublishedTest,
  ): Promise<M3aRun> {
    const api = env('E2E_API_URL');
    const request = await playwright.newContext();
    requireLocalHosts({
      E2E_API_URL: api,
      E2E_EDGE_URL: env('E2E_EDGE_URL'),
      E2E_CANDIDATE_URL: env('E2E_CANDIDATE_URL'),
      E2E_SUPABASE_URL: env('E2E_SUPABASE_URL'),
    });
    const jwt = await signInWithTotp(request, {
      supabaseUrl: env('E2E_SUPABASE_URL'),
      publishableKey: env('E2E_SUPABASE_PUBLISHABLE_KEY'),
      email: env(`E2E_${user}_EMAIL`),
      password: env('E2E_USER_PASSWORD'),
    });
    const ctx: RecruiterCtx = { api, orgId: env('E2E_ORG_ID'), jwt };
    const published = await publish(request, ctx, name, shape);
    const outbox = outboxReader(request, { api, orgId: ctx.orgId, jwt });
    const items = shape.mcq + shape.written + (shape.voice ?? 0);
    return new M3aRun(request, ctx, published, items, outbox);
  }

  /** Another published test of the same recruiter, for the same file: only the first run is closed. */
  async another(
    name: string,
    shape: TestShape,
    publish: typeof createPublishedTest = createPublishedTest,
  ): Promise<M3aRun> {
    const published = await publish(this.request, this.ctx, name, shape);
    const items = shape.mcq + shape.written + (shape.voice ?? 0);
    return new M3aRun(this.request, this.ctx, published, items, this.outbox);
  }

  async close(): Promise<void> {
    await this.request.dispose();
  }

  /** `who`: a short word, unique in the run, for the synthetic address. */
  async invite(who: string): Promise<Invitation & { token: string }> {
    const invitation = await inviteCandidate(
      this.request,
      this.ctx,
      this.test.testId,
      `e2e-m3a-${who}@example.test`,
    );
    const { token } = invitation;
    if (token === null) throw new Error('the invitation has no link');
    return { ...invitation, token };
  }

  /** The candidate app on a fresh page. */
  candidate(page: Page): Promise<CandidateUi> {
    return CandidateUi.on(page, new URL(env('E2E_CANDIDATE_URL')).origin);
  }

  /** A first visit from the link to question 1. */
  async enter(ui: CandidateUi, invitation: Invitation & { token: string }): Promise<StartAnswer> {
    await ui.openLink(invitation.token, this.test.name);
    return this.enterFromCode(ui, invitation);
  }

  /**
   * The same on a page that already shows this candidate's first step. The code is asked for by the app with the link it
   * holds and read under this candidate's label, so an app that holds another link fails here.
   */
  async enterFromCode(ui: CandidateUi, invitation: Invitation): Promise<StartAnswer> {
    await inOtpTurn(() => ui.enterCode(this.outbox, invitation.label));
    await ui.consent(await ui.declareAdult());
    await ui.toPhoto();
    await ui.takePhoto();
    return ui.startTest(this.items);
  }

  /** The link's page asks for a code and takes it: the age step is next. */
  async codeOnly(ui: CandidateUi, invitation: Invitation): Promise<void> {
    await inOtpTurn(() => ui.enterCode(this.outbox, invitation.label));
  }

  /** The code that `ask` makes the edge send, for a page in Hindi, a wrong code first, or one that only a keyboard drives. */
  async codeFor(invitation: Invitation, ask: () => Promise<void>): Promise<string> {
    return inOtpTurn(async () => {
      const baseline = await this.outbox.ids();
      await ask();
      return (await this.outbox.newOtp(invitation.label, baseline)).code;
    });
  }

  /** The page asks for a code and takes it; what comes next is for the caller to assert (the status page, the rules). */
  async sendCode(ui: CandidateUi, invitation: Invitation): Promise<void> {
    await inOtpTurn(() => ui.sendCode(this.outbox, invitation.label));
  }

  /**
   * A later visit (another device, or the same one after a power cut): link, new code, rules, Start. What opens is for
   * the caller to assert. The edge sends a new code at the earliest 30 s after the last one, so this may wait for that.
   */
  async comeBack(ui: CandidateUi, invitation: Invitation & { token: string }, lastCodeAt: number) {
    await sleep(Math.max(0, lastCodeAt + 31_000 - Date.now()));
    await ui.openLink(invitation.token, this.test.name);
    await inOtpTurn(() => ui.sendCode(this.outbox, invitation.label));
    await ui.pressStart();
  }

  /** A code asked for and checked without the app: the lobby token, for a spec that calls the edge itself. */
  async lobbyToken(edge: Edge, invitation: Invitation & { token: string }): Promise<string> {
    return inOtpTurn(async () => {
      const baseline = await this.outbox.ids();
      await requestOtp(edge, invitation.token);
      const { code } = await this.outbox.newOtp(invitation.label, baseline);
      const verified = await jsonOf<{ lobbyToken: string }>(
        await edge.otpVerify(invitation.token, code),
        200,
        'checking the code',
      );
      return verified.lobbyToken;
    });
  }

  /** One evidence file of a session, or null while it is not there. */
  async evidence(sessionId: string, file: EvidenceFile): Promise<string | null> {
    const key = `sessions/${this.ctx.orgId}/${sessionId}/${file}`;
    const res = await this.request.get(
      `${env('E2E_EDGE_URL')}${EXPLORER}/r2/buckets/${EVIDENCE_BUCKET}/objects/${encodeURIComponent(key)}`,
    );
    if (res.status() === 404) return null;
    if (res.status() !== 200) throw new Error(`reading ${file}: HTTP ${res.status()}`);
    return res.text();
  }

  private waitEvidence(sessionId: string, file: EvidenceFile, timeoutMs: number): Promise<string> {
    return poll(
      `${file} of the session`,
      { timeoutMs, everyMs: 1_000 },
      async () => (await this.evidence(sessionId, file)) ?? undefined,
    );
  }

  /** The final answers by position, each checked against its own hash. */
  async finalAnswers(sessionId: string, timeoutMs = 30_000): Promise<Map<number, FinalAnswer>> {
    const file = JSON.parse(await this.waitEvidence(sessionId, 'final.json', timeoutMs)) as {
      sessionId: string;
      answers: (FinalAnswer & { position: number })[];
    };
    expect(file.sessionId).toBe(sessionId);
    for (const a of file.answers) expect(sha256(a.text ?? a.choice ?? '') === a.sha256).toBe(true);
    return new Map(file.answers.map((a) => [a.position, a]));
  }

  async chain(sessionId: string, timeoutMs = 30_000): Promise<ChainLine[]> {
    const text = await this.waitEvidence(sessionId, 'chain.ndjson', timeoutMs);
    return text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as ChainLine);
  }

  /** `suspend.json`: the newest progress message of a suspended session. */
  async suspension(sessionId: string, timeoutMs = 30_000) {
    return JSON.parse(await this.waitEvidence(sessionId, 'suspend.json', timeoutMs)) as {
      state: string;
      authority: Record<string, unknown>;
    };
  }
}

const rowsOf = <T>(sql: string, sessionId: string, what: string): T[] =>
  readDb(sql, { sid: sessionId }, what).map((line) => JSON.parse(line) as T);

/** The session's row, or null before its first mirror landed. */
export const sessionRow = (sessionId: string): SessionRow | null =>
  rowsOf<SessionRow>(
    `select to_jsonb(s) from public.sessions s where id = :'sid';`,
    sessionId,
    'reading the session',
  )[0] ?? null;

export const waitSessionRow = (
  sessionId: string,
  what: string,
  timeoutMs: number,
  ready: (row: SessionRow) => boolean,
): Promise<SessionRow> =>
  poll(`the session row: ${what}`, { timeoutMs, everyMs: 1_000 }, async () => {
    const row = sessionRow(sessionId);
    return row !== null && ready(row) ? row : undefined;
  });

export const disconnectRows = (sessionId: string): DisconnectRow[] =>
  rowsOf<DisconnectRow>(
    `select to_jsonb(d) from public.session_disconnects d where session_id = :'sid' order by seq;`,
    sessionId,
    'reading the disconnects',
  );

/** The page's network goes (requests fail at once, as with a pulled cable) or comes back. Returns when. */
export const setNetwork = async (page: Page, online: boolean): Promise<number> => {
  await page.context().setOffline(!online);
  return Date.now();
};

/** Types into the written answer key by key, at the caret, and returns what was typed. */
export const typeAnswer = async (ui: CandidateUi, text: string, delayMs = 30): Promise<string> => {
  await ui.page.getByLabel('Your answer').pressSequentially(text, { delay: delayMs });
  return text;
};

/** Types one numbered word a second until `untilMs` (Date.now()); returns everything typed. */
export const typeUntil = async (
  ui: CandidateUi,
  prefix: string,
  untilMs: number,
): Promise<string> => {
  let typed = '';
  for (let n = 1; Date.now() < untilMs; n += 1) {
    typed += await typeAnswer(ui, ` ${prefix}${n}`);
    await sleep(Math.min(1_000, Math.max(0, untilMs - Date.now())));
  }
  return typed;
};

// AT-M3a-28 (jobs half; spec m3a §11 "Logs carry ids and counts only"): over every path of the mirror queue (a final,
// progress inserts and no-ops, each kind of failure: a database refusal, a lost connection, a failed R2 read, a failed
// grader, a malformed progress message, the sweep's suspend.json) the log lines and the error reports never carry
// answer text, a serve nonce or its hash, a buffer key, claims JSON or a token, even when an error message quotes
// them. Synthetic values, assembled at run time.
// AT-M3b-28 (specs/m3b-candidate-experience.md §11, W0-19), below: the same for a voice session, a suspension with its
// recordings and a withdrawal: no scratchpad text, recording (key or hash), diary entry or kind of accommodation.
import type { SqlTx } from '@trace/shared/jobs';
import { createLogger, type SerializedError } from '@trace/shared/log';
import { MockLlmGrader, type LlmGrader } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { processBatch, type Stages } from '../queue/consumer.js';
import { runSweep } from '../queue/sweep.js';
import { fakeBatch, fakeMessage } from '../queue/test-fixtures.js';
import { inTx } from './fake-db.test-helpers.js';
import { createStages, type StageDb } from './pipeline.js';
import {
  ALL_HANDLERS,
  authority,
  outage,
  progressOf,
  sessionWorld,
  type SessionWorld,
} from './world.test-helpers.js';
import {
  atV3,
  progressV3,
  sessionWorldV3,
  voiceKey,
  voiceOf,
  withdrawnV3,
  type SessionWorldV3,
} from './world-v3.test-helpers.js';

// The answer the world's final.json holds, and synthetic secrets in the shapes the edge uses.
const ANSWER = 'The queue will retry the message.';
const NONCE = ['Qx7', 'Lm2', 'Vb9', 'Kd4', 'Tn6', 'Rw1', 'Py8', 'Z'].join(''); // 22 base64url characters
const NONCE_HASH = ['4f', 'a9'].join('').repeat(16);
const BUFFER_KEY = ['Hk3', 'Jq8', 'Ws5'].join('').repeat(4) + 'Mz8Xc2a'; // 43 base64url characters
const CLAIMS = JSON.stringify({ typ: 'session', inv: 'synthetic-invitation', sid: 'synthetic' });
const TOKEN = [
  'eyJ',
  'hbGciOiJFZERTQSJ9',
  '.',
  'eyJ0eXAiOiJzZXNzaW9uIn0',
  '.',
  'c2lnbmF0dXJl',
].join('');
const CHAIN_HEAD = ['9c', '7e'].join('').repeat(16);
const SECRETS = [
  ANSWER,
  'retry the message',
  NONCE,
  NONCE_HASH,
  BUFFER_KEY,
  CLAIMS,
  TOKEN,
  CHAIN_HEAD,
];

/** An error whose message quotes every secret, as a driver or a vendor might. */
const quoting = (extra: Record<string, unknown> = {}): Error =>
  Object.assign(
    new Error(`Key (x)=(${ANSWER} ${NONCE} ${NONCE_HASH} ${BUFFER_KEY} ${CLAIMS} ${TOKEN})`),
    extra,
  );

interface Captured {
  lines: string[];
  reports: SerializedError[];
}

const capture = (): Captured & {
  log: ReturnType<typeof createLogger>;
  reporter: { capture(e: SerializedError): void };
} => {
  const lines: string[] = [];
  const reports: SerializedError[] = [];
  return {
    lines,
    reports,
    log: createLogger({ service: 'jobs', version: 'dev', sink: (l) => lines.push(l) }),
    reporter: { capture: (e) => reports.push(e) },
  };
};

/** The real stages over the fake world, with a transaction that may fail as told. */
const stagesOf = (
  w: Pick<SessionWorld, 'db' | 'evidence'>,
  opts: { query?: Error; open?: Error; grader?: LlmGrader } = {},
): Stages => {
  const db: StageDb = {
    run: async (_stage, orgId, fn) => {
      if (opts.open !== undefined) throw opts.open;
      return inTx(w.db, orgId, ALL_HANDLERS, (tx) =>
        fn(
          opts.query === undefined
            ? tx
            : ({ query: () => Promise.reject(opts.query) } as unknown as SqlTx),
        ),
      );
    },
  };
  return createStages({ db, evidence: w.evidence, grader: opts.grader ?? new MockLlmGrader() });
};

/** A final whose served rows carry the nonce hash and whose authority carries the chain head. */
const finalWithAuthority = (w: SessionWorld, seq = 2) => ({
  ...structuredClone(w.message),
  mirrorSeq: seq,
  served: w.message.served.map((s) => ({ ...s, nonceSha256: NONCE_HASH })),
  authority: authority({
    chainHead: CHAIN_HEAD,
    chainLength: 5,
    outageCount: 1,
    outages: [outage(60_000, 300_000)],
  }),
});

const progressWith = (w: SessionWorld, seq = 1) =>
  progressOf(w, { mirrorSeq: seq, authority: authority({ chainHead: CHAIN_HEAD }) });

/** Each line's event and outcome. */
const outcomes = ({ lines }: Captured) =>
  lines.map((l) => {
    const { event, data } = JSON.parse(l) as { event: string; data?: { outcome?: string } };
    return [event, data?.outcome];
  });

const expectClean = ({ lines, reports }: Captured) => {
  const all = [...lines, JSON.stringify(reports)].join('\n');
  for (const secret of SECRETS) expect(all).not.toContain(secret);
};

describe('AT-M3a-28: mirror queue logs carry ids and counts only', () => {
  it('the success paths: progress insert, a progress no-op, the final, scored and banded', async () => {
    const w = await sessionWorld();
    const c = capture();
    const msgs = [
      fakeMessage(progressWith(w, 1), 'a'),
      fakeMessage(progressWith(w, 1), 'b'),
      fakeMessage(finalWithAuthority(w), 'c'),
      fakeMessage(progressWith(w, 9), 'd'),
    ];
    await processBatch(fakeBatch(msgs), { stages: stagesOf(w), log: c.log, reporter: c.reporter });
    expect(msgs.map((m) => m.acked())).toEqual([1, 1, 1, 1]);
    expect(outcomes(c)).toEqual([['queue.quality_ended', 'scored']]); // D3-SPEC-5
    expectClean(c);
  });

  it.each([
    ['a database refusal quoting row values', { query: quoting({ code: '23505' }) }],
    ['a lost connection quoting row values', { query: quoting() }],
    ['a refused connection quoting row values', { open: quoting() }],
  ] as const)('%s: logged by stage, ids and class only', async (_label, opts) => {
    const w = await sessionWorld();
    const c = capture();
    const msgs = [fakeMessage(progressWith(w), 'p'), fakeMessage(finalWithAuthority(w), 'f')];
    await processBatch(fakeBatch(msgs), {
      stages: stagesOf(w, opts),
      log: c.log,
      reporter: c.reporter,
      release: 'dev',
    });
    expect(msgs.map((m) => m.retried())).toEqual([1, 1]);
    expect(c.lines.length).toBeGreaterThan(0);
    expect(c.reports.length).toBeGreaterThan(0);
    expectClean(c);
  });

  it('a failed R2 read and a failed grader quoting the answer', async () => {
    const w = await sessionWorld();
    w.evidence.get = () => Promise.reject(quoting());
    const c = capture();
    const msg = fakeMessage(finalWithAuthority(w), 'f');
    await processBatch(fakeBatch([msg]), { stages: stagesOf(w), log: c.log, reporter: c.reporter });
    expect(msg.retried()).toBe(1);

    const g = await sessionWorld();
    const grader: LlmGrader = { grade: () => Promise.reject(quoting()) };
    const second = fakeMessage(finalWithAuthority(g), 'g');
    await processBatch(fakeBatch([second]), {
      stages: stagesOf(g, { grader }),
      log: c.log,
      reporter: c.reporter,
    });
    expect(second.retried()).toBe(1);
    expect(c.lines.length).toBeGreaterThanOrEqual(2);
    expectClean(c);
  });

  it('a malformed progress message carrying secrets is retried and logs none of them', async () => {
    const w = await sessionWorld();
    const c = capture();
    const msg = fakeMessage({
      ...progressWith(w),
      nonce: NONCE,
      bufferKey: BUFFER_KEY,
      claims: CLAIMS,
      token: TOKEN,
      answer: ANSWER,
    });
    await processBatch(fakeBatch([msg]), { stages: stagesOf(w), log: c.log, reporter: c.reporter });
    expect(msg.retried()).toBe(1);
    expectClean(c);
  });

  it("the sweep never logs a suspend.json's content", async () => {
    const w = await sessionWorld();
    const c = capture();
    const bad = JSON.stringify({ ...progressWith(w), bufferKey: BUFFER_KEY, token: TOKEN });
    const sweep = runSweep({
      pendingStages: () =>
        Promise.resolve([
          {
            orgId: w.message.orgId,
            sessionId: w.message.sessionId,
            rulesetVersionId: w.message.rulesetVersionId,
            stage: 'session_mirror',
          },
        ]),
      readMirror: (key) => Promise.resolve(key.endsWith('/suspend.json') ? bad : null),
      send: () => Promise.reject(quoting()),
      mark: () => Promise.reject(quoting()),
      log: c.log,
    });
    await expect(sweep).rejects.toThrow(/^sweep_mark_failed$/); // W1-14: the mark fails too, by a constant
    expect(c.lines.join('\n')).toContain('sweep.mirror_invalid');
    expect(c.lines.join('\n')).toContain('sweep.mark_failed');
    expectClean(c);
  });
});

describe('AT-M3b-28: a voice session, a suspension and a withdrawal in the logs', () => {
  const SCRATCH = ['scratch', 'note', '7 x 8'].join(' ');
  const PRIVATE = [
    SCRATCH,
    ...[voiceKey(1, 2), voiceKey(2, 1), '/voice/'],
    ...voiceOf().flatMap((v) => (v.sha256 === null ? [] : [v.sha256])),
    ...['someone_entered', 'no_audio', 'fullscreen_exit'],
    ...['assistive_input', 'screen_reader', 'no_camera', 'no_voice'],
  ];
  const NOTES = {
    accommodationApplied: true,
    diary: [{ seq: 2, kind: 'someone_entered' as const, occurredAt: atV3(1_000) }],
    nudges: [
      {
        ...{ nudgeNo: 1, key: 'fullscreen_exit' as const },
        ...{ shownAt: atV3(2_000), endedAt: null },
      },
    ],
  };
  const bodies = (w: SessionWorldV3) => [
    progressV3(w, 'start', { mirrorSeq: 1, accommodationApplied: true }),
    progressV3(w, 'suspend', { mirrorSeq: 2, accommodationApplied: true }),
    withdrawnV3(w, NOTES),
    { ...w.message, ...NOTES, withdrawnAfterEndAt: atV3(1_850_000) },
  ];
  const leak = (extra: Record<string, unknown> = {}): Error =>
    Object.assign(new Error(`Key (x)=(${PRIVATE.join(' ')})`), extra);
  const expectPrivate = ({ lines, reports }: Captured) => {
    const all = [...lines, JSON.stringify(reports)].join('\n');
    for (const value of PRIVATE) expect(all).not.toContain(value);
  };
  const consume = async (opts: Parameters<typeof stagesOf>[1], c: ReturnType<typeof capture>) => {
    for (const index of [0, 1, 2, 3]) {
      const w = await sessionWorldV3();
      const msg = fakeMessage(bodies(w)[index], `m${index}`);
      await processBatch(fakeBatch([msg]), {
        ...{ stages: stagesOf(w, opts), log: c.log, reporter: c.reporter, release: 'dev' },
      });
      expect(msg.acked()).toBe(opts?.query === undefined ? 1 : 0);
    }
  };

  it('every message succeeds; the one line says how the quality stage ended (D3-SPEC-5)', async () => {
    const c = capture();
    await consume({}, c);
    expect(outcomes(c)).toEqual([['queue.quality_ended', 'quality_withdrawn']]);
    expectPrivate(c);
  });

  it.each([
    ['a refused row', { code: '23514' }],
    ['a lost connection', {}],
  ])('%s quoting the message: stage, ids and class only', async (_label, extra) => {
    const c = capture();
    await consume({ query: leak(extra) }, c);
    expect(c.lines.length).toBeGreaterThanOrEqual(4);
    expect(c.reports.length).toBeGreaterThanOrEqual(4);
    expectPrivate(c);
  });

  it('a malformed withdrawal that carries what it may not is retried and quoted nowhere', async () => {
    const w = await sessionWorldV3();
    const c = capture();
    const bad = [
      { ...withdrawnV3(w), scratchpad: SCRATCH, kinds: ['no_camera', 'no_voice'] },
      { ...withdrawnV3(w), voice: voiceOf().map((v) => ({ ...v, r2Key: voiceKey(4, 1) })) },
    ].map((body, i) => fakeMessage(body, `b${i}`));
    await processBatch(fakeBatch(bad), {
      ...{ stages: stagesOf(w), log: c.log, reporter: c.reporter },
    });
    expect(bad.map((m) => m.retried())).toEqual([1, 1]);
    expectPrivate(c);
  });
});

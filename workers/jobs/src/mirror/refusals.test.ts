// What the mirror stages refuse to store (specs/d1-demo-slice.md §4.4, §5.1; m3a-session-authority.md §3.7; m3b §3.6): an answer
// that is not the one its hash names, a message that is not about this session, an invitation without an adult, and a
// write the database did not take. Each ends with its constant code and leaves nothing. Found by the coverage list
// (M3A-REV-10). Synthetic data only.
import type { FinalAnswers } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { sessionItemsV2 } from './draws.js';
import { finalKeyOf, MAX_FINAL_BYTES, sha256Hex, sha256HexBytes } from './evidence.js';
import { inTx, mirrorHandlers, table, type FakeDb, type Handler } from './fake-db.test-helpers.js';
import { runMirror } from './handler.js';
import { runProgress } from './progress.js';
import { runWithdrawn } from './withdrawn.js';
import { sessionWorldV2 } from './world-v2.test-helpers.js';
import { sessionWorldV3, withdrawnV3, type SessionWorldV3 } from './world-v3.test-helpers.js';
import { progressOf, sessionWorld, W, type SessionWorld } from './world.test-helpers.js';
import { SQL } from './writes.js';

type Handlers = Record<string, Handler>;
type World = Pick<SessionWorld, 'db' | 'evidence'> & {
  message: Parameters<typeof runMirror>[0];
};
const mirror = (w: World, handlers: Handlers = {}, message = w.message) =>
  inTx(w.db, message.orgId, { ...mirrorHandlers, ...handlers }, (tx) =>
    runMirror(message, { tx, evidence: w.evidence }),
  );
const withdraw = (w: SessionWorldV3, message = withdrawnV3(w)) =>
  inTx(w.db, message.orgId, mirrorHandlers, (tx) => runWithdrawn(message, { tx }));
/** The code a stage fails with, or 'ok'. */
const codeOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return 'ok';
  } catch (err) {
    return err instanceof Error ? err.message : 'non-error';
  }
};
const STORED = ['sessions', 'session_items', 'responses', 'media_objects', 'reports'];
const expectNothing = (db: FakeDb) => {
  for (const name of [...STORED, 'idempotency_keys', 'withdrawal_requests']) {
    expect([name, table(db, name)]).toEqual([name, []]);
  }
};
const none: Handler = () => [];
/** `first` for the first `n` calls, then what the database would do. */
const at = (
  text: string,
  n: number,
  change: (rows: ReturnType<Handler>) => ReturnType<Handler>,
) => {
  let calls = 0;
  const handler: Handler = (db, p) => {
    calls += 1;
    const rows = mirrorHandlers[text]?.(db, p) ?? [];
    return calls === n ? change(rows) : rows;
  };
  return { [text]: handler };
};

describe('final.json', () => {
  /** Puts another body in the place of the session's file, with a message that names its real hash. */
  const withFile = async (body: string | Uint8Array<ArrayBuffer>, size?: number) => {
    const w = await sessionWorld();
    w.evidence.put(finalKeyOf(W.org, W.session), body, {}, size);
    const finalSha256 = await (typeof body === 'string' ? sha256Hex(body) : sha256HexBytes(body));
    w.message.evidence = { ...w.message.evidence, finalSha256 };
    return w;
  };
  const file = async (change: (answers: FinalAnswers['answers']) => void) => {
    const w = await sessionWorld();
    const final = JSON.parse(w.finalBody) as FinalAnswers;
    change(final.answers);
    return withFile(JSON.stringify(final));
  };

  it('an answer whose own hash is another: refused, a text, a choice and a cleared one alike', async () => {
    expect(await codeOf(mirror(await file(() => undefined)))).toBe('ok');
    const cleared = async (sha256: string) =>
      file(([, second]) => Object.assign(second ?? {}, { choice: null, sha256 }));
    expect(await codeOf(mirror(await cleared(await sha256Hex(''))))).toBe('ok');
    for (const w of [
      await file((answers) => Object.assign(answers[2] ?? {}, { text: 'Not what was typed.' })),
      await file((answers) => Object.assign(answers[0] ?? {}, { choice: 'a' })),
      await cleared(await sha256Hex('a')),
    ]) {
      expect(await codeOf(mirror(w))).toBe('mirror_final_invalid');
      expectNothing(w.db);
    }
  });

  it('text that is no JSON, or no UTF-8, though its hash is right', async () => {
    for (const body of ['{"v":1', new Uint8Array([0x22, 0xff, 0x22])]) {
      const w = await withFile(body);
      expect(await codeOf(mirror(w))).toBe('mirror_final_invalid');
      expectNothing(w.db);
    }
  });

  it('larger than any test can make it, by what R2 says or by what it is', async () => {
    // The file itself is right each time: the spaces after it are JSON too.
    const { finalBody } = await sessionWorld();
    const padded = finalBody.padEnd(MAX_FINAL_BYTES + 1);
    expect(await codeOf(mirror(await withFile(finalBody.padEnd(MAX_FINAL_BYTES))))).toBe('ok');
    for (const w of [
      await withFile(finalBody, MAX_FINAL_BYTES + 1),
      await withFile(padded, finalBody.length),
    ]) {
      expect(await codeOf(mirror(w))).toBe('mirror_final_invalid');
      expectNothing(w.db);
    }
  });

  it('a served question whose row was not stored, though nobody answered it: nothing is kept', async () => {
    const lost = at(SQL.items, 1, (rows) => rows.slice(1));
    const unanswered = await file((answers) => answers.splice(0));
    expect(await codeOf(mirror(unanswered, lost))).toBe('mirror_items_not_stored');
    expectNothing(unanswered.db);
    expect(await codeOf(mirror(unanswered))).toBe('ok');
  });
});

describe('a message that is not about this session', () => {
  it.each<[string, string, (w: SessionWorld) => void]>([
    [
      'the key of another job',
      'mirror_bad_message',
      ({ message }) => {
        message.jobKey = `${W.session}:session_mirror:${W.consent}`;
      },
    ],
    [
      'a question at place 0',
      'mirror_bad_message',
      ({ message }) => Object.assign(message.served[0] ?? {}, { position: 0 }),
    ],
    [
      'a question at half a place',
      'mirror_bad_message',
      ({ message }) => Object.assign(message.served[0] ?? {}, { position: 1.5 }),
    ],
    [
      'a candidate who did not say that they are an adult (rule 9)',
      'mirror_not_adult',
      ({ db }) => Object.assign(table(db, 'invitations')[0] ?? {}, { adult_self_declared: null }),
    ],
    [
      'one whom the employer did not confirm (rule 9)',
      'mirror_not_adult',
      ({ db }) =>
        Object.assign(table(db, 'invitations')[0] ?? {}, { adult_confirmed_by_inviter: false }),
    ],
  ])('%s: %s', async (_what, code, change) => {
    const w = await sessionWorld();
    change(w);
    expect(await codeOf(mirror(w))).toBe(code);
    expectNothing(w.db);
  });

  it('a withdrawal of an invitation that is not there', async () => {
    const w = await sessionWorldV3();
    w.db.tables['invitations'] = [];
    expect(await codeOf(withdraw(w))).toBe('mirror_invitation_missing');
    expectNothing(w.db);
  });

  it('a withdrawal without reminders has none; one that ended before it was shown is no message', async () => {
    const w = await sessionWorldV3();
    const bare = { ...withdrawnV3(w), nudges: undefined };
    const shownAt = bare.withdrawnAt;
    const nudge = { nudgeNo: 1, key: 'fullscreen_exit' as const, shownAt, endedAt: bare.startedAt };
    expect(await codeOf(withdraw(w, { ...bare, nudges: [nudge] }))).toBe('withdrawn_bad_message');
    expectNothing(w.db);
    expect(await codeOf(withdraw(w, bare))).toBe('ok');
    expect(table(w.db, 'nudges')).toEqual([]);
  });

  it('a message whose rows cannot be read is a failure, not an invariant that was broken', async () => {
    const w = await sessionWorldV2();
    expect(() => sessionItemsV2({} as Parameters<typeof sessionItemsV2>[0])).toThrow(TypeError);
    const message = { ...w.message, draws: undefined } as unknown as typeof w.message;
    expect(await codeOf(mirror(w, {}, message))).toBe('mirror_failed');
    expectNothing(w.db);
  });
});

describe('a write the database did not take', () => {
  // The first read of the session row comes before the write, the second after it.
  it.each<[string, Handlers]>([
    ['mirror_session_not_stored', at(SQL.session, 2, none as () => [])],
    [
      'mirror_session_mismatch',
      at(SQL.session, 2, (rows) => rows.map((r) => ({ ...r, invitation_id: W.consent }))),
    ],
    [
      'mirror_session_mismatch',
      at(SQL.session, 2, (rows) => rows.map((r) => ({ ...r, receipt_ref: 'ZZZZZZZZ' }))),
    ],
    [
      'mirror_session_not_final',
      at(SQL.session, 2, (rows) => rows.map((r) => ({ ...r, state: 'in_progress' }))),
    ],
  ])('%s: nothing is kept', async (code, handlers) => {
    const w = await sessionWorld();
    expect(await codeOf(mirror(w, handlers))).toBe(code);
    expectNothing(w.db);
    expect(table(w.db, 'invitations')[0]?.['status']).toBe('started');
  });

  it.each<[string, Handlers]>([
    ['mirror_items_mismatch', at(SQL.itemsV2, 1, (rows) => rows.slice(1))],
    [
      'mirror_items_not_stored',
      at(SQL.itemsV2, 1, (rows) =>
        rows.map((r, i) => (i === 0 ? { ...r, item_version_id: W.i1 } : r)),
      ),
    ],
    [
      'mirror_items_mismatch',
      at(SQL.itemsV2, 1, (rows) => rows.map((r) => ({ ...r, attempt: 2 }))),
    ],
  ])('package v2, %s: nothing is kept', async (code, handlers) => {
    const w = await sessionWorldV2();
    expect(await codeOf(mirror(w, handlers))).toBe(code);
    expectNothing(w.db);
  });

  it('a start message that found a row nobody can read: no no-op, it is tried again', async () => {
    const w = await sessionWorld();
    const message = progressOf(w);
    const handlers = { ...mirrorHandlers, [SQL.insertSession]: none, [SQL.session]: none };
    const work = inTx(w.db, message.orgId, handlers, (tx) => runProgress(message, { tx }));
    expect(await codeOf(work)).toBe('mirror_session_not_stored');
    expectNothing(w.db);
  });
});

describe('what leaves the stage when the driver fails', () => {
  it('a constant code, whatever was thrown', async () => {
    const w = await sessionWorld();
    for (const value of ['Row: secret', null]) {
      const query = () => Promise.reject(value as unknown as Error);
      const work = runMirror(w.message, { tx: { query }, evidence: w.evidence });
      expect(await codeOf(work)).toBe('mirror_failed');
    }
  });
});

// M3B-REV-25 (docs/reviews/M3b.md): a session that M3a stored, and that today's code opens after the deploy. None of the fields that
// M3b added is there; it goes on where it was, takes edits, is submitted, and tells Postgres once. The rows are M3a's own output
// (session-m3a-rows.test-helpers.ts). A session from before M3a is session-do.upgrade.test.ts's. Synthetic data only.
import { SessionMirrorMessage, SessionViewV2 } from '@trace/shared/contracts/candidate';
import { verifyChain, verifyEventLines } from '@trace/shared/session-chain';
import { describe, expect, it } from 'vitest';
import { objectText } from './edge.test-helpers.js';
import { evidenceKeys } from './session-core.js';
import {
  M3A_BUFFER_KEY,
  M3A_NOW,
  M3A_OLD_STREAM,
  M3A_ROWS,
  M3A_STREAM,
} from './session-m3a-rows.test-helpers.js';
import { AUTH, choice, coreHarness, fireDue, heartbeat, text } from './session.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';

const S = 1000;
const KEYS = evidenceKeys(ORG, SESSION);
const DEADLINE = '2026-10-18T09:23:00.000Z';
/** Every field that M3b added to the session's record. */
const M3B_FIELDS = [
  ...['extras', 'voice', 'settle', 'tailClosing', 'withdrawnAt', 'withdrawnAfterEndAt', 'silence'],
];

/** The object as the deploy finds it, ten seconds after its last request. */
const opened = async () => {
  const h = await coreHarness();
  for (const [key, value] of Object.entries(M3A_ROWS)) h.kv.put(key, structuredClone(value));
  h.clock.ms = M3A_NOW + 10 * S;
  for (const field of M3B_FIELDS) expect(h.kv.get<object>('meta')).not.toHaveProperty(field);
  return h;
};

describe('a session stored by M3a (M3B-REV-25)', () => {
  it('goes on, takes edits, is submitted and mirrored once', async () => {
    const h = await opened();
    // The page that was open goes on, with the number and the nonce it had.
    expect(
      await h.core.events(AUTH, {
        streamId: M3A_STREAM,
        events: [text(2, 2, 3, 0, ' new', 11_000), heartbeat(3, 11_500)],
      }),
    ).toMatchObject({
      ...{ ok: true, ackSeq: 3, deadlineAt: DEADLINE, state: 'in_progress' },
      connectivity: { creditedSeconds: 180, creditedResumes: 1 },
    });
    // What the outage kept back on the old page is still taken.
    expect(
      await h.core.events(AUTH, {
        streamId: M3A_STREAM,
        origin: { streamId: M3A_OLD_STREAM },
        events: [heartbeat(4, 12_000)],
      }),
    ).toMatchObject({ ok: true, ackSeq: 4 });

    // A reload: the same questions, answers and key, and no word of a recording.
    h.clock.ms += 5 * S;
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach refused');
    expect(attached.bufferKey).toBe(M3A_BUFFER_KEY);
    const view = SessionViewV2.parse(attached.view);
    expect(view).toMatchObject({ state: 'in_progress', deadlineAt: DEADLINE });
    expect(view.answers).toEqual([
      { position: 1, choice: 'b' },
      { position: 2, text: 'old new' },
    ]);
    const item = await h.core.item(AUTH, 1);
    expect(item).toMatchObject({ ok: true, v2: { position: 1, nonce: 'serve00000000000000001' } });
    h.clock.ms += S;
    expect(
      await h.core.events(AUTH, { streamId: view.streamId, events: [choice(1, 1, 'c', 900)] }),
    ).toMatchObject({ ok: true, ackSeq: 1 });

    h.clock.ms += S;
    const out = await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 1 });
    const submittedAt = new Date(h.clock.ms).toISOString();
    expect(out).toMatchObject({ ok: true, receipt: { submittedAt, receiptRef: 'Y78HXQTW' } });
    // Nothing is waited for: no window, the key is gone, and the one message has left.
    expect(h.kv.get('bufkey')).toBeUndefined();
    expect(h.queue.sent).toHaveLength(1);
    expect(h.alarm.at).toBeNull();
    expect(await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 1 })).toEqual(out);
    h.clock.ms += 60 * 60 * S;
    await h.core.alarm();
    await fireDue(h);
    expect(h.queue.sent).toHaveLength(1);
    expect(h.progress).toEqual([]);

    const message = SessionMirrorMessage.parse(h.queue.sent[0]);
    // M3a's start message took number 1.
    expect(message).toMatchObject({
      ...{ v: 2, mirrorSeq: 2, state: 'submitted', submittedAt, replay: 'ok' },
      authority: { creditedSeconds: 180, outageCount: 1 },
    });
    const final = JSON.parse(objectText(h.evidence, KEYS.final)) as { answers: unknown[] };
    expect(final.answers).toMatchObject([
      { position: 1, choice: 'c' },
      { position: 2, text: 'old new' },
    ]);
    // One chain from M3a's first link to today's last, and every event is in it.
    const lines = (key: string) => objectText(h.evidence, key).trimEnd().split('\n');
    const { chainHead: head, chainLength: length } = message.authority;
    expect(verifyChain(SESSION, lines(KEYS.chain), { head, length })).toMatchObject({ ok: true });
    expect(verifyEventLines(lines(KEYS.chain), lines(KEYS.events))).toBe(true);
  });
});

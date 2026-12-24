// AT-M3b-32, edge half (specs/m3b-candidate-experience.md B-23; review A2, P11): the scratchpad. Its edits are stored and chained
// like answers, with a salted leaf; its text goes to one file at the end and into nothing else; it can never cost an answer.
// Synthetic text only.
import { SCRATCH_MAX_CHARS } from '@trace/shared/contracts/m3b';
import { eventLeaf, verifyChain, type StoredSessionEvent } from '@trace/shared/session-chain';
import { describe, expect, it } from 'vitest';
import { LEAF_KEY, objectText } from './edge.test-helpers.js';
import { evidenceKeys } from './session-core.js';
import {
  chainLines,
  evidenceLines,
  notePage,
  pad,
  storedKinds,
} from './session-notes.test-helpers.js';
import { manifest, Q1, take, voicePage } from './session-voice.test-helpers.js';
import {
  AUTH,
  heartbeat,
  liveView,
  makePackageV2,
  makePackageV3,
  serveCore,
  suspendAlarm,
  text,
  WRITTEN,
} from './session.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';

const files = evidenceKeys(ORG, SESSION);
const NOTE = 'my rough sums: 7 x 8';
const padText = (h: Parameters<typeof storedKinds>[0]) =>
  h.kv.get<{ text: string }>('scratch')?.text;

describe('the scratchpad (B-23)', () => {
  it('rebuilds the text from its edits and writes it once, at the end, to its own file', async () => {
    const page = await notePage();
    const { h } = page;
    page.seq = 3;
    await page.must(pad(1, 0, 0, NOTE), pad(2, 3, 5, 'long'), pad(3, 0, 0, '* '));
    expect(padText(h)).toBe('* my long sums: 7 x 8');
    expect(h.evidence.objects.has(files.scratchpad)).toBe(false);
    await page.submit();
    expect(JSON.parse(objectText(h.evidence, files.scratchpad))).toEqual({
      v: 1,
      sessionId: SESSION,
      text: '* my long sums: 7 x 8',
    });
    // In no line, no message, no answer file.
    expect(evidenceLines(h)).toEqual([]);
    const other = [files.events, files.chain, files.final, files.mirror].map((k) =>
      objectText(h.evidence, k),
    );
    expect([...other, JSON.stringify(h.queue.sent), ...h.lines].join('\n')).not.toMatch(
      /sums|scratch/,
    );
  });

  it('is chained with a leaf only the key of the session explains (P11)', async () => {
    const page = await voicePage();
    const { h } = page;
    await page.must(pad(page.next(), 0, 0, 'ab'));
    await page.start(Q1);
    await page.must(await manifest(page.next(), Q1, take()));
    await page.h.core.withdraw(AUTH);
    const stored = [...h.kv.list<StoredSessionEvent>({ prefix: 'ev:' })].map(([, e]) => e);
    const leaves = chainLines(h).flatMap(
      (l) => (JSON.parse(l) as { leaves?: string[] }).leaves ?? [],
    );
    expect(stored.map((e) => e.body.kind)).toEqual(['scratch.text', 'voice.start', 'answer.voice']);
    expect(leaves).toEqual(stored.map((e) => eventLeaf(e, LEAF_KEY)));
    const guess = stored.map((e) => eventLeaf(e, 'ab'.repeat(32)));
    // Another key: the start has a line and the same leaf; the note and the recording do not.
    expect(leaves.map((l, i) => l === guess[i])).toEqual([false, true, false]);
    expect(verifyChain(SESSION, chainLines(h))).toMatchObject({ ok: true });
  });

  it('holds 10,000 characters; an edit beyond, or one that does not fit, is acknowledged and dropped', async () => {
    const page = await notePage();
    const { h } = page;
    await serveCore(h, [WRITTEN]);
    const full = 'x'.repeat(SCRATCH_MAX_CHARS);
    await page.must(pad(1, 0, 0, full));
    const ack = await page.must(
      pad(2, 0, 0, 'y'),
      pad(3, SCRATCH_MAX_CHARS, 1, ''),
      text(4, WRITTEN, 0, 0, 'my answer'),
      pad(5, 0, 1, 'z'),
    );
    // The answer in the same batch lands, and only answers are ever listed as refused (W1-6).
    expect(ack).toMatchObject({ ackSeq: 5 });
    expect(ack.refusedSeqs).toBeUndefined();
    expect(padText(h)).toBe(`z${full.slice(1)}`);
    expect(storedKinds(h)).toEqual(['scratch.text', 'answer.text', 'scratch.text']);
  });

  it('never keeps half a character', async () => {
    const page = await notePage();
    await page.must(pad(1, 0, 0, '\u{1F600}'));
    await page.must(pad(2, 1, 1, ''));
    expect(padText(page.h)).toBe('\u{1F600}');
  });

  it('an edit carried from an older page is dropped once a newer one changed the text', async () => {
    const page = await notePage();
    const { h } = page;
    await page.must(pad(1, 0, 0, 'old '));
    const old = page.stream;
    h.clock.ms += 1_000;
    page.stream = liveView(await h.core.attach(AUTH)).streamId;
    const carry = (events: ReturnType<typeof pad>[]) =>
      h.core.events(AUTH, { streamId: page.stream, origin: { streamId: old }, events });
    expect(await carry([pad(2, 4, 0, 'page ')])).toMatchObject({ ok: true });
    expect(padText(h)).toBe('old page ');
    h.clock.ms += 1_000;
    await page.must(pad(1, 0, 9, 'new'));
    // It would fit the new text, and is still not what its page showed.
    expect(await carry([pad(3, 0, 0, 'late ')])).toMatchObject({ ok: true, ackSeq: 3 });
    expect(padText(h)).toBe('new');
  });

  it('comes back with a reload, for the next edit to go on from; not once the test is over or on hold (Q49)', async () => {
    for (const pkg of [undefined, makePackageV2(), makePackageV3()]) {
      const page = await notePage(pkg);
      const { h } = page;
      expect(liveView(await h.core.attach(AUTH))).not.toHaveProperty('scratch');
      page.stream = liveView(await h.core.attach(AUTH)).streamId;
      await page.must(pad(1, 0, 0, NOTE));
      const view = liveView(await h.core.attach(AUTH));
      expect(view.scratch).toBe(NOTE);
      page.stream = view.streamId;
      await page.must(pad(1, NOTE.length, 0, ' = 56'));
      expect(padText(h)).toBe(`${NOTE} = 56`);
      const suspended = h.clock.ms;
      page.seq = 1;
      await page.submit();
      // SEC-C1b-5: a finished session shows no text of the candidate.
      expect(liveView(await h.core.attach(AUTH))).not.toHaveProperty('scratch');

      const held = await notePage(pkg);
      await held.must(pad(1, 0, 0, NOTE));
      held.h.clock.ms = suspendAlarm(suspended) + 1;
      const hold = await held.h.core.attach(AUTH);
      expect(hold).toMatchObject({ ok: true, kind: 'suspended' });
      expect(JSON.stringify(hold)).not.toContain('sums');
    }
  });

  it('is no work on the test: carried answers keep their own time (FX-2)', async () => {
    const page = await voicePage();
    const before = page.h.kv.get<{ lastWorkAt?: number }>('meta')?.lastWorkAt;
    page.h.clock.ms += 5_000;
    await page.must(pad(page.next(), 0, 0, 'x'), heartbeat(page.next()));
    expect(page.h.kv.get<{ lastWorkAt?: number }>('meta')?.lastWorkAt).toBe(before);
  });

  it('a session that never used it has no file, and one that is withdrawn from writes none', async () => {
    const page = await notePage();
    await page.submit();
    expect(page.h.evidence.objects.has(files.scratchpad)).toBe(false);
    const other = await notePage();
    await other.must(pad(1, 0, 0, NOTE));
    await other.h.core.withdraw(AUTH);
    expect(other.h.evidence.objects.has(files.scratchpad)).toBe(false);
  });
});

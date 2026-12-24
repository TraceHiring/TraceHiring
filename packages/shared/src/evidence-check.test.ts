// Every leaf of a session's chain is accounted for once (AT-M4-08, DC-M4-5). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { canonicalJson } from './canonical-json.js';
import { checkEditLines, type EvidenceCheck } from './evidence-check.js';
import { InputClass } from './contracts-m4.js';
import {
  eventLeaf,
  evidenceLineOf,
  leafSalt,
  type ChainLeaves,
  type StoredSessionEvent,
} from './session-chain.js';
import { sha256HexSync } from './sha256-sync.js';

const KEY = 'ab'.repeat(32);
const STREAM = '10000000-0000-4000-8000-000000000001';
const T0 = Date.UTC(2026, 11, 23, 6);
/** A small seeded generator, so a failing case can be run again. */
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const TEXTS = ['a', 'नमस्ते', '"quoted"\\', 'line\nbreak', '🙂', '', ' '];
const body = (r: () => number, k: number): StoredSessionEvent['body'] => {
  const item = 1 + Math.floor(r() * 5);
  const n = Buffer.from(sha256HexSync(`nonce ${item}`), 'hex')
    .subarray(0, 16)
    .toString('base64url');
  const pick = Math.floor(r() * 17);
  if (pick < 5) {
    const i = TEXTS[Math.floor(r() * TEXTS.length)] ?? '';
    return {
      kind: 'answer.text',
      item,
      p: k,
      d: Math.floor(r() * 3),
      i,
      n,
      ...(r() < 0.3 ? { len: 7 } : {}),
      ...(r() < 0.6 ? { c: InputClass.options[Math.floor(r() * 8)] } : {}),
    };
  }
  if (pick < 7) return { kind: 'answer.choice', item, option: r() < 0.3 ? null : 'o1', n };
  if (pick === 7) return { kind: 'heartbeat' };
  if (pick === 8) return { kind: 'scratch.text', p: 0, d: 0, i: 'note' };
  if (pick === 9) return { kind: 'signal', sig: 'paste', item, len: 12 };
  if (pick === 10) return { kind: 'help.open' };
  if (pick === 11) {
    return {
      ...{
        kind: 'answer.voice',
        item,
        n,
        attempt: 1,
        bytes: 9000,
        durationMs: 4000,
        mime: 'audio/webm;codecs=opus',
      },
      ...{
        chunkSha256: ['ef'.repeat(32)],
        endedBy: 'stop',
        prepUsedMs: 900,
        ttfsMs: null,
        onsetMethod: 'energy-v1',
      },
    } as StoredSessionEvent['body'];
  }
  // M4's kinds: two without a line, two with one (DC-M4-5 again, now that they exist).
  if (pick === 12) return { kind: 'probe.text', p: 0, d: 0, i: TEXTS[1] ?? '' };
  if (pick === 13) return { kind: 'probe.skip' };
  if (pick === 14) return { kind: 'pause.request', reason: 'camera' };
  if (pick === 15) return { kind: 'signal', sig: 'face.absent', item, ms: 3200 };
  return { kind: 'section.finish', sectionId: '20000000-0000-4000-8000-000000000001' };
};
interface Files {
  leaves: Map<number, string>;
  events: Set<number>;
  lines: string[];
}
/** The three files of a session as the session object writes them (what S2 builds). */
const session = (seed: number, size = 60): Files => {
  const r = rng(seed);
  const [leaves, events, lines] = [new Map<number, string>(), new Set<number>(), [] as string[]];
  for (let gseq = 1; gseq <= size; gseq += 1) {
    const b = body(r, gseq);
    const stored: StoredSessionEvent = {
      ...{ gseq, streamId: STREAM, seq: gseq, t: gseq * 40, tServer: T0 + gseq * 40, body: b },
      ...(b.kind.startsWith('answer.') && r() < 0.1 ? { refused: true as const } : {}),
    };
    const leaf = eventLeaf(stored, KEY);
    leaves.set(gseq, leaf);
    if (evidenceLineOf(stored) !== null) {
      events.add(gseq);
    } else if (b.kind === 'answer.text' || b.kind === 'answer.choice') {
      const { n, ...rest } = b;
      lines.push(
        canonicalJson({
          ...{
            gseq,
            streamId: STREAM,
            seq: gseq,
            t: stored.t,
            tServer: new Date(stored.tServer).toISOString(),
          },
          ...rest,
          nSha256: sha256HexSync(n),
          ...(stored.refused === undefined ? {} : { refused: true }),
          salt: leafSalt(KEY, gseq),
        }),
      );
    } else {
      lines.push(canonicalJson({ gseq, kind: 'closed', of: b.kind, leaf }));
    }
  }
  return { leaves, events, lines };
};
const check = (f: Files, last = 60): EvidenceCheck =>
  checkEditLines(f.leaves as unknown as ChainLeaves, last, f.events, f.lines);
const reasonOf = (c: EvidenceCheck): string => (c.ok ? 'ok' : c.reason);

describe('checkEditLines: honest sessions', () => {
  it('300 random sessions account for every leaf, once', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const f = session(seed);
      const c = check(f);
      if (!c.ok) throw new Error(`seed ${seed}: ${c.reason} at ${c.gseq}`);
      expect(c.opened + c.closed + f.events.size).toBe(f.leaves.size);
      expect(JSON.stringify(c.edits)).not.toContain('salt');
    }
  });
  it('names each kind that has no line and is not opened', () => {
    const closed = session(3, 200).lines.flatMap((l) => {
      const o = JSON.parse(l) as { kind: string; of?: string };
      return o.of === undefined ? [] : [o.of];
    });
    expect([...new Set(closed)].sort()).toEqual([
      ...['answer.voice', 'probe.skip', 'probe.text', 'scratch.text', 'section.finish'],
    ]);
  });
});

describe('checkEditLines: damaged evidence', () => {
  const at = (f: Files, kind: string) => f.lines.findIndex((l) => l.includes(`"kind":"${kind}"`));
  const edit = (f: Files, i: number, change: object) => {
    f.lines[i] = canonicalJson({ ...(JSON.parse(f.lines[i] ?? '') as object), ...change });
  };
  it.each([
    ['one changed character', (f: Files) => edit(f, at(f, 'answer.text'), { i: 'zz' }), 'leaf'],
    ['a changed choice', (f: Files) => edit(f, at(f, 'answer.choice'), { option: 'o9' }), 'leaf'],
    ['a changed time', (f: Files) => edit(f, at(f, 'answer.text'), { t: 1 }), 'leaf'],
    [
      'a refused mark added',
      (f: Files) => edit(f, at(f, 'answer.choice'), { refused: true, item: 5 }),
      'leaf',
    ],
    [
      'another salt',
      (f: Files) => edit(f, at(f, 'answer.text'), { salt: 'cd'.repeat(32) }),
      'leaf',
    ],
    [
      'a closed leaf that is not the chain’s',
      (f: Files) => edit(f, at(f, 'closed'), { leaf: 'cd'.repeat(32) }),
      'leaf',
    ],
    ['a dropped answer line', (f: Files) => f.lines.splice(at(f, 'answer.text'), 1), 'missing'],
    ['a dropped closed line', (f: Files) => f.lines.splice(at(f, 'closed'), 1), 'missing'],
    ['a dropped event line', (f: Files) => f.events.delete([...f.events][0] ?? 0), 'missing'],
    ['two lines swapped', (f: Files) => f.lines.reverse(), 'order'],
    [
      'a line no leaf stands for',
      (f: Files) =>
        f.lines.push(
          canonicalJson({ gseq: 999, kind: 'closed', of: 'scratch.text', leaf: 'cd'.repeat(32) }),
        ),
      'unknown',
    ],
    [
      'a kind that may not be closed',
      (f: Files) => edit(f, at(f, 'closed'), { of: 'answer.text' }),
      'malformed',
    ],
    ['cut-off JSON', (f: Files) => (f.lines[0] = (f.lines[0] ?? '').slice(0, -4)), 'malformed'],
  ])('%s', (_name, damage, reason) => {
    const f = session(11);
    expect(reasonOf(check(f))).toBe('ok');
    damage(f);
    expect(reasonOf(check(f))).toBe(reason);
  });
  it.each([
    ['no leaf at all', (f: Files) => f.leaves.clear(), 'gap'],
    [
      'the first four leaves gone, their lines kept',
      (f: Files) => [1, 2, 3, 4].forEach((n) => f.leaves.delete(n)),
      'gap',
    ],
    ['a leaf beyond the last event', (f: Files) => f.leaves.set(61, 'cd'.repeat(32)), 'gap'],
    [
      'an event with a line in both files',
      (f: Files) => f.events.add((JSON.parse(f.lines[3] ?? '') as { gseq: number }).gseq),
      'twice',
    ],
    [
      'an answer without its salt',
      (f: Files) =>
        (f.lines[at(f, 'answer.text')] = (f.lines[at(f, 'answer.text')] ?? '').replace(
          /"salt":"[0-9a-f]{64}",?/,
          '',
        )),
      'malformed',
    ],
  ])('%s', (_name, damage, reason) => {
    const f = session(11);
    damage(f);
    expect(reasonOf(check(f))).toBe(reason);
  });
  it('a chain that ends early', () => {
    expect(reasonOf(check(session(11), 61))).toBe('gap');
  });
  it('an edit disguised as a closed line passes here: only the replay against final.json finds it (N1)', () => {
    const f = session(11);
    const i = at(f, 'answer.text');
    const { gseq } = JSON.parse(f.lines[i] ?? '') as { gseq: number };
    f.lines[i] = canonicalJson({
      gseq,
      kind: 'closed',
      of: 'scratch.text',
      leaf: f.leaves.get(gseq) ?? '',
    });
    const c = check(f);
    expect(c.ok && c.edits.every((e) => e.gseq !== gseq)).toBe(true);
  });
});

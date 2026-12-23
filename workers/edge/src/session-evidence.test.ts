// events.ndjson (specs/d1-demo-slice.md §4.4, L-21; specs/m3a-session-authority.md §3.5 "Leaf form"): every line is
// `evidenceLineOf`, the one form the chain's leaves attest, for each kind of signal the contract knows and for a
// heartbeat; the written bytes are those of D1, so a final mirror built before M3a still matches its file.
import { ClientSignal } from '@trace/shared/contracts/candidate';
import { evidenceLineOf } from '@trace/shared/session-chain';
import { describe, expect, it } from 'vitest';
import { eventsNdjson, type EventBody, type StoredEvent } from './session-evidence.js';

const STREAM = '00000000-0000-4000-8000-000000000001';
const T = Date.UTC(2026, 9, 18, 9, 0, 0);
const ENVELOPE = (gseq: number) =>
  `"gseq":${gseq},"streamId":"${STREAM}","t":${gseq * 100},"tServer":"2026-10-18T09:00:00.000Z"`;

/** One body of every kind that has a line, with its fields as D1 wrote them after the envelope. */
const SIGNALS: { body: EventBody; fields: string }[] = [
  {
    body: { kind: 'signal', sig: 'paste', item: 2, len: 7 },
    fields: '"kind":"signal","sig":"paste","item":2,"len":7',
  },
  {
    body: { kind: 'signal', sig: 'drop', item: null, len: 0, dt: 'files' },
    fields: '"kind":"signal","sig":"drop","item":null,"len":0,"dt":"files"',
  },
  {
    body: { kind: 'signal', sig: 'untrusted_input', item: 2, via: 'beforeinput', count: 3 },
    fields: '"kind":"signal","sig":"untrusted_input","item":2,"via":"beforeinput","count":3',
  },
  {
    body: { kind: 'signal', sig: 'tab_hidden', item: 1, ms: 4000 },
    fields: '"kind":"signal","sig":"tab_hidden","item":1,"ms":4000',
  },
  {
    body: { kind: 'signal', sig: 'fullscreen_exit', item: null },
    fields: '"kind":"signal","sig":"fullscreen_exit","item":null',
  },
];
const BODIES = [
  ...SIGNALS,
  { body: { kind: 'heartbeat' } as EventBody, fields: '"kind":"heartbeat"' },
];

const stored = (gseq: number, body: EventBody): StoredEvent => ({
  gseq,
  streamId: STREAM,
  seq: gseq,
  t: gseq * 100,
  tServer: T,
  body,
});

describe('events.ndjson (§3.5, L-21)', () => {
  it('covers every signal kind of the contract (a new kind must be added here)', () => {
    expect(SIGNALS.map(({ body }) => (body.kind === 'signal' ? body.sig : '')).sort()).toEqual(
      ClientSignal.options.map((o) => o.shape.sig.value).sort(),
    );
  });

  it('writes evidenceLineOf for each, byte for byte as D1 did', () => {
    const events = BODIES.map(({ body }, i) => stored(i + 1, body));
    const body = eventsNdjson(events);
    expect(body).toBe(BODIES.map(({ fields }, i) => `{${ENVELOPE(i + 1)},${fields}}\n`).join(''));
    expect(body).toBe(events.map((e) => `${JSON.stringify(evidenceLineOf(e))}\n`).join(''));
  });

  it('writes no line for an answer or a section finish', () => {
    const answers: EventBody[] = [
      { kind: 'answer.text', item: 2, p: 0, d: 0, i: 'words', n: 'n'.repeat(22) },
      { kind: 'answer.choice', item: 1, option: 'a', n: 'n'.repeat(22) },
      { kind: 'section.finish', sectionId: STREAM },
    ];
    expect(eventsNdjson(answers.map((body, i) => stored(i + 1, body)))).toBe('');
  });

  it('refuses a stored field the contract does not know: no leaf would attest its line', () => {
    const odd = { kind: 'signal', sig: 'paste', item: 2, len: 7, note: 'x' } as EventBody;
    expect(() => eventsNdjson([stored(1, odd)])).toThrow();
  });
});

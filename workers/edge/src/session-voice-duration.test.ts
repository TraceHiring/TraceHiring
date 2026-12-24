// The length of a recording from its container (specs/m3b-candidate-experience.md B-19, B-17 b): each accepted type, cut off
// anywhere, and hostile bytes. Synthetic containers only.
import type { VoiceMime } from '@trace/shared/voice-policy';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { durationOf, hasSignature } from './session-voice-duration.js';
import { cut, mp4, ogg, webm } from './voice.test-helpers.js';

const WEBM = 'audio/webm;codecs=opus';
const OGG = 'audio/ogg;codecs=opus';
const files: [VoiceMime, (s: number) => Uint8Array][] = [
  [WEBM, webm],
  [OGG, ogg],
  ['audio/mp4;codecs=mp4a.40.2', mp4],
  ['audio/mp4', (s) => mp4(s, 1, false)],
];

describe('durationOf', () => {
  it.each(files)('%s: a whole recording, and one that lost its end', (mime, make) => {
    expect(hasSignature(mime, make(1))).toBe(true);
    for (const seconds of [1, 12, 90]) expect(durationOf(mime, make(seconds))).toBe(seconds * 1000);
    const [head] = cut(make(20), 2);
    const half = durationOf(mime, head ?? new Uint8Array());
    expect(half).toBeGreaterThan(8_000);
    expect(half).toBeLessThan(12_000);
  });

  it('knows each type by its first bytes only', () => {
    expect(hasSignature(OGG, webm(1))).toBe(false);
    expect(hasSignature('audio/mp4', ogg(1))).toBe(false);
    expect(hasSignature(WEBM, new Uint8Array([0x1a, 0x45]))).toBe(false);
  });

  it('says null where there is no time to read, and never throws or hangs', () => {
    for (const [mime] of files) {
      expect(durationOf(mime, new Uint8Array())).toBeNull();
      expect(durationOf(mime, new Uint8Array(2000).fill(0xff))).toBeNull();
      expect(durationOf(mime, new Uint8Array(2000))).toBeNull();
    }
    fc.assert(
      fc.property(
        fc.constantFrom(...files),
        fc.array(fc.tuple(fc.nat(4000), fc.nat(255)), { maxLength: 30 }),
        ([mime, make], edits) => {
          const bytes = make(5);
          for (const [at, value] of edits) bytes[at % bytes.length] = value;
          const ms = durationOf(mime, bytes);
          return ms === null || (Number.isInteger(ms) && ms >= 0);
        },
      ),
    );
  });
});

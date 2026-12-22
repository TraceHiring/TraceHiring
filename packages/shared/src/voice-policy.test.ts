import { describe, expect, it } from 'vitest';
import {
  VOICE_MIMES,
  VOICE_POLICY_V1,
  voiceChunksMax,
  voiceMime,
  voiceObjectKey,
  voicePartKey,
} from './voice-policy.js';

describe('voice policy v1 (B-16, B-19)', () => {
  it('normalises what browsers report and refuses every other type', () => {
    for (const mime of VOICE_MIMES) expect(voiceMime(mime)).toBe(mime);
    expect(voiceMime('audio/webm; codecs="opus"')).toBe('audio/webm;codecs=opus');
    expect(voiceMime('audio/ogg; codecs=opus')).toBe('audio/ogg;codecs=opus');
    expect(voiceMime('Audio/MP4; codecs=mp4a.40.2')).toBe('audio/mp4;codecs=mp4a.40.2');
    const refused = [
      '',
      'audio/webm',
      'video/webm;codecs=opus',
      'audio/wav',
      'audio/mp4;codecs=opus',
    ];
    for (const raw of [...refused, 'audio/webm;codecs=opus,vp8', '__proto__']) {
      expect(voiceMime(raw)).toBeNull();
    }
  });

  it('allows ceil(A / 5) + 2 chunks', () => {
    expect([1, 5, 6, 90, 300].map(voiceChunksMax)).toEqual([3, 3, 4, 20, 62]);
  });

  it('names the audio by its place in the section’s draw, as the database guard does (W0-20)', () => {
    const place = { orgId: 'o', sessionId: 's', sectionId: 'c', drawPosition: 1, attempt: 2 };
    expect(VOICE_MIMES.map((mime) => voiceObjectKey(place, mime))).toEqual([
      'media/o/s/voice/c-1-2.webm',
      'media/o/s/voice/c-1-2.ogg',
      'media/o/s/voice/c-1-2.m4a',
      'media/o/s/voice/c-1-2.m4a',
    ]);
    expect(voicePartKey(place, 0, 'ab')).toBe('voice-parts/o/s/c-1-2/0-ab.part');
  });

  it('a full answer at the asked bit rate fits: 300 s is under the assembled limit', () => {
    expect((300 * VOICE_POLICY_V1.audioBitsPerSecond) / 8).toBeLessThan(
      VOICE_POLICY_V1.assembledMaxBytes,
    );
  });
});

import { describe, expect, it } from 'vitest';
import { decodeMask, encodeMask, ovalOf, PHOTO_OVAL } from './photo-oval.js';

describe('the oval of the start photo (A4-24)', () => {
  it('is the guide the candidate sees: radii 30 % of the width and 42 % of the height', () => {
    expect(PHOTO_OVAL).toEqual({ rxPermille: 300, ryPermille: 420 });
    expect(ovalOf(640, 480)).toEqual({ cx: 320, cy: 240, rx: 192, ry: 201.6 });
  });
});

describe('the mask of a still (M4-18)', () => {
  it('goes there and back, and none means that all of it is blurred', () => {
    const mask = { cx: 500, cy: 420, rx: 180, ry: 260 };
    expect(encodeMask(mask)).toBe('500,420,180,260');
    expect(decodeMask('500,420,180,260')).toEqual(mask);
    expect(decodeMask(encodeMask(null))).toBeNull();
  });
  it.each(['', '1,2,3', '1,2,3,4,5', '500,420,0,260', '1001,420,180,260', '0500,420,180,260'])(
    'refuses %j',
    (text) => expect(decodeMask(text)).toBeUndefined(),
  );
  it('refuses a fraction, a sign, a space and a second ellipse', () => {
    for (const text of ['5.5,1,1,1', '-5,1,1,1', '5, 1,1,1', '5,1,1,1;5,1,1,1', 'NONE']) {
      expect(decodeMask(text)).toBeUndefined();
    }
  });
});

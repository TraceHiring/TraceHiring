// Where the start photo may be sharp (specs/d1-demo-slice.md §4.5; specs/m4-capture-integrity.md §4.7, A4-24), exported as
// "@trace/shared/photo-oval". One source for the guide on the screen, the blur on the device and the server's check, which gets the
// two numbers as parameters because packages/jpeg-check imports nothing. No zod: the candidate app bundles this file.

/** The radii of the face guide in permille of the picture's width and height; its centre is the picture's. */
export const PHOTO_OVAL = Object.freeze({ rxPermille: 300, ryPermille: 420 } as const);

/** An axis-aligned ellipse in pixel coordinates. */
export interface Oval {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

export const ovalOf = (width: number, height: number): Oval => ({
  cx: width * 0.5,
  cy: height * 0.5,
  rx: (width * PHOTO_OVAL.rxPermille) / 1000,
  ry: (height * PHOTO_OVAL.ryPermille) / 1000,
});

/**
 * Where a still of the test may be sharp (M4-18, §4.7): ellipses in permille of the picture's width and height. A still has one, or
 * none when no face was found, and then all of it is blurred. The frames of a clip carry their own inside `trace-frames-v1`.
 */
export interface MaskEllipse {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}
/**
 * The request header of `PUT /v1/session/evidence/:ticketNo`. The edge checks its form and stores it as the custom metadata `mask` of the
 * R2 object, so the check finds it with the picture, for a suspended session too, and it stands in no table and no message.
 */
export const MASK_HEADER = 'x-media-mask';
export const MASK_METADATA = 'mask';
const ELLIPSE = /^(\d{1,4}),(\d{1,4}),(\d{1,4}),(\d{1,4})$/;
export const encodeMask = (mask: MaskEllipse | null): string =>
  mask === null ? 'none' : [mask.cx, mask.cy, mask.rx, mask.ry].join(',');
/** `undefined` for any other text: the upload is refused. How big an ellipse may be is the check's to say. */
export const decodeMask = (text: string): MaskEllipse | null | undefined => {
  if (text === 'none') return null;
  const [cx, cy, rx, ry] = (ELLIPSE.exec(text) ?? []).slice(1).map(Number);
  if (cx === undefined || cy === undefined || rx === undefined || ry === undefined)
    return undefined;
  const mask = { cx, cy, rx, ry };
  const fits = cx <= 1000 && cy <= 1000 && rx >= 1 && rx <= 1000 && ry >= 1 && ry <= 1000;
  return fits && encodeMask(mask) === text ? mask : undefined;
};

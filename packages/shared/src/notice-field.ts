// What an org's own words may contain where a candidate reads them (specs/m3b-candidate-experience.md B-31). The CHECKs of
// `org_policies` refuse the same.

/** Line breaks and control characters, and the invisible marks that turn the reading direction of the rest of a line round. */
const HIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\u061C\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/u;

/** One visible line with nothing a template or a section marker is made of. U+200C and U+200D stay: Hindi needs them. */
export const fitsNotice = (value: string): boolean =>
  value.trim() !== '' &&
  !HIDDEN.test(value) &&
  !['{{', '}}', '[[', ']]'].some((mark) => value.includes(mark));

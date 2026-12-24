// What an org's own words may contain where a candidate reads them (specs/m3b-candidate-experience.md B-31). The CHECKs of
// `org_policies` refuse the same, as far as their regex dialect goes.

/** Line breaks and control characters, and what is invisible or turns the reading direction of the rest of a line round. */
const HIDDEN = /[\p{Cc}\p{Zl}\p{Zp}]|(?![\u200C\u200D])\p{Default_Ignorable_Code_Point}/u;
/** More marks on one letter than any script needs: they can be drawn over the lines around it. */
const STACKED = /[\p{M}\u200C\u200D]{6}/u;

/**
 * One line with a letter or a digit somebody can see, and nothing a template or a section marker is made of. U+200C and
 * U+200D stay: Hindi needs them.
 */
export const fitsNotice = (value: string): boolean =>
  /[\p{L}\p{N}]/u.test(value) &&
  !HIDDEN.test(value) &&
  !STACKED.test(value) &&
  !['{{', '}}', '[[', ']]'].some((mark) => value.includes(mark));

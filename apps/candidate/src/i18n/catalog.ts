// Every candidate string in both languages, by key (specs/m3b-candidate-experience.md B-5, §4.7). The lead owns this file; a
// stream adds an area file with `defineCopy` and one line here. The screens move over from copy.ts in Wave 3.
import { defineCopy } from './define';

const common = defineCopy({
  'common.language.en': { en: 'English', hi: 'English', review: 'pending' },
  'common.language.hi': { en: 'हिन्दी', hi: 'हिन्दी', review: 'pending' },
  'common.language.label': { en: 'Language', hi: 'भाषा', review: 'pending' },
  'common.skip': { en: 'Skip to the question', hi: 'सीधे प्रश्न पर जाएँ', review: 'pending' },
  'common.help': { en: 'Help', hi: 'सहायता', review: 'pending' },
});

/** Rule 9 and F-M3b-11 (§4.1): the confirming question gives no reason and no hint about the other answer. */
const age = defineCopy({
  'age.title': { en: 'Your age', hi: 'आपकी उम्र', review: 'pending' },
  'age.question': {
    en: 'Are you 18 or older?',
    hi: 'क्या आपकी उम्र 18 वर्ष या उससे अधिक है?',
    review: 'pending',
  },
  'age.confirm.question': {
    en: 'You said you are under 18. Is that correct?',
    hi: 'आपने बताया कि आपकी उम्र 18 वर्ष से कम है। क्या यह सही है?',
    review: 'pending',
  },
  'age.yes': { en: 'Yes', hi: 'हाँ', review: 'pending' },
  'age.no': { en: 'No', hi: 'नहीं', review: 'pending' },
  'age.blocked.title': {
    en: 'You can’t take this test',
    hi: 'आप यह टेस्ट नहीं दे सकते',
    review: 'pending',
  },
  'age.blocked.body': {
    en: 'You can’t take this test because it is only open to people aged 18 or over. If this is a mistake, contact the employer who invited you.',
    hi: 'आप यह टेस्ट नहीं दे सकते क्योंकि यह केवल 18 वर्ष या उससे अधिक उम्र के लोगों के लिए है। अगर यह गलती है, तो उस नियोक्ता से संपर्क करें जिसने आपको आमंत्रित किया है।',
    review: 'pending',
  },
});

const AREAS = [common, age] as const;
export const AREA_KEYS: readonly string[] = AREAS.flatMap((area) => Object.keys(area));

export const CATALOG = { ...common, ...age } as const;
export type CopyKey = keyof typeof CATALOG;

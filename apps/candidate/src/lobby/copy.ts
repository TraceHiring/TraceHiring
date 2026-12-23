// The texts of the lobby screens, from the link to the start photo (specs/m3b-candidate-experience.md §4.1, §4.2, §3.3, §4.7).
// Stream D6 owns this file.
import { defineCopy } from '../i18n/define';

/** Rule 9 and F-M3b-11 (§4.1): the confirming question gives no reason and no hint about the other answer. */
export const lobbyCopy = defineCopy({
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

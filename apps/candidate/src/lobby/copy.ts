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
  'practice.entry': {
    en: 'Try a practice test',
    hi: 'अभ्यास टेस्ट आज़माएँ',
    review: 'pending',
  },
  'consent.changed': {
    en: 'The notice has changed in the meantime. Please read it again and agree to it.',
    hi: 'इस बीच सूचना बदल गई है। कृपया इसे फिर से पढ़ें और सहमति दें।',
    review: 'pending',
  },
  'start.title': { en: 'Ready to start', hi: 'शुरू करने के लिए तैयार', review: 'pending' },
  'start.photoSaved': {
    en: 'Your photo is saved.',
    hi: 'आपकी फ़ोटो सहेज ली गई है।',
    review: 'pending',
  },
  'start.noPhoto': {
    en: 'You continue without a photo.',
    hi: 'आप बिना फ़ोटो के आगे बढ़ रहे हैं।',
    review: 'pending',
  },
  'start.timer': {
    en: 'The timer starts when you press Start test.',
    hi: '“टेस्ट शुरू करें” दबाते ही समय चलना शुरू हो जाता है।',
    review: 'pending',
  },
  'start.button': { en: 'Start test', hi: 'टेस्ट शुरू करें', review: 'pending' },
  'extra.title': {
    en: 'Your request for extra time',
    hi: 'अतिरिक्त समय के लिए आपका अनुरोध',
    review: 'pending',
  },
  'extra.waiting': {
    en: 'The employer has not answered your request yet. Open your invitation link again later to see the answer.',
    hi: 'नियोक्ता ने अभी आपके अनुरोध का उत्तर नहीं दिया है। उत्तर देखने के लिए बाद में अपना आमंत्रण लिंक फिर से खोलें।',
    review: 'pending',
  },
  'extra.linkEndsFirst': {
    en: 'Your invitation link works only until {when}. That is before the employer has to answer.',
    hi: 'आपका आमंत्रण लिंक केवल {when} तक काम करेगा। यह नियोक्ता के उत्तर की अंतिम सीमा से पहले है।',
    review: 'pending',
  },
  'extra.startNow': {
    en: 'Start now with {pct} % extra time',
    hi: 'अभी {pct} % अतिरिक्त समय के साथ शुरू करें',
    review: 'pending',
  },
  'extra.startNowWithout': {
    en: 'Start now without extra time',
    hi: 'अभी बिना अतिरिक्त समय के शुरू करें',
    review: 'pending',
  },
  'extra.added': {
    en: 'Your test has {pct} % extra time.',
    hi: 'आपके टेस्ट में {pct} % अतिरिक्त समय जोड़ा गया है।',
    review: 'pending',
  },
  'extra.none': {
    en: 'No extra time is added to your test.',
    hi: 'आपके टेस्ट में अतिरिक्त समय नहीं जोड़ा गया है।',
    review: 'pending',
  },
});

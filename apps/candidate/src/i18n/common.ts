// What every screen shares (specs/m3b-candidate-experience.md B-5, §4.7): the shell and the building blocks of ui.tsx. The lead
// owns this file. An area's texts are imported by the screens that show them, so a lazy screen brings its own.
import { defineCopy } from './define';

export const commonCopy = defineCopy({
  'common.language.en': { en: 'English', hi: 'English', review: 'pending' },
  'common.language.hi': { en: 'हिन्दी', hi: 'हिन्दी', review: 'pending' },
  'common.language.label': { en: 'Language', hi: 'भाषा', review: 'pending' },
  'common.skip': { en: 'Skip to the question', hi: 'सीधे प्रश्न पर जाएँ', review: 'pending' },
  'common.help': { en: 'Help', hi: 'सहायता', review: 'pending' },
  'common.close': { en: 'Close', hi: 'बंद करें', review: 'pending' },
  'common.error.title': {
    en: 'There is a problem',
    hi: 'एक समस्या है',
    review: 'pending',
  },
  'common.loading': { en: 'Loading…', hi: 'लोड हो रहा है…', review: 'pending' },
  'common.version': { en: 'Version {version}', hi: 'संस्करण {version}', review: 'pending' },
  'common.minute': { en: '{n} minute', hi: '{n} मिनट', review: 'pending' },
  'common.minutes': { en: '{n} minutes', hi: '{n} मिनट', review: 'pending' },
  'common.retry': { en: 'Try again', hi: 'फिर से कोशिश करें', review: 'pending' },
  'common.continue': { en: 'Continue', hi: 'आगे बढ़ें', review: 'pending' },
  'common.back': { en: 'Back', hi: 'वापस', review: 'pending' },
  'common.problem.network': {
    en: 'We could not reach the test service. Check your connection and try again.',
    hi: 'हम टेस्ट सेवा तक नहीं पहुँच सके। अपना कनेक्शन देखें और फिर से कोशिश करें।',
    review: 'pending',
  },
  'common.problem.generic': {
    en: 'Please try again. If this keeps happening, contact the person who invited you.',
    hi: 'कृपया फिर से कोशिश करें। अगर ऐसा बार-बार हो, तो उस व्यक्ति से संपर्क करें जिसने आपको आमंत्रित किया है।',
    review: 'pending',
  },
  'common.problem.changed': {
    en: 'Something has changed in the meantime. Please try again.',
    hi: 'इस बीच कुछ बदल गया है। कृपया फिर से कोशिश करें।',
    review: 'pending',
  },
  'common.problem.notReady': {
    en: 'This test isn’t ready yet. Please contact the employer.',
    hi: 'यह टेस्ट अभी तैयार नहीं है। कृपया नियोक्ता से संपर्क करें।',
    review: 'pending',
  },
  'common.problem.wait': {
    en: 'Please wait {time} and try again.',
    hi: 'कृपया {time} रुकें और फिर से कोशिश करें।',
    review: 'pending',
  },
  'common.problem.outsideWindow': {
    en: 'This test cannot start right now. If its start time has not come yet, wait and press Start test again. If the start time is over, open your invitation link again to see what you can do.',
    hi: 'यह टेस्ट अभी शुरू नहीं हो सकता। अगर शुरू होने का समय अभी नहीं आया है, तो रुकें और “टेस्ट शुरू करें” फिर से दबाएँ। अगर शुरू करने का समय निकल गया है, तो अपना आमंत्रण लिंक फिर से खोलें और देखें कि आप क्या कर सकते हैं।',
    review: 'pending',
  },
  // A withdrawal nobody confirmed (B-27): neither that it is recorded, nor that it is not.
  'common.unconfirmed': {
    en: 'We could not confirm your withdrawal. It may not be recorded.',
    hi: 'हम सहमति की वापसी की पुष्टि नहीं कर सके। हो सकता है कि यह दर्ज न हुई हो।',
    review: 'pending',
  },
  'common.unconfirmed.check': {
    en: 'Check or withdraw again',
    hi: 'देखें या फिर से सहमति वापस लें',
    review: 'pending',
  },
  'common.unconfirmed.byLink': {
    en: 'To check it, open your invitation link again.',
    hi: 'यह देखने के लिए अपना आमंत्रण लिंक फिर से खोलें।',
    review: 'pending',
  },
  'common.second': { en: '{n} second', hi: '{n} सेकंड', review: 'pending' },
  'common.seconds': { en: '{n} seconds', hi: '{n} सेकंड', review: 'pending' },
});

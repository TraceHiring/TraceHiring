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
  'common.problem.parts': {
    en: 'Your test has not started, because this page could not load everything it needs. Check your connection and press Start test again. If that does not help, open your invitation link again.',
    hi: 'आपका टेस्ट शुरू नहीं हुआ है, क्योंकि यह पेज अपनी ज़रूरत की सभी चीज़ें लोड नहीं कर सका। अपना कनेक्शन देखें और “टेस्ट शुरू करें” फिर से दबाएँ। अगर इससे काम न बने, तो अपना आमंत्रण लिंक फिर से खोलें।',
    review: 'pending',
  },
  // A part of the page whose code did not arrive or stopped with an error (PartOf.tsx).
  'common.part.closed': {
    en: 'This part of the page could not be opened. Check your connection and try again. If that does not help, open your invitation link again.',
    hi: 'पेज का यह हिस्सा नहीं खुल सका। अपना कनेक्शन देखें और फिर से कोशिश करें। अगर इससे काम न बने, तो अपना आमंत्रण लिंक फिर से खोलें।',
    review: 'pending',
  },
  'common.part.inTest': {
    en: 'This part of the page could not be opened. Your test goes on. Check your connection and try again.',
    hi: 'पेज का यह हिस्सा नहीं खुल सका। आपका टेस्ट चल रहा है। अपना कनेक्शन देखें और फिर से कोशिश करें।',
    review: 'pending',
  },
  // Whoever sees no test thinks of the time and of the answers first (SPEC-A-4).
  'common.part.test': {
    en: 'We could not open your test on this page yet. Your time may be running. All answers that were saved are kept. Check your connection. This page keeps trying by itself. If your test is still not here after a minute, load this page again.',
    hi: 'हम इस पेज पर आपका टेस्ट अभी नहीं खोल सके। हो सकता है कि आपका समय चल रहा हो। आपके सहेजे गए सभी उत्तर सुरक्षित हैं। अपना कनेक्शन देखें। यह पेज अपने आप कोशिश करता रहता है। अगर एक मिनट बाद भी आपका टेस्ट न दिखे, तो इस पेज को फिर से लोड करें।',
    review: 'pending',
  },
  'common.part.testBroke': {
    en: 'Your test stopped on this page. Your time may be running. All answers that were saved are kept. Press Try again now. If that does not help, open your invitation link again.',
    hi: 'इस पेज पर आपका टेस्ट रुक गया है। हो सकता है कि आपका समय चल रहा हो। आपके सहेजे गए सभी उत्तर सुरक्षित हैं। अभी “फिर से कोशिश करें” दबाएँ। अगर इससे काम न बने, तो अपना आमंत्रण लिंक फिर से खोलें।',
    review: 'pending',
  },
  'common.startWaits': {
    en: 'Loading everything your test needs. Your time has not started yet.',
    hi: 'आपके टेस्ट के लिए ज़रूरी सभी चीज़ें लोड हो रही हैं। आपका समय अभी शुरू नहीं हुआ है।',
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

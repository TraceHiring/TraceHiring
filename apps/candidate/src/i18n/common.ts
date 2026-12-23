// What every screen shares (specs/m3b-candidate-experience.md B-5, §4.7): the shell and the building blocks of ui.tsx. The lead
// owns this file. An area's texts are imported by the screens that show them, so a lazy screen brings its own.
import { defineCopy } from './define';

export const commonCopy = defineCopy({
  'common.language.en': { en: 'English', hi: 'English', review: 'pending' },
  'common.language.hi': { en: 'हिन्दी', hi: 'हिन्दी', review: 'pending' },
  'common.language.label': { en: 'Language', hi: 'भाषा', review: 'pending' },
  'common.skip': { en: 'Skip to the question', hi: 'सीधे प्रश्न पर जाएँ', review: 'pending' },
  'common.help': { en: 'Help', hi: 'सहायता', review: 'pending' },
  'common.error.title': {
    en: 'There is a problem',
    hi: 'एक समस्या है',
    review: 'pending',
  },
  'common.loading': { en: 'Loading…', hi: 'लोड हो रहा है…', review: 'pending' },
  'common.version': { en: 'Version {version}', hi: 'संस्करण {version}', review: 'pending' },
  'common.minute': { en: '{n} minute', hi: '{n} मिनट', review: 'pending' },
  'common.minutes': { en: '{n} minutes', hi: '{n} मिनट', review: 'pending' },
  'common.second': { en: '{n} second', hi: '{n} सेकंड', review: 'pending' },
  'common.seconds': { en: '{n} seconds', hi: '{n} सेकंड', review: 'pending' },
});

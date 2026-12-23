// The texts of the receipt, the status page and the withdrawn screen of specs/m3b-candidate-experience.md §4.5. Stream D6 owns
// this file.
import { defineCopy } from '../i18n/define';

export const statusCopy = defineCopy({
  'status.entry': {
    en: 'Check your status or withdraw',
    hi: 'अपनी स्थिति देखें या सहमति वापस लें',
    review: 'pending',
  },
  /** After a withdrawal. */
  'status.check': { en: 'Check your status', hi: 'अपनी स्थिति देखें', review: 'pending' },
  'status.title': { en: 'Your test status', hi: 'आपके टेस्ट की स्थिति', review: 'pending' },
  'status.over': {
    en: 'This test is over. Thank you.',
    hi: 'यह टेस्ट समाप्त हो गया है। धन्यवाद।',
    review: 'pending',
  },
  'status.upload.sending': {
    en: 'Your spoken answers are still being saved. Keep this page open.',
    hi: 'आपके बोले हुए उत्तर अभी सहेजे जा रहे हैं। यह पेज खुला रखें।',
    review: 'pending',
  },
  'status.upload.done': {
    en: 'Your spoken answers are saved.',
    hi: 'आपके बोले हुए उत्तर सहेज लिए गए हैं।',
    review: 'pending',
  },
  'status.upload.incomplete': {
    en: 'A part of a spoken answer could not be saved in time. Your other answers are safe.',
    hi: 'एक बोले हुए उत्तर का कुछ हिस्सा समय पर सहेजा नहीं जा सका। आपके बाकी उत्तर सुरक्षित हैं।',
    review: 'pending',
  },
  'status.withdrawn.title': {
    en: 'You have withdrawn from this test',
    hi: 'आपने अपनी सहमति वापस ले ली है',
    review: 'pending',
  },
  'status.withdrawn.body': {
    en: 'Your withdrawal is recorded. The test has ended.',
    hi: 'आपकी सहमति की वापसी दर्ज कर ली गई है। टेस्ट समाप्त हो गया है।',
    review: 'pending',
  },
  'status.withdrawn.pending': {
    en: 'Your withdrawal is recorded and will be completed shortly. The test has ended.',
    hi: 'आपकी सहमति की वापसी दर्ज कर ली गई है और जल्द ही पूरी हो जाएगी। टेस्ट समाप्त हो गया है।',
    review: 'pending',
  },
});

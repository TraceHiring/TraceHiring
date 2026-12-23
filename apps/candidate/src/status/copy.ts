// The texts of the last screens of a test: the receipt, on hold, withdrawn, and the status page (specs/m3b-candidate-experience.md
// §4.5, B-28, B-29). Facts only: no score, no result, no outcome (rules 1, 2). Stream D6 owns this file.
import { defineCopy } from '../i18n/define';

export const statusCopy = defineCopy({
  /** B-28. The time is India's on every device. */
  'receipt.title': {
    en: 'Your test is submitted',
    hi: 'आपका टेस्ट जमा हो गया है',
    review: 'pending',
  },
  'receipt.body': {
    en: 'Thank you. Your answers have been received.',
    hi: 'धन्यवाद। आपके उत्तर मिल गए हैं।',
    review: 'pending',
  },
  'receipt.saved': {
    en: 'Saved at {time} on {date}',
    hi: '{date} को {time} सहेजा गया',
    review: 'pending',
  },
  'receipt.reference': {
    en: 'Reference',
    hi: 'संदर्भ संख्या',
    review: 'pending',
  },
  'receipt.keep': {
    en: 'Keep this reference in case you need to contact the person who invited you.',
    hi: 'यह संदर्भ संख्या अपने पास रखें। जिस व्यक्ति ने आपको आमंत्रित किया है, उससे संपर्क करने पर इसकी ज़रूरत पड़ सकती है।',
    review: 'pending',
  },
  'receipt.sameLink': {
    en: 'Check your status with the same link any time.',
    hi: 'उसी लिंक से आप कभी भी अपनी स्थिति देख सकते हैं।',
    review: 'pending',
  },
  /** M3a W2-16: about edits the edge refused or never confirmed. */
  'receipt.unsaved': {
    en: 'Some of your latest changes may not have been saved.',
    hi: 'हो सकता है कि आपके कुछ नए बदलाव सहेजे न गए हों।',
    review: 'pending',
  },
  /** M3a §7: a fact about the connection, never about the candidate (rule 2). */
  'hold.title': {
    en: 'Your test is on hold',
    hi: 'आपका टेस्ट अभी रुका हुआ है',
    review: 'pending',
  },
  'hold.body': {
    en: 'Your test is on hold because the connection was lost for too long. Your answers so far are kept. The recruiter will contact you to continue.',
    hi: 'आपका टेस्ट रुका हुआ है क्योंकि कनेक्शन बहुत देर तक टूटा रहा। आपके अब तक के उत्तर सुरक्षित हैं। आगे बढ़ने के लिए भर्ती टीम आपसे संपर्क करेगी।',
    review: 'pending',
  },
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
  /** Beside it: pieces, never words or seconds. */
  'status.upload.progress': {
    en: '{sent} of {total} parts are saved.',
    hi: '{total} में से {sent} हिस्से सहेजे गए हैं।',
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

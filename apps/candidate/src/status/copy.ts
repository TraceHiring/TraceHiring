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
  /** The same while a spoken answer is not all there: the line below says what of it (M3B-REV-23). */
  'receipt.bodyTest': {
    en: 'Thank you. Your test has been received.',
    hi: 'धन्यवाद। आपका टेस्ट मिल गया है।',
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
  /** The status page's own code. */
  'status.code': {
    en: 'To see your status, confirm with a code that it is you. We will email a 6-digit code to the address your invitation was sent to.',
    hi: 'अपनी स्थिति देखने के लिए कोड से पुष्टि करें कि यह आप ही हैं। हम उस पते पर 6 अंकों का कोड ईमेल करेंगे जिस पर आपका आमंत्रण भेजा गया था।',
    review: 'pending',
  },
  'status.codeToWithdraw': {
    en: 'To withdraw, first confirm with a code that it is you. We will email a 6-digit code to the address your invitation was sent to.',
    hi: 'सहमति वापस लेने के लिए पहले कोड से पुष्टि करें कि यह आप ही हैं। हम उस पते पर 6 अंकों का कोड ईमेल करेंगे जिस पर आपका आमंत्रण भेजा गया था।',
    review: 'pending',
  },
  /** W2-7: on a link that is over every refusal of a code is the same answer. */
  'status.didNotWork': {
    en: 'That code did not work. Check it, or ask for a new one.',
    hi: 'उस कोड से काम नहीं हुआ। उसे जाँचें, या नया कोड माँगें।',
    review: 'pending',
  },
  'status.loginOver': {
    en: 'Your time on this page has run out. Ask for a new code to go on.',
    hi: 'इस पेज पर आपका समय पूरा हो गया है। आगे बढ़ने के लिए नया कोड माँगें।',
    review: 'pending',
  },
  /** Never why (W0-27): not whether a consent, a test or a candidate exists. */
  'status.nothing': {
    en: 'There is no status to show for this link. If you have a question, contact the person who invited you.',
    hi: 'इस लिंक के लिए दिखाने को कोई स्थिति नहीं है। अगर आपका कोई सवाल है, तो उस व्यक्ति से संपर्क करें जिसने आपको आमंत्रित किया है।',
    review: 'pending',
  },
  /** The facts (B-29), each with a plain sentence. */
  'status.fact.test': {
    en: 'Test',
    hi: 'टेस्ट',
    review: 'pending',
  },
  'status.fact.state': {
    en: 'Where it stands',
    hi: 'अभी की स्थिति',
    review: 'pending',
  },
  'status.fact.submitted': {
    en: 'Submitted',
    hi: 'जमा',
    review: 'pending',
  },
  'status.fact.report': {
    en: 'Your report',
    hi: 'आपकी रिपोर्ट',
    review: 'pending',
  },
  'status.fact.extra': {
    en: 'Extra time',
    hi: 'अतिरिक्त समय',
    review: 'pending',
  },
  'status.fact.withdrawal': {
    en: 'Your withdrawal',
    hi: 'सहमति की वापसी',
    review: 'pending',
  },
  'status.fact.language': {
    en: 'Language of your consent',
    hi: 'आपकी सहमति की भाषा',
    review: 'pending',
  },
  'status.fact.stored': {
    en: 'What is stored',
    hi: 'क्या रखा गया है',
    review: 'pending',
  },
  /** By `progress`. A withdrawal comes before it (W2-15). */
  'status.progress.not_started': {
    en: 'You have not started this test.',
    hi: 'आपने यह टेस्ट शुरू नहीं किया है।',
    review: 'pending',
  },
  'status.progress.in_progress': {
    en: 'Your test has started and is still open. Open your invitation link again to go on.',
    hi: 'आपका टेस्ट शुरू हो चुका है और अभी खुला है। आगे बढ़ने के लिए अपना आमंत्रण लिंक फिर से खोलें।',
    review: 'pending',
  },
  'status.progress.submitted': {
    en: 'Your test is submitted. Your answers have been received.',
    hi: 'आपका टेस्ट जमा हो गया है। आपके उत्तर मिल गए हैं।',
    review: 'pending',
  },
  /** While spoken answers of this device are not all there. */
  'status.progress.submittedSoFar': {
    en: 'Your test is submitted.',
    hi: 'आपका टेस्ट जमा हो गया है।',
    review: 'pending',
  },
  'status.progress.on_hold': {
    en: 'Your test is on hold. The employer will contact you.',
    hi: 'आपका टेस्ट रुका हुआ है। नियोक्ता आपसे संपर्क करेगा।',
    review: 'pending',
  },
  'status.progress.withdrawn': {
    en: 'You withdrew from this test.',
    hi: 'आपने इस टेस्ट के लिए अपनी सहमति वापस ले ली है।',
    review: 'pending',
  },
  'status.progress.closed': {
    en: 'The time for this test is over.',
    hi: 'इस टेस्ट का समय समाप्त हो गया है।',
    review: 'pending',
  },
  'status.report': {
    en: 'Your report will be ready by {date}.',
    hi: 'आपकी रिपोर्ट {date} तक तैयार हो जाएगी।',
    review: 'pending',
  },
  'status.extra.pending': {
    en: 'You asked for {pct} % extra time. The employer has not answered yet.',
    hi: 'आपने {pct} % अतिरिक्त समय माँगा है। नियोक्ता ने अभी उत्तर नहीं दिया है।',
    review: 'pending',
  },
  'status.extra.added': {
    en: '{pct} % extra time is added to your test.',
    hi: 'आपके टेस्ट में {pct} % अतिरिक्त समय जोड़ा गया है।',
    review: 'pending',
  },
  'status.extra.none': {
    en: 'No extra time is added to your test.',
    hi: 'आपके टेस्ट में अतिरिक्त समय नहीं जोड़ा गया है।',
    review: 'pending',
  },
  'status.withdrawal.at': {
    en: 'You withdrew at this time: {when}.',
    hi: 'आपने इस समय सहमति वापस ली: {when}।',
    review: 'pending',
  },
  'status.withdrawal.recorded': {
    en: 'It is recorded. Your answers and recordings are deleted within 30 days of it.',
    hi: 'यह दर्ज है। आपके उत्तर और रिकॉर्डिंग इसके 30 दिनों के भीतर हटा दी जाती हैं।',
    review: 'pending',
  },
  'status.withdrawal.processing': {
    en: 'Your answers and recordings are being deleted.',
    hi: 'आपके उत्तर और रिकॉर्डिंग हटाई जा रही हैं।',
    review: 'pending',
  },
  'status.withdrawal.done': {
    en: 'Your answers and recordings are deleted.',
    hi: 'आपके उत्तर और रिकॉर्डिंग हटा दी गई हैं।',
    review: 'pending',
  },
  /** ABH-24: an inventory of the media, never the media. */
  'status.photo.yes': {
    en: 'Your start photo',
    hi: 'आपकी शुरू की फ़ोटो',
    review: 'pending',
  },
  'status.photo.no': {
    en: 'No start photo',
    hi: 'शुरू की कोई फ़ोटो नहीं',
    review: 'pending',
  },
  'status.stored.later': {
    en: 'What is stored is listed here a little after the end of your test.',
    hi: 'क्या रखा गया है, इसकी सूची टेस्ट ख़त्म होने के कुछ देर बाद यहाँ दिखाई जाती है।',
    review: 'pending',
  },
  /** On hold the test has not ended (CONF-2). */
  'status.stored.onHold': {
    en: 'What is stored is listed here as soon as everything that is still on its way has arrived.',
    hi: 'जो कुछ अभी भेजा जा रहा है, उसके पहुँचते ही यहाँ सूची दिखाई जाएगी कि क्या रखा गया है।',
    review: 'pending',
  },
  'status.voice.no': {
    en: 'No spoken answer',
    hi: 'बोला हुआ कोई उत्तर नहीं',
    review: 'pending',
  },
  'status.voice.first': {
    en: 'Spoken answer {number}',
    hi: 'बोला हुआ उत्तर {number}',
    review: 'pending',
  },
  'status.voice.again': {
    en: 'Spoken answer {number}, recorded again',
    hi: 'बोला हुआ उत्तर {number}, दोबारा रिकॉर्ड किया हुआ',
    review: 'pending',
  },
  'status.voice.complete': {
    en: '{answer}: {time}, complete',
    hi: '{answer}: {time}, पूरा',
    review: 'pending',
  },
  'status.voice.part': {
    en: '{answer}: {time}, a part is missing',
    hi: '{answer}: {time}, कुछ हिस्सा नहीं मिला',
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

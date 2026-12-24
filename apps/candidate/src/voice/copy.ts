// The texts of the voice question (§4.4, B-8, B-17, B-37) of specs/m3b-candidate-experience.md. Stream D7 owns this file.
import { defineCopy } from '../i18n/define';

export const voiceCopy = defineCopy({
  /** The name of the part of the page that takes the answer, for a screen reader. */
  'voice.group': { en: 'Your spoken answer', hi: 'आपका बोला हुआ उत्तर', review: 'pending' },
  /** §4.4, before the recording. `{left}` and the like are times such as 0:27. */
  'voice.prep.left': { en: 'Get ready: {left}', hi: 'तैयार हो जाइए: {left}', review: 'pending' },
  'voice.prep.about': {
    en: 'Read the question and think about your answer. When the time is over, the recording starts by itself. You can speak for up to {max}.',
    hi: 'प्रश्न पढ़ें और अपने उत्तर के बारे में सोचें। समय पूरा होते ही रिकॉर्डिंग अपने आप शुरू हो जाएगी। आप {max} तक बोल सकते हैं।',
    review: 'pending',
  },
  /** Instead of `about` once the candidate asked to withdraw and nobody has confirmed it (M3B-REV-3). */
  'voice.prep.held': {
    en: 'You asked to withdraw, and this is not confirmed yet. Nothing is recorded now. If you want to go on with the test instead, press “Go on with the test”.',
    hi: 'आपने सहमति वापस लेने का अनुरोध भेजा है, और उसकी पुष्टि अभी नहीं हुई है। अभी कुछ भी रिकॉर्ड नहीं हो रहा है। अगर आप इसके बजाय टेस्ट जारी रखना चाहते हैं, तो “टेस्ट जारी रखें” दबाएँ।',
    review: 'pending',
  },
  /** The heading of the same words where they stand in place of a step. */
  'voice.held.title': {
    en: 'Camera and microphone are off',
    hi: 'कैमरा और माइक्रोफ़ोन बंद हैं',
    review: 'pending',
  },
  'voice.prep.goOn': { en: 'Go on with the test', hi: 'टेस्ट जारी रखें', review: 'pending' },
  'voice.prep.ready': { en: 'I’m ready', hi: 'मैं तैयार हूँ', review: 'pending' },
  'voice.opening': {
    en: 'Waiting for the microphone. If your browser asks, allow it.',
    hi: 'माइक्रोफ़ोन की प्रतीक्षा है। अगर आपका ब्राउज़र पूछे, तो अनुमति दें।',
    review: 'pending',
  },
  'voice.recording': {
    en: 'Recording, {done} of {max}',
    hi: 'रिकॉर्डिंग चल रही है, {max} में से {done}',
    review: 'pending',
  },
  'voice.stop': { en: 'Stop and save', hi: 'रोकें और सहेजें', review: 'pending' },
  /** Said politely to a screen reader, and only then. */
  'voice.announce.started': {
    en: 'Recording has started.',
    hi: 'रिकॉर्डिंग शुरू हो गई है।',
    review: 'pending',
  },
  'voice.announce.fifteen': { en: '15 seconds left', hi: '15 सेकंड बचे हैं', review: 'pending' },
  'voice.announce.stopped': {
    en: 'Recording has stopped.',
    hi: 'रिकॉर्डिंग रुक गई है।',
    review: 'pending',
  },
  /** The retake, said when it is offered. The whole offer stands on the screen. */
  'voice.announce.retake.lost': {
    en: 'Your answer did not get saved. You can record again once.',
    hi: 'आपका उत्तर सहेजा नहीं गया। आप एक बार फिर से रिकॉर्ड कर सकते हैं।',
    review: 'pending',
  },
  'voice.announce.retake.slow': {
    en: 'Your answer is still being saved. You can wait, or record again once.',
    hi: 'आपका उत्तर अभी सहेजा जा रहा है। आप इंतज़ार कर सकते हैं, या एक बार फिर से रिकॉर्ड कर सकते हैं।',
    review: 'pending',
  },
  'voice.announce.retake.interrupted': {
    en: 'Your recording was interrupted, and what you said until then is saved. You can record again once.',
    hi: 'आपकी रिकॉर्डिंग बीच में रुक गई, और तब तक आपने जो कहा वह सहेजा गया है। आप एक बार फिर से रिकॉर्ड कर सकते हैं।',
    review: 'pending',
  },
  'voice.announce.retake.cut': {
    en: 'Your recording was interrupted. You can record again once.',
    hi: 'आपकी रिकॉर्डिंग बीच में रुक गई। आप एक बार फिर से रिकॉर्ड कर सकते हैं।',
    review: 'pending',
  },
  'voice.saving': {
    en: 'Saving your answer…',
    hi: 'आपका उत्तर सहेजा जा रहा है…',
    review: 'pending',
  },
  'voice.saving.parts': {
    en: 'Saving your answer… {sent} of {total} parts are saved.',
    hi: 'आपका उत्तर सहेजा जा रहा है… {total} में से {sent} हिस्से सहेजे गए हैं।',
    review: 'pending',
  },
  'voice.saving.goOn': {
    en: 'You can go on with the test meanwhile. Keep this page open.',
    hi: 'इस बीच आप टेस्ट जारी रख सकते हैं। यह पेज खुला रखें।',
    review: 'pending',
  },
  /** This device has nothing of it to send: the page need not stay open for it. */
  'voice.saving.meanwhile': {
    en: 'You can go on with the test meanwhile.',
    hi: 'इस बीच आप टेस्ट जारी रख सकते हैं।',
    review: 'pending',
  },
  'voice.saved': { en: 'Saved', hi: 'सहेजा गया', review: 'pending' },
  'voice.lost': {
    en: 'We couldn’t save this answer. Your other answers are safe. Move to the next question.',
    hi: 'हम यह उत्तर नहीं सहेज सके। आपके बाकी उत्तर सुरक्षित हैं। अगले प्रश्न पर जाएँ।',
    review: 'pending',
  },
  /** The recording broke on this device, and the edge has not said yet whether there is a new one. Going on would end that chance. */
  'voice.failed': {
    en: 'This recording did not work because of a technical problem. A new one may be offered here in about 20 seconds. If none is offered, go on with the test.',
    hi: 'तकनीकी समस्या के कारण यह रिकॉर्डिंग नहीं हो सकी। लगभग 20 सेकंड में आपको यहीं एक नई रिकॉर्डिंग का मौका मिल सकता है। अगर मौका न मिले, तो टेस्ट जारी रखें।',
    review: 'pending',
  },
  /** The page was reloaded or closed during the recording (E7). Nobody can say yet how much of it arrived. */
  'voice.cut': {
    en: 'This recording stopped when the page was closed or reloaded. If this device still has some of it, it is being sent now. If no sound arrives, you will be offered one more recording here in about 20 seconds.',
    hi: 'पेज बंद या रीलोड होने पर यह रिकॉर्डिंग रुक गई। अगर इसका कोई हिस्सा इस डिवाइस पर बचा है, तो वह अभी भेजा जा रहा है। अगर कोई आवाज़ नहीं पहुँची, तो लगभग 20 सेकंड में आपको यहीं एक और रिकॉर्डिंग का मौका मिलेगा।',
    review: 'pending',
  },
  /** The same for the second recording of a question: there is no third. */
  'voice.cut.last': {
    en: 'This recording stopped when the page was closed or reloaded. If this device still has some of it, it is being sent now. Go on with the test.',
    hi: 'पेज बंद या रीलोड होने पर यह रिकॉर्डिंग रुक गई। अगर इसका कोई हिस्सा इस डिवाइस पर बचा है, तो वह अभी भेजा जा रहा है। टेस्ट जारी रखें।',
    review: 'pending',
  },
  /** The one retake (B-17): why it is offered, and that it ends with this question. */
  'voice.retake.lost': {
    en: 'This answer could not be saved because of a technical problem. You can record it again once, with a new question.',
    hi: 'तकनीकी समस्या के कारण यह उत्तर सहेजा नहीं जा सका। आप एक बार फिर से, एक नए प्रश्न के साथ, रिकॉर्ड कर सकते हैं।',
    review: 'pending',
  },
  'voice.retake.slow': {
    en: 'Saving this answer is taking longer than it should because of a technical problem. You can wait, or record it again once, with a new question.',
    hi: 'तकनीकी समस्या के कारण इस उत्तर को सहेजने में ज़्यादा समय लग रहा है। आप इंतज़ार कर सकते हैं, या एक बार फिर से, एक नए प्रश्न के साथ, रिकॉर्ड कर सकते हैं।',
    review: 'pending',
  },
  'voice.retake.interrupted': {
    en: 'The connection was lost while you were speaking. What you said until then is saved. If you like, you can record your answer again once, with a new question.',
    hi: 'जब आप बोल रहे थे तब कनेक्शन टूट गया। तब तक आपने जो कहा वह सहेजा गया है। अगर आप चाहें, तो एक बार फिर से, एक नए प्रश्न के साथ, अपना उत्तर रिकॉर्ड कर सकते हैं।',
    review: 'pending',
  },
  'voice.retake.cut': {
    en: 'This recording was interrupted, and we cannot tell yet how much of it arrived. If you like, you can record your answer again once, with a new question.',
    hi: 'यह रिकॉर्डिंग बीच में रुक गई, और हम अभी नहीं बता सकते कि इसका कितना हिस्सा पहुँचा है। अगर आप चाहें, तो एक बार फिर से, एक नए प्रश्न के साथ, अपना उत्तर रिकॉर्ड कर सकते हैं।',
    review: 'pending',
  },
  /** M5-12, W1-19: the newest recording that arrives in full counts. Wherever the first one may be kept. */
  'voice.retake.replaces': {
    en: 'If you record again and the new recording arrives in full, it is used instead of this one.',
    hi: 'अगर आप फिर से रिकॉर्ड करते हैं और नई रिकॉर्डिंग पूरी पहुँच जाती है, तो इसकी जगह वही इस्तेमाल की जाएगी।',
    review: 'pending',
  },
  'voice.retake.ends': {
    en: 'This offer ends when you go to the next question.',
    hi: 'अगले प्रश्न पर जाते ही यह मौका समाप्त हो जाएगा।',
    review: 'pending',
  },
  'voice.retake.button': {
    en: 'Record again with a new question',
    hi: 'नए प्रश्न के साथ फिर से रिकॉर्ड करें',
    review: 'pending',
  },
  'voice.retake.asking': {
    en: 'Getting a new question…',
    hi: 'नया प्रश्न लाया जा रहा है…',
    review: 'pending',
  },
  'voice.retake.offline': {
    en: 'We could not get a new question. Check your connection and try again.',
    hi: 'हम नया प्रश्न नहीं ला सके। अपना कनेक्शन देखें और फिर से कोशिश करें।',
    review: 'pending',
  },
  'voice.retake.none': {
    en: 'There is no new question for another recording. Go on with the test.',
    hi: 'एक और रिकॉर्डिंग के लिए कोई नया प्रश्न नहीं है। टेस्ट जारी रखें।',
    review: 'pending',
  },
  /** No microphone (E1). */
  'voice.denied.title': {
    en: 'Allow the microphone to answer',
    hi: 'उत्तर देने के लिए माइक्रोफ़ोन की अनुमति दें',
    review: 'pending',
  },
  'voice.denied.body': {
    en: 'Your browser did not let this page use the microphone. It is on only while you record an answer.',
    hi: 'आपके ब्राउज़र ने इस पेज को माइक्रोफ़ोन इस्तेमाल नहीं करने दिया। यह केवल तभी चालू रहता है जब आप उत्तर रिकॉर्ड करते हैं।',
    review: 'pending',
  },
  'voice.denied.step1': {
    en: 'Press the sign beside the address of this page, at the top of your browser.',
    hi: 'अपने ब्राउज़र में सबसे ऊपर, इस पेज के पते के पास बने चिह्न को दबाएँ।',
    review: 'pending',
  },
  'voice.denied.step2': {
    en: 'Allow the microphone.',
    hi: 'माइक्रोफ़ोन की अनुमति दें।',
    review: 'pending',
  },
  'voice.denied.step3': {
    en: 'Come back here and press “Try again”.',
    hi: 'यहाँ वापस आएँ और “फिर से कोशिश करें” दबाएँ।',
    review: 'pending',
  },
  'voice.missing.title': {
    en: 'No microphone found',
    hi: 'कोई माइक्रोफ़ोन नहीं मिला',
    review: 'pending',
  },
  'voice.missing.body': {
    en: 'Connect a microphone or a headset, or close another app that is using it. Then try again.',
    hi: 'माइक्रोफ़ोन या हेडसेट लगाएँ, या उसे इस्तेमाल कर रहा दूसरा ऐप बंद करें। फिर दोबारा कोशिश करें।',
    review: 'pending',
  },
  'voice.unsupported.title': {
    en: 'This browser cannot record your answer',
    hi: 'यह ब्राउज़र आपका उत्तर रिकॉर्ड नहीं कर सकता',
    review: 'pending',
  },
  'voice.unsupported.body': {
    en: 'You can open your invitation link in an up-to-date browser and go on from here.',
    hi: 'आप अपना आमंत्रण लिंक किसी नए संस्करण वाले ब्राउज़र में खोलकर यहीं से जारी रख सकते हैं।',
    review: 'pending',
  },
  'voice.broken.title': {
    en: 'The recording did not start',
    hi: 'रिकॉर्डिंग शुरू नहीं हुई',
    review: 'pending',
  },
  'voice.broken.body': {
    en: 'Nothing was recorded. Please try again.',
    hi: 'कुछ भी रिकॉर्ड नहीं हुआ। कृपया फिर से कोशिश करें।',
    review: 'pending',
  },
  'voice.retry': { en: 'Try again', hi: 'फिर से कोशिश करें', review: 'pending' },
  'voice.notReady': {
    en: 'We could not get the recording ready. Check your connection and try again.',
    hi: 'हम रिकॉर्डिंग तैयार नहीं कर सके। अपना कनेक्शन देखें और फिर से कोशिश करें।',
    review: 'pending',
  },
  /** B-8: no reason is asked, and none is shown. */
  'voice.skip': {
    en: 'I can’t answer by voice',
    hi: 'मैं बोलकर उत्तर नहीं दे सकता/सकती',
    review: 'pending',
  },
  'voice.skip.title': {
    en: 'Leave this question without an answer?',
    hi: 'क्या इस प्रश्न को बिना उत्तर के छोड़ना है?',
    review: 'pending',
  },
  'voice.skip.body': {
    en: 'You cannot record an answer to it afterwards. You can go on with the rest of the test.',
    hi: 'इसके बाद आप इसका उत्तर रिकॉर्ड नहीं कर सकते। आप बाकी टेस्ट जारी रख सकते हैं।',
    review: 'pending',
  },
  'voice.skip.confirm': { en: 'Yes, leave it', hi: 'हाँ, छोड़ दें', review: 'pending' },
  'voice.skip.cancel': { en: 'Go back', hi: 'वापस जाएँ', review: 'pending' },
  'voice.skipped': {
    en: 'You left this question without an answer. Go on with the test.',
    hi: 'आपने इस प्रश्न को बिना उत्तर के छोड़ा है। टेस्ट जारी रखें।',
    review: 'pending',
  },
  /** The practice test (B-2): no microphone opens there. */
  'voice.practice.note': {
    en: 'In this practice the microphone stays off. You can try a real recording in the device check, after you have read the notice and agreed to it.',
    hi: 'इस अभ्यास में माइक्रोफ़ोन बंद रहता है। सूचना पढ़ने और सहमति देने के बाद, आप डिवाइस की जाँच में असली रिकॉर्डिंग आज़मा सकते हैं।',
    review: 'pending',
  },
  'voice.practice.now': {
    en: 'In the test, the recording would start now. You would speak for up to {max} and then press “Stop and save”.',
    hi: 'टेस्ट में रिकॉर्डिंग अब शुरू हो जाती। आप {max} तक बोलते और फिर “रोकें और सहेजें” दबाते।',
    review: 'pending',
  },
  'voice.practice.again': {
    en: 'Start the countdown again',
    hi: 'गिनती फिर से शुरू करें',
    review: 'pending',
  },
});

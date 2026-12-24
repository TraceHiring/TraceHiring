// The texts of the test screen, the notes, the diary and the reminder (B-23, B-24, B-26) of specs/m3b-candidate-experience.md. Stream D7
// owns this file. Neutral wording: nothing here blames a candidate, and nothing shows a score or a band (rules 1, 5).
import { defineCopy } from '../i18n/define';

export const testCopy = defineCopy({
  'test.questions': { en: 'Questions', hi: 'प्रश्न', review: 'pending' },
  'test.question': { en: 'Question {n} of {of}', hi: 'प्रश्न {n}, कुल {of}', review: 'pending' },
  'test.answered': { en: 'answered', hi: 'उत्तर दिया गया', review: 'pending' },
  'test.previous': { en: 'Previous question', hi: 'पिछला प्रश्न', review: 'pending' },
  'test.next': { en: 'Next question', hi: 'अगला प्रश्न', review: 'pending' },
  'test.loadingItem': {
    en: 'Loading the question…',
    hi: 'प्रश्न लोड हो रहा है…',
    review: 'pending',
  },
  'test.itemFailed': {
    en: 'We could not load this question. Check your connection and try again.',
    hi: 'हम यह प्रश्न लोड नहीं कर सके। अपना कनेक्शन देखें और फिर से कोशिश करें।',
    review: 'pending',
  },
  'test.retry': { en: 'Try again', hi: 'फिर से कोशिश करें', review: 'pending' },
  'test.chooseOne': { en: 'Choose one answer', hi: 'एक उत्तर चुनें', review: 'pending' },
  'test.clearChoice': { en: 'Clear my choice', hi: 'मेरा चुना हुआ उत्तर हटाएँ', review: 'pending' },
  'test.answerLabel': { en: 'Your answer', hi: 'आपका उत्तर', review: 'pending' },
  'test.chars': { en: '{n} of {max} characters', hi: '{max} में से {n} अक्षर', review: 'pending' },
  'test.timeLeft': { en: 'Time left', hi: 'बचा हुआ समय', review: 'pending' },
  'test.extraTime': {
    en: 'Your test time includes {time} of extra time.',
    hi: 'आपके टेस्ट के समय में {time} का अतिरिक्त समय शामिल है।',
    review: 'pending',
  },
  'test.announce.tenMinutes': { en: '10 minutes left', hi: '10 मिनट बचे हैं', review: 'pending' },
  'test.announce.fiveMinutes': { en: '5 minutes left', hi: '5 मिनट बचे हैं', review: 'pending' },
  'test.announce.oneMinute': { en: '1 minute left', hi: '1 मिनट बचा है', review: 'pending' },
  'test.announce.thirtySeconds': {
    en: '30 seconds left',
    hi: '30 सेकंड बचे हैं',
    review: 'pending',
  },
  'test.offline': {
    en: 'Offline: your answers are kept on this device',
    hi: 'ऑफ़लाइन: आपके उत्तर इस डिवाइस पर रखे गए हैं',
    review: 'pending',
  },
  /** M3a §7, W2-10: this device cannot store the latest answers. */
  'test.keepOpen': { en: 'Keep this page open', hi: 'यह पेज खुला रखें', review: 'pending' },
  /** W2-19: the same as `test.offline` while this device is not saving. */
  'test.offlineNotSaving': {
    en: 'Offline: keep this page open so your answers can be sent.',
    hi: 'ऑफ़लाइन: यह पेज खुला रखें, ताकि आपके उत्तर भेजे जा सकें।',
    review: 'pending',
  },
  /** M3a §7: the pause. `paused` only while the outage can still be given back, else `connectionLost` (W2-19); `savedHere` after either only while the device really is saving (W2-10). */
  'test.paused': {
    en: 'Connection lost. Your time is paused.',
    hi: 'कनेक्शन टूट गया है। आपका समय रोक दिया गया है।',
    review: 'pending',
  },
  'test.connectionLost': { en: 'Connection lost.', hi: 'कनेक्शन टूट गया है।', review: 'pending' },
  'test.savedHere': {
    en: 'Your answers are saved on this device.',
    hi: 'आपके उत्तर इस डिवाइस पर सहेजे गए हैं।',
    review: 'pending',
  },
  'test.reconnecting': {
    en: 'Reconnecting and saving your answers…',
    hi: 'फिर से कनेक्ट हो रहा है और आपके उत्तर सहेजे जा रहे हैं…',
    review: 'pending',
  },
  /** W2-15: an edit this device held is not in the answers shown. */
  'test.notRestored': {
    en: 'Some of your latest changes could not be restored. Please check your answers.',
    hi: 'आपके कुछ नए बदलाव वापस नहीं लाए जा सके। कृपया अपने उत्तर देख लें।',
    review: 'pending',
  },
  'test.pausedFor': {
    en: 'Your time was paused for {n} min',
    hi: 'आपका समय {n} मिनट के लिए रोका गया था',
    review: 'pending',
  },
  'test.backOnline': {
    en: 'Back online. Your answers are being saved.',
    hi: 'कनेक्शन वापस आ गया है। आपके उत्तर सहेजे जा रहे हैं।',
    review: 'pending',
  },
  'test.submit': { en: 'Submit test', hi: 'टेस्ट जमा करें', review: 'pending' },
  'test.confirmTitle': {
    en: 'Submit your test?',
    hi: 'क्या आप अपना टेस्ट जमा करना चाहते हैं?',
    review: 'pending',
  },
  'test.confirmBody': {
    en: 'You cannot change your answers after you submit.',
    hi: 'जमा करने के बाद आप अपने उत्तर नहीं बदल सकते।',
    review: 'pending',
  },
  'test.confirm': { en: 'Yes, submit now', hi: 'हाँ, अभी जमा करें', review: 'pending' },
  'test.keepWorking': { en: 'Keep working', hi: 'टेस्ट जारी रखें', review: 'pending' },
  'test.submitting': {
    en: 'Submitting your test…',
    hi: 'आपका टेस्ट जमा हो रहा है…',
    review: 'pending',
  },
  'test.timeUp': {
    en: 'Time is up. Your answers are being submitted.',
    hi: 'समय पूरा हो गया है। आपके उत्तर जमा किए जा रहे हैं।',
    review: 'pending',
  },
  'test.submitOffline': {
    en: 'We could not reach the test service, so your test is not submitted yet. Your answers are kept on this device. Check your connection and try again.',
    hi: 'हम टेस्ट सेवा तक नहीं पहुँच सके, इसलिए आपका टेस्ट अभी जमा नहीं हुआ है। आपके उत्तर इस डिवाइस पर रखे गए हैं। अपना कनेक्शन देखें और फिर से कोशिश करें।',
    review: 'pending',
  },
  'test.submitOfflineNotSaving': {
    en: 'We could not reach the test service, so your test is not submitted yet. Keep this page open, check your connection and try again.',
    hi: 'हम टेस्ट सेवा तक नहीं पहुँच सके, इसलिए आपका टेस्ट अभी जमा नहीं हुआ है। यह पेज खुला रखें, अपना कनेक्शन देखें और फिर से कोशिश करें।',
    review: 'pending',
  },
  'test.fullscreen': {
    en: 'Return to full screen',
    hi: 'फ़ुल स्क्रीन पर वापस जाएँ',
    review: 'pending',
  },
  /** Sections (M1 R5-9, R5-20, R5-24, R5-59 e). A closed section is a matter of time or choice, never of suspicion. */
  'test.section': {
    en: 'Section {n} of {of}: {title}',
    hi: 'भाग {n}, कुल {of}: {title}',
    review: 'pending',
  },
  /** Said aloud only: the time of the whole test has words of its own (M3B-REV-6). */
  'test.announce.section.tenMinutes': {
    en: '10 minutes left in this section',
    hi: 'इस भाग में 10 मिनट बचे हैं',
    review: 'pending',
  },
  'test.announce.section.fiveMinutes': {
    en: '5 minutes left in this section',
    hi: 'इस भाग में 5 मिनट बचे हैं',
    review: 'pending',
  },
  'test.announce.section.oneMinute': {
    en: '1 minute left in this section',
    hi: 'इस भाग में 1 मिनट बचा है',
    review: 'pending',
  },
  'test.announce.section.thirtySeconds': {
    en: '30 seconds left in this section',
    hi: 'इस भाग में 30 सेकंड बचे हैं',
    review: 'pending',
  },
  'test.sectionTimeLeft': {
    en: 'Time left in this section',
    hi: 'इस भाग में बचा हुआ समय',
    review: 'pending',
  },
  /** Its time is over on this page, and the edge is asked whether it is: a recording may still run (LAST-3). */
  'test.sectionEnding': {
    en: 'Checking whether the time for this section is over…',
    hi: 'देखा जा रहा है कि इस भाग का समय पूरा हुआ है या नहीं…',
    review: 'pending',
  },
  'test.sectionClosed': {
    en: 'This section is closed. Its answers are saved and can no longer be changed.',
    hi: 'यह भाग बंद हो गया है। इसके उत्तर सहेजे गए हैं और अब बदले नहीं जा सकते।',
    review: 'pending',
  },
  'test.sectionNotOpen': {
    en: 'This section opens when the one before it ends.',
    hi: 'यह भाग तब खुलेगा जब इससे पहले वाला भाग समाप्त होगा।',
    review: 'pending',
  },
  'test.passedQuestion': {
    en: 'You have moved on from this question. Questions in this section are answered in order.',
    hi: 'आप इस प्रश्न से आगे बढ़ चुके हैं। इस भाग के प्रश्नों के उत्तर क्रम से दिए जाते हैं।',
    review: 'pending',
  },
  'test.forwardOnly': {
    en: 'Questions in this section are answered in order: you cannot go back to an earlier question.',
    hi: 'इस भाग के प्रश्नों के उत्तर क्रम से दिए जाते हैं: आप पिछले प्रश्न पर वापस नहीं जा सकते।',
    review: 'pending',
  },
  'test.pasteBlocked': {
    en: 'Pasting text is turned off in this section. Paste attempts are recorded.',
    hi: 'इस भाग में टेक्स्ट पेस्ट करना बंद है। पेस्ट करने की कोशिशें दर्ज की जाती हैं।',
    review: 'pending',
  },
  'test.pasteOffInTest': {
    en: 'Pasting text is turned off in this test. Paste attempts are recorded.',
    hi: 'इस टेस्ट में टेक्स्ट पेस्ट करना बंद है। पेस्ट करने की कोशिशें दर्ज की जाती हैं।',
    review: 'pending',
  },
  'test.pasteAllowed': {
    en: 'Pasting text is allowed in this section. Each paste is recorded and shown to the reviewers as context.',
    hi: 'इस भाग में टेक्स्ट पेस्ट करने की अनुमति है। हर पेस्ट दर्ज किया जाता है और समीक्षकों को संदर्भ के रूप में दिखाया जाता है।',
    review: 'pending',
  },
  'test.dropBlocked': {
    en: 'Dropping text is turned off.',
    hi: 'टेक्स्ट को खींचकर छोड़ना बंद है।',
    review: 'pending',
  },
  'test.voiceSection': {
    en: 'You answer by speaking. The microphone is on only while you record an answer.',
    hi: 'आप बोलकर उत्तर देते हैं। माइक्रोफ़ोन केवल तभी चालू रहता है जब आप उत्तर रिकॉर्ड करते हैं।',
    review: 'pending',
  },
  'test.finishSection': { en: 'Finish this section', hi: 'यह भाग समाप्त करें', review: 'pending' },
  'test.finishTitle': {
    en: 'Finish this section?',
    hi: 'क्या आप यह भाग समाप्त करना चाहते हैं?',
    review: 'pending',
  },
  'test.finishBody': {
    en: 'Finishing is final: you cannot go back to this section or change its answers after you finish.',
    hi: 'इसे बदला नहीं जा सकता: समाप्त करने के बाद आप इस भाग में वापस नहीं आ सकते और न ही इसके उत्तर बदल सकते हैं।',
    review: 'pending',
  },
  'test.finishConfirm': {
    en: 'Yes, finish this section',
    hi: 'हाँ, यह भाग समाप्त करें',
    review: 'pending',
  },
  'test.finishCancel': { en: 'Stay in this section', hi: 'इसी भाग में रहें', review: 'pending' },
  'test.moving': {
    en: 'Saving your answers and opening the next part of the test…',
    hi: 'आपके उत्तर सहेजे जा रहे हैं और टेस्ट का अगला हिस्सा खोला जा रहा है…',
    review: 'pending',
  },
  'test.imageUnavailable': {
    en: 'Image unavailable. Description: {alt}',
    hi: 'चित्र उपलब्ध नहीं है। विवरण: {alt}',
    review: 'pending',
  },
  /** Leaving a question while its answer is being recorded (§4.4). */
  'test.recording.title': {
    en: 'You are still recording',
    hi: 'रिकॉर्डिंग अभी चल रही है',
    review: 'pending',
  },
  'test.recording.body': {
    en: 'If you go on, the recording stops here and what you have said so far is saved.',
    hi: 'अगर आप आगे बढ़ते हैं, तो रिकॉर्डिंग यहीं रुक जाएगी और अब तक आपने जो कहा है वह सहेज लिया जाएगा।',
    review: 'pending',
  },
  'test.recording.leave': { en: 'Stop and go on', hi: 'रोकें और आगे बढ़ें', review: 'pending' },
  'test.recording.stay': { en: 'Keep recording', hi: 'रिकॉर्डिंग जारी रखें', review: 'pending' },
  /** The notes (B-23): never called graded. */
  'test.notes.open': { en: 'Notes', hi: 'नोट्स', review: 'pending' },
  'test.notes.close': { en: 'Close notes', hi: 'नोट्स बंद करें', review: 'pending' },
  'test.notes.label': { en: 'Your notes', hi: 'आपके नोट्स', review: 'pending' },
  'test.notes.about': {
    en: 'A place to think and calculate. Notes are kept with your test, but they are not an answer and nobody marks them.',
    hi: 'सोचने और हिसाब लगाने की जगह। नोट्स आपके टेस्ट के साथ रखे जाते हैं, लेकिन वे उत्तर नहीं हैं और उन पर अंक नहीं दिए जाते।',
    review: 'pending',
  },
  /** The diary (B-24): one tap, no free text, never a fault. */
  'test.diary.open': { en: 'Something happened?', hi: 'कुछ हुआ?', review: 'pending' },
  'test.diary.about': {
    en: 'If something interrupts you, tell us with one tap. It is kept with your test.',
    hi: 'अगर कोई रुकावट आए, तो एक टैप में बताएँ। यह आपके टेस्ट के साथ रखा जाता है।',
    review: 'pending',
  },
  'test.diary.someone_entered': {
    en: 'Someone came into the room',
    hi: 'कमरे में कोई आ गया',
    review: 'pending',
  },
  'test.diary.power_or_network': {
    en: 'The power or the network went out',
    hi: 'बिजली या नेटवर्क चला गया',
    review: 'pending',
  },
  'test.diary.stepped_away': {
    en: 'I had to step away',
    hi: 'मुझे उठकर जाना पड़ा',
    review: 'pending',
  },
  'test.diary.noted': { en: 'Noted: {what}', hi: 'दर्ज किया गया: {what}', review: 'pending' },
  'test.diary.close': { en: 'Close', hi: 'बंद करें', review: 'pending' },
  /** The full-screen reminder (B-26): worded as help, at most three times. */
  'test.nudge.title': {
    en: 'You have left full screen',
    hi: 'आप फ़ुल स्क्रीन से बाहर आ गए हैं',
    review: 'pending',
  },
  'test.nudge.body': {
    en: 'Full screen keeps messages and other windows out of your way. You can go back to it with one press.',
    hi: 'फ़ुल स्क्रीन में संदेश और दूसरी विंडो आपके काम में रुकावट नहीं डालतीं। आप एक बार दबाकर वापस जा सकते हैं।',
    review: 'pending',
  },
  'test.nudge.stay': { en: 'Go on like this', hi: 'ऐसे ही जारी रखें', review: 'pending' },
});

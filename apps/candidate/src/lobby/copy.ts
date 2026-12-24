// The texts of the lobby screens, from the link to the start photo, for `steps/`, `lobby/` and `photo/`
// (specs/m3b-candidate-experience.md §4.1, §4.2, §3.3, §4.7). Plain language, neutral wording: nothing here calls a candidate
// suspicious, and no step shows a score or a band (rules 1, 5). Stream D6 owns this file.
import { defineCopy } from '../i18n/define';

export const lobbyCopy = defineCopy({
  'resolving.title': {
    en: 'Opening your test',
    hi: 'आपका टेस्ट खोला जा रहा है',
    review: 'pending',
  },
  'resolving.body': {
    en: 'One moment while we check your link.',
    hi: 'एक क्षण रुकें, हम आपका लिंक जाँच रहे हैं।',
    review: 'pending',
  },
  /** M3a W2-8: answers kept on this device by an earlier page are sent before the test goes on. */
  'resolving.restoring': {
    en: 'Saving the answers kept on this device. Keep this page open.',
    hi: 'इस डिवाइस पर रखे उत्तर सहेजे जा रहे हैं। यह पेज खुला रखें।',
    review: 'pending',
  },
  /** By the reason in flow.ts. */
  'unavailable.title': {
    en: 'This link cannot be used',
    hi: 'इस लिंक का उपयोग नहीं किया जा सकता',
    review: 'pending',
  },
  'unavailable.no_link': {
    en: 'Open the test link from your invitation email. The link must include everything after the # sign.',
    hi: 'अपने आमंत्रण ईमेल से टेस्ट का लिंक खोलें। लिंक में # चिह्न के बाद का पूरा हिस्सा होना चाहिए।',
    review: 'pending',
  },
  'unavailable.invalid': {
    en: 'We could not find a test for this link. Check that you opened the full link from your invitation.',
    hi: 'इस लिंक के लिए हमें कोई टेस्ट नहीं मिला। देखें कि आपने अपने आमंत्रण का पूरा लिंक खोला है।',
    review: 'pending',
  },
  'unavailable.expired': {
    en: 'This link has expired. Contact the person who invited you for a new one.',
    hi: 'इस लिंक की अवधि समाप्त हो गई है। नए लिंक के लिए उस व्यक्ति से संपर्क करें जिसने आपको आमंत्रित किया है।',
    review: 'pending',
  },
  'unavailable.revoked': {
    en: 'This invitation is no longer valid. Contact the person who invited you if you think this is a mistake.',
    hi: 'यह आमंत्रण अब मान्य नहीं है। अगर आपको लगता है कि यह गलती है, तो उस व्यक्ति से संपर्क करें जिसने आपको आमंत्रित किया है।',
    review: 'pending',
  },
  'unavailable.closed': {
    en: 'The time for this test has ended.',
    hi: 'इस टेस्ट का समय समाप्त हो गया है।',
    review: 'pending',
  },
  'unavailable.config': {
    en: 'The test service is not available right now. Please try again later.',
    hi: 'टेस्ट सेवा अभी उपलब्ध नहीं है। कृपया बाद में फिर से कोशिश करें।',
    review: 'pending',
  },
  /** By the reason in flow.ts; `network` and `generic` are common problems. */
  'error.title': {
    en: 'Something went wrong',
    hi: 'कुछ गड़बड़ हो गई',
    review: 'pending',
  },
  'error.superseded': {
    en: 'This test is open in another window. Continue there, or close this window.',
    hi: 'यह टेस्ट दूसरी विंडो में खुला है। वहाँ आगे बढ़ें, या यह विंडो बंद करें।',
    review: 'pending',
  },
  'error.invalid': {
    en: 'This test session can no longer be used here. Open your invitation link again.',
    hi: 'यह टेस्ट सत्र अब यहाँ उपयोग नहीं किया जा सकता। अपना आमंत्रण लिंक फिर से खोलें।',
    review: 'pending',
  },
  'error.step': {
    en: 'A step before this one is not finished. Open your invitation link again to continue.',
    hi: 'इससे पहले का एक चरण पूरा नहीं हुआ है। आगे बढ़ने के लिए अपना आमंत्रण लिंक फिर से खोलें।',
    review: 'pending',
  },
  /** The one-time code: also for the status page and a new test time (steps/CodeForm.tsx). */
  'otp.title': {
    en: 'Confirm it is you',
    hi: 'पुष्टि करें कि यह आप ही हैं',
    review: 'pending',
  },
  'otp.invited': {
    en: 'You have been invited to a test.',
    hi: 'आपको एक टेस्ट के लिए आमंत्रित किया गया है।',
    review: 'pending',
  },
  'otp.invitedTo': {
    en: 'You have been invited to “{title}”.',
    hi: 'आपको “{title}” के लिए आमंत्रित किया गया है।',
    review: 'pending',
  },
  'otp.takes': {
    en: 'It takes {time}.',
    hi: 'इसमें {time} का समय लगता है।',
    review: 'pending',
  },
  'otp.explain': {
    en: 'We will email a 6-digit code to the address your invitation was sent to. Nothing starts until you enter it.',
    hi: 'हम उस पते पर 6 अंकों का कोड ईमेल करेंगे जिस पर आपका आमंत्रण भेजा गया था। जब तक आप कोड नहीं डालते, कुछ भी शुरू नहीं होता।',
    review: 'pending',
  },
  'otp.send': {
    en: 'Email me a code',
    hi: 'मुझे कोड ईमेल करें',
    review: 'pending',
  },
  'otp.resend': {
    en: 'Send a new code',
    hi: 'नया कोड भेजें',
    review: 'pending',
  },
  'otp.sent': {
    en: 'We sent a 6-digit code to your email. It works for {time}.',
    hi: 'हमने आपके ईमेल पर 6 अंकों का कोड भेजा है। यह {time} तक काम करेगा।',
    review: 'pending',
  },
  'otp.label': {
    en: '6-digit code',
    hi: '6 अंकों का कोड',
    review: 'pending',
  },
  'otp.hint': {
    en: 'Numbers only.',
    hi: 'केवल अंक।',
    review: 'pending',
  },
  'otp.needSixDigits': {
    en: 'Enter the 6 digits from the email.',
    hi: 'ईमेल में आए 6 अंक डालें।',
    review: 'pending',
  },
  'otp.wrong': {
    en: 'That code is not right. Check it and try again.',
    hi: 'यह कोड सही नहीं है। इसे जाँचें और फिर से कोशिश करें।',
    review: 'pending',
  },
  'otp.locked': {
    en: 'Too many wrong codes. Please wait and try again later.',
    hi: 'कई बार गलत कोड डाला गया। कृपया रुकें और बाद में फिर से कोशिश करें।',
    review: 'pending',
  },
  'otp.lockedFor': {
    en: 'Too many wrong codes. Try again in about {time}.',
    hi: 'कई बार गलत कोड डाला गया। लगभग {time} बाद फिर से कोशिश करें।',
    review: 'pending',
  },
  'otp.tooSoon': {
    en: 'Please wait {time} before asking for a new code.',
    hi: 'नया कोड माँगने से पहले कृपया {time} रुकें।',
    review: 'pending',
  },
  'otp.expired': {
    en: 'That code has expired. Ask for a new code.',
    hi: 'इस कोड की अवधि समाप्त हो गई है। नया कोड माँगें।',
    review: 'pending',
  },
  /** Rule 9 and F-M3b-11 (§4.1): the confirming question gives no reason and no hint about the other answer. */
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
  /** §4.2: the title is the notice's own, in its words. The cards themselves are the server's text. */
  'consent.title': {
    en: 'Before you start: exactly what is recorded',
    hi: 'शुरू करने से पहले: ठीक-ठीक क्या रिकॉर्ड होता है',
    review: 'pending',
  },
  'consent.intro': {
    en: 'Please read this notice before you continue.',
    hi: 'आगे बढ़ने से पहले कृपया यह सूचना पढ़ें।',
    review: 'pending',
  },
  'consent.readFull': {
    en: 'Read the full notice',
    hi: 'पूरी सूचना पढ़ें',
    review: 'pending',
  },
  'consent.agreeLabel': {
    en: 'I have read this notice and agree',
    hi: 'मैंने यह सूचना पढ़ ली है और मैं सहमति देता/देती हूँ',
    review: 'pending',
  },
  'consent.agree': {
    en: 'Agree and continue',
    hi: 'सहमति दें और आगे बढ़ें',
    review: 'pending',
  },
  'consent.mustAgree': {
    en: 'Tick the box to agree before you continue.',
    hi: 'आगे बढ़ने से पहले सहमति देने के लिए बॉक्स पर निशान लगाएँ।',
    review: 'pending',
  },
  'consent.changed': {
    en: 'The notice has changed in the meantime. Please read it again and agree to it.',
    hi: 'इस बीच सूचना बदल गई है। कृपया इसे फिर से पढ़ें और सहमति दें।',
    review: 'pending',
  },
  /** The same for every test (§3.3): what one test records and another does not is in the notice alone. */
  'rules.title': {
    en: 'Test rules',
    hi: 'टेस्ट के नियम',
    review: 'pending',
  },
  'rules.intro': {
    en: 'Please read these rules before you start.',
    hi: 'शुरू करने से पहले कृपया ये नियम पढ़ें।',
    review: 'pending',
  },
  'rules.item.own': {
    en: 'Answer on your own. Where you type an answer, the screen shows whether pasting text is allowed. Dropping text is turned off. Paste and drop attempts are recorded.',
    hi: 'उत्तर खुद दें। जहाँ आप उत्तर लिखते हैं, वहाँ स्क्रीन बताती है कि टेक्स्ट पेस्ट करने की अनुमति है या नहीं। टेक्स्ट खींचकर डालना बंद है। पेस्ट करने और खींचकर डालने की कोशिशें रिकॉर्ड होती हैं।',
    review: 'pending',
  },
  /** Plan §11 #7. Nothing about a phone: no setting has such a rule. */
  'rules.item.paper': {
    en: 'You may use rough paper. Neither the paper nor the notes you make in the test are graded.',
    hi: 'आप रफ़ काम के लिए कागज़ इस्तेमाल कर सकते हैं। न उस कागज़ पर अंक दिए जाते हैं, न टेस्ट में लिखे आपके नोट पर।',
    review: 'pending',
  },
  /** Only what every test records: an open-book test stores no left tab and no full screen (candidate-summary.ts). */
  'rules.item.record': {
    en: 'We record your answers and every edit, paste and drop attempts, a regular signal that the page is still connected, and a start photo, if you take one. The notice you agreed to names everything this test records.',
    hi: 'हम आपके उत्तर और उनमें हर बदलाव, पेस्ट करने और खींचकर डालने की कोशिशें, पेज के जुड़े होने का नियमित संकेत, और अगर आप शुरू की फ़ोटो लेते हैं तो वह फ़ोटो रिकॉर्ड करते हैं। यह टेस्ट जो कुछ रिकॉर्ड करता है, वह सब उस सूचना में लिखा है जिस पर आपने सहमति दी है।',
    review: 'pending',
  },
  'rules.item.also': {
    en: 'We also keep your spoken answers, in voice questions only, the text in your scratchpad, which is never graded, the notes you add with one tap, and when you open the help panel.',
    hi: 'हम आपके बोले हुए उत्तर, केवल आवाज़ वाले प्रश्नों में, आपके स्क्रैचपैड का टेक्स्ट, जिस पर कभी अंक नहीं दिए जाते, एक टैप से जोड़े गए आपके नोट, और आपने सहायता पैनल कब खोला, यह भी रखते हैं।',
    review: 'pending',
  },
  'rules.item.never': {
    en: 'We never record camera video or your screen. The microphone is on only while you record a spoken answer, and for a short sound check that stays on your device and sends nothing.',
    hi: 'हम कैमरे का वीडियो या आपकी स्क्रीन कभी रिकॉर्ड नहीं करते। माइक्रोफ़ोन केवल तब चालू रहता है जब आप बोलकर उत्तर रिकॉर्ड करते हैं, और एक छोटी आवाज़ जाँच के दौरान, जो आपके डिवाइस पर ही रहती है और कुछ नहीं भेजती।',
    review: 'pending',
  },
  /** M3a W2-14: the connectivity rule (policy conn-v1). rules.test.tsx holds its numbers to the policy. */
  'rules.item.time': {
    en: 'The timer starts when you press Start test. If your connection is lost or this page is closed for more than 2 minutes, your time is paused until you are back: up to 3 times, and up to 30 minutes in all. After that your test is put on hold and the recruiter will contact you. Your answers are saved as you type.',
    hi: '“टेस्ट शुरू करें” दबाते ही समय चलना शुरू हो जाता है। अगर आपका कनेक्शन टूट जाए या यह पेज 2 मिनट से ज़्यादा बंद रहे, तो आपके वापस आने तक समय रुका रहता है: ज़्यादा से ज़्यादा 3 बार, और कुल मिलाकर 30 मिनट तक। उसके बाद आपका टेस्ट रोक दिया जाता है और भर्ती टीम आपसे संपर्क करेगी। आपके उत्तर लिखते-लिखते सहेजे जाते हैं।',
    review: 'pending',
  },
  'rules.item.end': {
    en: 'When the time is up, your answers are submitted for you.',
    hi: 'समय पूरा होने पर आपके उत्तर अपने-आप जमा हो जाते हैं।',
    review: 'pending',
  },
  'rules.item.people': {
    en: 'The people who invited you see your answers and this record. To have your data deleted, press “Withdraw from this test” in Help, which ends the test for you, or contact the person who invited you.',
    hi: 'जिन लोगों ने आपको आमंत्रित किया है, वे आपके उत्तर और यह रिकॉर्ड देखते हैं। अपना डेटा हटवाने के लिए “सहायता” में “इस टेस्ट के लिए सहमति वापस लें” दबाएँ, जिससे आपका टेस्ट समाप्त हो जाता है, या उस व्यक्ति से संपर्क करें जिसने आपको आमंत्रित किया है।',
    review: 'pending',
  },
  'rules.ackLabel': {
    en: 'I have read the rules',
    hi: 'मैंने नियम पढ़ लिए हैं',
    review: 'pending',
  },
  'rules.mustAck': {
    en: 'Tick the box to confirm you have read the rules.',
    hi: 'नियम पढ़ लेने की पुष्टि के लिए बॉक्स पर निशान लगाएँ।',
    review: 'pending',
  },
  'rules.sentBefore': {
    en: 'Your choices may have been saved already, so they cannot be changed here. Press the button to try again.',
    hi: 'हो सकता है कि आपके विकल्प पहले ही सहेज लिए गए हों, इसलिए उन्हें यहाँ बदला नहीं जा सकता। फिर से कोशिश करने के लिए बटन दबाएँ।',
    review: 'pending',
  },
  /** B-7: no reason is asked, and the employer never learns which one. By the kind of the contract. */
  'need.title': {
    en: 'Do you need an accommodation?',
    hi: 'क्या आपको किसी विशेष सुविधा की ज़रूरत है?',
    review: 'pending',
  },
  'need.hint': {
    en: 'Tick what applies to you. We ask for no reason. The employer only sees that an accommodation was applied, never which one.',
    hi: 'जो आप पर लागू हो, उस पर निशान लगाएँ। हम कारण नहीं पूछते। नियोक्ता को केवल यह दिखता है कि कोई विशेष सुविधा दी गई, यह कभी नहीं कि कौन-सी।',
    review: 'pending',
  },
  'need.assistive_input': {
    en: 'I use an input aid',
    hi: 'मैं लिखने के लिए किसी सहायक साधन का उपयोग करता/करती हूँ',
    review: 'pending',
  },
  'need.assistive_input.hint': {
    en: 'For example dictation, a switch or an on-screen keyboard.',
    hi: 'जैसे बोलकर लिखना, स्विच या स्क्रीन पर दिखने वाला कीबोर्ड।',
    review: 'pending',
  },
  'need.screen_reader': {
    en: 'I use a screen reader',
    hi: 'मैं स्क्रीन रीडर का उपयोग करता/करती हूँ',
    review: 'pending',
  },
  'need.screen_reader.hint': {
    en: 'A program that reads the screen aloud or shows it in braille.',
    hi: 'ऐसा प्रोग्राम जो स्क्रीन को पढ़कर सुनाता है या ब्रेल में दिखाता है।',
    review: 'pending',
  },
  'need.no_camera': {
    en: 'I cannot use a camera',
    hi: 'मैं कैमरे का उपयोग नहीं कर सकता/सकती',
    review: 'pending',
  },
  'need.no_camera.hint': {
    en: 'No photo is taken, and the camera stays off.',
    hi: 'कोई फ़ोटो नहीं ली जाती और कैमरा बंद रहता है।',
    review: 'pending',
  },
  'need.no_voice': {
    en: 'I cannot answer by voice',
    hi: 'मैं बोलकर उत्तर नहीं दे सकता/सकती',
    review: 'pending',
  },
  'need.no_voice.hint': {
    en: 'If there is a question to answer by voice, you can go on without answering it.',
    hi: 'अगर कोई प्रश्न बोलकर उत्तर देने का हो, तो आप उसका उत्तर दिए बिना आगे बढ़ सकते हैं।',
    review: 'pending',
  },
  /** B-11, E13: nothing is sent before the candidate has chosen. */
  'extra.question': {
    en: 'Do you need extra time?',
    hi: 'क्या आपको अतिरिक्त समय चाहिए?',
    review: 'pending',
  },
  'extra.automatic': {
    en: 'The employer gives up to {pct} % without being asked, and has to agree to more.',
    hi: 'नियोक्ता अलग से मंज़ूरी के बिना {pct} % तक अतिरिक्त समय देता है। उससे ज़्यादा के लिए नियोक्ता की सहमति ज़रूरी है।',
    review: 'pending',
  },
  'extra.automaticNone': {
    en: 'The employer has to agree to extra time.',
    hi: 'अतिरिक्त समय के लिए नियोक्ता की सहमति ज़रूरी है।',
    review: 'pending',
  },
  'extra.no': {
    en: 'No extra time',
    hi: 'अतिरिक्त समय नहीं चाहिए',
    review: 'pending',
  },
  'extra.pct': {
    en: '{pct} % extra time',
    hi: '{pct} % अतिरिक्त समय',
    review: 'pending',
  },
  'extra.above': {
    en: 'The employer has to agree to {pct} % and has 48 hours to answer. You can ask and wait for the answer, or start now. Nothing is sent until you choose.',
    hi: '{pct} % के लिए नियोक्ता की सहमति ज़रूरी है, और उत्तर देने के लिए उनके पास 48 घंटे हैं। आप पूछकर उत्तर का इंतज़ार कर सकते हैं, या अभी शुरू कर सकते हैं। आपके चुनने तक कुछ नहीं भेजा जाता।',
    review: 'pending',
  },
  'extra.ask': {
    en: 'Ask the employer',
    hi: 'नियोक्ता से पूछें',
    review: 'pending',
  },
  /** The start photo (rule 8): what is sent, and that the camera is off again. */
  'photo.title': {
    en: 'Start photo',
    hi: 'शुरू की फ़ोटो',
    review: 'pending',
  },
  'photo.intro': {
    en: 'We take one photo at the start so the people who invited you can see who took the test. Only this photo is sent. Everything outside the oval is blurred on your device before the photo is taken, and no video or sound is recorded.',
    hi: 'हम शुरू में एक फ़ोटो लेते हैं ताकि आपको आमंत्रित करने वाले लोग देख सकें कि टेस्ट किसने दिया। केवल यही फ़ोटो भेजी जाती है। अंडाकार घेरे के बाहर का सब कुछ फ़ोटो लेने से पहले आपके डिवाइस पर ही धुंधला कर दिया जाता है, और कोई वीडियो या आवाज़ रिकॉर्ड नहीं होती।',
    review: 'pending',
  },
  'photo.guide': {
    en: 'Place your face inside the oval, then take the photo.',
    hi: 'अपना चेहरा अंडाकार घेरे के अंदर रखें, फिर फ़ोटो लें।',
    review: 'pending',
  },
  'photo.start': {
    en: 'Turn on camera',
    hi: 'कैमरा चालू करें',
    review: 'pending',
  },
  'photo.starting': {
    en: 'Turning on the camera…',
    hi: 'कैमरा चालू हो रहा है…',
    review: 'pending',
  },
  'photo.take': {
    en: 'Take photo',
    hi: 'फ़ोटो लें',
    review: 'pending',
  },
  'photo.retake': {
    en: 'Retake',
    hi: 'फिर से लें',
    review: 'pending',
  },
  'photo.use': {
    en: 'Use this photo',
    hi: 'यह फ़ोटो इस्तेमाल करें',
    review: 'pending',
  },
  'photo.skip': {
    en: 'Continue without a photo',
    hi: 'बिना फ़ोटो के आगे बढ़ें',
    review: 'pending',
  },
  'photo.preview': {
    en: 'Your photo. Everything outside the oval is blurred.',
    hi: 'आपकी फ़ोटो। अंडाकार घेरे के बाहर का सब कुछ धुंधला है।',
    review: 'pending',
  },
  'photo.live': {
    en: 'Camera preview. Everything outside the oval is blurred.',
    hi: 'कैमरे का दृश्य। अंडाकार घेरे के बाहर का सब कुछ धुंधला है।',
    review: 'pending',
  },
  'photo.shotTaken': {
    en: 'Photo taken. The camera is off.',
    hi: 'फ़ोटो ले ली गई है। कैमरा बंद है।',
    review: 'pending',
  },
  'photo.preparing': {
    en: 'Preparing your photo…',
    hi: 'आपकी फ़ोटो तैयार हो रही है…',
    review: 'pending',
  },
  'photo.uploading': {
    en: 'Saving your photo…',
    hi: 'आपकी फ़ोटो सहेजी जा रही है…',
    review: 'pending',
  },
  'photo.deniedTitle': {
    en: 'The camera is not allowed',
    hi: 'कैमरे की अनुमति नहीं है',
    review: 'pending',
  },
  'photo.denied': {
    en: 'Your browser did not let this page use the camera. You can allow the camera in your browser settings and try again, or continue without a photo.',
    hi: 'आपके ब्राउज़र ने इस पेज को कैमरा इस्तेमाल नहीं करने दिया। आप ब्राउज़र की सेटिंग में कैमरे की अनुमति देकर फिर से कोशिश कर सकते हैं, या बिना फ़ोटो के आगे बढ़ सकते हैं।',
    review: 'pending',
  },
  'photo.noneTitle': {
    en: 'No camera found',
    hi: 'कोई कैमरा नहीं मिला',
    review: 'pending',
  },
  'photo.none': {
    en: 'We could not find a camera on this device. You can try again, or continue without a photo.',
    hi: 'हमें इस डिवाइस पर कोई कैमरा नहीं मिला। आप फिर से कोशिश कर सकते हैं, या बिना फ़ोटो के आगे बढ़ सकते हैं।',
    review: 'pending',
  },
  /** What went wrong with a photo, by its kind. */
  'photo.problem.failed': {
    en: 'We could not save the photo. Check your connection and try again.',
    hi: 'हम फ़ोटो सहेज नहीं सके। अपना कनेक्शन देखें और फिर से कोशिश करें।',
    review: 'pending',
  },
  'photo.problem.unusable': {
    en: 'This photo could not be used. Retake it, or continue without a photo.',
    hi: 'इस फ़ोटो का उपयोग नहीं हो सका। इसे फिर से लें, या बिना फ़ोटो के आगे बढ़ें।',
    review: 'pending',
  },
  'photo.problem.limit': {
    en: 'You have used all your photo tries. Continue without a new photo.',
    hi: 'आप फ़ोटो लेने की सभी कोशिशें कर चुके हैं। नई फ़ोटो के बिना आगे बढ़ें।',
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
  'extra.asked': {
    en: 'You asked for {pct} % extra time.',
    hi: 'आपने {pct} % अतिरिक्त समय माँगा है।',
    review: 'pending',
  },
  /** F-M3b-2: silence never approves; the automatic amount is what is left then. */
  'extra.due': {
    en: 'The employer has until {when} to answer. Without an answer by then, your test gets {pct} % extra time.',
    hi: 'नियोक्ता के पास उत्तर देने के लिए {when} तक का समय है। तब तक उत्तर न मिलने पर आपके टेस्ट में {pct} % अतिरिक्त समय जोड़ा जाएगा।',
    review: 'pending',
  },
  'extra.dueNone': {
    en: 'The employer has until {when} to answer. Without an answer by then, no extra time is added.',
    hi: 'नियोक्ता के पास उत्तर देने के लिए {when} तक का समय है। तब तक उत्तर न मिलने पर अतिरिक्त समय नहीं जोड़ा जाएगा।',
    review: 'pending',
  },
  'extra.move': {
    en: 'If your test time comes before the answer, you can choose a later time.',
    hi: 'अगर आपके टेस्ट का समय उत्तर से पहले आ जाए, तो आप बाद का समय चुन सकते हैं।',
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

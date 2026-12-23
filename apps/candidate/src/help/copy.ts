// The texts of the help panel and the withdrawal (B-25, B-27) of specs/m3b-candidate-experience.md. The Hindi words for a withdrawal
// are the notice's, and there are no others. Nothing here speaks of a result or an outcome (rules 1, 2). Stream D6 owns this file.
import { defineCopy } from '../i18n/define';

export const helpCopy = defineCopy({
  'help.questions': {
    en: 'Questions and answers',
    hi: 'सवाल और जवाब',
    review: 'pending',
  },
  /** The numbers are those of the connectivity policy (help.test.tsx). */
  'help.connection.q': {
    en: 'What if my connection is lost, or I close this page?',
    hi: 'अगर मेरा कनेक्शन टूट जाए या मैं यह पेज बंद कर दूँ तो?',
    review: 'pending',
  },
  'help.connection.a': {
    en: 'Your answers are saved as you type. After more than 2 minutes your time is paused until you are back: up to 3 times, and up to 30 minutes in all. Open your invitation link again to go on. You may need a new code.',
    hi: 'आपके उत्तर लिखते-लिखते सहेजे जाते हैं। 2 मिनट से ज़्यादा होने पर आपके वापस आने तक समय रुका रहता है: ज़्यादा से ज़्यादा 3 बार, और कुल मिलाकर 30 मिनट तक। आगे बढ़ने के लिए अपना आमंत्रण लिंक फिर से खोलें। आपको नए कोड की ज़रूरत पड़ सकती है।',
    review: 'pending',
  },
  'help.code.q': {
    en: 'What if the code does not arrive?',
    hi: 'अगर कोड न आए तो?',
    review: 'pending',
  },
  'help.code.a': {
    en: 'The code goes to the email address your invitation was sent to. Look in the spam folder too. After a short wait you can ask for a new code. Then only the new one works.',
    hi: 'कोड उस ईमेल पते पर जाता है जिस पर आपका आमंत्रण भेजा गया था। स्पैम फ़ोल्डर भी देखें। थोड़ी देर बाद आप नया कोड माँग सकते हैं। उसके बाद केवल नया कोड काम करता है।',
    review: 'pending',
  },
  'help.device.q': {
    en: 'What if my camera or microphone does not work?',
    hi: 'अगर मेरा कैमरा या माइक्रोफ़ोन काम न करे तो?',
    review: 'pending',
  },
  'help.device.a': {
    en: 'Allow it for this page in your browser settings and try again. You can take the test without a camera, and go on without answering a question by voice.',
    hi: 'ब्राउज़र की सेटिंग में इस पेज के लिए अनुमति दें और फिर से कोशिश करें। आप बिना कैमरे के टेस्ट दे सकते हैं, और बोलकर उत्तर दिए बिना भी आगे बढ़ सकते हैं।',
    review: 'pending',
  },
  /** WCAG 2.2.1: the test is timed, and this is the way to more time (B-33). */
  'help.time.q': {
    en: 'What if I need more time or an accommodation?',
    hi: 'अगर मुझे ज़्यादा समय या कोई विशेष सुविधा चाहिए तो?',
    review: 'pending',
  },
  'help.time.a': {
    en: 'The test has a time limit. Say what you need on the page with the test rules, before the test starts. We ask for no reason. The employer sees how much extra time you asked for and that an accommodation was applied, never which one.',
    hi: 'टेस्ट की समय सीमा होती है। आपको जो चाहिए, वह टेस्ट शुरू होने से पहले टेस्ट के नियमों वाले पेज पर बताएँ। हम कारण नहीं पूछते। नियोक्ता को यह दिखता है कि आपने कितना अतिरिक्त समय माँगा और कोई विशेष सुविधा दी गई, यह कभी नहीं कि कौन-सी।',
    review: 'pending',
  },
  'help.record.q': {
    en: 'What is recorded?',
    hi: 'क्या रिकॉर्ड होता है?',
    review: 'pending',
  },
  'help.record.a': {
    en: 'The notice that you read before you agree names everything. It also says that we note when you open this help panel.',
    hi: 'सहमति देने से पहले आप जो सूचना पढ़ते हैं, उसमें सब कुछ लिखा है। उसमें यह भी लिखा है कि आपने यह सहायता पैनल कब खोला, यह हम दर्ज करते हैं।',
    review: 'pending',
  },
  'help.contact': {
    en: 'Contact',
    hi: 'संपर्क',
    review: 'pending',
  },
  'help.employer': {
    en: 'You can ask the employer who invited you:',
    hi: 'आप उस नियोक्ता से पूछ सकते हैं जिसने आपको आमंत्रित किया है:',
    review: 'pending',
  },
  /** No contact is known: before the one-time code (W0-21), or the employer gave none. */
  'help.noContact': {
    en: 'If you have a question, contact the person who invited you.',
    hi: 'अगर आपका कोई सवाल है, तो उस व्यक्ति से संपर्क करें जिसने आपको आमंत्रित किया है।',
    review: 'pending',
  },
  'help.email': {
    en: 'Email: {address}',
    hi: 'ईमेल: {address}',
    review: 'pending',
  },
  'help.whatsapp': {
    en: 'WhatsApp: {number} (opens in a new tab)',
    hi: 'WhatsApp: {number} (नए टैब में खुलता है)',
    review: 'pending',
  },
  'help.trace': {
    en: 'If this page does not work, write to Trace: {address}',
    hi: 'अगर यह पेज काम न करे, तो Trace को लिखें: {address}',
    review: 'pending',
  },
  /** B-27. */
  'withdraw.section': {
    en: 'Withdraw',
    hi: 'सहमति वापस लेना',
    review: 'pending',
  },
  'withdraw.any': {
    en: 'You can withdraw at any time. Closing this page does not withdraw you.',
    hi: 'आप किसी भी समय अपनी सहमति वापस ले सकते हैं। यह पेज बंद करने से सहमति वापस नहीं होती।',
    review: 'pending',
  },
  'withdraw.open': {
    en: 'Withdraw from this test',
    hi: 'इस टेस्ट के लिए सहमति वापस लें',
    review: 'pending',
  },
  'withdraw.byLink': {
    en: 'To withdraw, open your invitation link again.',
    hi: 'सहमति वापस लेने के लिए अपना आमंत्रण लिंक फिर से खोलें।',
    review: 'pending',
  },
  'withdraw.title': {
    en: 'Withdraw from this test?',
    hi: 'क्या आप इस टेस्ट के लिए अपनी सहमति वापस लेना चाहते हैं?',
    review: 'pending',
  },
  /** The dialog opens before, in and after the test. */
  'withdraw.ends': {
    en: 'If your test is still open, it ends now. You cannot come back to it.',
    hi: 'अगर आपका टेस्ट अभी खुला है, तो वह अभी समाप्त हो जाएगा। आप उसमें वापस नहीं आ सकते।',
    review: 'pending',
  },
  'withdraw.stops': {
    en: 'Your answers are not evaluated any further.',
    hi: 'आपके उत्तरों का आगे कोई मूल्यांकन नहीं होता।',
    review: 'pending',
  },
  'withdraw.deleted': {
    en: 'Your answers and recordings are deleted within 30 days.',
    hi: 'आपके उत्तर और रिकॉर्डिंग 30 दिनों के भीतर हटा दी जाती हैं।',
    review: 'pending',
  },
  'withdraw.understood': {
    en: 'I understand',
    hi: 'मैं यह समझता/समझती हूँ',
    review: 'pending',
  },
  'withdraw.cancel': {
    en: 'Cancel',
    hi: 'रहने दें',
    review: 'pending',
  },
  'withdraw.confirm': {
    en: 'Withdraw',
    hi: 'सहमति वापस लें',
    review: 'pending',
  },
  /** What the answer means, by the outcome in withdraw.ts. Never that it did not work, nor that it is kept, when nobody knows. */
  'withdraw.sending': {
    en: 'Sending your withdrawal…',
    hi: 'सहमति की वापसी भेजी जा रही है…',
    review: 'pending',
  },
  /** While the first request is on its way: the click cannot be taken back. */
  'withdraw.onItsWay': {
    en: 'Your request is already on its way, and closing this window does not stop it. To see whether your withdrawal is recorded, open your invitation link again.',
    hi: 'आपका अनुरोध भेजा जा चुका है, और यह विंडो बंद करने से वह नहीं रुकता। सहमति की वापसी दर्ज हुई है या नहीं, यह देखने के लिए अपना आमंत्रण लिंक फिर से खोलें।',
    review: 'pending',
  },
  'withdraw.unconfirmed': {
    en: 'We could not confirm it yet. Keep this page open, we are asking again.',
    hi: 'हम अभी इसकी पुष्टि नहीं कर सके। यह पेज खुला रखें, हम फिर से पूछ रहे हैं।',
    review: 'pending',
  },
  'withdraw.ifClosed': {
    en: 'If you close this window, we stop asking. You can then open your invitation link again to see whether your withdrawal is recorded.',
    hi: 'अगर आप यह विंडो बंद करते हैं, तो हम पूछना बंद कर देंगे। तब आप अपना आमंत्रण लिंक फिर से खोलकर देख सकते हैं कि सहमति की वापसी दर्ज हुई है या नहीं।',
    review: 'pending',
  },
  'withdraw.running': {
    en: 'Nothing was withdrawn. Your test has started. Open the test and withdraw there: Help, at the top.',
    hi: 'अभी सहमति वापस नहीं हुई है। आपका टेस्ट शुरू हो चुका है। टेस्ट खोलें और वहाँ सहमति वापस लें: सबसे ऊपर “सहायता” में।',
    review: 'pending',
  },
  'withdraw.newCode': {
    en: 'To withdraw, confirm with a new code that it is you.',
    hi: 'सहमति वापस लेने के लिए नए कोड से पुष्टि करें कि यह आप ही हैं।',
    review: 'pending',
  },
  'withdraw.newCodeByLink': {
    en: 'To withdraw, open your invitation link again and confirm with a new code that it is you.',
    hi: 'सहमति वापस लेने के लिए अपना आमंत्रण लिंक फिर से खोलें और नए कोड से पुष्टि करें कि यह आप ही हैं।',
    review: 'pending',
  },
});

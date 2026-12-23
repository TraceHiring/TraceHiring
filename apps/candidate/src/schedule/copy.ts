// The texts of a drive's waiting screens and of the change of the time (specs/m2-scheduling-invites.md §6.5, §6.6), for `schedule/` and
// `reschedule/`, and how a time is worded on every screen. Nothing here is about other candidates (rule 5) or an outcome
// (rule 2). Stream D6 owns this file.
import { defineCopy } from '../i18n/define';

export const scheduleCopy = defineCopy({
  /** A date and a time in India time. In Hindi the part of the day stands before the hour, and "बजे" after it. */
  'time.ist': { en: '{time} IST', hi: '{time} बजे IST', review: 'pending' },
  'schedule.testTime': { en: 'Test time', hi: 'टेस्ट का समय', review: 'pending' },
  'schedule.enterFrom': { en: 'Entry opens at', hi: 'प्रवेश शुरू होने का समय', review: 'pending' },
  'schedule.startFrom': { en: 'Opens at', hi: 'खुलने का समय', review: 'pending' },
  'schedule.startBy': { en: 'Start by', hi: 'शुरू करने का अंतिम समय', review: 'pending' },
  'schedule.waitTitle': {
    en: 'Your test is not open yet',
    hi: 'आपका टेस्ट अभी खुला नहीं है',
    review: 'pending',
  },
  'schedule.wait': {
    en: 'Open this link again when the test opens. You will confirm it is you with a code sent to your email. Nothing is sent before then.',
    hi: 'टेस्ट खुलने पर यह लिंक फिर से खोलें। आप अपने ईमेल पर भेजे गए कोड से पुष्टि करेंगे कि यह आप ही हैं। उससे पहले कुछ भी नहीं भेजा जाता।',
    review: 'pending',
  },
  'schedule.checkAgain': { en: 'Check again', hi: 'फिर से देखें', review: 'pending' },
  'schedule.missedTitle': {
    en: 'The start time is over',
    hi: 'शुरू करने का समय निकल गया है',
    review: 'pending',
  },
  'schedule.missed': {
    en: 'The time to start this test has ended. If you need a new time, contact the person who invited you.',
    hi: 'यह टेस्ट शुरू करने का समय समाप्त हो गया है। अगर आपको नया समय चाहिए, तो उस व्यक्ति से संपर्क करें जिसने आपको आमंत्रित किया है।',
    review: 'pending',
  },
  'schedule.offer': {
    en: 'The time to start this test has ended. You can choose a new time once.',
    hi: 'यह टेस्ट शुरू करने का समय समाप्त हो गया है। आप एक बार नया समय चुन सकते हैं।',
    review: 'pending',
  },
  'schedule.otpWhen': {
    en: 'Your test starts at {when}.',
    hi: 'आपका टेस्ट शुरू होने का समय: {when}।',
    review: 'pending',
  },
  /** When a first start is accepted (M2 R5-63), on the rules and beside "Start test". */
  'schedule.startBetween': {
    en: 'You can start this test from {from} until {until}.',
    hi: 'आप यह टेस्ट {from} से {until} तक शुरू कर सकते हैं।',
    review: 'pending',
  },
  'schedule.startUntil': {
    en: 'You can start this test until {until}.',
    hi: 'आप यह टेस्ट {until} तक शुरू कर सकते हैं।',
    review: 'pending',
  },
  'manage.entry': {
    en: 'Can’t make this time?',
    hi: 'इस समय टेस्ट नहीं दे सकते?',
    review: 'pending',
  },
  'manage.title': {
    en: 'Change your test time',
    hi: 'अपने टेस्ट का समय बदलें',
    review: 'pending',
  },
  'manage.intro': {
    en: 'You can change the time of this test once. We will email a 6-digit code to the address your invitation was sent to. If we already sent you a code to start the test, that code stops working when you ask for this one.',
    hi: 'आप इस टेस्ट का समय एक बार बदल सकते हैं। हम उस पते पर 6 अंकों का कोड ईमेल करेंगे जिस पर आपका आमंत्रण भेजा गया था। अगर हमने टेस्ट शुरू करने के लिए आपको पहले ही कोड भेजा है, तो यह नया कोड माँगने पर वह काम करना बंद कर देगा।',
    review: 'pending',
  },
  'manage.current': {
    en: 'Your current time: {when}.',
    hi: 'आपका मौजूदा समय: {when}।',
    review: 'pending',
  },
  'manage.slotsTitle': { en: 'Choose a new time', hi: 'नया समय चुनें', review: 'pending' },
  'manage.slotsLegend': {
    en: 'Times you can choose',
    hi: 'आप ये समय चुन सकते हैं',
    review: 'pending',
  },
  'manage.loadingSlots': { en: 'Loading the times…', hi: 'समय लोड हो रहे हैं…', review: 'pending' },
  'manage.currentSlot': { en: '(your current time)', hi: '(आपका मौजूदा समय)', review: 'pending' },
  'manage.notAvailable': { en: '(not available)', hi: '(उपलब्ध नहीं)', review: 'pending' },
  'manage.noSlots': {
    en: 'There is no other time you can choose right now. If you need help, contact the person who invited you.',
    hi: 'अभी ऐसा कोई दूसरा समय नहीं है जिसे आप चुन सकें। अगर आपको मदद चाहिए, तो उस व्यक्ति से संपर्क करें जिसने आपको आमंत्रित किया है।',
    review: 'pending',
  },
  'manage.confirm': { en: 'Confirm new time', hi: 'नए समय की पुष्टि करें', review: 'pending' },
  'manage.mustChoose': {
    en: 'Choose a new time before you confirm.',
    hi: 'पुष्टि करने से पहले नया समय चुनें।',
    review: 'pending',
  },
  'manage.saving': { en: 'Changing your time…', hi: 'आपका समय बदला जा रहा है…', review: 'pending' },
  'manage.used': {
    en: 'You have already changed the time of this test once, so it cannot be changed again. If you need help, contact the person who invited you.',
    hi: 'आप इस टेस्ट का समय पहले ही एक बार बदल चुके हैं, इसलिए इसे फिर से नहीं बदला जा सकता। अगर आपको मदद चाहिए, तो उस व्यक्ति से संपर्क करें जिसने आपको आमंत्रित किया है।',
    review: 'pending',
  },
  'manage.tooLate': {
    en: 'It is too late to change the time of this test: times cannot be changed close to the start time or once the test has started. If you need help, contact the person who invited you.',
    hi: 'अब इस टेस्ट का समय नहीं बदला जा सकता: शुरू होने के समय के आसपास या टेस्ट शुरू होने के बाद समय नहीं बदलता। अगर आपको मदद चाहिए, तो उस व्यक्ति से संपर्क करें जिसने आपको आमंत्रित किया है।',
    review: 'pending',
  },
  'manage.slotFull': {
    en: 'That time is no longer available. Choose another time.',
    hi: 'वह समय अब उपलब्ध नहीं है। कोई दूसरा समय चुनें।',
    review: 'pending',
  },
  'manage.portalExpired': {
    en: 'Your time to choose has run out. Ask for a new code to continue.',
    hi: 'समय चुनने की अवधि समाप्त हो गई है। आगे बढ़ने के लिए नया कोड माँगें।',
    review: 'pending',
  },
  'manage.doneTitle': {
    en: 'Your test time has changed',
    hi: 'आपके टेस्ट का समय बदल गया है',
    review: 'pending',
  },
  'manage.done': {
    en: 'Your test now starts at {when}.',
    hi: 'आपके टेस्ट का नया समय: {when}।',
    review: 'pending',
  },
  'manage.newLink': {
    en: 'We will email you a new invitation link for the new time. Once it arrives, the link you used here stops working: use the new one.',
    hi: 'हम आपको नए समय के लिए नया आमंत्रण लिंक ईमेल करेंगे। उसके आने के बाद यह लिंक, जो आपने यहाँ खोला, काम करना बंद कर देगा: नया लिंक इस्तेमाल करें।',
    review: 'pending',
  },
});

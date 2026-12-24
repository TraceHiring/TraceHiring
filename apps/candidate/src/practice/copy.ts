// The texts of the practice test of specs/m3b-candidate-experience.md §4.3. Stream D7 owns this file. The questions themselves are in
// public/practice/practice-v1.json.
import { defineCopy } from '../i18n/define';

export const practiceCopy = defineCopy({
  'practice.title': { en: 'Practice test', hi: 'अभ्यास टेस्ट', review: 'pending' },
  'practice.banner': {
    en: 'Practice: nothing is saved or sent.',
    hi: 'अभ्यास: कुछ भी सहेजा या भेजा नहीं जाता।',
    review: 'pending',
  },
  'practice.unavailable': {
    en: 'We could not load the practice questions. You can try again, or go on without them.',
    hi: 'हम अभ्यास के प्रश्न लोड नहीं कर सके। आप फिर से कोशिश कर सकते हैं, या इनके बिना आगे बढ़ सकते हैं।',
    review: 'pending',
  },
  'practice.question': {
    en: 'Practice question {n} of {of}',
    hi: 'अभ्यास प्रश्न {n}, कुल {of}',
    review: 'pending',
  },
  'practice.previous': { en: 'Previous question', hi: 'पिछला प्रश्न', review: 'pending' },
  'practice.next': { en: 'Next question', hi: 'अगला प्रश्न', review: 'pending' },
  /** The live panel: what the real test would note. Computed on this page and shown to nobody else. */
  'practice.panel.title': {
    en: 'What we record in the test',
    hi: 'टेस्ट में हम क्या दर्ज करते हैं',
    review: 'pending',
  },
  'practice.panel.about': {
    en: 'Try it: paste text, or go to another tab and come back. Which of these moments are noted depends on the test: the notice you read before it lists them. Here they appear only on this page.',
    hi: 'आज़माकर देखें: टेक्स्ट पेस्ट करें, या दूसरे टैब पर जाकर वापस आएँ। इनमें से कौन-सी बातें दर्ज होंगी, यह टेस्ट पर निर्भर है: टेस्ट से पहले की सूचना में उनकी सूची होती है। यहाँ ये केवल इसी पेज पर दिखती हैं।',
    review: 'pending',
  },
  'practice.panel.voice': {
    en: 'Your voice is recorded only while you answer a spoken question.',
    hi: 'आपकी आवाज़ केवल तभी रिकॉर्ड होती है जब आप बोलकर किसी प्रश्न का उत्तर देते हैं।',
    review: 'pending',
  },
  'practice.panel.none': {
    en: 'Nothing noted yet.',
    hi: 'अभी तक कुछ दर्ज नहीं हुआ है।',
    review: 'pending',
  },
  'practice.panel.paste': {
    en: 'You pasted text ({n} characters). In this practice, as in many tests, it is not entered.',
    hi: 'आपने टेक्स्ट पेस्ट किया ({n} अक्षर)। कई टेस्ट की तरह इस अभ्यास में भी वह लिखा नहीं जाता।',
    review: 'pending',
  },
  'practice.panel.drop': {
    en: 'You dropped something on the page. It is not entered.',
    hi: 'आपने पेज पर कुछ खींचकर छोड़ा। वह लिखा नहीं जाता।',
    review: 'pending',
  },
  'practice.panel.tab': {
    en: 'You were away from this tab for {time}.',
    hi: 'आप {time} तक इस टैब से बाहर थे।',
    review: 'pending',
  },
  'practice.panel.fullscreen': {
    en: 'You left full screen.',
    hi: 'आप फ़ुल स्क्रीन से बाहर आए।',
    review: 'pending',
  },
  'practice.fullscreen': { en: 'Try full screen', hi: 'फ़ुल स्क्रीन आज़माएँ', review: 'pending' },
});

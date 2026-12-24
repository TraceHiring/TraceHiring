// The texts of the device check (specs/m3b-candidate-experience.md §3.2). Stream D7 owns this file. No result is a verdict: each says
// what to do, and that the candidate can go on.
import { defineCopy } from '../i18n/define';

export const deviceCheckCopy = defineCopy({
  'device.title': { en: 'Check your device', hi: 'अपना डिवाइस जाँचें', review: 'pending' },
  'device.intro': {
    en: 'You can continue in every case.',
    hi: 'जाँच में जो भी निकले, आप आगे बढ़ सकते हैं।',
    review: 'pending',
  },
  'device.about': {
    en: 'Start the check and allow what your browser asks for. Pictures and sound stay on this device: nobody sees or hears them.',
    hi: 'जाँच शुरू करें और आपका ब्राउज़र जो पूछे उसकी अनुमति दें। तस्वीरें और आवाज़ इसी डिवाइस पर रहती हैं: उन्हें कोई देखता या सुनता नहीं है।',
    review: 'pending',
  },
  'device.start': { en: 'Start the check', hi: 'जाँच शुरू करें', review: 'pending' },
  /** Names the list of results for a screen reader. */
  'device.results': { en: 'What we checked', hi: 'हमने क्या जाँचा', review: 'pending' },
  'device.again': { en: 'Check again', hi: 'फिर से जाँचें', review: 'pending' },
  'device.waiting': { en: 'Not checked yet.', hi: 'अभी जाँच नहीं हुई है।', review: 'pending' },
  'device.checking': { en: 'Checking…', hi: 'जाँच हो रही है…', review: 'pending' },
  'device.summary': {
    en: 'Everything we checked is listed above. You can continue in every case.',
    hi: 'हमने जो भी जाँचा वह ऊपर लिखा है। आप हर स्थिति में आगे बढ़ सकते हैं।',
    review: 'pending',
  },
  'device.browser': { en: 'Browser', hi: 'ब्राउज़र', review: 'pending' },
  'device.browser.ok': {
    en: 'This browser can run the test.',
    hi: 'यह ब्राउज़र टेस्ट चला सकता है।',
    review: 'pending',
  },
  'device.browser.best_effort': {
    en: 'The test should work in this browser. If something does not, open your invitation link in Chrome, Edge or Firefox.',
    hi: 'टेस्ट इस ब्राउज़र में काम करना चाहिए। अगर कुछ काम न करे, तो अपना आमंत्रण लिंक Chrome, Edge या Firefox में खोलें।',
    review: 'pending',
  },
  'device.browser.other': {
    en: 'We do not know this browser. If something does not work, open your invitation link in Chrome, Edge or Firefox.',
    hi: 'हम इस ब्राउज़र को नहीं पहचानते। अगर कुछ काम न करे, तो अपना आमंत्रण लिंक Chrome, Edge या Firefox में खोलें।',
    review: 'pending',
  },
  'device.camera': { en: 'Camera', hi: 'कैमरा', review: 'pending' },
  'device.camera.on': {
    en: 'The camera works. This picture stays on your device.',
    hi: 'कैमरा काम कर रहा है। यह तस्वीर आपके डिवाइस पर ही रहती है।',
    review: 'pending',
  },
  'device.camera.dark': {
    en: 'It is quite dark. More light in front of you helps.',
    hi: 'रोशनी काफ़ी कम है। आपके सामने ज़्यादा रोशनी होने से मदद मिलेगी।',
    review: 'pending',
  },
  'device.camera.off': {
    en: 'The camera works. It is off now.',
    hi: 'कैमरा काम करता है। अभी वह बंद है।',
    review: 'pending',
  },
  'device.camera.turnOff': { en: 'Turn the camera off', hi: 'कैमरा बंद करें', review: 'pending' },
  'device.camera.denied': {
    en: 'Your browser did not let this page use the camera. To allow it, press the sign beside the address of this page, allow the camera, and check again. You can also continue without it.',
    hi: 'आपके ब्राउज़र ने इस पेज को कैमरा इस्तेमाल नहीं करने दिया। अनुमति देने के लिए इस पेज के पते के पास बने चिह्न को दबाएँ, कैमरे की अनुमति दें और फिर से जाँचें। आप इसके बिना भी आगे बढ़ सकते हैं।',
    review: 'pending',
  },
  'device.camera.missing': {
    en: 'We could not use a camera. Connect one, or close another app that is using it, and check again. You can also continue without it.',
    hi: 'हम कैमरे का इस्तेमाल नहीं कर सके। कैमरा लगाएँ, या उसे इस्तेमाल कर रहा दूसरा ऐप बंद करें, और फिर से जाँचें। आप इसके बिना भी आगे बढ़ सकते हैं।',
    review: 'pending',
  },
  'device.preview': {
    en: 'What your camera sees',
    hi: 'आपका कैमरा जो देख रहा है',
    review: 'pending',
  },
  'device.microphone': { en: 'Microphone', hi: 'माइक्रोफ़ोन', review: 'pending' },
  'device.microphone.opening': {
    en: 'Waiting for the microphone. If your browser asks, allow it.',
    hi: 'माइक्रोफ़ोन की प्रतीक्षा है। अगर आपका ब्राउज़र पूछे, तो अनुमति दें।',
    review: 'pending',
  },
  'device.microphone.recording': {
    en: 'Say a few words now. The microphone is on for 5 seconds.',
    hi: 'अब कुछ शब्द बोलें। माइक्रोफ़ोन 5 सेकंड के लिए चालू है।',
    review: 'pending',
  },
  'device.microphone.heard': {
    en: 'The microphone works: we heard a sound. It is off now.',
    hi: 'माइक्रोफ़ोन काम करता है: हमें आवाज़ सुनाई दी। अभी वह बंद है।',
    review: 'pending',
  },
  'device.microphone.quiet': {
    en: 'The recording is done, and the microphone is off. Play it back: if you hear nothing, check that the microphone is not muted, and check again.',
    hi: 'रिकॉर्डिंग पूरी हो गई है और माइक्रोफ़ोन बंद है। उसे सुनें: अगर कुछ सुनाई न दे, तो देखें कि माइक्रोफ़ोन म्यूट तो नहीं है, और फिर से जाँचें।',
    review: 'pending',
  },
  'device.microphone.denied': {
    en: 'Your browser did not let this page use the microphone. To allow it, press the sign beside the address of this page, allow the microphone, and check again. You can also continue.',
    hi: 'आपके ब्राउज़र ने इस पेज को माइक्रोफ़ोन इस्तेमाल नहीं करने दिया। अनुमति देने के लिए इस पेज के पते के पास बने चिह्न को दबाएँ, माइक्रोफ़ोन की अनुमति दें और फिर से जाँचें। आप आगे भी बढ़ सकते हैं।',
    review: 'pending',
  },
  'device.microphone.missing': {
    en: 'We could not use a microphone. Connect one or a headset, or close another app that is using it, and check again. You can also continue.',
    hi: 'हम माइक्रोफ़ोन का इस्तेमाल नहीं कर सके। माइक्रोफ़ोन या हेडसेट लगाएँ, या उसे इस्तेमाल कर रहा दूसरा ऐप बंद करें, और फिर से जाँचें। आप आगे भी बढ़ सकते हैं।',
    review: 'pending',
  },
  'device.microphone.unsupported': {
    en: 'This browser cannot record sound. You can open your invitation link in Chrome, Edge or Firefox, or continue.',
    hi: 'यह ब्राउज़र आवाज़ रिकॉर्ड नहीं कर सकता। आप अपना आमंत्रण लिंक Chrome, Edge या Firefox में खोल सकते हैं, या आगे बढ़ सकते हैं।',
    review: 'pending',
  },
  'device.microphone.broken': {
    en: 'The recording did not start. Check again, or continue.',
    hi: 'रिकॉर्डिंग शुरू नहीं हुई। फिर से जाँचें, या आगे बढ़ें।',
    review: 'pending',
  },
  'device.play': { en: 'Play it back', hi: 'इसे सुनें', review: 'pending' },
  'device.play.stop': { en: 'Stop playing', hi: 'सुनना बंद करें', review: 'pending' },
  'device.play.none': {
    en: 'This browser cannot play the recording back.',
    hi: 'यह ब्राउज़र रिकॉर्डिंग नहीं सुना सकता।',
    review: 'pending',
  },
  'device.voice.about': {
    en: 'This test has questions that you answer by speaking. You can try one here. The recording stays on your device and is gone when you continue.',
    hi: 'इस टेस्ट में ऐसे प्रश्न हैं जिनका उत्तर आप बोलकर देते हैं। आप यहाँ एक आज़मा सकते हैं। रिकॉर्डिंग आपके डिवाइस पर रहती है और आगे बढ़ते ही मिट जाती है।',
    review: 'pending',
  },
  'device.voice.try': {
    en: 'Try a practice voice answer',
    hi: 'बोलकर एक अभ्यास उत्तर दें',
    review: 'pending',
  },
  'device.voice.question': {
    en: 'Tell us what you like to do on a holiday.',
    hi: 'बताइए कि छुट्टी के दिन आपको क्या करना अच्छा लगता है।',
    review: 'pending',
  },
  'device.voice.done': {
    en: 'Your practice answer is recorded on this device only.',
    hi: 'आपका अभ्यास उत्तर केवल इसी डिवाइस पर रिकॉर्ड हुआ है।',
    review: 'pending',
  },
  'device.network': { en: 'Connection', hi: 'कनेक्शन', review: 'pending' },
  'device.network.slow': {
    en: 'Your connection is slow. The test works on it too. A place with a better signal helps.',
    hi: 'आपका कनेक्शन धीमा है। टेस्ट इस पर भी काम करता है। बेहतर सिग्नल वाली जगह से मदद मिलेगी।',
    review: 'pending',
  },
  'device.network.ok': {
    en: 'Your connection is good enough for the test.',
    hi: 'आपका कनेक्शन टेस्ट के लिए ठीक है।',
    review: 'pending',
  },
  'device.network.fast': {
    en: 'Your connection is fast.',
    hi: 'आपका कनेक्शन तेज़ है।',
    review: 'pending',
  },
  'device.network.unknown': {
    en: 'We could not measure your connection. You can continue.',
    hi: 'हम आपका कनेक्शन नहीं माप सके। आप आगे बढ़ सकते हैं।',
    review: 'pending',
  },
  'device.speed': { en: 'Device speed', hi: 'डिवाइस की गति', review: 'pending' },
  'device.speed.1': {
    en: 'This device is slower than most. The test works on it. Closing other apps helps.',
    hi: 'यह डिवाइस ज़्यादातर डिवाइसों से धीमा है। टेस्ट इस पर काम करता है। दूसरे ऐप बंद करने से मदद मिलेगी।',
    review: 'pending',
  },
  'device.speed.2': {
    en: 'This device is fast enough for the test.',
    hi: 'यह डिवाइस टेस्ट के लिए काफ़ी तेज़ है।',
    review: 'pending',
  },
  'device.speed.3': { en: 'This device is fast.', hi: 'यह डिवाइस तेज़ है।', review: 'pending' },
  'device.speed.unknown': {
    en: 'We could not measure this device. You can continue.',
    hi: 'हम इस डिवाइस की गति नहीं माप सके। आप आगे बढ़ सकते हैं।',
    review: 'pending',
  },
  'device.typing': { en: 'Typing', hi: 'टाइपिंग', review: 'pending' },
  'device.typing.label': {
    en: 'Type a word here, in the language you will write in',
    hi: 'यहाँ एक शब्द टाइप करें, उस भाषा में जिसमें आप लिखेंगे',
    review: 'pending',
  },
  'device.typing.about': {
    en: 'We note only how you type (keyboard, touch or a language tool), never what you type.',
    hi: 'हम केवल यह दर्ज करते हैं कि आप कैसे टाइप करते हैं (कीबोर्ड, टच या भाषा टूल), यह कभी नहीं कि आपने क्या टाइप किया।',
    review: 'pending',
  },
  'device.typing.works': { en: 'Typing works.', hi: 'टाइपिंग काम करती है।', review: 'pending' },
});

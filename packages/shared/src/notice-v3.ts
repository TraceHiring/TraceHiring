// Renderer `notice-v3` of the candidate notice (specs/m4-capture-integrity.md §6.1, AT-M4-33), exported as "@trace/shared/notice-v3": the
// notice of bundle b2, for M4's records and for M5's processing. Like v2 it is pure and deterministic, the server renders it, the app
// shows exactly this text, and the hash covers all of it. A changed line is a new renderer once a consent has been stored.
// It may say more than one test does, never less. No text names a place where data is stored or processed (A4-44).
// Hindi: draft, review by a native reader and by counsel pending (F-M3b-6, before real candidates).
import { canonicalNoticeText } from './canonical-notice.js';
import { fitsNotice } from './notice-field.js';
import { dropEmptyLines, type NoticeLanguage } from './notice-v2.js';
import type { SignalV2 } from './signal-catalog.js';

export const NOTICE_RENDERER_V3 = 'notice-v3';

/**
 * OPEN: F-M8-3. Where the answers of a running test are stored: one line in both languages, or null while nobody has measured it
 * (DC-M8-3). It stands under "Who sees it". It can be filled in until migration M4-a has run on staging; after that the line needs
 * a notice v4.
 */
export const STORAGE_PLACE_LINE: Readonly<Record<NoticeLanguage, string>> | null = null;

/**
 * How long security logs are kept (F-M8-17, CERT-In Directions of 28 April 2022, para iv: 180 days). A setting like the line above,
 * with the same limit: once a consent to v3 is stored, another number is another text and needs a notice v4.
 */
export const SECURITY_LOG_DAYS = 180;

/** What a session of the test may take, from the pinned package (PackageIntegrityV4.monitoring and the pinned rule table). */
export interface NoticePictures {
  regular: number;
  random: number;
  /** More only where a proven rule asks for them (M4-16): both 0 on m4-v1. */
  eventStills: number;
  eventClips: number;
}

export interface NoticeV3Input {
  language: NoticeLanguage;
  template: string;
  fiduciaryName: string;
  grievanceContact: string;
  /** The package's `captureSignals`: what a session of this test stores. */
  captured: readonly SignalV2[];
  /** Pasting is allowed in written answers and only noted (`paste_written` = `allowed_logged`). */
  pasteAllowed: boolean;
  /** The settings `calibration_warmup` and `coverage_minimum`. */
  warmup: boolean;
  strict: boolean;
  pictures: NoticePictures;
}

type Text = Readonly<Record<NoticeLanguage, string>>;
/** One line for each group of events a candidate would call one thing. */
const GROUPS: readonly Readonly<{ signals: readonly SignalV2[]; text: Text }>[] = [
  {
    signals: ['paste', 'drop'],
    text: {
      en: 'when you paste or drop text into the test, and how long the text is',
      hi: 'आप टेस्ट में कब टेक्स्ट पेस्ट करते या खींचकर डालते हैं, और वह टेक्स्ट कितना लंबा है',
    },
  },
  {
    signals: ['question_copy'],
    text: {
      en: 'when you copy the text of a question, and how long that text is',
      hi: 'आप कब किसी प्रश्न का टेक्स्ट कॉपी करते हैं, और वह टेक्स्ट कितना लंबा है',
    },
  },
  {
    signals: ['tab_hidden'],
    text: {
      en: 'when you leave the test tab, and for how long',
      hi: 'आप टेस्ट का टैब कब छोड़ते हैं, और कितनी देर के लिए',
    },
  },
  {
    signals: ['fullscreen_exit'],
    text: {
      en: 'when you leave full screen during the test',
      hi: 'टेस्ट के दौरान आप फ़ुल स्क्रीन से कब बाहर निकलते हैं',
    },
  },
  {
    signals: ['untrusted_input'],
    text: {
      en: 'when text is entered by a program and not by you',
      hi: 'जब टेक्स्ट आपने नहीं, किसी प्रोग्राम ने डाला हो',
    },
  },
  {
    signals: ['input_nokey'],
    text: {
      en: 'when text appears without a key being pressed, as it does with dictation',
      hi: 'जब कोई बटन दबाए बिना टेक्स्ट आता है, जैसे बोलकर लिखवाने में',
    },
  },
  {
    signals: ['screen.extended'],
    text: {
      en: 'whether a second screen is connected',
      hi: 'कोई दूसरी स्क्रीन जुड़ी है या नहीं',
    },
  },
  {
    signals: ['marker'],
    text: {
      en: 'whether your browser is being controlled by a program, or your camera is a virtual one: yes or no',
      hi: 'आपका ब्राउज़र किसी प्रोग्राम से चल रहा है या नहीं, और आपका कैमरा वर्चुअल है या नहीं: हाँ या ना',
    },
  },
  {
    signals: [
      ...([
        'camera.state',
        'camera.calibrated',
        'face.stat',
        'face.absent',
        'face.second',
      ] as const),
      'media.missed',
    ],
    text: {
      en: 'your camera stays on during the test. We note how well it works, for how long it sees no face or more than one face, and roughly how near a second face is. Your device finds the faces itself and recognises nobody',
      hi: 'टेस्ट के दौरान आपका कैमरा चालू रहता है। हम दर्ज करते हैं कि कैमरा कितना ठीक काम करता है, कितनी देर तक उसमें कोई चेहरा नहीं या एक से ज़्यादा चेहरे दिखते हैं, और दूसरा चेहरा लगभग कितना पास है। चेहरे आपका डिवाइस खुद ढूँढता है और किसी को पहचानता नहीं',
    },
  },
  {
    signals: ['speech.stat'],
    text: {
      en: 'your microphone stays on during the test. Apart from your voice answers we only count for how many seconds speech can be heard near you, and that sound stays on your device',
      hi: 'टेस्ट के दौरान आपका माइक्रोफ़ोन चालू रहता है। बोले गए उत्तरों के अलावा हम केवल यह गिनते हैं कि आपके पास कितने सेकंड तक बोलने की आवाज़ सुनाई देती है, और वह आवाज़ आपके डिवाइस पर ही रहती है',
    },
  },
];

const BLURRED: Text = {
  en: 'Everything except the area around the face is blurred on your device before they are sent',
  hi: 'भेजने से पहले चेहरे के आसपास के हिस्से को छोड़कर बाकी सब आपके डिवाइस पर ही धुंधला कर दिया जाता है',
};
/** The number of pictures is the pinned one, never a word like "some". */
const pictureLines = (p: NoticePictures, l: NoticeLanguage): string[] => {
  const lines: string[] = [];
  const total = p.regular + p.random;
  if (total > 0) {
    lines.push(
      l === 'en'
        ? `at most ${total} pictures from your camera during the test: ${p.regular} at regular times and ${p.random} at random times. ${BLURRED.en}`
        : `टेस्ट के दौरान आपके कैमरे से ज़्यादा से ज़्यादा ${total} तस्वीरें: ${p.regular} तय अंतराल पर और ${p.random} अचानक चुने गए समय पर। ${BLURRED.hi}`,
    );
  }
  if (p.eventStills > 0) {
    lines.push(
      l === 'en'
        ? `at most ${p.eventStills} more pictures, blurred in the same way, when something happens that a person may need to look at`
        : `ज़्यादा से ज़्यादा ${p.eventStills} और तस्वीरें, उसी तरह धुंधली की हुई, जब कुछ ऐसा हो जिसे किसी व्यक्ति को देखने की ज़रूरत हो सकती है`,
    );
  }
  if (p.eventClips > 0) {
    lines.push(
      l === 'en'
        ? `at most ${p.eventClips} series of 20 pictures over 10 seconds, blurred except for the faces and without sound, when something happens that a person may need to look at`
        : `ज़्यादा से ज़्यादा ${p.eventClips} बार 10 सेकंड में 20 तस्वीरें, चेहरों को छोड़कर धुंधली की हुई और बिना आवाज़ के, जब कुछ ऐसा हो जिसे किसी व्यक्ति को देखने की ज़रूरत हो सकती है`,
    );
  }
  return lines;
};

const WARMUP: Text = {
  en: 'how you type in a short warm-up before the test: when, where in the text, how much and in what way, never the words. It is not graded',
  hi: 'टेस्ट से पहले एक छोटे अभ्यास में आप कैसे टाइप करते हैं: कब, टेक्स्ट में कहाँ, कितना और किस तरह, शब्द कभी नहीं। इस पर अंक नहीं दिए जाते',
};
const PAUSES: Text = {
  en: 'when and for how long this test is paused because the camera is off or covered, or a second screen is connected',
  hi: 'यह टेस्ट कब और कितनी देर के लिए रुकता है, क्योंकि कैमरा बंद या ढका है या कोई दूसरी स्क्रीन जुड़ी है',
};
const NOTED: Text = {
  en: 'noted, but not used to check this test:',
  hi: 'दर्ज होता है, पर इस टेस्ट की जाँच में इसका उपयोग नहीं होता:',
};

const field = (value: string): string => {
  if (!fitsNotice(value)) throw new Error('notice field refused');
  return value;
};
const count = (n: number, min = 0, max = 99): number => {
  if (!Number.isInteger(n) || n < min || n > max) throw new Error('notice number refused');
  return n;
};

/** The whole notice as shown and hashed. The two settings are parameters for the tests alone; everybody else leaves them out. */
export function renderNoticeV3(
  input: NoticeV3Input,
  storagePlace = STORAGE_PLACE_LINE,
  securityLogDays: number = SECURITY_LOG_DAYS,
): string {
  const { language: l, captured, pictures } = input;
  for (const n of Object.values(pictures)) count(n);
  const on: string[] = [];
  const off: string[] = [];
  if (input.warmup) on.push(WARMUP[l]);
  for (const { signals, text } of GROUPS) {
    if (!signals.some((s) => captured.includes(s))) continue;
    if (signals.includes('paste') && input.pasteAllowed) off.push(`${NOTED[l]} ${text[l]}`);
    else on.push(text[l]);
  }
  on.push(...pictureLines(pictures, l));
  if (input.strict) on.push(PAUSES[l]);
  const list = (lines: readonly string[]) => lines.map((line) => `- ${line}`).join('\n');
  const { template, values } = dropEmptyLines(input.template, {
    fiduciaryName: field(input.fiduciaryName),
    grievanceContact: field(input.grievanceContact),
    recordedSignals: list(on),
    notedSignals: list(off),
    securityLogDays: String(count(securityLogDays, 1, 999)),
    storagePlace: storagePlace === null ? '' : `- ${storagePlace[l]}`,
  });
  return canonicalNoticeText(template, values);
}

// AT-M4-33: notice v3 names every captured kind, every kind of picture and recording, every derived comparison, and the pinned
// number of pictures (specs/m4-capture-integrity.md §6.1). Synthetic data only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { noticeSha256 } from './canonical-notice.js';
import { TicketKind, WarmupEdit } from './contracts-m4.js';
import { captureSignalsV4, PRESETS_V2 } from './contracts-m4-settings.js';
import { NOTICE_SECTIONS, splitNotice, type NoticeLanguage } from './notice-v2.js';
import {
  renderNoticeV3,
  SECURITY_LOG_DAYS,
  STORAGE_PLACE_LINE,
  type NoticeV3Input,
} from './notice-v3.js';
import { SESSION_FACT_KINDS } from './session-facts.js';
import {
  SIGNAL_KIND_NAMES_V2,
  SIGNAL_NAMES_V2,
  type SignalKindV2,
  type SignalV2,
} from './signal-catalog.js';

const DIR = '../../../docs/progress/m4-prep/wave0/notice/';
const template = (l: NoticeLanguage) =>
  readFileSync(new URL(`${DIR}candidate-notice-v3.${l}.txt`, import.meta.url), 'utf8');
const LANGUAGES = ['en', 'hi'] as const;
const ALL = { regular: 6, random: 2, eventStills: 6, eventClips: 3 };
const M4_V1 = { ...ALL, eventStills: 0, eventClips: 0 };
const NO_PICTURES = { regular: 0, random: 0, eventStills: 0, eventClips: 0 };
const input = (language: NoticeLanguage, over: Partial<NoticeV3Input> = {}): NoticeV3Input => ({
  ...{ language, template: template(language) },
  ...{ fiduciaryName: 'Example Hiring Pvt Ltd', grievanceContact: 'grievance@example.test' },
  ...{ captured: SIGNAL_NAMES_V2, pasteAllowed: false, warmup: true, strict: true, pictures: ALL },
  ...over,
});
const render = (l: NoticeLanguage, over: Partial<NoticeV3Input> = {}) =>
  renderNoticeV3(input(l, over));
const cardOf = (text: string, key: string) =>
  splitNotice(text).sections.find((s) => s.key === key)?.lines ?? [];

type Words = readonly [en: string, hi: string];
const TYPING: Words = ['when you type, pause and delete', 'कब टाइप करते, रुकते और मिटाते'];
const COPIES: Words = ['to find texts, files and browsers', 'एक जैसे टेक्स्ट, फ़ाइलें और ब्राउज़र'];
const CAMERA: Words = ['no face or more than one face', 'कोई चेहरा नहीं या एक से ज़्यादा चेहरे'];
/** What a page may send. */
const SIGNAL_WORDS: Readonly<Record<SignalV2, Words>> = {
  paste: ['when you paste or drop', 'टेक्स्ट पेस्ट करते या'],
  drop: ['when you paste or drop', 'टेक्स्ट पेस्ट करते या'],
  untrusted_input: ['entered by a program', 'किसी प्रोग्राम ने डाला'],
  tab_hidden: ['when you leave the test tab', 'टेस्ट का टैब कब छोड़ते'],
  fullscreen_exit: ['when you leave full screen', 'फ़ुल स्क्रीन से कब बाहर'],
  question_copy: ['copy the text of a question', 'प्रश्न का टेक्स्ट कॉपी'],
  input_nokey: ['without a key being pressed', 'कोई बटन दबाए बिना'],
  'face.absent': CAMERA,
  'face.second': ['how near a second face is', 'दूसरा चेहरा लगभग कितना पास है'],
  'face.stat': ['how well it works', 'कैमरा कितना ठीक काम करता है'],
  'camera.state': ['how well it works', 'कैमरा कितना ठीक काम करता है'],
  'camera.calibrated': ['how well it works', 'कैमरा कितना ठीक काम करता है'],
  'media.missed': ['how well it works', 'कैमरा कितना ठीक काम करता है'],
  'speech.stat': ['how many seconds speech can be heard', 'कितने सेकंड तक बोलने की आवाज़'],
  'screen.extended': ['whether a second screen is connected', 'कोई दूसरी स्क्रीन जुड़ी है या नहीं'],
  marker: ['controlled by a program, or your camera is a virtual one', 'कैमरा वर्चुअल है या नहीं'],
};
/** What the server and the deriver make of it. A new kind does not compile before somebody says where the notice names it. */
const KIND_WORDS: Readonly<Record<SignalKindV2, Words>> = {
  paste: SIGNAL_WORDS.paste,
  drop: SIGNAL_WORDS.drop,
  untrusted_input: SIGNAL_WORDS.untrusted_input,
  tab_hidden: SIGNAL_WORDS.tab_hidden,
  fullscreen_exit: SIGNAL_WORDS.fullscreen_exit,
  question_copy: SIGNAL_WORDS.question_copy,
  input_nokey: SIGNAL_WORDS.input_nokey,
  face_absent_raw: CAMERA,
  second_face_raw: CAMERA,
  speech: SIGNAL_WORDS['speech.stat'],
  screen_extended: SIGNAL_WORDS['screen.extended'],
  marker: SIGNAL_WORDS.marker,
  connectivity_gap: ['breaks in your connection', 'कनेक्शन में आई रुकावटें'],
  nonce_unknown: ['each time you open the test', 'हर बार जब टेस्ट खोलते हैं'],
  clock_inconsistent: ['every change with its time', 'हर बदलाव उसके समय के साथ'],
  strict_pause: ['for how long this test is paused', 'यह टेस्ट कब और कितनी देर के लिए रुकता'],
  media_missed: SIGNAL_WORDS['media.missed'],
  probe_not_possible: ['if you are asked one', 'अगर आपसे पूछा जाए'],
  assisted_input: ['suggested by a keyboard or dictated', 'कीबोर्ड ने सुझाया या बोलकर'],
  replay_mismatch: ['your answers, as you type', 'आपके उत्तर, जैसे-जैसे'],
  focus_exits: SIGNAL_WORDS.tab_hidden,
  burst_after_return: TYPING,
  retyping: ['compared with how you typed at the start', 'शुरू में कैसे टाइप किया'],
  provenance_unusable: ['in a short warm-up before the test', 'एक छोटे अभ्यास में'],
  face_absent: CAMERA,
  second_face: CAMERA,
  second_speaker: ['how many people speak in a recording', 'रिकॉर्डिंग में कितने लोग बोलते'],
  help_windows: ['for how long you open the help panel', 'सहायता पैनल कब और कितनी देर'],
  first_input: TYPING,
  first_speech: ['how soon you began to speak', 'कितनी जल्दी बोलना शुरू किया'],
  similarity: ['your written answers, the records', 'आपके लिखे हुए उत्तरों, आपके टाइप'],
  copied_stream: ['the records of your typing', 'टाइप करने के रिकॉर्ड'],
  stream_was_copied: COPIES,
  // The same picture file, or the same browser together with a similar answer (M4-25): both are named.
  duplicate_material: [
    'the records of your typing, the files of your pictures and the number of your browser',
    'आपकी तस्वीरों की फ़ाइलों और आपके ब्राउज़र की संख्या',
  ],
  grader_instruction: ['addressed to the grading program', 'अंक देने वाले प्रोग्राम के लिए'],
  probe_result: ['compared with the answer it is about', 'उस उत्तर से की जाती है'],
};
/** Every picture and recording that leaves the device. */
const MEDIA_WORDS: Readonly<Record<TicketKind | 'start_photo' | 'voice' | 'follow_up', Words>> = {
  start_photo: ['one photo at the start', 'शुरू में एक फ़ोटो'],
  snapshot_still: ['6 at regular times', '6 तय अंतराल पर'],
  server_still: ['2 at random times', '2 अचानक चुने गए समय पर'],
  flag_still: ['at most 6 more pictures', 'ज़्यादा से ज़्यादा 6 और तस्वीरें'],
  flag_clip: ['at most 3 series of 20 pictures', 'ज़्यादा से ज़्यादा 3 बार'],
  voice: ['your spoken answers, in voice questions only', 'आपके बोले गए उत्तर, केवल'],
  follow_up: ['a short follow-up question', 'उनके बाद पूछे गए छोटे प्रश्न'],
};
const at = (l: NoticeLanguage) => (l === 'en' ? 0 : 1);

describe('notice v3 names what is recorded (AT-M4-33)', () => {
  it.each(LANGUAGES)('%s: every signal, kind, picture, recording and comparison', (l) => {
    const text = render(l);
    const lists = { ...SIGNAL_WORDS, ...KIND_WORDS, ...MEDIA_WORDS };
    expect(Object.keys(SIGNAL_WORDS).sort()).toEqual([...SIGNAL_NAMES_V2].sort());
    expect(Object.keys(KIND_WORDS).sort()).toEqual([...SIGNAL_KIND_NAMES_V2].sort());
    for (const [name, words] of Object.entries(lists)) expect(text, name).toContain(words[at(l)]);
    expect(TicketKind.options.every((k) => k in MEDIA_WORDS)).toBe(true);
    // The three facts of the grading side are kinds under other names (session-facts.ts).
    expect([...SESSION_FACT_KINDS].sort()).toEqual([
      ...['grader_instruction', 'probe_consistency', 'second_speaker'],
    ]);
  });

  // The card "We record" alone: the paragraph for assistive tools names some of the same things for everybody.
  const recorded = (l: NoticeLanguage, over: Partial<NoticeV3Input>) =>
    cardOf(render(l, over), 'record').join('\n');
  it.each(LANGUAGES)('%s: a signal that the test does not store has no line', (l) => {
    for (const signal of SIGNAL_NAMES_V2) {
      const words = SIGNAL_WORDS[signal][at(l)] ?? '';
      const group = SIGNAL_NAMES_V2.filter((s) => {
        const alone = recorded(l, { captured: [s] });
        return alone.includes(words);
      });
      expect(group, signal).toContain(signal);
      const without = SIGNAL_NAMES_V2.filter((s) => !group.includes(s));
      expect(recorded(l, { captured: without }), signal).not.toContain(words);
      expect(recorded(l, { captured: [...without, signal] }), signal).toContain(words);
    }
  });

  it('a test without a warm-up or without pauses has no line about them', () => {
    for (const l of LANGUAGES) {
      const words = { warmup: KIND_WORDS.provenance_unusable, strict: KIND_WORDS.strict_pause };
      for (const [key, w] of Object.entries(words)) {
        expect(render(l), key).toContain(w[at(l)]);
        expect(render(l, { [key]: false }), key).not.toContain(w[at(l)]);
      }
    }
  });

  it('says that the camera or the microphone stays on, and only where it does (W0-SEC-9)', () => {
    const on = { camera: 'your camera stays on during', mic: 'your microphone stays on during' };
    expect(render('en')).toContain(on.camera);
    expect(render('en')).toContain(on.mic);
    const quiet = render('en', { captured: SIGNAL_NAMES_V2.slice(0, 5) });
    expect(quiet).not.toContain(on.camera);
    expect(quiet).not.toContain(on.mic);
    expect(render('hi')).toContain('टेस्ट के दौरान आपका कैमरा चालू रहता है');
    expect(render('hi')).toContain('टेस्ट के दौरान आपका माइक्रोफ़ोन चालू रहता है');
  });

  it('says what the number of the browser is for, and that a form of it is kept (W0-SEC-2)', () => {
    expect(render('en')).toContain(
      'to see whether two tests of the drive were taken in the same browser',
    );
    expect(render('en')).toContain('A coded form of it is kept with the records of your test');
    expect(render('hi')).toContain('अभियान के दो टेस्ट एक ही ब्राउज़र में दिए गए या नहीं');
  });

  // M4-30 stops signals, not the answers with their times and input classes, nor pastes, nor the comparisons.
  it('tells somebody with assistive tools what stops and what goes on (W0-SEC-3, W0-SPEC-2)', () => {
    const line = render('en')
      .split('\n')
      .find((x) => x.startsWith('If you use assistive tools'));
    for (const stops of ['leave the test tab or full screen', 'second screen', 'without a key']) {
      expect(line).toContain(stops);
    }
    expect(line).toContain('What goes on as for everybody: your answers with every change');
    expect(line).toContain('You may be asked the one last question instead.');
    expect(render('en')).not.toContain('matching records are not made');
  });

  it('the warm-up line says all that a warm-up edit holds (W0-SPEC-1)', () => {
    expect(Object.keys(WarmupEdit.shape)).toEqual(['t', 'p', 'd', 'n', 'c']);
    expect(render('en')).toContain(
      'when, where in the text, how much and in what way, never the words',
    );
  });

  it('the number of pictures is the pinned one; none, no line', () => {
    expect(render('en', { pictures: M4_V1 })).toContain('at most 8 pictures from your camera');
    expect(render('en', { pictures: M4_V1 })).not.toMatch(/more pictures|series of/);
    expect(render('en', { pictures: { ...M4_V1, regular: 3 } })).toContain('at most 5 pictures');
    expect(render('en', { pictures: NO_PICTURES })).not.toContain('pictures from your camera');
    for (const bad of [-1, 1.5, 100, Number.NaN]) {
      const pictures = { ...M4_V1, regular: bad };
      expect(() => render('en', { pictures })).toThrow('notice number refused');
    }
  });

  it.each(Object.entries(PRESETS_V2))('preset %s: the lines of what it records', (_n, settings) => {
    const captured = captureSignalsV4(settings);
    const text = render('en', {
      ...{ captured, warmup: settings.calibration_warmup === 'on' },
      strict: settings.coverage_minimum === 'on',
      pasteAllowed: settings.paste_written === 'allowed_logged',
      pictures: settings.camera_face_presence === 'on' ? M4_V1 : NO_PICTURES,
    });
    const record = cardOf(text, 'record').join('\n');
    for (const signal of SIGNAL_NAMES_V2) {
      expect(record.includes(SIGNAL_WORDS[signal][0]), signal).toBe(captured.includes(signal));
    }
    const noted = text.split('\n').filter((x) => x.startsWith('- noted, but not used'));
    expect(noted).toHaveLength(settings.paste_written === 'allowed_logged' ? 1 : 0);
    expect(text).not.toMatch(/\{\{|\}\}|\n\n\n/);
  });

  // A change here means notice v4 once a consent has been stored, never a new vector.
  it.each([
    ['en', 'aced5609495d25374d0c6cd5bf298d9ebcd88feea0dd814ada860229962be6c6'],
    ['hi', 'cfbf49f25cb858cf6d4429cafa0fd7563f0fd49495ebb97958fb3c8806380dc4'],
  ] as const)('%s: vector: the hash of the notice with everything on', async (l, hash) => {
    expect(await noticeSha256(render(l))).toBe(hash);
  });
});

describe('who sees it', () => {
  // A4-40 with the pictures (R3): without this line nobody of the hiring team may ever play a voice answer. It is true for everybody
  // who can open one: assigned staff and reviewers, hiring managers (pictures of advanced people, M6 4.8), and graders from outside
  // whom the employer has assigned (F-M8-7). Trace staff can open neither (M6-35, M6 4.16), so the line does not name them.
  const LISTEN = {
    en: 'People of the hiring team who are assigned to your test can look at your photo and pictures and listen to your voice answers. Among them can be hiring managers, and experts who grade answers for Example Hiring Pvt Ltd.',
    hi: 'भर्ती टीम के जो लोग आपके टेस्ट के लिए नियुक्त हैं, वे आपकी फ़ोटो और तस्वीरें देख सकते हैं और आपके बोले गए उत्तर सुन सकते हैं। इनमें भर्ती का फ़ैसला करने वाले मैनेजर और Example Hiring Pvt Ltd के लिए उत्तरों पर अंक देने वाले विशेषज्ञ भी हो सकते हैं।',
  };
  const DECIDES = {
    en: 'decides why your data is used',
    hi: 'यह Example Hiring Pvt Ltd तय करता है',
  };
  it.each(LANGUAGES)(
    '%s: assigned people can look at pictures and listen to voice answers',
    (l) => {
      const lines = cardOf(render(l), 'access');
      expect(lines[0]).toContain(DECIDES[l]);
      expect(lines[1]).toBe(`- ${LISTEN[l]}`);
    },
  );
  it.each(LANGUAGES)('%s: nowhere does it say that nobody can listen', (l) => {
    expect(render(l)).not.toMatch(
      /nobody (?:can )?(?:listen|hear)|no one (?:can )?(?:listen|hear)/i,
    );
    expect(render(l)).not.toMatch(/कोई (?:भी )?नहीं सुन/);
  });
  // Founder, 2026-12-24, noon: if Claude is not ready in time, people grade the written answers too. The words are true either way,
  // and so are those about speech to text: the beta has no provider for it (F-M8-7).
  it('Claude or a person grades what is written, people what is spoken', () => {
    const en = cardOf(render('en'), 'access').join('\n');
    expect(en).toContain(
      '- Your written answers are graded by the computer program Claude or by a person. Your spoken answers are graded by people, who listen to them.',
    );
    expect(en).toContain('A service provider may turn your spoken answers into text.');
    expect(en).toMatch(/speaking level may be estimated/);
    const hi = cardOf(render('hi'), 'access').join('\n');
    expect(hi).toContain('कंप्यूटर प्रोग्राम Claude या कोई व्यक्ति देता है');
    expect(hi).toContain('आपके बोले गए उत्तरों पर अंक लोग देते हैं, जो उन्हें सुनते हैं');
    expect(hi).toContain('टेक्स्ट में बदल सकता है');
    // Nowhere else is Claude named alone.
    for (const l of LANGUAGES) expect(render(l).split('Claude')).toHaveLength(2);
  });
  it('who takes the test without a camera is checked at the next interview (F-M8-16)', () => {
    expect(cardOf(render('en'), 'full')).toContain(
      'If you take the test without a camera: the employer checks who you are at the next interview instead.',
    );
    expect(cardOf(render('hi'), 'full')).toContain(
      'अगर आप बिना कैमरे के टेस्ट देते हैं: इसके बदले नियोक्ता अगले इंटरव्यू में आपकी पहचान जाँचता है।',
    );
  });
  // R4: a promise to the candidate is not made weaker because a mark is convenient for staff.
  it('the report never says that an accommodation was used, or which one (R4)', () => {
    expect(cardOf(render('en'), 'record')).toContain(
      '- a request for an accommodation or extra time: the employer sees how much extra time was asked for. Your report never says that you use an accommodation, or which one',
    );
    expect(render('en')).not.toMatch(/sees that an accommodation/);
    expect(cardOf(render('hi'), 'record').join('\n')).toContain(
      'आपकी रिपोर्ट में यह कभी नहीं लिखा होता कि आप कोई विशेष सुविधा लेते हैं, या कौन-सी',
    );
    expect(render('hi')).not.toContain('कोई सुविधा दी गई');
  });
});

// F-M8-17, 2026-12-24. The period is a setting; nothing may promise that a deletion reaches the logs.
describe('security logs', () => {
  const line = (l: NoticeLanguage, days = SECURITY_LOG_DAYS) =>
    cardOf(renderNoticeV3(input(l), STORAGE_PLACE_LINE, days), 'access').filter((x) =>
      x.includes(l === 'en' ? 'security logs' : 'सुरक्षा लॉग'),
    );
  it('says what is in them, for how long and why, and that a deletion does not shorten it', () => {
    expect(SECURITY_LOG_DAYS).toBe(180);
    expect(line('en')).toEqual([
      '- We keep security logs for 180 days, because Indian cyber-security rules ask for it: random ids, times, status codes and, where it is recorded, the IP address. They contain no name, email address or answer. A withdrawal or a request to delete your data does not shorten this.',
    ]);
    expect(line('hi')).toEqual([
      '- हम सुरक्षा लॉग 180 दिन तक रखते हैं, क्योंकि भारतीय साइबर सुरक्षा नियम इसकी माँग करते हैं: रैंडम पहचान संख्याएँ, समय, स्थिति कोड और, जहाँ वह दर्ज होता है, IP पता। इनमें आपका नाम, ईमेल पता या कोई उत्तर नहीं होता। सहमति वापस लेने या अपना डेटा हटाने का अनुरोध करने से यह समय कम नहीं होता।',
    ]);
  });
  it.each(LANGUAGES)('%s: the number of days is a value that can be set', (l) => {
    expect(line(l, 365)).toEqual([line(l)[0]?.replace('180', '365')]);
    for (const bad of [0, -1, 1.5, 1000, Number.NaN]) {
      expect(() => line(l, bad)).toThrow('notice number refused');
    }
  });
  it.each(LANGUAGES)('%s: an IP address is named there and nowhere else', (l) => {
    const others = render(l).replace(line(l)[0] ?? 'missing', '');
    expect(others).not.toMatch(/\bIP\b|address (?:of|from) (?:your|the) (?:device|connection)/);
  });
  it.each(LANGUAGES)('%s: no line says that everything is deleted', (l) => {
    expect(render(l)).not.toMatch(
      /(?:all|every|everything|all of) (?:your )?(?:data|records?) (?:is|are) deleted/i,
    );
    expect(render(l)).not.toMatch(/(?:सारा|पूरा|सभी) डेटा हटा/);
  });
});

describe('where answers are stored (A4-44, F-M8-3)', () => {
  /**
   * Places by name, and words for one. Not a place of data: the Data Protection Board of India, to whom one can complain, and the
   * Indian rules that ask for the security logs.
   */
  const PLACE =
    /\bindia\b|mumbai|hyderabad|singapore|europe|germany|united states|\busa?\b|region|data cent|abroad|outside|भारत(?!ीय (?:डेटा संरक्षण|साइबर सुरक्षा नियम))|मुंबई|हैदराबाद|सिंगापुर|यूरोप|अमेरिका|विदेश|सर्वर/i;
  const withoutBoard = (text: string) => text.replaceAll('Data Protection Board of India', '');

  it.each(LANGUAGES)('%s: while the line is open, no text names a place', (l) => {
    expect(STORAGE_PLACE_LINE).toBeNull();
    expect(PLACE.exec(withoutBoard(render(l)))).toBeNull();
    // Nor a mark that something is missing here.
    expect(render(l)).not.toMatch(/storagePlace|OPEN|TODO/);
  });
  it('the check finds a place when there is one', () => {
    for (const s of [
      'stored in India',
      'a region in Europe',
      'भारत में रखे जाते हैं',
      'सिंगापुर में',
    ]) {
      expect(PLACE.test(withoutBoard(s)), s).toBe(true);
    }
  });
  it.each(LANGUAGES)('%s: a filled line stands under "Who sees it" and nowhere else', (l) => {
    const place = { en: 'Sample line about a place.', hi: 'जगह के बारे में नमूना पंक्ति।' };
    const text = renderNoticeV3(input(l), place);
    expect(cardOf(text, 'access')).toContain(`- ${place[l]}`);
    expect(text.split(place[l])).toHaveLength(2);
    expect(text.replace(`- ${place[l]}\n`, '')).toBe(render(l));
    // The text that the database will hold has the place for it, in both languages.
    expect(template(l).split('\n')).toContain('{{storagePlace}}');
  });
});

describe('the texts of v3', () => {
  it.each(LANGUAGES)('%s: every line is shown, in the five cards the app knows', (l) => {
    const text = render(l);
    const parts = splitNotice(text);
    expect(parts.sections.map((s) => s.key)).toEqual([...NOTICE_SECTIONS]);
    const shown = [
      ...[parts.title, parts.intro],
      ...parts.sections.flatMap((s) => [`[[${s.key}]] ${s.title}`, ...s.lines]),
    ];
    expect(shown).toEqual(text.split('\n').filter((line) => line !== ''));
    expect(text.length).toBeLessThan(20_000);
    expect(template(l)).toBe(template(l).normalize('NFC').trim());
  });
  it('both languages have the same shape', () => {
    const shape = (l: NoticeLanguage) =>
      render(l)
        .split('\n')
        .map((x) => /^(\[\[[a-z]+\]\]|- |$)/.exec(x)?.[0] ?? 'text')
        .join('|');
    expect(shape('hi')).toBe(shape('en'));
  });
  it('promises nothing that is not so, and accuses nobody', () => {
    const en = render('en');
    // v2 said that no other picture is sent; v3 sends the ones it names.
    expect(en).not.toContain('any other picture');
    expect(en).toContain('send any picture or sound that is not named above');
    expect(en).toContain('Files are compared, never faces.');
    expect(en).toContain('It is typed and optional');
    for (const l of LANGUAGES) {
      expect(render(l)).not.toMatch(/cheat|suspic|fraud|dishonest|violation|gaze/i);
      expect(render(l)).not.toMatch(/धोखा|संदेह|बेईमान|उल्लंघन/);
    }
  });
  it('refuses a field that could forge a line, as v2 does', () => {
    for (const bad of ['', 'A\nB', '[[never]] x', '{{x}}']) {
      expect(() => render('en', { fiduciaryName: bad })).toThrow('field refused');
      expect(() => render('en', { grievanceContact: bad })).toThrow('field refused');
    }
  });
});

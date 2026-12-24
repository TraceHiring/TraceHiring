// 60 synthetic answers with the points a person would give, for the calibration harness (specs/m5-scoring.md AT-M5-05). Written for
// this purpose: no real candidate, name, address or number. They prove the arithmetic of the metrics, not that a model grades well: the
// real set is the founder's 300 answers and never lies in this repository (§10).
import type { RubricV2 } from '@trace/shared/contracts/m5';

export interface CalibrationQuestion {
  id: string;
  language: 'en' | 'hi' | 'hinglish';
  question: string;
  rubric: RubricV2;
  /** The answer and the points a person gave, one number for each criterion of the rubric. */
  answers: readonly { text: string; human: readonly [number, number] }[];
}

const solves = (label: string, weak: string, strong: string): RubricV2[number] => ({
  id: 'solves',
  label,
  levels: [
    { points: 0, text: 'Does not answer the request, or is empty talk.' },
    { points: 5, text: weak },
    { points: 10, text: strong },
  ],
  examples: [],
});
const TONE: RubricV2[number] = {
  id: 'tone',
  label: 'Polite and clear for the customer',
  levels: [
    { points: 0, text: 'Rude, or cannot be understood.' },
    { points: 3, text: 'Understandable, but short or cold.' },
    { points: 5, text: 'Polite, clear and friendly.' },
  ],
  examples: [],
  keywords: ['sorry', 'please', 'thank you', 'क्षमा', 'धन्यवाद', 'kripya'],
};

export const CALIBRATION_QUESTIONS: readonly CalibrationQuestion[] = [
  {
    id: 'late-parcel',
    language: 'en',
    question: 'A customer writes that a parcel is three days late. Write your reply.',
    rubric: [
      solves(
        'Says what happens next and when',
        'Names a next step or a time.',
        'Names a next step and a time.',
      ),
      TONE,
    ],
    answers: [
      {
        text: 'I am sorry that your parcel is late. I have asked the courier where it is and will write to you by 6 pm today. If it is lost, we send a new one tomorrow.',
        human: [10, 5],
      },
      {
        text: 'Sorry for the delay. I will check with the delivery team now and call you back within two hours.',
        human: [10, 5],
      },
      {
        text: 'Thank you for telling us. We will look into it and get back to you.',
        human: [5, 5],
      },
      {
        text: 'We will check with the courier and send you an update tomorrow morning.',
        human: [10, 3],
      },
      { text: 'Your parcel is late because of rain. It will come.', human: [0, 3] },
      { text: 'Please wait. Parcels are sometimes late.', human: [0, 3] },
      {
        text: 'I understand this is annoying. The parcel should reach you by Friday.',
        human: [5, 5],
      },
      { text: 'Not our fault. Ask the courier.', human: [0, 0] },
      { text: 'Checking. Will update.', human: [5, 3] },
      { text: 'ok', human: [0, 0] },
    ],
  },
  {
    id: 'broken-kettle',
    language: 'en',
    question: 'A customer received a broken kettle and wants the money back. Write your reply.',
    rubric: [
      solves(
        'Explains how the refund works',
        'Agrees to a refund without saying how.',
        'Says what the customer has to do and when the money comes.',
      ),
      TONE,
    ],
    answers: [
      {
        text: 'I am sorry the kettle arrived broken. Please send a photo of it in reply to this mail. I will start the refund today, and the money reaches your account in five working days. You can keep or throw away the kettle.',
        human: [10, 5],
      },
      {
        text: 'Sorry about that! Put the kettle back in its box, our driver collects it on Monday. The refund follows two days later.',
        human: [10, 5],
      },
      { text: 'I am sorry. You will get your money back.', human: [5, 5] },
      { text: 'Send photo. Refund in 5 days.', human: [10, 3] },
      { text: 'We can give a refund.', human: [5, 3] },
      { text: 'Did you drop it? We do not pay for that.', human: [0, 0] },
      { text: 'Please contact the maker of the kettle, thank you.', human: [0, 5] },
      {
        text: 'A refund is possible if you return the item in time, please see our terms.',
        human: [5, 3],
      },
      { text: 'Kettles are used to heat water and come in many sizes.', human: [0, 3] },
      { text: 'refund no', human: [0, 0] },
    ],
  },
  {
    id: 'wrong-bill',
    language: 'en',
    question:
      'A caller is angry because the phone bill is twice as high as usual. What do you say?',
    rubric: [
      solves(
        'Finds the reason with the caller',
        'Promises to check the bill.',
        'Checks the bill with the caller and says what happens if it is wrong.',
      ),
      TONE,
    ],
    answers: [
      {
        text: 'I understand why you are upset, and I am sorry. Let us look at the bill together: do you see a line for calls abroad? If we find a mistake, I take it off today and you get a corrected bill by mail.',
        human: [10, 5],
      },
      {
        text: 'Thank you for calling. I have your bill open now. There is a charge for a film pack. If you did not order it, I remove it and you pay the usual amount.',
        human: [10, 5],
      },
      { text: 'I am sorry. I will check your bill and call you back.', human: [5, 5] },
      { text: 'I check the bill. If it is wrong we correct it.', human: [10, 3] },
      { text: 'Your use was high this month.', human: [0, 3] },
      { text: 'Please calm down, sir. Bills are made by the system.', human: [0, 0] },
      { text: 'Let me have a look at it, one moment please.', human: [5, 5] },
      { text: 'You can see all charges in the app.', human: [0, 3] },
      { text: 'We will check it.', human: [5, 3] },
      { text: 'Pay first, then we talk.', human: [0, 0] },
    ],
  },
  {
    id: 'reset-steps',
    language: 'en',
    question: 'Explain to a customer how to get a new password for the shop.',
    rubric: [
      solves(
        'The steps are complete and in order',
        'Some steps are there, one important step is missing.',
        'All steps are there, in order, with what to do when no mail comes.',
      ),
      TONE,
    ],
    answers: [
      {
        text: 'First open the shop and click "Sign in". Then choose "Forgot password" and type your e-mail address. You get a mail with a link; open it and choose a new password. If no mail comes in ten minutes, please look in the spam folder or write to us again.',
        human: [10, 5],
      },
      {
        text: 'Please click "Forgot password" on the sign-in page, enter your address and follow the link in the mail. No mail? Check spam, then tell us and we help.',
        human: [10, 5],
      },
      { text: 'Click "Forgot password" and follow the link, please.', human: [5, 5] },
      {
        text: '1. Forgot password 2. enter mail 3. open link 4. new password. If nothing comes: spam folder.',
        human: [10, 3],
      },
      { text: 'There is a link on the page for this.', human: [5, 3] },
      { text: 'I can not see your password, sorry.', human: [0, 5] },
      { text: 'Use a password that is long and that you do not use anywhere else.', human: [0, 3] },
      { text: 'Open the mail and set the password.', human: [5, 3] },
      { text: 'Try to remember it.', human: [0, 0] },
      { text: 'Make a new account with another address.', human: [0, 3] },
    ],
  },
  {
    id: 'new-address',
    language: 'hi',
    question: 'ग्राहक अपने ऑर्डर का पता बदलना चाहता है। अपना जवाब लिखिए।',
    rubric: [
      solves(
        'बताता है कि पता कैसे बदलेगा',
        'पता बदलने की बात मानता है, पर तरीका नहीं बताता।',
        'बताता है कि ग्राहक को क्या करना है और कब तक बदलाव हो जाएगा।',
      ),
      TONE,
    ],
    answers: [
      {
        text: 'नमस्ते, आपका संदेश मिला, धन्यवाद। कृपया नया पता पिन कोड के साथ लिख दीजिए। मैं उसे आज शाम तक बदल दूँगा और आपको संदेश भेज दूँगा।',
        human: [10, 5],
      },
      {
        text: 'जी ज़रूर। ऐप में "मेरे ऑर्डर" खोलिए, "पता बदलें" चुनिए और नया पता लिखिए। बदलाव एक घंटे में दिख जाएगा। धन्यवाद।',
        human: [10, 5],
      },
      { text: 'जी, आपका पता बदल दिया जाएगा। धन्यवाद।', human: [5, 5] },
      { text: 'नया पता भेजिए, कल तक बदल जाएगा।', human: [10, 3] },
      { text: 'पता बदल सकते हैं।', human: [5, 3] },
      { text: 'अब कुछ नहीं हो सकता।', human: [0, 0] },
      { text: 'क्षमा कीजिए, मैं इसमें मदद नहीं कर सकता।', human: [0, 5] },
      { text: 'आपका ऑर्डर रास्ते में है।', human: [0, 3] },
      { text: 'हम देखेंगे, कृपया थोड़ा इंतज़ार कीजिए।', human: [5, 5] },
      { text: 'पहले सही पता क्यों नहीं लिखा?', human: [0, 0] },
    ],
  },
  {
    id: 'no-internet',
    language: 'hinglish',
    question: 'A customer says: "Subah se internet nahi chal raha." Write your reply.',
    rubric: [
      solves(
        'Helps to get the connection back',
        'Gives one hint or a promise.',
        'Gives a first step to try and says what follows if it does not help.',
      ),
      TONE,
    ],
    answers: [
      {
        text: 'Sorry, aapko pareshani hui. Please router ko 30 second ke liye band karke phir on kijiye. Agar phir bhi nahi chala to main aaj 5 baje se pehle technician bhej dunga.',
        human: [10, 5],
      },
      {
        text: 'Namaste, main check kar raha hoon. Aapke area mein kaam chal raha hai, 2 baje tak theek ho jayega. Nahi hua to please isi number par message kijiye, hum technician bhejenge.',
        human: [10, 5],
      },
      { text: 'Sorry sir, hum check karke aapko batate hain.', human: [5, 5] },
      { text: 'Router restart karo. Nahi chale to call karo.', human: [10, 3] },
      { text: 'Restart kar lo.', human: [5, 0] },
      { text: 'Humare yahan to chal raha hai.', human: [0, 0] },
      { text: 'Internet bahut zaroori hai aaj kal, main samajh sakta hoon.', human: [0, 5] },
      { text: 'Bill bhara hai kya?', human: [0, 3] },
      { text: 'Technician aayega.', human: [5, 3] },
      { text: 'Kal dekhte hain.', human: [0, 0] },
    ],
  },
];

/**
 * What three ways of grading are supposed to have given, as an error in points of 100 against the person: one pass, the median of three,
 * the escalation model alone (§5.2). By place in the flat list of the 60 answers; every place that is not named is exact.
 * Within 10 points: 51 of 60 (850 per thousand, just enough), 57 of 60 (950), 50 of 60 (833, not enough). 10 is still within, 11 is not.
 */
export const PLANTED_ERRORS: Readonly<
  Record<'onePass' | 'threePass' | 'escalationOnly', Readonly<Record<number, number>>>
> = {
  onePass: {
    0: -10,
    1: -11,
    5: 11,
    12: 20,
    17: -9,
    21: -12,
    26: 10,
    30: -15,
    34: 11,
    41: -30,
    44: 12,
    53: -20,
    58: 10,
  },
  threePass: { 0: -10, 1: -10, 12: 11, 26: 4, 41: -20, 53: -11 },
  escalationOnly: {
    2: -12,
    7: 14,
    11: -30,
    19: 11,
    25: 11,
    33: 13,
    38: 16,
    42: -10,
    47: 12,
    50: -20,
    59: 18,
  },
};

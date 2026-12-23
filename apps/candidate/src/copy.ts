// The English strings of the screens that have not moved to the two-language catalog yet (i18n/, M3b B-5): a stream moves its
// screens' strings to its own area file, and this file goes when the last one has. The E2E spec
// (stream R5) clicks the labels below, so a change here is a change to that spec. Plain language, neutral wording:
// nothing here calls a candidate suspicious, and no step shows a score or a band (rules 1, 5).
/** RT-1: shown while events wait for the edge (also the outbox's own constant). */
export const OFFLINE_MESSAGE = 'Offline: your answers are kept on this device';

const minutes = (n: number) => `${n} minute${n === 1 ? '' : 's'}`;
const seconds = (n: number) => `${n} second${n === 1 ? '' : 's'}`;

export const COPY = {
  loading: 'Loading…',

  resolving: {
    title: 'Opening your test',
    body: 'One moment while we check your link.',
    /** M3a W2-8: answers kept on this device by an earlier page are sent before the test goes on. */
    restoring: 'Saving the answers kept on this device. Keep this page open.',
  },

  /** M3a W2-16: on the last screen of this page (the receipt, or on hold), about edits the edge refused or never confirmed. */
  unsaved: 'Some of your latest changes may not have been saved.',

  unavailable: {
    title: 'This link cannot be used',
    noLink:
      'Open the test link from your invitation email. The link must include everything after the # sign.',
    invalid:
      'We could not find a test for this link. Check that you opened the full link from your invitation.',
    expired: 'This link has expired. Contact the person who invited you for a new one.',
    revoked:
      'This invitation has been withdrawn. Contact the person who invited you if you think this is a mistake.',
    submitted: 'This test has already been submitted. Thank you.',
    closed: 'The time for this test has ended.',
    config: 'The test service is not available right now. Please try again later.',
  },

  otp: {
    title: 'Confirm it is you',
    intro: (title: string | undefined, durationMinutes: number | undefined) =>
      [
        title === undefined
          ? 'You have been invited to a test.'
          : `You have been invited to “${title}”.`,
        durationMinutes === undefined ? '' : `It takes ${minutes(durationMinutes)}.`,
      ]
        .filter((s) => s !== '')
        .join(' '),
    explain:
      'We will email a 6-digit code to the address your invitation was sent to. Nothing starts until you enter it.',
    send: 'Email me a code',
    resend: 'Send a new code',
    sent: (expiresInSeconds: number) =>
      `We sent a 6-digit code to your email. It works for ${minutes(Math.max(1, Math.round(expiresInSeconds / 60)))}.`,
    label: '6-digit code',
    hint: 'Numbers only.',
    verify: 'Continue',
    needSixDigits: 'Enter the 6 digits from the email.',
    wrong: 'That code is not right. Check it and try again.',
    locked: (retryAfterSeconds: number | undefined) =>
      retryAfterSeconds === undefined
        ? 'Too many wrong codes. Please wait and try again later.'
        : `Too many wrong codes. Try again in about ${minutes(Math.max(1, Math.ceil(retryAfterSeconds / 60)))}.`,
    tooSoon: (retryAfterSeconds: number | undefined) =>
      `Please wait ${seconds(retryAfterSeconds ?? 30)} before asking for a new code.`,
    expired: 'That code has expired. Ask for a new code.',
  },

  age: {
    title: 'Your age',
    question: 'This test is for people aged 18 or older. Are you 18 or older?',
    adult: 'I am 18 or older',
    minor: 'I am under 18',
  },

  blocked: {
    title: 'You cannot take this test',
    body: 'This test is only for people aged 18 or older, so there is nothing more to do here. If you think this is a mistake, contact the person who invited you.',
  },

  consent: {
    title: 'What we record and why',
    intro: 'Please read this notice before you continue.',
    agreeLabel: 'I have read this notice and I agree',
    agree: 'Agree and continue',
    mustAgree: 'Tick the box to agree before you continue.',
  },

  photo: {
    title: 'Start photo',
    intro:
      'We take one photo at the start so the people who invited you can see who took the test. Only this photo is sent. Everything outside the oval is blurred on your device before the photo is taken, and no video or sound is recorded.',
    guide: 'Place your face inside the oval, then take the photo.',
    start: 'Turn on camera',
    starting: 'Turning on the camera…',
    take: 'Take photo',
    retake: 'Retake',
    use: 'Use this photo',
    skip: 'Continue without a photo',
    retry: 'Try again',
    preview: 'Your photo. Everything outside the oval is blurred.',
    live: 'Camera preview. Everything outside the oval is blurred.',
    shotTaken: 'Photo taken. The camera is off.',
    preparing: 'Preparing your photo…',
    uploading: 'Saving your photo…',
    deniedTitle: 'The camera is not allowed',
    denied:
      'Your browser did not let this page use the camera. You can allow the camera in your browser settings and try again, or continue without a photo.',
    noneTitle: 'No camera found',
    none: 'We could not find a camera on this device. You can try again, or continue without a photo.',
    failed: 'We could not save the photo. Check your connection and try again.',
    unusable: 'This photo could not be used. Retake it, or continue without a photo.',
    limit: 'You have used all your photo tries. Continue without a new photo.',
  },

  rules: {
    title: 'Test rules',
    intro: 'Please read these rules before you start.',
    items: [
      // R5-24, R5-66 c, R5-68 a: no paste rule before start; the test screen shows it where an answer is typed.
      'Answer on your own. Where you type an answer, the screen shows whether pasting text is allowed. Dropping text is turned off. Paste and drop attempts are recorded.',
      'We record your start photo, your answers and every edit, paste and drop attempts, when you leave this tab, when you leave full screen, and a regular signal that the page is still connected.',
      'We never record camera video, sound or your screen.',
      // M3a W2-14: the wording of the connectivity rule (policy conn-v1: 2 minutes, 3 times, 30 minutes).
      'The timer starts when you press Start test. If your connection is lost or this page is closed for more than 2 minutes, your time is paused until you are back: up to 3 times, and up to 30 minutes in all. After that your test is put on hold and the recruiter will contact you. Your answers are saved as you type.',
      'When the time is up, your answers are submitted for you.',
      'The people who invited you see your answers and this record. To ask for your data to be deleted, contact the person who invited you.',
    ],
    ackLabel: 'I have read the rules',
    start: 'Start test',
    mustAck: 'Tick the box to confirm you have read the rules.',
    wait: (retryAfterSeconds: number | undefined) =>
      `Please wait ${seconds(retryAfterSeconds ?? 10)} and try again.`,
    /** M2 (R5-63): a drive invitation's start is accepted only inside its start time. */
    startBetween: (from: string, until: string) =>
      `You can start this test from ${from} until ${until}.`,
    startUntil: (until: string) => `You can start this test until ${until}.`,
    outsideWindow:
      'This test cannot start right now. If its start time has not come yet, wait and press Start test again. If the start time is over, open your invitation link again to see what you can do.',
  },

  /** M2 drive invitations (§6.5): times are shown in India time; nothing here is about other candidates (rule 5). */
  schedule: {
    ist: (formatted: string) => `${formatted} IST`,
    testTime: 'Test time',
    enterFrom: 'Entry opens at',
    startFrom: 'Opens at',
    startBy: 'Start by',
    waitTitle: 'Your test is not open yet',
    wait: 'Open this link again when the test opens. You will confirm it is you with a code sent to your email. Nothing is sent before then.',
    checkAgain: 'Check again',
    missedTitle: 'The start time is over',
    missed:
      'The time to start this test has ended. If you need a new time, contact the person who invited you.',
    offer: 'The time to start this test has ended. You can choose a new time once.',
    otpWhen: (when: string) => `Your test starts at ${when}.`,
  },

  /** M2 self-reschedule (§6.6, lead decision g): one change, booleans only (rule 5), no outcome wording (rule 2). */
  manage: {
    entry: 'Can’t make this time?',
    title: 'Change your test time',
    intro:
      'You can change the time of this test once. We will email a 6-digit code to the address your invitation was sent to. If we already sent you a code to start the test, that code stops working when you ask for this one.',
    current: (when: string) => `Your current time: ${when}.`,
    back: 'Back',
    slotsTitle: 'Choose a new time',
    slotsLegend: 'Times you can choose',
    loadingSlots: 'Loading the times…',
    retrySlots: 'Try again',
    currentSlot: '(your current time)',
    notAvailable: '(not available)',
    noSlots:
      'There is no other time you can choose right now. If you need help, contact the person who invited you.',
    confirm: 'Confirm new time',
    mustChoose: 'Choose a new time before you confirm.',
    saving: 'Changing your time…',
    used: 'You have already changed the time of this test once, so it cannot be changed again. If you need help, contact the person who invited you.',
    tooLate:
      'It is too late to change the time of this test: times cannot be changed close to the start time or once the test has started. If you need help, contact the person who invited you.',
    slotFull: 'That time is no longer available. Choose another time.',
    portalExpired: 'Your time to choose has run out. Ask for a new code to continue.',
    doneTitle: 'Your test time has changed',
    done: (when: string) => `Your test now starts at ${when}.`,
    newLink:
      'We will email you a new invitation link for the new time. Once it arrives, the link you used here stops working: use the new one.',
  },

  test: {
    questions: 'Questions',
    question: (n: number, of: number) => `Question ${n} of ${of}`,
    answered: 'answered',
    previous: 'Previous question',
    next: 'Next question',
    loadingItem: 'Loading the question…',
    itemFailed: 'We could not load this question. Check your connection and try again.',
    retry: 'Try again',
    chooseOne: 'Choose one answer',
    clearChoice: 'Clear my choice',
    answerLabel: 'Your answer',
    chars: (n: number, max: number) => `${n} of ${max} characters`,
    timeLeft: 'Time left',
    announce: {
      tenMinutes: '10 minutes left',
      fiveMinutes: '5 minutes left',
      oneMinute: '1 minute left',
      thirtySeconds: '30 seconds left',
    },
    offline: OFFLINE_MESSAGE,
    /** M3a §7, W2-10: this device cannot store the latest answers. */
    keepOpen: 'Keep this page open',
    /** W2-19: the same while this device is not saving. */
    offlineNotSaving: 'Offline: keep this page open so your answers can be sent.',
    /**
     * M3a §7: the outage pause. `paused` only while the outage can still be given back, else `connectionLost` (W2-19);
     * `savedHere` after either only while the device really is saving (W2-10).
     */
    paused: 'Connection lost. Your time is paused.',
    connectionLost: 'Connection lost.',
    savedHere: 'Your answers are saved on this device.',
    reconnecting: 'Reconnecting and saving your answers…',
    /** W2-15: an answer edit this device held is not in the answers shown. */
    notRestored: 'Some of your latest changes could not be restored. Please check your answers.',
    pausedFor: (n: number) => `Your time was paused for ${n} min`,
    backOnline: 'Back online. Your answers are being saved.',
    submit: 'Submit test',
    confirmTitle: 'Submit your test?',
    confirmBody: 'You cannot change your answers after you submit.',
    confirm: 'Yes, submit now',
    keepWorking: 'Keep working',
    submitting: 'Submitting your test…',
    timeUp: 'Time is up. Your answers are being submitted.',
    submitOffline:
      'We could not reach the test service, so your test is not submitted yet. Your answers are kept on this device. Check your connection and try again.',
    /** W2-19: the same while this device is not saving. */
    submitOfflineNotSaving:
      'We could not reach the test service, so your test is not submitted yet. Keep this page open, check your connection and try again.',
    fullscreen: 'Return to full screen',

    // M1 sections (R5-9, R5-20, R5-24, R5-59 e, R5-66). Neutral: a closed section is a matter of time or choice.
    section: (n: number, of: number, title: string) => `Section ${n} of ${of}: ${title}`,
    sectionTimeLeft: 'Time left in this section',
    sectionClosed: 'This section is closed. Its answers are saved and can no longer be changed.',
    sectionNotOpen: 'This section opens when the one before it ends.',
    passedQuestion:
      'You have moved on from this question. Questions in this section are answered in order.',
    forwardOnly:
      'Questions in this section are answered in order: you cannot go back to an earlier question.',
    pasteBlocked: 'Pasting text is turned off in this section. Paste attempts are recorded.',
    /** R5-68 a: a v1 (D1) test screen, from the view's `pasteBlocked`. */
    pasteOffInTest: 'Pasting text is turned off in this test. Paste attempts are recorded.',
    pasteAllowed:
      'Pasting text is allowed in this section. Each paste is recorded and shown to the reviewers as context.',
    dropBlocked: 'Dropping text is turned off.',
    finishSection: 'Finish this section',
    finishTitle: 'Finish this section?',
    finishBody:
      'Finishing is final: you cannot go back to this section or change its answers after you finish.',
    finishConfirm: 'Yes, finish this section',
    finishCancel: 'Stay in this section',
    moving: 'Saving your answers and opening the next part of the test…',
    imageUnavailable: (alt: string) => `Image unavailable. Description: ${alt}`,
  },

  /** M3a §7: the session waits for the recruiter. A fact about the connection, never about the candidate (rule 2). */
  suspended: {
    title: 'Your test is on hold',
    body: 'Your test is on hold because the connection was lost for too long. Your answers so far are kept. The recruiter will contact you to continue.',
  },

  submitted: {
    title: 'Test submitted',
    body: 'Thank you. Your answers have been received.',
    receiptLabel: 'Receipt number',
    submittedAtLabel: 'Submitted at',
    keep: 'Keep this receipt number in case you need to contact the person who invited you.',
  },

  error: {
    title: 'Something went wrong',
    superseded: 'This test is open in another window. Continue there, or close this window.',
    invalid: 'This test session can no longer be used here. Open your invitation link again.',
    network: 'We could not reach the test service. Check your connection and try again.',
    step: 'A step before this one is not finished. Open your invitation link again to continue.',
    generic: 'Please try again. If this keeps happening, contact the person who invited you.',
    retry: 'Try again',
  },
} as const;

/** The receipt as the candidate sees it (§4.4): `TR-` and the 8-character reference. */
export const receiptLabel = (receiptRef: string): string => `TR-${receiptRef}`;

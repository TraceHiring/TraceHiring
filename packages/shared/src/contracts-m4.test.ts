// The contracts of the M4 bridge (specs/m4-capture-integrity.md §6.4, §12.2; bridge.md §9). Synthetic data only.
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  CANDIDATE_ERROR_STATUS,
  ClientEventV3,
  EvidenceEventLineV3,
  SessionMirrorMessageV2,
  SessionProgressMessage,
  SessionStartResM3b,
  TestPackageV2,
  TestPackageV3,
} from './contracts-candidate.js';
import * as M4 from './contracts-m4.js';
import {
  captureSignalsV4,
  IntegrityLockCreateRequestV4,
  IntegritySettingsRequestV4,
  IntegritySettingsViewV4,
  PRESETS_V2,
  SETTING_VALUES_V4,
} from './contracts-m4-settings.js';
import {
  IntegrityQueueMessage,
  PROBE_KEY,
  PackageIntegrityV4,
  PackageSignalV4,
  ProbeFileV1,
  TestPackageV4,
} from './contracts-m4.js';
import { keysMatching, schemaKeys } from './contracts-schema-walk.js';
import { eventLeaf, evidenceLineOf, type StoredSessionEvent } from './session-chain.js';
import { FAMILIES_V2, SIGNAL_NAMES_V2, SIGNALS_V2 } from './signal-catalog.js';

const id = (n: number): string => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (schema: z.ZodType, value: unknown): boolean => schema.safeParse(value).success;

const integrity = {
  ...{ bundle: 'b2', warmup: true, probe: false, camera: true, coverageMinimum: false },
  monitoring: { grid: 6, random: 2, eventMedia: [] },
};
const section = (n: number, patch: object = {}) => ({
  ...{ id: id(70 + n), title: `Section ${n}`, position: n, format: 'mcq', navigation: 'free' },
  ...{ shuffleItems: false, shuffleOptions: false, draw: null },
  ...patch,
});
const base = (n: number, sec: number) => ({
  ...{ sectionId: id(70 + sec), itemVersionId: id(100 + n), itemId: id(200 + n) },
  ...{ prompt: `Question ${n}`, exposureAtPublish: 0 },
});
const mcq = (n: number, sec: number, patch: object = {}) => ({
  ...{ ...base(n, sec), kind: 'mcq' },
  options: [
    { id: 'a', label: 'One' },
    { id: 'b', label: 'Two' },
  ],
  ...patch,
});
const voice = (n: number, sec: number, patch: object = {}) => ({
  ...{ ...base(n, sec), kind: 'voice', prepSeconds: 30, maxAnswerSeconds: 90 },
  ...patch,
});
const typing = (n: number, sec: number, patch: object = {}) => ({
  ...{ ...base(n, sec), kind: 'typing', typing: { passage: 'word '.repeat(50), seconds: 60 } },
  ...patch,
});
const typingSection = (n: number, patch: object = {}) =>
  section(n, {
    ...{ format: 'typing', navigation: 'forward_only', draw: { count: 1, strata: [] } },
    ...patch,
  });
const voiceSection = (n: number) =>
  section(n, { format: 'voice', navigation: 'forward_only', draw: { count: 1, strata: [] } });
const pkg = (v: number, patch: object = {}) => ({
  ...{ v, testVersionId: id(50), rulesetVersionId: id(51), title: 'Synthetic test' },
  ...{ language: 'en', durationSeconds: 1800, heartbeatSeconds: 10 },
  ...{ signalCatalogVersion: 'd1-signals-v1', captureSignals: ['paste'] },
  ...(v === 4 ? { integrity } : {}),
  sections: [section(1)],
  items: [mcq(1, 1)],
  ...patch,
});
const followUps = [1, 2, 3].map((no) => ({ no, text: `Tell me more, ${no}` }));

describe('TestPackageV4 (B-7): the package of bundle b2, whatever its sections are', () => {
  it('takes every kind of section, follow-up questions and a language for each item', () => {
    const full = pkg(4, {
      sections: [section(1), voiceSection(2), typingSection(3)],
      items: [
        mcq(1, 1, { language: 'hi' }),
        voice(2, 2, { followUps }),
        voice(3, 2),
        typing(4, 3),
        typing(5, 3),
      ],
    });
    expect(TestPackageV4.parse(full)).toEqual(full);
    expect(ok(TestPackageV4, pkg(4))).toBe(true);
  });

  it('v4 without integrity is refused, and so is b1', () => {
    expect(ok(TestPackageV4, pkg(4, { integrity: undefined }))).toBe(false);
    expect(ok(TestPackageV4, pkg(4, { integrity: { ...integrity, bundle: 'b1' } }))).toBe(false);
    expect(ok(TestPackageV4, pkg(3, { integrity }))).toBe(false);
  });

  it('v2 and v3 parse as before and refuse the new fields', () => {
    const v3 = (patch: object = {}) =>
      pkg(3, { sections: [voiceSection(1)], items: [voice(1, 1, patch), voice(2, 1)] });
    expect(ok(TestPackageV2, pkg(2))).toBe(true);
    expect(ok(TestPackageV3, v3())).toBe(true);
    for (const patch of [{ language: 'hi' }, { followUps }, { typing: typing(1, 1).typing }]) {
      expect(ok(TestPackageV2, pkg(2, { items: [mcq(1, 1, patch)] }))).toBe(false);
      expect(ok(TestPackageV3, v3(patch))).toBe(false);
    }
    const typed = { sections: [typingSection(1)], items: [typing(1, 1), typing(2, 1)] };
    expect(ok(TestPackageV4, pkg(4, typed))).toBe(true);
    for (const [schema, v] of [[TestPackageV2, 2] as const, [TestPackageV3, 3] as const]) {
      expect(ok(schema, pkg(v, typed))).toBe(false);
      expect(ok(schema, pkg(v, { integrity }))).toBe(false);
    }
  });

  it('a typing item only in a typing section, with its passage and nothing of another kind', () => {
    const one = (sec: object, item: object) =>
      ok(TestPackageV4, pkg(4, { sections: [sec], items: [item] }));
    expect(one(typingSection(1), typing(1, 1))).toBe(true);
    expect(one(section(1), typing(1, 1))).toBe(false);
    expect(one(typingSection(1), mcq(1, 1))).toBe(false);
    expect(one(typingSection(1), typing(1, 1, { typing: undefined }))).toBe(false);
    expect(one(typingSection(1), typing(1, 1, { maxChars: 100 }))).toBe(false);
    expect(one(typingSection(1), typing(1, 1, { options: mcq(1, 1).options }))).toBe(false);
    expect(one(typingSection(1), typing(1, 1, { prepSeconds: 5 }))).toBe(false);
    expect(one(section(1), mcq(1, 1, { typing: typing(1, 1).typing }))).toBe(false);
    expect(one(typingSection(1, { navigation: 'free' }), typing(1, 1))).toBe(false);
    expect(one(typingSection(1, { pasteRule: 'blocked' }), typing(1, 1))).toBe(false);
    const short = { typing: { passage: 'too short', seconds: 60 } };
    expect(one(typingSection(1), typing(1, 1, short))).toBe(false);
  });

  it('follow-up questions: 3 to 10, each with a number of its own, on a voice item only', () => {
    const spoken = (list: object[]) =>
      ok(
        TestPackageV4,
        pkg(4, {
          sections: [voiceSection(1)],
          items: [voice(1, 1, { followUps: list }), voice(2, 1)],
        }),
      );
    expect(spoken(followUps)).toBe(true);
    expect(spoken(followUps.slice(0, 2))).toBe(false);
    expect(spoken([...followUps, { no: 3, text: 'Again' }])).toBe(false);
    expect(ok(TestPackageV4, pkg(4, { items: [mcq(1, 1, { followUps })] }))).toBe(false);
  });

  it('says of the integrity rules only what the test page needs, and nothing of a grade', () => {
    expect(Object.keys(PackageIntegrityV4.shape).sort()).toEqual([
      ...['bundle', 'camera', 'coverageMinimum', 'monitoring', 'probe', 'warmup'],
    ]);
    const extra = { ...integrity, accommodation: true };
    expect(ok(PackageIntegrityV4, extra)).toBe(false);
    expect(ok(TestPackageV4, pkg(4, { items: [typing(1, 1, { typingBenchmark: {} })] }))).toBe(
      false,
    );
  });

  it('may record exactly the signals that a b2 page can send', () => {
    expect([...PackageSignalV4.options].sort()).toEqual([...SIGNAL_NAMES_V2].sort());
    expect(ok(TestPackageV3, pkg(3, { captureSignals: ['question_copy'] }))).toBe(false);
  });
});

describe('IntegrityQueueMessage', () => {
  const message = {
    ...{ v: 1, jobKind: 'integrity_band', orgId: id(1), sessionId: id(2) },
    ...{ rulesetVersionId: id(3), cause: 'quality' },
  };
  it('holds ids and a cause, and refuses an unknown key', () => {
    expect(IntegrityQueueMessage.parse(message)).toEqual(message);
    for (const extra of [{ score: 80 }, { meetsCutoff: true }, { band: 'clear' }]) {
      expect(ok(IntegrityQueueMessage, { ...message, ...extra })).toBe(false);
    }
    expect(ok(IntegrityQueueMessage, { ...message, jobKind: 'grade' })).toBe(false);
    expect(ok(IntegrityQueueMessage, { ...message, cause: 'below_cutoff' })).toBe(false);
  });
});

describe('ProbeFileV1', () => {
  const file = {
    ...{ v: 1, sessionId: id(2), item: 3, quote: 'A sentence.', answerSha256: 'a'.repeat(64) },
    ...{ state: 'answered', text: 'More about it.' },
    ...{ offeredAt: '2026-12-24T10:00:00.000Z', endedAt: '2026-12-24T10:01:00.000Z' },
  };
  it('is strict, and lies beside the other files of its session', () => {
    expect(ProbeFileV1.parse(file)).toEqual(file);
    expect(ok(ProbeFileV1, { ...file, reason: 'accommodation' })).toBe(false);
    expect(PROBE_KEY(id(1), id(2))).toBe(`sessions/${id(1)}/${id(2)}/probe.json`);
  });
});

describe('the mirror message: what M5 needs of a served item (§12.2)', () => {
  it('has the three new fields, all optional: an edge of before M4 sends none', () => {
    const served = SessionMirrorMessageV2.shape.served.unwrap();
    const row = {
      ...{ position: 1, itemVersionId: id(1), sectionId: id(2) },
      servedAt: '2026-12-24T10:00:00.000Z',
    };
    expect(served.parse(row)).toEqual(row);
    expect(ok(served, { ...row, assessable: false, activeMs: 0 })).toBe(true);
    expect(ok(served, { ...row, activeMs: -1 })).toBe(false);
    expect(ok(served, { ...row, notAssessableReason: 'no_voice' })).toBe(false);
    expect(SessionMirrorMessageV2.shape.probeAnswered.parse(undefined)).toBeUndefined();
  });
});

// ---- Wave 0 (specs/m4-capture-integrity.md §4.2, §4.4, §6) -------------------------------------------------------------------

const T0 = '2026-12-24T10:00:00.000Z';
const T1 = '2026-12-24T10:30:00.000Z';
const HEX = 'a'.repeat(64);
const NONCE = 'n'.repeat(22);
const file = (name: string) => ({ key: `sessions/${id(1)}/${id(2)}/${name}`, sha256: HEX });
const input = {
  ...{ v: 1, sessionId: id(2), startedAt: T0, endedAt: T1 },
  pauses: [{ from: 1000, to: 2000 }],
  contacts: [
    [0, 900_000],
    [980_000, 1_800_000],
  ],
  families: FAMILIES_V2.map((name) => ({ name, usable: name !== 'camera' })),
  camera: 'not_scored',
  items: [
    { item: 1, kind: 'written', servedAt: 0, ttfsMs: null },
    { item: 2, kind: 'voice', servedAt: 60_000, ttfsMs: 900 },
  ],
  ...{ baselineItem: 1, captureLatencyP95Ms: null },
  replayCheck: [{ item: 1, label: 'undeclared' }],
  doFacts: [
    { kind: 'strict_pause', at: 1000, ms: 1000, reason: 'camera', how: 'continued' },
    { kind: 'media_missed', at: 5000, ticketNo: 3, reason: null },
    { kind: 'probe_not_possible', at: 1_800_000 },
  ],
  tickets: [{ ticketNo: 1, kind: 'snapshot_still', issuedAt: 9, connected: true, picture: null }],
  files: {
    ...{ events: file('events.ndjson'), edits: file('edits.ndjson') },
    ...{ final: file('final.json'), chain: file('chain.ndjson') },
  },
};

describe('integrity-input.json (M4-35)', () => {
  it('names every family for every session, in one order', () => {
    expect(M4.IntegrityInputV1.parse(input)).toEqual(input);
    const without = { ...input, families: input.families.slice(1) };
    const twice = { ...input, families: [...input.families, input.families[0]] };
    const moved = { ...input, families: [...input.families].reverse() };
    for (const bad of [without, twice, moved]) expect(ok(M4.IntegrityInputV1, bad)).toBe(false);
  });

  // §6.4: neither this file, nor the mirror, nor any evidence line says what help was asked for, and none has a counter of M3a.
  const SAYS_WHICH = /^(?:accommodation|kinds|suppressed|cameraOff|micMonitoringOff|inputAssist)$/;
  const M3A = /nonceMismatches|clockRegressions|pausedEditRefusals|reloginCount|outageCount/;
  it.each([
    ['integrity-input.json', M4.IntegrityInputV1],
    ['an evidence line', M4.EvidenceEventLineV4],
    ['warmup.json', M4.WarmupFileV1],
    ['probe.json', ProbeFileV1],
    ['a stored picture', M4.MediaMirror],
  ] as const)('%s: no word for an accommodation, and no counter of M3a', (_name, schema) => {
    expect(keysMatching(schema, SAYS_WHICH)).toEqual([]);
    expect(keysMatching(schema, M3A)).toEqual([]);
  });
  it('the mirror says that an accommodation was applied, and never which', () => {
    for (const schema of [SessionMirrorMessageV2, SessionProgressMessage]) {
      expect(keysMatching(schema, SAYS_WHICH)).toEqual([]);
      expect(schemaKeys(schema)).toContain('accommodationApplied');
    }
  });
  it('a reason for a missing picture or an unusable family is no cause of the candidate', () => {
    const why = { ...input, families: input.families.map((f) => ({ ...f, reason: 'declined' })) };
    expect(ok(M4.IntegrityInputV1, why)).toBe(false);
    expect(M4.CameraScore.options).toEqual(['scored', 'not_delivered', 'not_scored']);
    expect(M4.MediaMissedReason.options.join()).not.toMatch(/accommodation|declin|assist/);
  });
});

const wire = (body: object) => ({ seq: 1, t: 5, ...body });
const line = (body: object) => ({ gseq: 1, streamId: id(9), t: 5, tServer: T0, ...body });
const SIGNAL_BODIES: Record<string, object> = {
  ...{ paste: { len: 4 }, drop: { len: 4, dt: 'text' }, tab_hidden: { ms: 3000 } },
  untrusted_input: { via: 'input', count: 1, len: 3, afterKeyMs: 40 },
  ...{ fullscreen_exit: {}, question_copy: { len: 30 }, input_nokey: { count: 2 } },
  ...{ 'face.absent': { ms: 3000 }, 'face.second': { ms: 3000, relPermille: 700 } },
  'face.stat': { frames: 60, one: 50, none: 5, many: 0, dark: 5, confPermille: 900 },
  ...{ 'camera.state': { state: 'dark' }, 'screen.extended': { on: true } },
  'camera.calibrated': { usable: true, one: 90, none: 2, many: 0 },
  'media.missed': { ticketNo: 2, reason: 'dark' },
  ...{ 'speech.stat': { ms: 900 }, marker: { mark: 'webdriver' } },
};

describe('events of bundle b2 (§6.2)', () => {
  it('has a shape for every signal of the catalog and for no other', () => {
    expect(Object.keys(SIGNAL_BODIES).sort()).toEqual([...SIGNAL_NAMES_V2].sort());
    const sigs = M4.ClientSignalV4.options.map((o) => o.shape.sig.value);
    expect([...sigs].sort()).toEqual([...SIGNAL_NAMES_V2].sort());
  });

  it.each(Object.entries(SIGNAL_BODIES))('%s: on the wire and as a line', (sig, body) => {
    const event = { kind: 'signal', sig, item: 2, ...body };
    expect(M4.ClientEventV4.parse(wire(event))).toEqual(wire(event));
    expect(M4.EvidenceEventLineV4.parse(line(event))).toEqual(line(event));
    for (const extra of [{ key: 'a' }, { label: 'x' }, { text: 'x' }, { box: [1, 2, 3, 4] }]) {
      expect(ok(M4.ClientEventV4, wire({ ...event, ...extra }))).toBe(false);
      expect(ok(M4.EvidenceEventLineV4, line({ ...event, ...extra }))).toBe(false);
    }
  });

  it('no event carries a key, label, coordinate, address or user agent', () => {
    // `x` and `y` of a face, a code or name of a key, a device's label. `p` and `d` are places in the candidate's own text.
    const never = /^(?:key|code|keyCode|x|y|w|h|box|landmarks?)$|label|device|address|agent|^ip/i;
    const named = keysMatching(M4.ClientEventV4, never);
    expect(named).toEqual(['key']); // the name of a nudge, from a fixed list
    expect(M4.InputClass.options).toHaveLength(8);
    expect(ok(M4.ClientEventV4, wire({ kind: 'nudge.shown', nudgeNo: 1, key: 'KeyA' }))).toBe(
      false,
    );
  });

  const text = { kind: 'answer.text', item: 1, p: 0, d: 0, i: 'a', n: NONCE };
  const nudge = { kind: 'nudge.shown', nudgeNo: 1, key: 'tab_hidden' };
  const NEW = [
    { ...text, c: 'compose' },
    nudge,
    { kind: 'pause.request', reason: 'camera' },
    { kind: 'pause.end', how: 'continued' },
    { kind: 'probe.text', p: 0, d: 0, i: 'More.' },
    { kind: 'probe.skip' },
    { kind: 'accommodation.declare', cameraOff: true },
  ];
  it('every new event is refused by the parts that run today', () => {
    for (const event of NEW) {
      expect(ok(M4.ClientEventV4, wire(event)), event.kind).toBe(true);
      expect(ok(ClientEventV3, wire(event)), event.kind).toBe(false);
    }
    for (const sig of SIGNAL_NAMES_V2.slice(5)) {
      const event = { kind: 'signal', sig, item: null, ...SIGNAL_BODIES[sig] };
      expect(ok(ClientEventV3, wire(event)), sig).toBe(false);
      expect(ok(EvidenceEventLineV3, line(event)), sig).toBe(false);
    }
  });
  it('an event of before parses to the same event', () => {
    const old = [
      text,
      ...[{ kind: 'heartbeat' }, { kind: 'help.open' }, { kind: 'diary.entry', entry: 'x' }],
      { kind: 'signal', sig: 'untrusted_input', item: 1, via: 'keydown', count: 1 },
      { kind: 'nudge.shown', nudgeNo: 1, key: 'fullscreen_exit' },
    ];
    for (const event of old) {
      const was = ClientEventV3.safeParse(wire(event));
      const now = M4.ClientEventV4.safeParse(wire(event));
      expect(now.success).toBe(was.success);
      expect(now.data).toEqual(was.data);
    }
  });
  it('a declaration names what is switched off, never why', () => {
    const declare = (patch: object) =>
      ok(M4.ClientEventV4, wire({ kind: 'accommodation.declare', ...patch }));
    expect([declare({ inputAssist: true }), declare({}), declare({ cameraOff: false })]).toEqual([
      ...[true, false, false],
    ]);
    expect(declare({ inputAssist: true, kinds: ['screen_reader'] })).toBe(false);
  });
});

const view = {
  ...{ v: 4, sessionId: id(2), state: 'in_progress', serverNow: T0, startedAt: T0 },
  ...{ deadlineAt: T1, streamId: id(9), heartbeatSeconds: 10, title: 'Synthetic test' },
  connectivity: {
    ...{ policyId: 'conn-v1', creditedSeconds: 0, creditedResumes: 0 },
    ...{ creditMaxSeconds: 900, resumesMax: 3 },
  },
  sections: [
    {
      ...{ id: id(71), title: 'Typing', position: 1, format: 'typing' },
      ...{ navigation: 'forward_only', state: 'open' },
    },
  ],
  items: [{ position: 1, sectionId: id(71), kind: 'typing', servedAt: null }],
  ...{ answers: [], voice: [] },
  monitoring: { level: 'low', signals: ['paste'], camera: false, coverageMinimum: false },
};

describe('the session api of b2 (§6.3)', () => {
  it('a retake or going on, never both, and only the one value', () => {
    const q = (query: object) => ok(M4.ItemGetQueryV4, query);
    expect([q({}), q({ retake: '1' }), q({ followup: '1' })]).toEqual([true, true, true]);
    expect([q({ retake: '1', followup: '1' }), q({ followup: '0' })]).toEqual([false, false]);
  });

  it('the texts shown at the end: each item once; an empty list is not the same as none', () => {
    const submit = (finals: unknown) => ({ streamId: id(9), finalSeq: 4, finals });
    const one = { item: 1, sha256: HEX, len: 3 };
    expect(M4.SubmitReqV4.parse(submit([]))).toEqual(submit([]));
    expect(M4.SubmitReqV4.parse({ streamId: id(9), finalSeq: 4 }).finals).toBeUndefined();
    expect(ok(M4.SubmitReqV4, submit([one, one]))).toBe(false);
    expect(ok(M4.SubmitReqV4, { ...submit([one]), build: 'Mozilla/5.0 (X11)' })).toBe(false);
  });

  it('a typing item has its passage and time, and never its benchmark', () => {
    const item = {
      ...{ position: 1, kind: 'typing', sectionId: id(71), prompt: 'Type this' },
      ...{ servedAt: T0, nonce: NONCE, typing: { passage: 'word '.repeat(50), seconds: 60 } },
    };
    expect(M4.ServedItemV4.parse(item)).toEqual(item);
    expect(ok(M4.ServedItemV4, { ...item, typing: { ...item.typing, benchmark: {} } })).toBe(false);
    expect(ok(M4.ServedItemV4, { ...item, options: mcq(1, 1).options })).toBe(false);
  });

  it('keeps the rules of the view of before, and adds what the page watches', () => {
    expect(M4.SessionViewV4.parse(view)).toEqual(view);
    const bad = [
      { ...view, monitoring: undefined },
      { ...view, monitoring: { ...view.monitoring, inputAssist: true } },
      { ...view, sections: [{ ...view.sections[0], navigation: 'free' }] },
      { ...view, items: [{ ...view.items[0], sectionId: id(72) }] },
      { ...view, voice: undefined },
      { ...view, probe: { quote: 'A sentence.', seconds: 90, endsAt: T1 } },
    ];
    for (const b of bad) expect(ok(M4.SessionViewV4, b)).toBe(false);
    const { streamId, items, answers, voice, ...rest } = view;
    void [streamId, items, answers, voice];
    const suspended = { ...rest, state: 'suspended_awaiting_reschedule' };
    expect(ok(M4.SessionViewV4, suspended)).toBe(true);
    const paused = { reason: 'camera', since: T0, creditLeftSeconds: 300 };
    expect(ok(M4.SessionViewV4, { ...view, strictPause: paused })).toBe(true);
    expect(ok(M4.SessionViewV4, { ...suspended, strictPause: paused })).toBe(false);
  });

  it('has three codes of its own, and changes none', () => {
    expect(M4.CANDIDATE_ERROR_STATUS_V4).toEqual({
      ...CANDIDATE_ERROR_STATUS,
      ...{ ticket_invalid: 409, ticket_expired: 410, paused: 409 },
    });
  });

  it('nothing it answers holds a result, a band or a flag (rules 1, 2, 5)', () => {
    const bad = /score|band|integrity|quality|review|flag|outcome|reject|assess|suspic|cheat/i;
    const answers = [
      ...[M4.EventBatchAckV4, M4.SessionViewV4, M4.ServedItemV4, M4.SubmitResV4, M4.MediaTicket],
      ...[M4.WarmupBeginRes, M4.FollowUpView, M4.ProbeView, M4.StrictPauseView],
    ];
    // The candidate's own flags of what they asked for (M3b B-10) is the one name with that word.
    const named = answers.flatMap((schema) => keysMatching(schema, bad));
    expect([...new Set(named)]).toEqual(['accommodationFlags']);
  });
});

describe('pictures and the warm-up', () => {
  it('a ticket names its picture, and the key names org, session, kind and number', () => {
    const key = (kind: M4.TicketKind) => M4.ticketObjectKey(id(1), id(2), kind, 7);
    expect(key('snapshot_still')).toBe(`media/${id(1)}/${id(2)}/snapshot_still/7.jpg`);
    expect(key('flag_clip')).toBe(`media/${id(1)}/${id(2)}/flag_clip/7.frames`);
    for (const { perSession, maxBytes } of Object.values(M4.TICKET_LIMITS)) {
      expect([perSession <= 6, maxBytes <= 500_000]).toEqual([true, true]);
    }
  });

  it('the warm-up has lengths and classes, and no character of what was typed', () => {
    const edit = { t: 10, p: 0, d: 0, n: 1, c: 'type' };
    const req = { v: 1, free: [edit], copy: [], camera: null };
    expect(M4.WarmupReq.parse(req)).toEqual(req);
    for (const extra of [{ i: 'a' }, { text: 'a' }, { key: 'a' }]) {
      expect(ok(M4.WarmupReq, { ...req, free: [{ ...edit, ...extra }] })).toBe(false);
    }
    expect(ok(M4.WarmupReq, { ...req, free: Array(1101).fill(edit) })).toBe(false);
  });

  it('the longest warm-up fits its route, and a duration of the longest test its event', () => {
    const edit = { t: 600_000, p: 20_000, d: 20_000, n: 20_000, c: 'replace' };
    const task = Array(M4.WARMUP_EDITS_MAX).fill(edit) as unknown[];
    const camera = { usable: false, one: 99_999, none: 99_999, many: 99_999 };
    const longest = { v: 1, free: task, copy: task, camera };
    expect(ok(M4.WarmupReq, longest)).toBe(true);
    expect(JSON.stringify(longest).length).toBeLessThan(128 * 1024);
    for (const sig of ['tab_hidden', 'face.absent']) {
      const event = { kind: 'signal', sig, item: 1, ms: 4 * 3_600_000 };
      expect(ok(M4.ClientEventV4, wire(event)), sig).toBe(true);
    }
    const presses = { kind: 'signal', sig: 'input_nokey', item: 1, count: Number.MAX_SAFE_INTEGER };
    expect(ok(M4.ClientEventV4, wire(presses))).toBe(false);
  });

  it('what is left out of the warm-up has no reason (A4-37)', () => {
    const open = (...parts: string[]) => ({ state: 'open', parts, seconds: 60 });
    expect(ok(M4.WarmupBeginRes, open('write', 'copy', 'camera'))).toBe(true);
    expect(ok(M4.WarmupBeginRes, open('write', 'copy'))).toBe(true);
    // An answer without the two tasks would have one reason only, and it would stand in the page's network log (W0-SEC-5).
    for (const parts of [['camera'], ['write'], []]) {
      expect(ok(M4.WarmupBeginRes, open(...parts))).toBe(false);
    }
    const why = { ...open('write', 'copy'), reason: 'assistive_input' };
    expect(ok(M4.WarmupBeginRes, why)).toBe(false);
    expect(ok(M4.WarmupBeginRes, { state: 'left_out', reason: 'late' })).toBe(false);
  });
});

describe('settings of catalog m4-settings-v1', () => {
  it("has M1's thirteen settings and one more, off by default and on in Strict", () => {
    expect(Object.keys(SETTING_VALUES_V4)).toHaveLength(14);
    for (const [presetKey, values] of Object.entries(PRESETS_V2)) {
      expect(ok(IntegritySettingsRequestV4, { presetKey, values }), presetKey).toBe(true);
      expect(values.coverage_minimum).toBe(presetKey === 'strict' ? 'on' : 'off');
    }
    const { coverage_minimum, ...thirteen } = PRESETS_V2.strict;
    void coverage_minimum;
    expect(ok(IntegritySettingsRequestV4, { presetKey: 'strict', values: thirteen })).toBe(false);
  });

  it('the view marks as always locked exactly what is', () => {
    const always = {
      ...{ integrity_review_scope: 'always', accommodations: 'always', id_verification: 'always' },
    };
    const view = (locked: object) => ({
      ...{ catalogVersion: 'm4-settings-v1', presetKey: 'strict', values: PRESETS_V2.strict },
      ...{ locked, candidateSummary: ['A line.'], stored: true },
    });
    expect(ok(IntegritySettingsViewV4, view(always))).toBe(true);
    expect(ok(IntegritySettingsViewV4, view({ ...always, coverage_minimum: 'admin' }))).toBe(true);
    expect(ok(IntegritySettingsViewV4, view({}))).toBe(false);
    expect(ok(IntegritySettingsViewV4, view({ ...always, paste_written: 'always' }))).toBe(false);
  });

  it('a page may send what the settings leave on', () => {
    expect(captureSignalsV4(PRESETS_V2.strict)).toEqual([...SIGNAL_NAMES_V2]);
    // An allowed paste is still recorded; nothing of the camera, the microphone, the screen or a copied question.
    expect(captureSignalsV4(PRESETS_V2.open_book)).toEqual([
      ...['paste', 'drop', 'untrusted_input', 'input_nokey', 'marker'],
    ]);
    for (const [sig, setting] of Object.entries(SIGNALS_V2)) {
      if (setting === null || setting === 'paste_written') continue;
      const off = { ...PRESETS_V2.strict, [setting]: 'off' as const };
      expect(captureSignalsV4(off), sig).not.toContain(sig);
    }
  });
});

describe('DetectorParamsV1 (M4-1: every number is in the pinned ruleset)', () => {
  it('takes the parameters of m4-v1, and no other name', () => {
    const params = M4.DETECTOR_PARAMS_M4_V1;
    expect(M4.DetectorParamsV1.parse(params)).toEqual(params);
    expect(ok(M4.DetectorParamsV1, { ...params, gaze: {} })).toBe(false);
    const half = { ...params, coverage: { ...params.coverage, corePermille: 500 } };
    expect(ok(M4.DetectorParamsV1, half)).toBe(false);
  });

  // The whole table: a comparison of a few numbers let a swapped pair of the others pass (W0-SPEC-16).
  it('has the defaults of spec 4.4 to 4.7, every one', () => {
    expect(M4.DETECTOR_PARAMS_M4_V1).toEqual({
      v: 1,
      assistedInput: { maxChars: 24, afterKeyMs: 1500 },
      focus: { hiddenMinMs: 3000, helpCapMs: 600000, tabQuietMs: 300000, fullscreenBackMs: 30000 },
      screen: { goneWithinMs: 60000 },
      camera: {
        ...{ clearWithinMs: 30000, absentRawMs: 3000, absentMs: 20000 },
        ...{ absentBeforeBurstMs: 10000, burstWithinMs: 20000, absentPerItemMs: 60000 },
        ...{ secondMs: 10000, secondHeightPermille: 500 },
      },
      burst: { minChars: 40, windowMs: 20000, speedPermille: 1500, minAbsenceMs: 3000 },
      retyping: {
        ...{ pauseMs: 2000, minKeystrokes: 300, minWords: 60, minFeatures: 2 },
        ...{ marginPermille: 500, baselineDriftPermille: 1000, maxLatencyP95Ms: 100 },
      },
      speaker: { minMs: 10000 },
      stream: { minEdits: 100 },
      similarity: {
        ...{ shingleWords: 5, window: 4, minWords: 60, containmentPermille: 600 },
        ...{ maxHashes: 400, bandKeys: 16, maxPerKey: 50 },
      },
      coverage: {
        ...{ contactGapMs: 25000, hiddenContactGapMs: 75000 },
        ...{ corePermille: 800, cameraPermille: 200 },
        ...{ lowCorePermille: 900, lowCameraPermille: 800 },
      },
      pictures: {
        ...{ maxBlockEnergy: 400, badBlocksPermille: 5 },
        ...{ maskAreaPermille: 450, maskAspectPermille: 1600 },
      },
    });
  });
});

describe('what the streams would have missed (first spec review of Wave 0)', () => {
  const start = {
    ...{ kind: 'voice.start', item: 2, n: NONCE, attempt: 1, mime: 'audio/webm;codecs=opus' },
  };
  const manifest = {
    ...{ kind: 'answer.voice', item: 2, n: NONCE, attempt: 1, bytes: 9000, durationMs: 4000 },
    ...{ mime: 'audio/webm;codecs=opus', chunkSha256: [HEX], endedBy: 'stop', prepUsedMs: 900 },
    ...{ ttfsMs: null, onsetMethod: 'vad-v1' },
  };
  it('the recording of a follow-up question has a name on the wire, in the line and in the list', () => {
    const fail = { kind: 'voice.fail', item: 2, attempt: 1, reason: 'mic_denied' };
    for (const event of [start, manifest, fail]) {
      const second = wire({ ...event, part: 'follow_up' });
      expect(M4.ClientEventV4.parse(second), event.kind).toEqual(second);
      expect(ok(ClientEventV3, second), event.kind).toBe(false);
      expect(ok(M4.ClientEventV4, wire({ ...event, part: 'answer' })), event.kind).toBe(false);
    }
    const { n, ...rest } = start;
    void n;
    expect(ok(M4.EvidenceEventLineV4, line({ ...rest, nSha256: HEX, part: 'follow_up' }))).toBe(
      true,
    );
    const seen = { position: 2, attempt: 1, state: 'open', retakeOffered: false };
    expect(ok(M4.VoiceViewV4, { ...seen, part: 'follow_up', recording: id(5) })).toBe(true);
  });
  it("the page's own name for a recording stays out of the evidence (W3-LOW-1)", () => {
    const { n, ...rest } = start;
    void n;
    expect(ok(M4.ClientEventV4, wire({ ...start, recording: id(5) }))).toBe(true);
    expect(ok(M4.EvidenceEventLineV4, line({ ...rest, nSha256: HEX, recording: id(5) }))).toBe(
      false,
    );
    expect(schemaKeys(SessionMirrorMessageV2)).not.toContain('recording');
    const stored = (over: object) =>
      ({
        ...{ gseq: 1, streamId: id(9), seq: 1, t: 5, tServer: Date.parse(T0) },
        body: { ...start, ...over },
      }) as StoredSessionEvent;
    const named = stored({ recording: id(5) });
    expect(eventLeaf(named, HEX)).toBe(eventLeaf(stored({}), HEX));
    expect(JSON.stringify(evidenceLineOf(named))).not.toContain('recording');
  });

  it('a progress message can say what the row of its session needs', () => {
    const { shape } = SessionProgressMessage;
    for (const key of ['labMode', 'strictPauseSeconds', 'media'] as const) {
      expect(shape[key].safeParse(undefined).success, key).toBe(true);
    }
    expect(shape.strictPauseSeconds.safeParse(301).success).toBe(false);
  });

  it('a start and an attach of b2 answer the v4 view, and the start of before still fits', () => {
    const token = { sessionToken: 'aa.bb.cc', expiresAt: T1 };
    const receipt = { receiptRef: 'ABCD1234', submittedAt: T1 };
    const probe = { quote: 'A sentence.', seconds: 90, endsAt: T1 };
    const submitted = { state: 'submitted', sessionId: id(2), receipt, settle: token, probe };
    expect(M4.SessionStartResV4.parse(submitted)).toEqual(submitted);
    expect(ok(SessionStartResM3b, submitted)).toBe(false);
    expect(M4.SessionStartResV4.parse({ ...token, view })).toEqual({ ...token, view });
    expect(ok(SessionStartResM3b, { ...token, view })).toBe(false);
    expect(M4.SessionAttachResV4.parse({ view })).toEqual({ view });
    const { streamId, items, answers, voice, ...rest } = view;
    void [streamId, items, answers, voice];
    const suspended = { ...rest, state: 'suspended_awaiting_reschedule' };
    expect(ok(M4.SessionAttachResV4, { view: suspended })).toBe(true);
    expect(ok(M4.SessionStartResV4, { ...token, view: suspended })).toBe(false);
  });

  it('every kind of picture has exactly the limits of spec 4.2', () => {
    const still = { maxBytes: 80000, longSide: 480, shortSide: 360 };
    expect(M4.TICKET_LIMITS).toEqual({
      snapshot_still: { perSession: 6, ...still },
      server_still: { perSession: 2, ...still },
      flag_still: { perSession: 6, ...still },
      flag_clip: { perSession: 3, maxBytes: 500000, longSide: 320, shortSide: 240 },
    });
  });

  it('a lock can name the new setting, and no setting that is always locked (AT-M4-34)', () => {
    const lock = (settingKey: string, lockedValue: string) =>
      ok(IntegrityLockCreateRequestV4, { settingKey, lockedValue });
    expect(lock('coverage_minimum', 'on')).toBe(true);
    expect(lock('coverage_minimum', 'blocked')).toBe(false);
    expect(lock('accommodations', 'on')).toBe(false);
  });
});

// M3b contracts (specs/m3b-candidate-experience.md §6, §1.10; AT-M3b-30 schema half). Synthetic values only.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import * as Candidate from './contracts-candidate.js';
import * as M3b from './contracts-m3b.js';
import { allObjectsStrict, keysMatching } from './contracts-schema-walk.js';
import { ChainEntry, evidenceLineOf, eventLeaf, type StoredSessionEvent } from './session-chain.js';
import { VOICE_POLICY_V1, voiceChunksMax } from './voice-policy.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T0 = '2026-12-22T10:00:00.000Z';
const T1 = '2026-12-22T10:30:00.000Z';
const HEX = 'a'.repeat(64);
/** A session's own leaf key (M3a FX-5). */
const LEAF_KEY = 'c'.repeat(64);
const NONCE = 'n'.repeat(22);
const JWS = 'aa.bb.cc';
const MIME = 'audio/webm;codecs=opus';
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

const RPC = Object.entries(M3b.M3bRpcSchemas).flatMap(([name, { in: input, out }]) => [
  [`rpc ${name} in`, input],
  [`rpc ${name} out`, out],
]);
const schemas = ([...Object.entries(M3b), ...RPC] as [string, unknown][]).filter(
  (e): e is [string, z.ZodType] =>
    typeof e[1] === 'object' && e[1] !== null && '_zod' in e[1] && 'safeParse' in e[1],
);
const SCALARS = [
  ...['Language', 'AccommodationKind', 'ExtraTimePct', 'ExtraTimeStatus', 'InputMethod'],
  ...['VoiceMimeType', 'VoiceFailure', 'RetakeReason', 'DiaryKind', 'NudgeKey', 'NudgeKeyV4'],
];

describe('every M3b schema', () => {
  it('is seen by the sweep', () => {
    expect(schemas.length).toBeGreaterThan(38);
    expect(schemas.filter(([name]) => name.startsWith('rpc '))).toHaveLength(8);
  });
  it.each(schemas)(
    '%s: no result, band, flag, outcome or identity name (rules 1, 2, 5, 7)',
    (name, schema) => {
      const bad =
        /score|band|integrity|quality|reviewer|not_?used|outcome|decision(?!DueAt)|reject|shortlist|rank|percentile|grade|email$|(?<!micro)phone|fullName|userAgent|deviceId|groupId|label|gaze|emotion/i;
      // The org's own support address: in its settings, and in the help panel of its candidates.
      const support =
        /^(?:SupportContact|LobbyContext|PortalStatusRes|SessionStartExtras|rpc statusGet out)$/;
      const allowed = name.startsWith('OrgPolicies')
        ? ['supportEmail']
        : support.test(name)
          ? ['email']
          : [];
      expect(keysMatching(schema, bad)).toEqual(allowed);
      if (!SCALARS.includes(name)) expect(allObjectsStrict(schema)).toBe(true);
    },
  );
  it('only the declare request names the accommodation kinds', () => {
    const named = schemas.filter(([, s]) => keysMatching(s, /^kinds$/).length > 0).map(([n]) => n);
    expect(named).toEqual(['AccommodationsReq', 'rpc accommodationDeclare in']);
  });
});

describe('accommodations and extra time', () => {
  it('that the candidate types with a help stays inside the edge (A4-13)', () => {
    const kinds = ['assistive_input', 'screen_reader'] as const;
    for (const kind of kinds) {
      const flags = M3b.edgeAccommodationFlags([kind]);
      expect(flags).toEqual({ ...M3b.accommodationFlags([kind]), inputAssist: true });
      expect(ok(M3b.EdgeAccommodationFlags, flags)).toBe(true);
      // Every answer to a page and every answer of the api has three keys: a fourth is refused, not passed on.
      expect(ok(M3b.AccommodationFlags, flags)).toBe(false);
      expect(M3b.pageFlags(flags)).toEqual(M3b.accommodationFlags([kind]));
    }
    expect(M3b.edgeAccommodationFlags(['no_camera', 'no_voice']).inputAssist).toBe(false);
    expect(ok(M3b.EdgeAccommodationFlags, M3b.NO_ACCOMMODATION)).toBe(true);
  });
  it('kinds become three flags', () => {
    expect(M3b.accommodationFlags([])).toEqual(M3b.NO_ACCOMMODATION);
    const off = { applied: true, cameraOff: false, micMonitoringOff: false };
    expect(M3b.accommodationFlags(['screen_reader'])).toEqual(off);
    expect(M3b.accommodationFlags(['no_camera'])).toEqual({ ...off, cameraOff: true });
    expect(M3b.accommodationFlags(['no_voice', 'assistive_input'])).toEqual({
      ...off,
      micMonitoringOff: true,
    });
  });
  it('the encrypted text has one length whatever was declared, and reads back (security review M4)', () => {
    const at = new Date(T0);
    const all = Array.from({ length: 16 }, (_v, n) =>
      M3b.AccommodationKind.options.filter((_k, i) => (n >> i) & 1),
    );
    const texts = all.map((kinds) => M3b.encodeDeclaration(kinds, at));
    expect(new Set(texts).size).toBe(16);
    expect(new Set(texts.map((t) => t.length))).toEqual(new Set([31]));
    expect(texts.map((t) => M3b.decodeDeclaration(t)?.kinds)).toEqual(all);
    expect(M3b.decodeDeclaration(texts[3]!)?.declaredAt).toBe(T0);
    for (const bad of ['', '["no_camera"]', texts[0]!.slice(1), `${texts[0]!} `]) {
      expect(M3b.decodeDeclaration(bad)).toBeNull();
    }
  });
  it('what the gateway stores next to the ciphertext gives nothing away either (W0-23)', () => {
    expect(Object.keys(M3b.AccommodationDeclareGatewayIn.shape).sort()).toEqual([
      ...['declarationId', 'extraTime', 'keyVersion', 'lobbyToken', 'payloadCt'],
    ]);
  });
  it('nothing but the declare request can name an accommodation (B-10, W0-19)', () => {
    const { PhotoSkippedReason, EvidenceEventLineV3 } = Candidate;
    expect(PhotoSkippedReason.options).toEqual(['camera_denied', 'no_camera', 'declined']);
    const skip = { kind: 'voice.skip', item: 1, gseq: 1, streamId: id(8), t: 1, tServer: T0 };
    expect(ok(EvidenceEventLineV3, { ...skip, nSha256: HEX })).toBe(true);
    expect(ok(EvidenceEventLineV3, { ...skip, nSha256: HEX, reason: 'accommodation' })).toBe(false);
  });
  const req = { declarationId: id(1), kinds: ['no_camera'], extraTime: { pct: 50, choice: 'ask' } };
  it('a declaration names each kind once, and one of four amounts', () => {
    expect(ok(M3b.AccommodationsReq, req)).toBe(true);
    expect(ok(M3b.AccommodationsReq, { ...req, kinds: [], extraTime: null })).toBe(true);
    for (const bad of [
      { kinds: ['no_camera', 'no_camera'] },
      { kinds: ['dyslexia'] },
      { reason: 'x' },
      { extraTime: { pct: 30, choice: 'ask' } },
      { extraTime: { pct: 25, choice: 'auto' } },
      { grantedPct: 100 },
      { declarationId: undefined },
    ]) {
      expect(ok(M3b.AccommodationsReq, { ...req, ...bad }), JSON.stringify(bad)).toBe(false);
    }
  });
  it('an answer that names no maximum is still one, from api and from the edge (RE6-2)', () => {
    const out = { extraTime: null, flags: M3b.NO_ACCOMMODATION };
    expect(M3b.AccommodationsRes.parse(out)).toEqual(out);
    const rpc = { ...out, flags: null, extraTimeAutoMaxPct: 0 };
    expect(M3b.M3bRpcSchemas.accommodationDeclare.out.parse(rpc)).toEqual(rpc);
  });
  it('a pending request has no granted amount and a decided one always has', () => {
    const base = { requestedPct: 50, decisionDueAt: T0 };
    for (const status of M3b.ExtraTimeStatus.options) {
      const state = (grantedPct: number | null) =>
        ok(M3b.ExtraTimeState, { ...base, status, grantedPct });
      expect([state(null), state(25)]).toEqual(
        status === 'pending' ? [true, false] : [false, true],
      );
    }
  });
});

describe('events', () => {
  const at = { seq: 3, t: 100 };
  const manifest = {
    ...at,
    ...{ kind: 'answer.voice', item: 2, n: NONCE, attempt: 1, bytes: 9000, durationMs: 9500 },
    ...{ mime: MIME, chunkSha256: [HEX, HEX], endedBy: 'stop', prepUsedMs: 4000, ttfsMs: 800 },
    onsetMethod: 'energy-v1',
  };
  const good = [
    { ...at, kind: 'voice.start', item: 2, n: NONCE, attempt: 1, mime: MIME },
    manifest,
    { ...at, kind: 'voice.fail', item: 2, attempt: 1, reason: 'track_ended' },
    { ...at, kind: 'voice.skip', item: 2, n: NONCE, reason: 'mic_unavailable' },
    { ...at, kind: 'scratch.text', p: 0, d: 0, i: 'note' },
    { ...at, kind: 'diary.entry', entry: 'stepped_away' },
    { ...at, kind: 'help.open' },
    { ...at, kind: 'help.close' },
    { ...at, kind: 'nudge.shown', nudgeNo: 3, key: 'fullscreen_exit' },
    { ...at, kind: 'nudge.corrected', nudgeNo: 1 },
  ];
  const stored = (event: object): StoredSessionEvent => {
    const { seq, t, ...body } = event as { seq: number; t: number };
    return {
      ...{ gseq: 9, streamId: id(8), seq, t, tServer: Date.parse(T0) },
      body: body as StoredSessionEvent['body'],
    };
  };

  it.each(good)('$kind parses, and today’s edge contract still refuses it (W0-9)', (event) => {
    expect(ok(Candidate.ClientEventV3, event)).toBe(true);
    expect(ok(Candidate.ClientEvent, event)).toBe(false);
    expect(ok(Candidate.ClientEventV3, { ...event, extra: 1 })).toBe(false);
  });
  it('the M3a events parse unchanged', () => {
    for (const event of [
      { ...at, kind: 'heartbeat' },
      { ...at, kind: 'signal', sig: 'paste', item: 1, len: 4 },
      { ...at, kind: 'answer.text', item: 1, p: 0, d: 0, i: 'x', n: NONCE },
    ]) {
      expect(Candidate.ClientEventV3.parse(event)).toEqual(event);
    }
  });
  it.each([
    ['a third attempt', { attempt: 3 }],
    ['no chunk', { chunkSha256: [] }],
    ['too many chunks', { chunkSha256: Array(voiceChunksMax(300) + 1).fill(HEX) }],
    ['too many bytes', { bytes: VOICE_POLICY_V1.assembledMaxBytes + 1 }],
    ['a type the DO does not store', { mime: 'audio/webm' }],
    ['no nonce', { n: undefined }],
    ['a transcript', { text: 'hello' }],
  ])('a manifest with %s is refused', (_name, patch) => {
    expect(ok(Candidate.ClientEventV3, { ...manifest, ...patch })).toBe(false);
  });
  it('a fourth nudge, an unstorable scratch text and a free diary text are refused', () => {
    for (const bad of [
      { ...at, kind: 'nudge.shown', nudgeNo: 4, key: 'fullscreen_exit' },
      { ...at, kind: 'scratch.text', p: 0, d: 0, i: 'a\u0000' },
      { ...at, kind: 'scratch.text', p: 0, d: 0, i: 'x'.repeat(M3b.SCRATCH_MAX_CHARS + 1) },
      { ...at, kind: 'diary.entry', entry: 'my sister came in' },
    ]) {
      expect(ok(Candidate.ClientEventV3, bad)).toBe(false);
    }
  });

  it('each kind has an evidence line but the manifest and the scratchpad, and no line has content', () => {
    for (const event of good) {
      const line = evidenceLineOf(stored(event));
      const none = event.kind === 'answer.voice' || event.kind === 'scratch.text';
      expect(line === null, event.kind).toBe(none);
      expect(JSON.stringify(line)).not.toContain(NONCE);
      expect(JSON.stringify(line)).not.toMatch(/accommodation|mic_unavailable/);
      expect(eventLeaf(stored(event), LEAF_KEY)).toMatch(/^[0-9a-f]{64}$/);
      if (line !== null) expect(Candidate.EvidenceEventLineV3.parse(line)).toEqual(line);
    }
  });
  it('the leaf of a manifest and of a scratch edit covers their content', () => {
    const other = { ...manifest, chunkSha256: [HEX, 'b'.repeat(64)] };
    expect(eventLeaf(stored(other), LEAF_KEY)).not.toBe(eventLeaf(stored(manifest), LEAF_KEY));
    const scratch = (i: string) =>
      eventLeaf(stored({ ...at, kind: 'scratch.text', p: 0, d: 0, i }), LEAF_KEY);
    expect(scratch('a')).not.toBe(scratch('b'));
  });
  it('a leaf without a line cannot be guessed from the file: it is salted with the key of the session (P11)', () => {
    const other = 'b'.repeat(64);
    const edit = { ...at, kind: 'scratch.text' as const, p: 0, d: 0, i: 'a' };
    for (const event of [manifest, edit, ...good]) {
      const lined = evidenceLineOf(stored(event)) !== null;
      const same = eventLeaf(stored(event), LEAF_KEY) === eventLeaf(stored(event), other);
      expect(same, event.kind).toBe(lined);
    }
  });
  it('the chain takes the M3b transitions with their names, and no text', () => {
    const entry = (kind: string, data: object) => ok(ChainEntry, { n: 2, kind, at: T0, data });
    const recording = { sectionId: id(5), position: 2, attempt: 1, chunks: 3, bytes: 9000 };
    expect(entry('voice_complete', recording)).toBe(true);
    expect(entry('retake', { sectionId: id(5), position: 2, failure: 'no_audio' })).toBe(true);
    expect(entry('settle', { complete: 2, incomplete: 1 })).toBe(true);
    expect(entry('withdraw', {}) && entry('withdraw_after_end', {})).toBe(true);
    expect(entry('retake', { failure: 'i did not like it' })).toBe(false);
    expect(entry('withdraw', { reason: 'no_audio' })).toBe(false);
  });
});

const section = (n: number, patch: object = {}) => ({
  ...{ id: id(70 + n), title: `Section ${n}`, position: n, format: 'voice' },
  ...{ navigation: 'forward_only', shuffleItems: false, shuffleOptions: false },
  draw: { count: 1, strata: [] },
  ...patch,
});
const voiceItem = (n: number, patch: object = {}) => ({
  ...{ sectionId: id(71), itemVersionId: id(100 + n), itemId: id(200 + n), kind: 'voice' },
  ...{ prompt: 'Describe your day.', prepSeconds: 30, maxAnswerSeconds: 90, exposureAtPublish: 0 },
  ...patch,
});
const pkg = (patch: object = {}) => ({
  ...{ v: 3, testVersionId: id(50), rulesetVersionId: id(51), title: 'Voice test' },
  ...{ language: 'hi', durationSeconds: 1800, heartbeatSeconds: 10 },
  ...{ signalCatalogVersion: 'd1-signals-v1', captureSignals: [] },
  sections: [section(1)],
  items: [voiceItem(1), voiceItem(2)],
  ...patch,
});

describe('TestPackageV3 (B-15)', () => {
  it('accepts a voice pool, and v2 stays v2', () => {
    expect(ok(Candidate.TestPackageV3, pkg())).toBe(true);
    expect(ok(Candidate.TestPackageV2, pkg())).toBe(false);
    expect(ok(Candidate.TestPackageV2, pkg({ v: 2 }))).toBe(false);
    expect(keysMatching(Candidate.TestPackageV3, /^key$|answer(?!Seconds)|rubric|weight/i)).toEqual(
      keysMatching(Candidate.TestPackageV2, /^key$|answer|rubric|weight/i),
    );
  });
  it.each([
    ['no spare item for a retake', { items: [voiceItem(1)] }],
    ['a voice section that serves every item', { sections: [section(1, { draw: null })] }],
    ['free navigation', { sections: [section(1, { navigation: 'free' })] }],
    ['a paste rule', { sections: [section(1, { pasteRule: 'blocked' })] }],
    ['no preparation time', { items: [voiceItem(1, { prepSeconds: undefined }), voiceItem(2)] }],
    ['an answer of over 300 s', { items: [voiceItem(1, { maxAnswerSeconds: 301 }), voiceItem(2)] }],
    ['a character limit', { items: [voiceItem(1, { maxChars: 10 }), voiceItem(2)] }],
    [
      'a written item with voice times',
      { sections: [section(1, { format: 'written', pasteRule: 'blocked' })] },
    ],
    [
      'over 100 rows with every retake',
      {
        sections: [section(1, { draw: { count: 51, strata: [] } })],
        items: Array.from({ length: 60 }, (_v, i) => voiceItem(i)),
      },
    ],
  ])('refuses %s', (_name, patch) => {
    expect(ok(Candidate.TestPackageV3, pkg(patch))).toBe(false);
  });
});

describe('served item, view and start answer', () => {
  const served = {
    ...{ position: 1, kind: 'voice', sectionId: id(71), prompt: 'Describe your day.' },
    ...{ prepSeconds: 30, maxAnswerSeconds: 90, attempt: 1, servedAt: T0, nonce: NONCE },
  };
  const conn = { policyId: 'conn-v1', creditedSeconds: 0, creditedResumes: 0 };
  const voice = { position: 1, attempt: 1, state: 'open', retakeOffered: false };
  const view = {
    ...{ v: 3, sessionId: id(30), state: 'in_progress', serverNow: T0, startedAt: T0 },
    ...{ deadlineAt: T1, connectivity: { ...conn, creditMaxSeconds: 1800, resumesMax: 3 } },
    ...{ streamId: id(31), heartbeatSeconds: 10, title: 'Voice test', answers: [] },
    sections: [
      {
        ...{ id: id(71), title: 'Speaking', position: 1, format: 'voice' },
        ...{ navigation: 'forward_only', state: 'open' },
      },
    ],
    items: [{ position: 1, sectionId: id(71), kind: 'voice', servedAt: T0 }],
    voice: [voice],
    ...{ extraTimeSeconds: 450, nudgesShown: 0, accommodationFlags: M3b.NO_ACCOMMODATION },
  };
  it('a voice item has its times and attempt; the other kinds are v2’s', () => {
    expect(ok(Candidate.ServedItemV3, served)).toBe(true);
    expect(ok(Candidate.ServedItemV2, served)).toBe(false);
    for (const patch of [{ attempt: 3 }, { prepSeconds: undefined }, { options: [] }]) {
      expect(ok(Candidate.ServedItemV3, { ...served, ...patch })).toBe(false);
    }
  });
  it('a view may bring the candidate’s own notes back, up to their limit (Q49)', () => {
    const attach = Candidate.SessionAttachResV3;
    expect(ok(attach, { view: { ...view, scratch: 'x'.repeat(M3b.SCRATCH_MAX_CHARS) } })).toBe(
      true,
    );
    const over = { ...view, scratch: 'x'.repeat(M3b.SCRATCH_MAX_CHARS + 1) };
    expect(ok(attach, { view: over })).toBe(false);
    expect(ok(attach, { view, extra: 1 })).toBe(false);
  });
  it('the v3 view lists voice attempts, except when it is suspended', () => {
    expect(Candidate.SessionViewV3.parse(view)).toEqual(view);
    expect(ok(Candidate.SessionViewV3, { ...view, voice: undefined })).toBe(false);
    const gone = ['streamId', 'items', 'answers', 'voice'];
    const rest = Object.fromEntries(Object.entries(view).filter(([k]) => !gone.includes(k)));
    const suspended = { ...rest, state: 'suspended_awaiting_reschedule' };
    expect(ok(Candidate.SessionViewV3, suspended)).toBe(true);
    expect(ok(Candidate.SessionViewV3, { ...suspended, voice: [voice] })).toBe(false);
    expect(ok(Candidate.SessionViewV3, { ...view, state: 'withdrawn' })).toBe(false);
  });
  it('a start answers a view, a receipt with or without a settle grant, or the withdrawn state', () => {
    const grant = { sessionToken: JWS, expiresAt: T1 };
    const receipt = { receiptRef: 'ABCD1234', submittedAt: T1 };
    const start = Candidate.SessionStartResM3b;
    expect(ok(start, { ...grant, view })).toBe(true);
    const over = { state: 'submitted', sessionId: id(9), receipt };
    expect(ok(start, over)).toBe(true);
    expect(ok(start, { ...over, settle: grant })).toBe(true);
    expect(ok(start, { ...over, settle: { ...grant, voice: [voice] } })).toBe(true);
    expect(ok(start, { ...over, settle: { ...grant, voice: null } })).toBe(false);
    expect(ok(start, { ...over, settle: { ...grant, voice: [{ ...voice, sound: 'x' }] } })).toBe(
      false,
    );
    expect(ok(start, { ...over, sessionId: undefined })).toBe(false); // M3a FX-6
    expect(ok(start, { state: 'withdrawn' })).toBe(true);
    expect(ok(start, { state: 'withdrawn', ...grant })).toBe(false);
    expect(ok(start, { state: 'withdrawn', receipt })).toBe(false);
  });
});

describe('mirrors', () => {
  const recording = {
    ...{ sectionId: id(71), position: 1, attempt: 1, itemVersionId: id(101), bytes: 9000 },
    ...{ r2Key: `media/${id(1)}/x`, sha256: HEX, durationMs: 9500, mime: MIME, complete: true },
    ...{ failure: null, prepUsedMs: 1, ttfsMs: null, durationUnverified: false, overLength: false },
    ...{ firstChunkAt: T0, lastChunkAt: T0, chunksAfterEnd: 0 },
  };
  it('a complete recording has a key and a hash', () => {
    expect(ok(M3b.VoiceMirror, recording)).toBe(true);
    const lost = { ...recording, r2Key: null, sha256: null, bytes: 0 };
    expect(ok(M3b.VoiceMirror, { ...lost, complete: false, failure: 'no_audio' })).toBe(true);
    expect(ok(M3b.VoiceMirror, lost)).toBe(false);
    expect(ok(M3b.VoiceMirror, { ...recording, sha256: null })).toBe(false);
    // media_objects refuses an empty object, so a message may not name one.
    expect(ok(M3b.VoiceMirror, { ...recording, bytes: 0 })).toBe(false);
  });

  const row = (patch: object = {}) => ({
    ...{ position: 1, itemVersionId: id(101), servedAt: T0, sectionId: id(71) },
    ...patch,
  });
  const retake = {
    ...row({ itemVersionId: id(103), attempt: 2, retakeOf: id(101) }),
    retakeReason: 'no_audio',
  };
  const check = (served: object[]) => () =>
    Candidate.checkMirrorV2({
      poolSectionIds: [id(71)],
      draws: [{ sectionId: id(71), itemVersionIds: [id(101)], itemVariantIds: [null] }],
      served,
    } as unknown as Candidate.SessionMirrorMessageV2);
  it('a retake is outside every draw and names what it replaces at the same place (B-18)', () => {
    expect(check([row(), retake])).not.toThrow();
    for (const bad of [
      [retake],
      [row(), { ...retake, position: 2 }],
      [row(), { ...retake, sectionId: id(72) }],
      [row(), { ...retake, retakeOf: id(103) }],
      [row(), { ...retake, itemVersionId: id(101) }],
      [row(), { ...retake, retakeReason: undefined }],
      [row({ retakeOf: id(103) })],
    ]) {
      expect(check(bad)).toThrow(/retake_without_original/);
    }
  });

  const authority = {
    ...{ policyId: 'conn-v1', creditedSeconds: 0, creditedResumes: 0, reloginCount: 0 },
    ...{ amnestyRelogins: 0, streamCount: 1, outageCount: 0, outageSecondsSum: 0 },
    ...{ outagesNearThreshold: 0, pausedEditRefusals: 0, nonceMismatches: 0, clockRegressions: 0 },
    ...{
      chainHead: HEX,
      chainLength: 4,
      lastEventSeq: 9,
      suspendedAt: null,
      outages: [],
      tails: [],
    },
  };
  const ids = {
    ...{ v: 1, mirrorSeq: 3, sessionId: id(60), orgId: id(42), invitationId: id(41) },
    ...{ testVersionId: id(50), rulesetVersionId: id(51), consentId: id(61) },
    ...{ receiptRef: 'ABCD1234', startedAt: T0, deadlineAt: T1, authority },
    ...{ extraTimeSeconds: 450, accommodationApplied: true, device: M3b.DEVICE_CHECK_UNKNOWN },
  };
  const draws = {
    poolSectionIds: [id(71)],
    draws: [{ sectionId: id(71), itemVersionIds: [id(101)], itemVariantIds: [null] }],
  };
  const withdrawn = {
    ...{ ...ids, jobKind: 'session_withdrawn', state: 'withdrawn', withdrawnAt: T1 },
    ...{ served: [row()], ...draws, voice: [recording], diary: [], photo: null, lastEventSeq: 9 },
    photoSkippedReason: 'declined',
    nudges: [{ nudgeNo: 1, key: 'fullscreen_exit', shownAt: T0, endedAt: null }],
    evidence: { eventsKey: 'e', eventsSha256: HEX, chainKey: 'c', chainSha256: HEX },
  };
  const suspended = {
    ...{ ...ids, jobKind: 'session_progress', kind: 'suspend' },
    ...{ state: 'suspended_awaiting_reschedule', served: [row()], voice: [recording], ...draws },
  };

  it('a suspended or withdrawn session’s rows come with their draws, or not at all (W0-20)', () => {
    const rowsOf = (message: object) =>
      Candidate.servedRowsOf(message as unknown as Candidate.SessionProgressMessage);
    expect(Candidate.SessionProgressMessage.parse(suspended)).toEqual(suspended);
    for (const message of [suspended, withdrawn]) {
      expect(rowsOf(message)).toEqual({ served: [row()], ...draws });
      expect(() => rowsOf({ ...message, draws: undefined })).toThrow(/served_missing_from_draw/);
      expect(() => rowsOf({ ...message, poolSectionIds: undefined })).toThrow(/served_missing/);
      const foreign = [row({ itemVersionId: id(9) })];
      expect(() => rowsOf({ ...message, served: foreign })).toThrow(/served_missing_from_draw/);
    }
    // A start message, and a package v1 session, whose rows have no section.
    expect(rowsOf({ ...ids, kind: 'start' })).toBeNull();
    const v1Row = { position: 1, itemVersionId: id(101), servedAt: T0 };
    expect(rowsOf({ ...withdrawn, served: [v1Row], draws: undefined })).toBeNull();
  });

  it('a suspended session’s message may name its start photo, and nothing about why there is none', () => {
    const photo = {
      ...{ key: `media/${id(1)}/${id(2)}/start_photo.jpg`, sha256: HEX, bytes: 9000 },
      ...{ mime: 'image/jpeg', blurredOnDevice: true },
    };
    for (const value of [undefined, null, photo]) {
      expect(ok(Candidate.SessionProgressMessage, { ...suspended, photo: value })).toBe(true);
    }
    const clear = { ...photo, blurredOnDevice: false };
    expect(ok(Candidate.SessionProgressMessage, { ...suspended, photo: clear })).toBe(false);
    expect(Object.keys(Candidate.SessionProgressMessage.shape)).not.toContain('photoSkippedReason');
  });

  it('a withdrawn session’s message is of no kind that starts a result (rules 1, 2)', () => {
    const { SessionWithdrawnMessage, MirrorQueueMessage } = Candidate;
    expect(
      keysMatching(SessionWithdrawnMessage, /submitted|final|score|band|coverage|gaps/i),
    ).toEqual([]);
    expect(SessionWithdrawnMessage.parse(withdrawn)).toEqual(withdrawn);
    expect(ok(SessionWithdrawnMessage, { ...withdrawn, submittedAt: T1 })).toBe(false);
    expect(ok(SessionWithdrawnMessage, { ...withdrawn, state: 'submitted' })).toBe(false);
    expect(MirrorQueueMessage.parse(withdrawn)).toEqual(withdrawn);
    // Never as a mirror that starts a result.
    for (const v of [1, 2]) {
      const asMirror = { ...withdrawn, v, jobKind: 'session_mirror' };
      expect(ok(Candidate.SessionMirrorMessage, asMirror)).toBe(false);
    }
    const v1Row = { position: 1, itemVersionId: id(101), servedAt: T0 };
    const { served } = SessionWithdrawnMessage.shape;
    expect(
      [[v1Row], [row()], [], [{ ...v1Row, answer: 'x' }]].map((rows) => ok(served, rows)),
    ).toEqual([true, true, true, false]);
    expect(SessionWithdrawnMessage.shape.state.value).toBe('withdrawn');
    expect(ok(Candidate.SessionMirrorMessageV1.shape.state, 'withdrawn')).toBe(false);
  });
});

describe('the edge and api (P1 to P3)', () => {
  const ids = { invitationId: id(41), orgId: id(42) };
  it('a portal check and mint name what the code was for; absent means a change of the test time', () => {
    const { portalCheck, portalMint } = Candidate.CandidateRpcSchemas;
    for (const purpose of [undefined, 'manage', 'status']) {
      expect(ok(portalCheck.in, { ...ids, purpose })).toBe(true);
      expect(ok(portalMint.in, { ...ids, nonce: 'N'.repeat(43), purpose })).toBe(true);
    }
    expect(ok(portalCheck.in, { ...ids, purpose: 'lobby' })).toBe(false);
    expect(ok(portalMint.in, { ...ids, nonce: 'N'.repeat(43), purpose: 'lobby' })).toBe(false);
    expect(Candidate.OtpPurpose.options).toEqual(['lobby', 'manage', 'status']);
  });
  it('api says what the lobby needs but never the flags, which only the edge knows (B-10)', () => {
    const out = { lobbyToken: JWS, expiresAt: T1, next: 'consent' };
    const flags = M3b.NO_ACCOMMODATION;
    const rest = {
      uses: { voice: true, microphone: true },
      extraTimeAutoMaxPct: 25,
      accommodationsDeclared: false,
      extraTime: null,
      support: { email: null, whatsapp: null },
    };
    expect(ok(Candidate.LobbyMintRpcOut, out)).toBe(true);
    expect(Candidate.LobbyMintRpcOut.parse({ ...out, lobby: rest }).lobby).toEqual(rest);
    expect(ok(Candidate.LobbyMintRpcOut, { ...out, lobby: { ...rest, flags } })).toBe(false);
  });
});

describe('withdrawal, status and org policies', () => {
  it('a withdrawal needs its literal', () => {
    expect(ok(M3b.WithdrawReq, { confirm: 'withdraw' })).toBe(true);
    for (const bad of [{}, { confirm: true }, { confirm: 'yes' }, null]) {
      expect(ok(M3b.WithdrawReq, bad)).toBe(false);
    }
  });
  const support = { email: 'help@example.test', whatsapp: null };
  const extraTime = { status: 'approved', requestedPct: 50, grantedPct: 50, decisionDueAt: T1 };
  const device = M3b.DEVICE_CHECK_UNKNOWN;
  const lobby = {
    ...{ uses: { voice: true, microphone: true }, extraTimeAutoMaxPct: 25, support },
    ...{ accommodationsDeclared: true, extraTime, flags: null },
  };
  const status = {
    ...{ title: 'Voice test', progress: 'submitted', consentLanguage: 'hi', support },
    ...{ submittedAt: T1, receiptRef: 'ABCD1234', reportDueAt: null, extraTime },
    withdrawal: { status: 'recorded', requestedAt: T1 },
    media: {
      startPhoto: true,
      voiceAnswers: [{ number: 1, attempt: 2, durationMs: 9500, complete: true }],
    },
  };
  const extras = { grantedPct: 25, extraTimeSeconds: 450, flags: M3b.NO_ACCOMMODATION };
  const request = {
    ...{ id: id(1), requestedPct: 50, automaticPct: 25 },
    ...{ status: 'pending', requestedAt: T0, decisionDueAt: T1, decidedAt: null },
  };
  it('the device summary holds nothing worked out from the camera’s picture (W0-26)', () => {
    expect(ok(M3b.DeviceCheckSummary, device)).toBe(true);
    for (const extra of [{ lowLight: true }, { brightness: 3 }, { userAgent: 'x' }]) {
      expect(ok(M3b.DeviceCheckSummary, { ...device, ...extra })).toBe(false);
    }
  });
  const cases: [string, z.ZodType, object, object[]][] = [
    [
      'AccommodationsRes',
      M3b.AccommodationsRes,
      { extraTime, flags: M3b.NO_ACCOMMODATION, extraTimeAutoMaxPct: 10 },
      [{ kinds: [] }, { extraTimeAutoMaxPct: 26 }, { extraTimeAutoMaxPct: null }, { flags: null }],
    ],
    ['LobbyContext', M3b.LobbyContext, lobby, [{ kinds: [] }, { extraTimeAutoMaxPct: 26 }]],
    ['PortalStatusRes', M3b.PortalStatusRes, status, [{ score: 71 }, { progress: 'rejected' }]],
    [
      'SessionStartExtras',
      M3b.SessionStartExtras,
      { ...extras, support, device },
      [{ grantedPct: 101 }, { extraTimeSeconds: 7201 }, { kinds: [] }],
    ],
    [
      'ExtraTimeRequestRow',
      M3b.ExtraTimeRequestRow,
      request,
      // W2-12: a decision needs a percentage and a due time, so not even the invitation is named.
      [
        { candidateEmail: 'a@example.test' },
        { invitationId: id(41) },
        { reason: 'x' },
        { requestedPct: 20 },
      ],
    ],
  ];
  it.each(cases)('%s takes what its screen needs and nothing more', (_name, schema, good, bad) => {
    expect(schema.parse(good)).toEqual(good);
    for (const patch of bad) expect(ok(schema, { ...good, ...patch })).toBe(false);
  });
  it('a grant answers the request as decided by the member, never as pending or decided by the clock', () => {
    const decided = { ...request, status: 'approved', decidedAt: request.requestedAt };
    expect(M3b.ExtraTimeGrantRes.parse(decided)).toEqual(decided);
    expect(ok(M3b.ExtraTimeGrantRes, { ...decided, status: 'denied' })).toBe(true);
    for (const status of ['pending', 'expired', 'auto_approved']) {
      expect(ok(M3b.ExtraTimeGrantRes, { ...decided, status }), status).toBe(false);
    }
    expect(ok(M3b.ExtraTimeGrantRes, { ...decided, decidedAt: null })).toBe(false);
  });
  const policies = {
    ...{ extraTimeAutoMaxPct: 25, fiduciaryName: 'Example Hiring Pvt Ltd', version: 1 },
    grievanceContact: 'grievance@example.test',
    ...{ supportEmail: null, supportWhatsapp: '+911234567890' },
  };
  it('takes an address iff the database does (org_policies CHECKs)', () => {
    const migrations = resolve(import.meta.dirname, '../../..', 'supabase/migrations');
    const file = readdirSync(migrations).filter((f) => f.endsWith('_m3b_candidate.sql'));
    const sql = readFileSync(resolve(migrations, file[0] ?? ''), 'utf8');
    const checks = [...sql.matchAll(/(?:grievance_contact|support_email) ~ '([^']+)'/g)];
    expect(checks.map((m) => m[1])).toEqual([M3b.ORG_EMAIL.source, M3b.ORG_EMAIL.source]);
    for (const refused of [
      "o'brien@example.test",
      'a/b@example.test',
      'a@b',
      'a@ex\u00e4mple.test',
    ]) {
      expect(ok(M3b.OrgPoliciesRes, { ...policies, supportEmail: refused })).toBe(false);
    }
  });
  it('org fields fit the notice and a link', () => {
    expect(M3b.OrgPoliciesRes.parse(policies)).toEqual(policies);
    for (const bad of [
      { extraTimeAutoMaxPct: 26 },
      { fiduciaryName: 'A\nB' },
      { fiduciaryName: '[[never]] A' },
      { fiduciaryName: '{{grievanceContact}}' },
      { fiduciaryName: ' ' },
      { fiduciaryName: 'A\u202e Ltd' },
      { grievanceContact: 'a?subject=x@example.test' },
      { supportEmail: 'not an address' },
      { supportWhatsapp: '+91 12345' },
    ]) {
      expect(ok(M3b.OrgPoliciesRes, { ...policies, ...bad }), JSON.stringify(bad)).toBe(false);
    }
  });
});

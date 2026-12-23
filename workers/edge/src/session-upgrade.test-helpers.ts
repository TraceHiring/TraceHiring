// A session as D1 and M2 stored it, before any M3a field existed (ruling W1-13): shared by session-do.upgrade.test.ts
// (the core on fakes) and session-do.upgrade.real.test.ts (the real SQLite-backed object). The stored shapes are written
// by hand from D1's and M2's session-core.ts (55af7b3, 861bbf4), so a change of today's types cannot change them.
// Synthetic data only.
import { drawSeed } from '@trace/item-delivery';
import { expect } from 'vitest';
import { sha256Hex, sha256HexBytes } from './encoding.js';
import { computeDraw, headerOf, storePackageV2 } from './session-core-v2.js';
import { receiptRefOf } from './session-evidence.js';
import {
  AUTH,
  CONSENT,
  coreHarness,
  DURATION_SECONDS,
  makePackage,
  makePackageV2,
  RULESET,
  TEST_VERSION,
  WRITTEN,
} from './session.test-helpers.js';
import { INVITATION, ORG, SESSION } from './token.test-helpers.js';

const S = 1000;
const MIN = 60 * S;
export const OLD = 'a0a0a0a0-0000-4000-8000-000000000001';
export const STREAM = 'a0a0a0a0-0000-4000-8000-000000000002';
const iso = (at: number) => new Date(at).toISOString();

/** Every meta field M3a added. */
export const M3A_FIELDS = [
  'conn',
  'chain',
  'mirrorSeq',
  'progress',
  'evidenceSeq',
  'closedSections',
  'tailDue',
  'lastTailMirrorAt',
  'tailClosed',
];

export type Mirror = {
  state: string;
  attempts: number;
  nextAt: number | null;
  leaseUntil: number | null;
};

/** What D1 and M2 stored of a session that started `ago` ms before now, two streams, four events, one text answer. */
export const seed = async (
  options: { v2?: boolean; ago?: number; finished?: Mirror; now?: number } = {},
) => {
  const v2 = options.v2 === true;
  const h = await coreHarness(v2 ? makePackageV2({ timed: true }) : undefined);
  if (options.now !== undefined) h.clock.ms = options.now;
  const { kv } = h;
  const startedAt = h.clock.ms - (options.ago ?? 5 * MIN);
  const nonceHash = await sha256Hex(AUTH.nonce);
  const item = v2 ? 1 : WRITTEN;
  if (v2) {
    const pkg = makePackageV2({ timed: true });
    const header = headerOf(pkg);
    storePackageV2(kv, pkg, header);
    const seeds: Record<string, { seed: string; sha256: string }> = {};
    for (const section of pkg.sections) {
      const bytes = await drawSeed(SESSION, section.id);
      seeds[section.id] = {
        seed: [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(''),
        sha256: await sha256HexBytes(bytes),
      };
    }
    kv.put('seeds', seeds);
    const first = header.sections[0];
    if (first === undefined) throw new Error('no section');
    kv.put('draw:00', computeDraw(kv, first));
  } else {
    kv.put('pkg', makePackage());
  }
  const submittedAt = options.finished === undefined ? null : startedAt + 60 * S;
  kv.put('meta', {
    v: 1,
    sessionId: SESSION,
    orgId: ORG,
    invitationId: INVITATION,
    testVersionId: TEST_VERSION,
    rulesetVersionId: RULESET,
    consentId: CONSENT,
    state: submittedAt === null ? 'in_progress' : 'submitted',
    startedAt,
    deadlineAt: startedAt + DURATION_SECONDS * S,
    submittedAt,
    nonceHash: submittedAt === null ? nonceHash : null,
    finalNonceHash: submittedAt === null ? null : nonceHash,
    activeStreamId: STREAM,
    streamCount: 2,
    gseqHw: 4,
    receiptRef: await receiptRefOf(SESSION),
    photo: null,
    photoSkippedReason: 'declined',
    lenMismatch: false,
    replay: submittedAt === null ? null : 'ok',
    coverage: submittedAt === null ? null : { activeMs: 60_000, coveredMs: 20_000 },
    gaps: submittedAt === null ? [] : [{ from: startedAt + 20_000, to: startedAt + 60_000 }],
    mirror: options.finished ?? { state: 'none', attempts: 0, nextAt: null, leaseUntil: null },
    stored: { events: 4, bytes: 600 },
    heartbeats: { tokens: 11, at: startedAt + 12 * S },
    ...(v2 ? { pkgV: 2, finishes: {} } : {}),
  });
  kv.put('served', { [String(item)]: startedAt + S });
  // D1's stream rows: no tLast, tMaxAcked or retiredAt.
  kv.put(`stream:${OLD}`, { hw: 2, openedAt: startedAt });
  kv.put(`stream:${STREAM}`, { hw: 2, openedAt: startedAt + 10 * S });
  const answer = v2
    ? { kind: 'answer.choice', item, option: 'a' }
    : { kind: 'answer.text', item, p: 0, d: 0, i: 'old' };
  const bodies = [
    { streamId: OLD, seq: 1, t: 100, body: answer },
    { streamId: OLD, seq: 2, t: 200, body: { kind: 'heartbeat' } },
    { streamId: STREAM, seq: 1, t: 50, body: { kind: 'signal', sig: 'paste', item, len: 3 } },
    { streamId: STREAM, seq: 2, t: 2_000, body: { kind: 'heartbeat' } },
  ];
  bodies.forEach((event, i) => {
    kv.put(`ev:${String(i + 1).padStart(10, '0')}`, {
      gseq: i + 1,
      ...event,
      tServer: startedAt + (i + 2) * S,
    });
  });
  const state = v2
    ? { kind: 'choice', choice: 'a', gseq: 1 }
    : { kind: 'text', text: 'old', gseq: 1 };
  kv.put(`ans:${item}`, state);
  if (submittedAt !== null) kv.put(`fin:${item}`, state);
  for (const field of M3A_FIELDS) expect(kv.get<object>('meta')).not.toHaveProperty(field);
  return { h, startedAt, deadline: startedAt + DURATION_SECONDS * S, submittedAt, item };
};

/** The D1 events file of `seed` (v1), byte for byte. */
export const d1Events = (startedAt: number): string =>
  [
    `{"gseq":2,"streamId":"${OLD}","t":200,"tServer":"${iso(startedAt + 3 * S)}","kind":"heartbeat"}\n`,
    `{"gseq":3,"streamId":"${STREAM}","t":50,"tServer":"${iso(startedAt + 4 * S)}","kind":"signal","sig":"paste","item":2,"len":3}\n`,
    `{"gseq":4,"streamId":"${STREAM}","t":2000,"tServer":"${iso(startedAt + 5 * S)}","kind":"heartbeat"}\n`,
  ].join('');

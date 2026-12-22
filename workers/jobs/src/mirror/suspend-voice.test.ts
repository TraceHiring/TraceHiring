// AT-M3b-41, second half, and the voice rows of the final mirror (specs/m3b-candidate-experience.md §3.4, SR2-3, B-17, B-18,
// W0-20): `served[]` with its attempts goes into session_items at the place in the section's draw, each recording into
// media_objects under the key built from that place. A suspended session may never send a final message, so its `suspend` and
// `tail` messages bring both. The real guards: db-test/m3b-mirror.db.test.ts.
import type { SessionMirrorMessageV2 } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { inTx, mirrorHandlers, table } from './fake-db.test-helpers.js';
import { createLogger, type Logger } from '@trace/shared/log';
import { runMirror } from './handler.js';
import { runProgress } from './progress.js';
import {
  PHOTO_KEY_V3,
  V3,
  atV3,
  photoV3,
  progressV3,
  servedOf,
  sessionWorldV3,
  voiceKey,
  voiceOf,
  type SessionWorldV3,
} from './world-v3.test-helpers.js';

const progress = (w: SessionWorldV3, m: ReturnType<typeof progressV3>, log?: Logger) =>
  inTx(w.db, m.orgId, mirrorHandlers, (tx) => runProgress(m, { tx, log }));
const captured = (): { log: Logger; events: () => unknown[] } => {
  const lines: string[] = [];
  return {
    log: createLogger({ service: 'jobs', version: 'dev', sink: (l) => lines.push(l) }),
    events: () =>
      lines.map((l) => {
        const { event, orgId, data } = JSON.parse(l) as Record<string, unknown>;
        return { event, orgId, data };
      }),
  };
};
const final = (w: SessionWorldV3, m = w.message) =>
  inTx(w.db, m.orgId, mirrorHandlers, (tx) => runMirror(m, { tx, evidence: w.evidence }));

const items = (w: SessionWorldV3) => {
  const rows = table(w.db, 'session_items');
  const itemOf = (rowId: unknown) => rows.find((r) => r['id'] === rowId)?.['item_version_id'];
  return rows
    .filter((r) => r['section_id'] === V3.sV)
    .map((r) => ({
      item: r['item_version_id'],
      position: r['position'],
      attempt: r['attempt'],
      retakeOf: r['retake_of'] == null ? null : itemOf(r['retake_of']),
      reason: r['retake_reason'] ?? null,
    }));
};
const media = (w: SessionWorldV3) => {
  const rows = table(w.db, 'session_items');
  return table(w.db, 'media_objects').map((r) => ({
    kind: r['kind'],
    key: r['r2_key'],
    item: rows.find((i) => i['id'] === r['session_item_id'])?.['item_version_id'],
    bytes: r['bytes'],
    durationMs: r['duration_ms'],
    complete: r['complete'],
  }));
};

const VOICE_ROWS = [
  { item: V3.v2, position: 1, attempt: 1, retakeOf: null, reason: null },
  { item: V3.v1, position: 2, attempt: 1, retakeOf: null, reason: null },
  { item: V3.v3, position: 1, attempt: 2, retakeOf: V3.v2, reason: 'no_audio' },
];
const VOICE_MEDIA = [
  {
    ...{ kind: 'voice_answer_audio', key: voiceKey(1, 2), item: V3.v3 },
    ...{ bytes: 90_000, durationMs: 21_500, complete: true },
  },
  {
    ...{ kind: 'voice_answer_audio', key: voiceKey(2, 1), item: V3.v1 },
    ...{ bytes: 41_000, durationMs: 10_000, complete: true },
  },
];

describe('a suspended session keeps its audio (AT-M3b-41, SR2-3)', () => {
  it('the suspend message inserts the served rows and the recordings, at their place in the draw', async () => {
    const w = await sessionWorldV3();
    await progress(w, progressV3(w, 'start'));
    expect(table(w.db, 'session_items')).toHaveLength(0);
    expect(await progress(w, progressV3(w, 'suspend', { mirrorSeq: 2 }))).toBe('updated');
    expect(items(w)).toEqual(VOICE_ROWS);
    expect(media(w)).toEqual(VOICE_MEDIA);
    // Nothing of a final message: no answer, report or key.
    for (const t of ['responses', 'reports', 'idempotency_keys']) {
      expect(table(w.db, t)).toHaveLength(0);
    }
  });

  it('also when the suspend message is the first one that arrives', async () => {
    const w = await sessionWorldV3();
    expect(await progress(w, progressV3(w, 'suspend', { mirrorSeq: 2 }))).toBe('inserted');
    expect(items(w)).toEqual(VOICE_ROWS);
  });

  it('a tail message adds the recording that was still uploading and repeats nothing', async () => {
    const w = await sessionWorldV3();
    const uploading = voiceOf().map((v) =>
      v.attempt === 2 ? { ...v, r2Key: null, sha256: null, bytes: 0, complete: false } : v,
    );
    await progress(w, progressV3(w, 'suspend', { mirrorSeq: 2, voice: uploading }));
    expect(media(w)).toEqual([VOICE_MEDIA[1]]);
    expect(await progress(w, progressV3(w, 'tail', { mirrorSeq: 3 }))).toBe('updated');
    expect(items(w)).toEqual(VOICE_ROWS);
    expect(media(w)).toEqual([VOICE_MEDIA[1], VOICE_MEDIA[0]]);
  });

  it('a redelivered suspend and a late one change nothing', async () => {
    const w = await sessionWorldV3();
    await progress(w, progressV3(w, 'tail', { mirrorSeq: 3 }));
    const before = structuredClone(w.db.tables);
    expect(await progress(w, progressV3(w, 'tail', { mirrorSeq: 3 }))).toBe('noop');
    expect(await progress(w, progressV3(w, 'suspend', { mirrorSeq: 2 }))).toBe('noop');
    expect(w.db.tables).toEqual(before);
  });

  it('served rows without their draws are refused, never placed by a guess (W0-20)', async () => {
    const w = await sessionWorldV3();
    const { draws, ...m } = progressV3(w, 'suspend');
    void draws;
    await expect(progress(w, m)).rejects.toThrow(/^progress_invariant_served_missing_from_draw$/);
    expect(table(w.db, 'sessions')).toHaveLength(0);
  });

  it('a package 1 session has no sections in its message and stores its session alone', async () => {
    const w = await sessionWorldV3();
    const { served, draws, poolSectionIds, voice, ...m } = progressV3(w, 'suspend');
    void [served, draws, poolSectionIds, voice];
    expect(await progress(w, m)).toBe('inserted');
    expect(table(w.db, 'session_items')).toHaveLength(0);
  });
});

describe('the start photo of a suspended session (W1-9, D3-DB-1)', () => {
  const photos = (w: SessionWorldV3) =>
    table(w.db, 'media_objects')
      .filter((r) => r['kind'] === 'start_photo')
      .map((r) => r['r2_key']);

  it('is stored once from the suspend message, whatever the tail repeats', async () => {
    const w = await sessionWorldV3();
    await progress(w, progressV3(w, 'suspend', { mirrorSeq: 2, photo: photoV3() }));
    await progress(w, progressV3(w, 'tail', { mirrorSeq: 3, photo: photoV3() }));
    expect(photos(w)).toEqual([PHOTO_KEY_V3]);
  });

  it('or from the tail, and for a package 1 session without served rows', async () => {
    const w = await sessionWorldV3();
    await progress(w, progressV3(w, 'suspend', { mirrorSeq: 2, photo: null }));
    expect(photos(w)).toEqual([]);
    await progress(w, progressV3(w, 'tail', { mirrorSeq: 3, photo: photoV3() }));
    expect(photos(w)).toEqual([PHOTO_KEY_V3]);
    const one = await sessionWorldV3();
    const { served, draws, poolSectionIds, voice, ...m } = progressV3(one, 'suspend');
    void [served, draws, poolSectionIds, voice];
    await progress(one, { ...m, photo: photoV3() });
    expect(photos(one)).toEqual([PHOTO_KEY_V3]);
  });

  it('a running session stores none', async () => {
    const w = await sessionWorldV3();
    await progress(w, progressV3(w, 'start', { photo: photoV3() }));
    expect(photos(w)).toEqual([]);
  });

  it.each([
    ['another key', { key: `${PHOTO_KEY_V3}.other` }],
    ['a hash that is none', { sha256: 'F'.repeat(64) }],
    ['an impossible size', { bytes: 1_500_001 }],
  ])(
    'one with %s is left out and logged by ids; the suspension is stored (D3-DB-2)',
    async (_l, patch) => {
      const w = await sessionWorldV3();
      const c = captured();
      await progress(w, progressV3(w, 'suspend', { photo: photoV3(patch) }), c.log);
      expect(table(w.db, 'sessions')[0]?.['state']).toBe('suspended_awaiting_reschedule');
      expect(photos(w)).toEqual([]);
      expect(c.events()).toEqual([
        { event: 'mirror.photo_not_stored', orgId: V3.org, data: { sessionId: V3.session } },
      ]);
    },
  );
});

describe('a recording that a later message describes differently (D3-DB-4)', () => {
  it.each([
    ['another hash', { sha256: 'c'.repeat(64) }],
    ['another size', { bytes: 41_001 }],
  ])('%s: the stored row stays and the difference is logged by ids only', async (_label, patch) => {
    const w = await sessionWorldV3();
    const c = captured();
    await progress(w, progressV3(w, 'suspend', { mirrorSeq: 2 }), c.log);
    expect(c.events()).toEqual([]);
    const before = structuredClone(table(w.db, 'media_objects'));
    const voice = voiceOf().map((v) => (v.position === 4 ? { ...v, ...patch } : v));
    expect(await progress(w, progressV3(w, 'tail', { mirrorSeq: 3, voice }), c.log)).toBe(
      'updated',
    );
    expect(table(w.db, 'media_objects')).toEqual(before);
    expect(c.events()).toEqual([
      { event: 'mirror.recording_differs', orgId: V3.org, data: { sessionId: V3.session } },
    ]);
  });
});

describe('what a suspend or tail message may not say (D3-SEC-4)', () => {
  it('a pool section the version does not have', async () => {
    const w = await sessionWorldV3();
    table(w.db, 'sections')[1]!['draw_count'] = null;
    await expect(progress(w, progressV3(w, 'suspend'))).rejects.toThrow(/^mirror_bad_draws$/);
    expect(table(w.db, 'sessions')).toHaveLength(0);
  });

  it('that the retake was the first attempt', async () => {
    const w = await sessionWorldV3();
    await progress(w, progressV3(w, 'suspend', { mirrorSeq: 2 }));
    // The same rows at the same places, with the two attempts at position 3 the other way round.
    const swap = (id: string) => (id === V3.v2 ? V3.v3 : id === V3.v3 ? V3.v2 : id);
    const served = servedOf().map((s) => ({
      ...s,
      itemVersionId: swap(s.itemVersionId),
      ...(s.retakeOf === undefined ? {} : { retakeOf: swap(s.retakeOf) }),
    }));
    const draws = [
      { sectionId: V3.sV, itemVersionIds: [V3.v3, V3.v1], itemVariantIds: [null, null] },
    ];
    await expect(
      progress(w, progressV3(w, 'tail', { mirrorSeq: 3, served, draws, voice: [] })),
    ).rejects.toThrow(/^mirror_items_mismatch$/);
  });

  // The first recording stored nothing, so it has no key that would give a wrong place away.
  it.each([
    ['section', { sectionId: V3.sM }],
    ['position', { position: 4 }],
    ['attempt', { attempt: 2 }],
  ])('another %s of a recording than its question was served with', async (_label, patch) => {
    const w = await sessionWorldV3();
    const voice = [{ ...voiceOf()[0]!, ...patch }];
    await expect(progress(w, progressV3(w, 'suspend', { voice }))).rejects.toThrow(
      /^mirror_bad_voice$/,
    );
    expect(table(w.db, 'sessions')).toHaveLength(0);
  });
});

describe('the final mirror of a voice test', () => {
  it('stores both attempts and each recording once; a replay changes nothing', async () => {
    const w = await sessionWorldV3();
    await progress(w, progressV3(w, 'start'));
    await final(w);
    expect(items(w)).toEqual(VOICE_ROWS);
    expect(media(w)).toEqual(VOICE_MEDIA);
    expect(table(w.db, 'responses')).toHaveLength(1);
    const before = structuredClone(w.db.tables);
    await final(w);
    expect(w.db.tables).toEqual(before);
  });

  it('an incomplete recording is stored as incomplete', async () => {
    const w = await sessionWorldV3({
      patch: {
        voice: voiceOf().map((v) =>
          v.position === 4 ? { ...v, complete: false, failure: 'incomplete' as const } : v,
        ),
      },
    });
    await final(w);
    expect(media(w)[1]).toMatchObject({ item: V3.v1, complete: false });
  });

  const broken: [string, Partial<SessionMirrorMessageV2>, string][] = [
    [
      'a key built from the position in the test, not in the draw',
      { voice: voiceOf().map((v) => (v.position === 4 ? { ...v, r2Key: voiceKey(4, 1) } : v)) },
      'mirror_bad_voice',
    ],
    [
      'a recording of an item that was not served there',
      { voice: voiceOf().map((v) => (v.position === 4 ? { ...v, itemVersionId: V3.v4 } : v)) },
      'mirror_bad_voice',
    ],
    [
      'the same attempt twice',
      { voice: [...voiceOf(), ...voiceOf().slice(2)] },
      'mirror_bad_voice',
    ],
    [
      'a retake served at another place than its original',
      {
        served: servedOf().map((s) => (s.attempt === 2 ? { ...s, position: 4 } : s)),
      },
      'mirror_invariant_retake_without_original',
    ],
    [
      'two retakes of one question',
      {
        served: [
          ...servedOf(),
          {
            ...{ position: 3, itemVersionId: V3.v4, servedAt: atV3(250_000), sectionId: V3.sV },
            ...{ attempt: 2 as const, retakeOf: V3.v2, retakeReason: 'corrupt' as const },
          },
        ],
      },
      'mirror_bad_message',
    ],
    [
      'two items at one position without a retake',
      {
        served: servedOf().map((s) => (s.itemVersionId === V3.v1 ? { ...s, position: 3 } : s)),
      },
      'mirror_bad_message',
    ],
  ];
  it.each(broken)('refuses %s and stores nothing', async (_label, patch, code) => {
    const w = await sessionWorldV3({ patch });
    await expect(final(w)).rejects.toThrow(new RegExp(`^${code}$`));
    expect(table(w.db, 'sessions')).toHaveLength(0);
    expect(table(w.db, 'media_objects')).toHaveLength(0);
  });
});

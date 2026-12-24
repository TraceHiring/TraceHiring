// The mirror's stages with the two result sides plugged in (specs/m4-capture-integrity.md §12.2; bridge.md B-1, A4-29): what each side
// does after a final message, and what runs after a progress message. createStages, which hands in today's two results, is
// covered by the tests of before. Synthetic data only.
import { createLogger } from '@trace/shared/log';
import { describe, expect, it } from 'vitest';
import { processBatch } from '../queue/consumer.js';
import { fakeBatch, fakeMessage } from '../queue/test-fixtures.js';
import { inTx, mirrorHandlers, table } from './fake-db.test-helpers.js';
import { stagesOf, type MirrorStagesDeps } from './pipeline.js';
import {
  PHOTO_KEY_V3,
  photoV3,
  progressV3,
  sessionWorldV3,
  type SessionWorldV3,
} from './world-v3.test-helpers.js';

const log = createLogger({ service: 'jobs', version: 'dev', sink: () => undefined });
const setup = (w: SessionWorldV3, hooks: Partial<MirrorStagesDeps> = {}) => {
  const calls: unknown[] = [];
  const stages = stagesOf({
    db: { run: (_stage, orgId, fn) => inTx(w.db, orgId, mirrorHandlers, fn) },
    ...{ evidence: w.evidence, log },
    quality: (m) => Promise.resolve(void calls.push(['quality', m.sessionId])),
    integrity: (m) => Promise.resolve(void calls.push(['integrity', m.sessionId])),
    afterProgress: (ids, stored) => {
      // The row is there already: the hook runs after the commit.
      calls.push(['progress', ids, stored, table(w.db, 'sessions').length]);
      return Promise.resolve();
    },
    ...hooks,
  });
  const deliver = async (body: unknown) => {
    const m = fakeMessage(structuredClone(body));
    await processBatch(fakeBatch([m]), { stages, log });
    return m.acked() === 1 ? 'ack' : m.retried() === 1 ? 'retry' : 'none';
  };
  return { calls, deliver };
};

describe('stagesOf', () => {
  it('a final message: the mirror, then quality, then integrity, and no progress hook', async () => {
    const w = await sessionWorldV3();
    const { calls, deliver } = setup(w);
    expect(await deliver(w.message)).toBe('ack');
    const id = w.message.sessionId;
    expect(calls).toEqual([
      ['quality', id],
      ['integrity', id],
    ]);
  });

  it('a suspension: the hook gets the ids and the stored picture, and no result starts', async () => {
    const w = await sessionWorldV3();
    const { calls, deliver } = setup(w);
    const message = progressV3(w, 'suspend', { mirrorSeq: 2, photo: photoV3() });
    expect(await deliver(message)).toBe('ack');
    const { orgId, sessionId, rulesetVersionId } = message;
    const pictures = message.photo == null ? [] : [PHOTO_KEY_V3];
    const stored = { outcome: 'inserted', pictures };
    expect(calls).toEqual([['progress', { orgId, sessionId, rulesetVersionId }, stored, 1]]);
    expect(pictures).toHaveLength(1);
  });

  // BR-SEC-4, BR-SPEC-4: the hook hears of what is stored, never of what a message only names.
  it('a picture that no row can hold is not handed on', async () => {
    const w = await sessionWorldV3();
    const { calls, deliver } = setup(w);
    const photo = photoV3({ bytes: 9_000_000 });
    expect(await deliver(progressV3(w, 'suspend', { mirrorSeq: 2, photo }))).toBe('ack');
    expect(table(w.db, 'media_objects').filter((r) => r['kind'] === 'start_photo')).toEqual([]);
    expect(calls).toMatchObject([['progress', {}, { outcome: 'inserted', pictures: [] }, 1]]);
  });

  it('a candidate who withdrew: the picture is stored for the deletion, and not handed on', async () => {
    const w = await sessionWorldV3();
    const { calls, deliver } = setup(w);
    const message = progressV3(w, 'suspend', { mirrorSeq: 2, photo: photoV3() });
    const invitation = table(w.db, 'invitations').find((r) => r['id'] === message.invitationId)!;
    invitation['status'] = 'withdrawn';
    table(w.db, 'withdrawal_requests').push({
      ...{ org_id: message.orgId, invitation_id: message.invitationId },
      ...{ stage: 'lobby', requested_at: message.startedAt },
    });
    expect(await deliver(message)).toBe('ack');
    expect(table(w.db, 'media_objects').some((r) => r['kind'] === 'start_photo')).toBe(true);
    expect(calls).toMatchObject([['progress', {}, { outcome: 'inserted', pictures: [] }, 1]]);
  });

  it('a hook that fails: the message is retried, storing it again changes nothing, the hook runs again', async () => {
    const w = await sessionWorldV3();
    let runs = 0;
    const heard: unknown[] = [];
    const { deliver } = setup(w, {
      afterProgress: (_ids, stored) => {
        runs += 1;
        heard.push(stored);
        return runs === 1 ? Promise.reject(new Error('integrity_hook')) : Promise.resolve();
      },
    });
    const message = progressV3(w, 'suspend', { mirrorSeq: 2, photo: photoV3() });
    expect(await deliver(message)).toBe('retry');
    const stored = structuredClone(w.db.tables);
    expect(await deliver(message)).toBe('ack');
    expect([runs, w.db.tables]).toEqual([2, stored]);
    // The second time nothing is stored, and the picture of the first time is still named.
    expect(heard).toEqual([
      { outcome: 'inserted', pictures: [PHOTO_KEY_V3] },
      { outcome: 'noop', pictures: [PHOTO_KEY_V3] },
    ]);
  });

  it('without a hook a progress message ends as before', async () => {
    const w = await sessionWorldV3();
    const { calls, deliver } = setup(w, { afterProgress: undefined });
    expect(await deliver(progressV3(w, 'suspend', { mirrorSeq: 2, photo: photoV3() }))).toBe('ack');
    expect(calls).toEqual([]);
  });
});

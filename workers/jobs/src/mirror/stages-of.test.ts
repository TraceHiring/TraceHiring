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
    const message = progressV3(w, 'suspend', { mirrorSeq: 2 });
    expect(await deliver(message)).toBe('ack');
    const { orgId, sessionId, rulesetVersionId } = message;
    const pictures = message.photo == null ? [] : [PHOTO_KEY_V3];
    expect(calls).toEqual([['progress', { orgId, sessionId, rulesetVersionId }, { pictures }, 1]]);
  });

  it('a hook that fails: the message is retried, storing it again changes nothing, the hook runs again', async () => {
    const w = await sessionWorldV3();
    let runs = 0;
    const { deliver } = setup(w, {
      afterProgress: () => {
        runs += 1;
        return runs === 1 ? Promise.reject(new Error('integrity_hook')) : Promise.resolve();
      },
    });
    const message = progressV3(w, 'suspend', { mirrorSeq: 2 });
    expect(await deliver(message)).toBe('retry');
    const stored = structuredClone(w.db.tables);
    expect(await deliver(message)).toBe('ack');
    expect([runs, w.db.tables]).toEqual([2, stored]);
  });

  it('without a hook a progress message ends as before', async () => {
    const w = await sessionWorldV3();
    const { calls, deliver } = setup(w, { afterProgress: undefined });
    expect(await deliver(progressV3(w, 'suspend', { mirrorSeq: 2 }))).toBe('ack');
    expect(calls).toEqual([]);
  });
});

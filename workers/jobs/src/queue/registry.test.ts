// How the two result sides reach this Worker's database, bucket and queues (specs/m4-capture-integrity.md §12.2; bridge.md §9): each
// its own, and nothing of the other's. Synthetic data only.
import { IntegrityQueueMessage } from '@trace/shared/contracts/m4';
import { ScoringQueueMessage } from '@trace/shared/contracts/m5';
import type { ErrorReporter, SerializedError } from '@trace/shared/log';
import type {
  IntegrityContext,
  QualityContext,
  SideRegistration,
} from '@trace/shared/stage-registry';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BINDING_UNAVAILABLE } from './handlers.js';
import type { OpenStage } from './stage-db.js';
import { ORG_ID, RULESET_ID, SESSION_ID, mirrorKey, validMessage } from './test-fixtures.js';

// The contexts the registry hands to the two sides, seen from the inside.
const given = vi.hoisted(() => ({
  quality: [] as unknown[],
  integrity: [] as unknown[],
  env: [] as object[],
}));
vi.mock('../quality/register.js', async (original) => {
  const real = await original<typeof import('../quality/register.js')>();
  return {
    ...real,
    registerQuality: (
      env: Parameters<typeof real.registerQuality>[0],
      ctx: QualityContext<ScoringQueueMessage>,
    ) => {
      given.quality.push(ctx);
      given.env.push(env);
      return real.registerQuality(env, ctx);
    },
  };
});
vi.mock('../integrity/register.js', async (original) => {
  const real = await original<typeof import('../integrity/register.js')>();
  return {
    ...real,
    registerIntegrity: (ctx: IntegrityContext<IntegrityQueueMessage>) => {
      given.integrity.push(ctx);
      return real.registerIntegrity(ctx);
    },
  };
});
const { registryFor } = await import('./registry.js');

const ids = { orgId: ORG_ID, sessionId: SESSION_ID, rulesetVersionId: RULESET_ID };
const env = (extra: Record<string, unknown> = {}): Env =>
  ({ VERSION: 'dev', TRACE_ENV: 'dev', ...extra }) as unknown as Env;
const queue = () => {
  const sent: unknown[][] = [];
  return { sent, send: (...args: unknown[]) => Promise.resolve(void sent.push(args)) };
};
const bucket = (objects: Record<string, string> = {}) => {
  const calls: string[] = [];
  return {
    calls,
    get: (key: string) => {
      calls.push(`get ${key}`);
      const text = objects[key];
      return Promise.resolve(text === undefined ? null : { text: () => Promise.resolve(text) });
    },
    put: (key: string) => Promise.resolve(void calls.push(`put ${key}`)),
    delete: (key: string) => Promise.resolve(void calls.push(`delete ${key}`)),
  };
};
/** The registry over these bindings, with both contexts. */
const build = (
  bindings: Record<string, unknown> = {},
  open?: OpenStage,
  reporter?: ErrorReporter,
) => {
  const registry = registryFor(env(bindings), open, reporter);
  return {
    registry,
    quality: given.quality.at(-1) as QualityContext<ScoringQueueMessage>,
    integrity: given.integrity.at(-1) as IntegrityContext<IntegrityQueueMessage>,
  };
};
beforeEach(() => {
  given.quality.length = given.integrity.length = 0;
});

describe('the logins', () => {
  it('quality.afterMirror opens the quality login, integrity.afterMirror the integrity login', async () => {
    const opened: unknown[] = [];
    const { registry } = build({}, (_env, stage, orgId) => {
      opened.push([stage, orgId]);
      return Promise.reject(new TypeError('stop_before_sql'));
    });
    const run = (side: Pick<SideRegistration<unknown>, 'afterMirror'>) =>
      expect(side.afterMirror(validMessage())).rejects.toThrow('stop_before_sql');
    await run(registry.quality.registration);
    await run(registry.integrity.registration);
    expect(opened).toEqual([
      ['quality', ORG_ID],
      ['integrity', ORG_ID],
    ]);
  });

  it('a lost connection reaches a side as db_unavailable, its own error as it is', async () => {
    const lost: OpenStage = () => Promise.reject(new Error('Network connection lost.'));
    await expect(
      build({}, lost).quality.db.run('quality', ORG_ID, () => Promise.resolve()),
    ).rejects.toThrow(/^db_unavailable$/);
    const fine: OpenStage = (_env, _stage, _org, fn) =>
      fn({ query: () => Promise.resolve([]) as never });
    await expect(
      build({}, fine).integrity.db.run('integrity', ORG_ID, () =>
        Promise.reject(new Error('integrity_own_code')),
      ),
    ).rejects.toThrow(/^integrity_own_code$/);
  });
});

describe('the queues', () => {
  it('notifyIntegrity sends ids and the cause, nothing else', async () => {
    const [mine, theirs] = [queue(), queue()];
    const { quality } = build({ SCORING_QUEUE: mine, INTEGRITY_QUEUE: theirs });
    const more = { ...ids, score: 80, meetsCutoff: true };
    await quality.notifyIntegrity(more, 'quality');
    const body = { v: 1, jobKind: 'integrity_band', ...ids, cause: 'quality' };
    expect(theirs.sent).toEqual([[body, { contentType: 'json' }]]);
    expect(IntegrityQueueMessage.parse(body)).toEqual(body);
    expect(mine.sent).toEqual([]);
  });

  it('each side sends to its own queue, with a delay the queue takes', async () => {
    const [scoring, integrity] = [queue(), queue()];
    const c = build({ SCORING_QUEUE: scoring, INTEGRITY_QUEUE: integrity });
    const score: ScoringQueueMessage = { v: 1, jobKind: 'scoring_fast', ...ids };
    await c.quality.send(score, { delaySeconds: 60 });
    await c.registry.quality.send(score);
    expect(scoring.sent).toEqual([
      [score, { contentType: 'json', delaySeconds: 60 }],
      [score, { contentType: 'json' }],
    ]);
    const band: IntegrityQueueMessage = { v: 1, jobKind: 'media_check', ...ids, cause: 'final' };
    await c.integrity.send(band, { delaySeconds: 0 });
    expect(integrity.sent).toEqual([[band, { contentType: 'json', delaySeconds: 0 }]]);
    for (const delaySeconds of [-1, 0.5, 43_201, Number.NaN]) {
      await expect(c.quality.send(score, { delaySeconds })).rejects.toThrow('quality_bad_delay');
      await expect(c.integrity.send(band, { delaySeconds })).rejects.toThrow('integrity_bad_delay');
    }
    expect([scoring.sent.length, integrity.sent.length]).toEqual([2, 1]);
  });

  it('without a queue binding both fail closed', async () => {
    const { quality, integrity } = build();
    const score: ScoringQueueMessage = { v: 1, jobKind: 'scoring_final', ...ids };
    await expect(quality.send(score)).rejects.toThrow(BINDING_UNAVAILABLE);
    await expect(quality.notifyIntegrity(ids, 'fact')).rejects.toThrow(BINDING_UNAVAILABLE);
    await expect(
      integrity.send({ v: 1, jobKind: 'match_keys', ...ids, cause: 'final' }),
    ).rejects.toThrow(BINDING_UNAVAILABLE);
  });
});

describe('the bucket', () => {
  const SHA = 'a'.repeat(64);
  it('a transcript key outside its prefix never reaches the bucket', async () => {
    const files = bucket();
    const { transcripts } = build({ EVIDENCE: files }).quality;
    const folder = `sessions/${ORG_ID}/${SESSION_ID}`;
    for (const key of [
      `${folder}/final.json`,
      `${folder}/transcripts/`,
      `${folder}/transcripts/../final.json`,
      `${folder}/transcripts/a/b.json`,
      // BR-SEC-2: another org's, and another session's.
      `sessions/${RULESET_ID}/${SESSION_ID}/transcripts/a.json`,
      `sessions/${ORG_ID}/${RULESET_ID}/transcripts/a.json`,
      `media/${ORG_ID}/${SESSION_ID}/transcripts/a.json`,
      `/${folder}/transcripts/a.json`,
      'transcripts/a.json',
    ]) {
      await expect(transcripts.put(ids, key, '{}', SHA), key).rejects.toThrow(
        'quality_transcript_key_refused',
      );
      await expect(transcripts.get(ids, key), key).rejects.toThrow(
        'quality_transcript_key_refused',
      );
    }
    expect(files.calls).toEqual([]);
    const key = `${folder}/transcripts/2-1.json`;
    await transcripts.put(ids, key, '{}', SHA);
    expect(await transcripts.get(ids, key)).toBeNull();
    expect(files.calls).toEqual([`put ${key}`, `get ${key}`]);
  });

  it('nor a delete outside media/<org>/<session>', async () => {
    const files = bucket();
    const { pictures } = build({ EVIDENCE: files }).integrity;
    const other = '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b999';
    for (const key of [
      `media/${ORG_ID}/${other}/start_photo.jpg`,
      `media/${other}/${SESSION_ID}/start_photo.jpg`,
      `media/${ORG_ID}/${SESSION_ID}/`,
      `media/${ORG_ID}/${SESSION_ID}/../${other}/start_photo.jpg`,
      `media/${ORG_ID}/${SESSION_ID}/a/b/c.jpg`,
      `sessions/${ORG_ID}/${SESSION_ID}/events.ndjson`,
      // BR-SEC-1: only the kinds of picture; a spoken answer lies in the same folder.
      `media/${ORG_ID}/${SESSION_ID}/voice/${RULESET_ID}-2-1.webm`,
      `media/${ORG_ID}/${SESSION_ID}/other/3.jpg`,
      `media/${ORG_ID}/${SESSION_ID}/flag_clip/3.jpg`,
      `media/${ORG_ID}/${SESSION_ID}/snapshot_still/a.jpg`,
      `media/${ORG_ID}/${SESSION_ID}/start_photo.png`,
    ]) {
      await expect(pictures.delete(ids, key), key).rejects.toThrow('integrity_picture_key_refused');
    }
    expect(files.calls).toEqual([]);
    const refused = [
      ...['start_photo.jpg', 'snapshot_still/3.jpg', 'server_still/7.jpg'],
      ...['flag_still/9.jpg', 'flag_clip/15.frames'],
    ].map((name) => `media/${ORG_ID}/${SESSION_ID}/${name}`);
    for (const key of refused) await pictures.delete(ids, key);
    expect(files.calls).toEqual(refused.map((key) => `delete ${key}`));
  });

  it('without the bucket binding every use fails closed', async () => {
    const { quality, integrity } = build();
    const transcript = `sessions/${ORG_ID}/${SESSION_ID}/transcripts/1.json`;
    const picture = `media/${ORG_ID}/${SESSION_ID}/start_photo.jpg`;
    await expect(quality.transcripts.get(ids, transcript)).rejects.toThrow(BINDING_UNAVAILABLE);
    await expect(integrity.pictures.delete(ids, picture)).rejects.toThrow(BINDING_UNAVAILABLE);
    await expect(integrity.storedMirror(ids)).rejects.toThrow(BINDING_UNAVAILABLE);
    const probe = `sessions/${ORG_ID}/${SESSION_ID}/probe.json`;
    await expect(quality.evidence.get(ids, probe)).rejects.toThrow(BINDING_UNAVAILABLE);
  });

  // BR-SPEC-2 (rule 1): the scoring side reads the spoken answers and the last question of one session, and nothing else.
  it('a key of the events never reaches the bucket from the quality side', async () => {
    const files = bucket();
    const { evidence } = build({ EVIDENCE: files }).quality;
    const mine = `sessions/${ORG_ID}/${SESSION_ID}`;
    const voice = (org: string, session: string, name = `${RULESET_ID}-2-1.webm`) =>
      `media/${org}/${session}/voice/${name}`;
    for (const key of [
      ...['events.ndjson', 'edits.ndjson', 'mirror.json', 'final.json', 'chain.ndjson'].map(
        (name) => `${mine}/${name}`,
      ),
      ...[`${mine}/integrity-input.json`, `${mine}/warmup.json`, `${mine}/x/../probe.json`],
      `sessions/${ORG_ID}/${RULESET_ID}/probe.json`,
      `sessions/${RULESET_ID}/${SESSION_ID}/probe.json`,
      ...[voice(RULESET_ID, SESSION_ID), voice(ORG_ID, RULESET_ID)],
      ...[voice(ORG_ID, SESSION_ID, 'a.webm'), voice(ORG_ID, SESSION_ID, '../start_photo.jpg')],
      `media/${ORG_ID}/${SESSION_ID}/start_photo.jpg`,
    ]) {
      for (const read of [evidence.get, evidence.head]) {
        await expect(read(ids, key), key).rejects.toThrow('quality_evidence_key_refused');
      }
    }
    expect(files.calls).toEqual([]);
    const allowed = [
      `${mine}/probe.json`,
      voice(ORG_ID, SESSION_ID),
      voice(ORG_ID, SESSION_ID, `${RULESET_ID}-12-2.m4a`),
      voice(ORG_ID, SESSION_ID, `${RULESET_ID}-2-1-follow-up.webm`),
    ];
    for (const key of allowed) expect(await evidence.get(ids, key)).toBeNull();
    expect(files.calls).toEqual(allowed.map((key) => `get ${key}`));
  });

  it('storedMirror: the final message of exactly these ids, else null', async () => {
    const key = mirrorKey(ORG_ID, SESSION_ID);
    const read = (text?: string, asked = ids) =>
      build({ EVIDENCE: bucket(text === undefined ? {} : { [key]: text }) }).integrity.storedMirror(
        asked,
      );
    const message = validMessage();
    expect(await read(JSON.stringify(message))).toEqual(message);
    expect(await read()).toBeNull();
    expect(await read('no json')).toBeNull();
    expect(await read(JSON.stringify({ ...message, jobKind: 'session_progress' }))).toBeNull();
    const foreign = { ...message, orgId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b999' };
    expect(await read(JSON.stringify(foreign))).toBeNull();
    const ruleset = '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b998';
    expect(await read(JSON.stringify(message), { ...ids, rulesetVersionId: ruleset })).toBeNull();
  });
});

describe('the reporter (BR-SPEC-1)', () => {
  it('each side can report an error without throwing it, redacted and with the release', () => {
    const seen: [SerializedError, { release: string } | undefined][] = [];
    const { quality, integrity } = build({}, undefined, {
      capture: (error, ctx) => seen.push([error, ctx]),
    });
    class DailyLimitError extends Error {
      override readonly name = 'DailyLimitError';
    }
    quality.report(new DailyLimitError('quality_daily_limit'));
    integrity.report(new Error('integrity_note'));
    expect(seen.map(([e, ctx]) => [e.name, ctx])).toEqual([
      ['DailyLimitError', { release: 'dev' }],
      ['Error', { release: 'dev' }],
    ]);
    // A reporter that fails never stops the job.
    const broken = build({}, undefined, {
      capture: () => {
        throw new Error('reporter down');
      },
    });
    expect(() => broken.quality.report(new Error('quality_note'))).not.toThrow();
  });
});

// Rule 1: what the scoring side is given is the whole of what it can reach. The bucket itself would open the events to it.
describe('the settings of the quality side', () => {
  it('are its own by name, and no binding, login or key of anything else', () => {
    const all = [
      'EVIDENCE',
      'FINGERPRINT_KEY',
      'INTEGRITY_QUEUE',
      'JOBS_INTEGRITY_DB',
      'SCORING_QUEUE',
    ];
    const mine = [
      ...['TRACE_ENV', 'GRADER_KIND', 'GRADER_RPM', 'GRADER_TPM', 'SCORING_ORG_DAILY_CALLS'],
      ...['BEDROCK_AWS_ACCESS_KEY_ID', 'BEDROCK_AWS_SECRET_ACCESS_KEY'],
    ];
    build(Object.fromEntries([...all, ...mine].map((name) => [name, 'synthetic'])));
    expect(Object.keys(given.env.at(-1) ?? {}).sort()).toEqual(mine.sort());
  });
});

describe('the fingerprint key', () => {
  it('reaches the integrity side alone, and an empty one is none', () => {
    const key = ['synthetic', 'key'].join('-');
    const c = build({ FINGERPRINT_KEY: key });
    expect(c.integrity.fingerprintKey).toBe(key);
    expect(JSON.stringify(c.quality)).not.toContain(key);
    expect(build({ FINGERPRINT_KEY: '' }).integrity.fingerprintKey).toBeNull();
    expect(build().integrity.fingerprintKey).toBeNull();
  });
});

// The real stages and the sweep's database part, built from the invocation env (spec d1 §5.1, §11; lead wiring).
// Each stage opens its own connection as its own worker role with the message's org as the job org; the sweep runs
// with no org, each list on the login of its side; a missing evidence binding fails closed. The grader: quality/register.test.ts.
import type { SqlTx } from '@trace/shared/jobs';
import type { SerializedError } from '@trace/shared/log';
import { describe, expect, it, vi } from 'vitest';
import { DRAFTING_NOT_IMPLEMENTED, draftingConsumer } from '../drafting/stub.js';
import { MEMBERS_NOT_IMPLEMENTED, membersConsumer } from '../members/stub.js';
import { MESSAGES_NOT_IMPLEMENTED, messagesConsumer } from '../messaging/stub.js';
import { BINDING_UNAVAILABLE } from './handlers.js';
import {
  ORG_ID,
  fakeBatch,
  fakeMessage,
  validMessage,
  validProgress,
  validWithdrawn,
} from './test-fixtures.js';
import type { StageDbName } from './stage-db.js';
import {
  QUEUE_KINDS,
  UNKNOWN_QUEUE,
  dispatchQueue,
  markSweptFor,
  pendingStagesFor,
  queueKindOf,
  stagesFor,
  unavailableEvidence,
  type OpenStage,
  type QueueConsumer,
  type QueueKind,
} from './wiring.js';

const recorder = () => {
  const opened: { stage: StageDbName; orgId: string | null }[] = [];
  const open: OpenStage = (_env, stage, orgId) => {
    opened.push({ stage, orgId });
    // A TypeError, our own bug, is never classed as a database outage (mirror/pipeline.ts isDbUnavailable), so the
    // sentinel comes back as it is; an unknown plain Error from opening would rightly be db_unavailable.
    return Promise.reject(new TypeError('stop_before_sql'));
  };
  return { opened, open };
};

const env = (extra: Record<string, unknown> = {}): Env =>
  ({ VERSION: 'dev', SENTRY_DSN_WORKERS: '', TRACE_ENV: 'dev', ...extra }) as unknown as Env;

describe('stagesFor', () => {
  it('opens each stage as its own worker role with the message org as the job org', async () => {
    const { opened, open } = recorder();
    const stages = stagesFor(env(), open);
    const message = validMessage();
    for (const name of ['mirror', 'quality', 'integrity'] as const) {
      await expect(stages[name](message)).rejects.toThrow('stop_before_sql');
    }
    expect(opened).toEqual([
      { stage: 'mirror', orgId: ORG_ID },
      { stage: 'quality', orgId: ORG_ID },
      { stage: 'integrity', orgId: ORG_ID },
    ]);
  });
});

// M3a §3.7 (replaces the Wave 0 placeholder that refused every progress message): the progress stage opens its own
// transaction on the mirror's login as trace_worker (stage-db.ts STAGE_DB.progress), with the message org.
describe('stagesFor: progress (M3a §3.7)', () => {
  it('opens the progress stage with the message org as the job org', async () => {
    const { opened, open } = recorder();
    await expect(stagesFor(env(), open).progress(validProgress())).rejects.toThrow(
      'stop_before_sql',
    );
    expect(opened).toEqual([{ stage: 'progress', orgId: ORG_ID }]);
  });
});

// M3b W0-10: the last message of a withdrawn session, on the mirror's login as trace_worker.
describe('stagesFor: withdrawn (M3b W0-10)', () => {
  it('opens the withdrawn stage with the message org as the job org', async () => {
    const { opened, open } = recorder();
    await expect(stagesFor(env(), open).withdrawn(validWithdrawn())).rejects.toThrow(
      'stop_before_sql',
    );
    expect(opened).toEqual([{ stage: 'withdrawn', orgId: ORG_ID }]);
  });
});

describe('pendingStagesFor', () => {
  it('reads the three lists, each as the sweep stage of its side, with no job org', async () => {
    const { opened, open } = recorder();
    await expect(pendingStagesFor(10, env(), open)).rejects.toThrow('stop_before_sql');
    expect(opened).toEqual([
      { stage: 'sweep', orgId: null },
      { stage: 'scoring_sweep', orgId: null },
      { stage: 'integrity_sweep', orgId: null },
    ]);
  });

  // The three lists as the database answers them; a list named in `broken` cannot be read.
  const lists = (broken: readonly StageDbName[] = []): OpenStage => {
    const of: Partial<Record<StageDbName, string>> = {
      sweep: 'session_mirror',
      scoring_sweep: 'quality_score',
      integrity_sweep: 'integrity_band',
    };
    return (_env, stage, _org, fn) => {
      if (broken.includes(stage)) return Promise.reject(new Error('stage_db_unavailable'));
      const row = (n: number) => ({
        ...{ org_id: ORG_ID, session_id: `${stage}-${n}`, ruleset_version_id: ORG_ID },
        stage: of[stage],
      });
      return fn({ query: (() => Promise.resolve([row(1), row(2)])) as SqlTx['query'] });
    };
  };
  const named = (rows: readonly { sessionId: string }[]) => rows.map((r) => r.sessionId);

  it('takes them in turn: one of each, by the name of the stage, up to the limit', async () => {
    expect(named(await pendingStagesFor(4, env(), lists()))).toEqual([
      ...['integrity_sweep-1', 'scoring_sweep-1', 'sweep-1', 'integrity_sweep-2'],
    ]);
  });

  it('one failed list does not hold back the others, and is reported', async () => {
    const line = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const reported: SerializedError[] = [];
    const rows = await pendingStagesFor(9, env(), lists(['scoring_sweep']), {
      capture: (e) => void reported.push(e),
    });
    expect(named(rows)).toEqual(['integrity_sweep-1', 'sweep-1', 'integrity_sweep-2', 'sweep-2']);
    expect(reported.map((e) => e.name)).toEqual(['SweepListError']);
    expect(line.mock.calls.flat().join()).toContain('"list":"quality"');
    line.mockRestore();
  });

  it('two failed lists are two reports; only when none can be read does it reject', async () => {
    const line = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const reported: SerializedError[] = [];
    const tell = { capture: (e: SerializedError) => void reported.push(e) };
    const two = lists(['scoring_sweep', 'integrity_sweep']);
    expect(named(await pendingStagesFor(9, env(), two, tell))).toEqual(['sweep-1', 'sweep-2']);
    expect(reported).toHaveLength(2);
    line.mockRestore();
    const none = lists(['sweep', 'scoring_sweep', 'integrity_sweep']);
    await expect(pendingStagesFor(9, env(), none, tell)).rejects.toThrow('stage_db_unavailable');
    expect(reported).toHaveLength(2);
  });

  it('passes the limit to each of the three functions as a bound parameter', async () => {
    const seen: unknown[][] = [];
    const tx: SqlTx = {
      query: (_text, params = []) => {
        seen.push([...params]);
        return Promise.resolve([]);
      },
    };
    const open: OpenStage = (_e, _s, _o, fn) => fn(tx);
    await expect(pendingStagesFor(7, env(), open)).resolves.toEqual([]);
    expect(seen).toEqual([[7], [7], [7]]);
  });
});

// M3a W1-14: private.sweep_mark, on the sweep's own login with no job org.
describe('markSweptFor', () => {
  const rows = [
    {
      orgId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b001',
      sessionId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b002',
      rulesetVersionId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b003',
      stage: 'quality_score' as const,
    },
  ];

  it('runs as the sweep stage (trace_worker) with no job org', async () => {
    const { opened, open } = recorder();
    await expect(markSweptFor(rows, env(), open)).rejects.toThrow('stop_before_sql');
    expect(opened).toEqual([{ stage: 'sweep', orgId: null }]);
  });

  it('sends the ids and stage as one bound JSON parameter: no time, no ruleset', async () => {
    const seen: { text: string; params: unknown[] }[] = [];
    const tx: SqlTx = {
      query: (text, params = []) => {
        seen.push({ text, params: [...params] });
        return Promise.resolve([]);
      },
    };
    const open: OpenStage = (_e, _s, _o, fn) => fn(tx);
    await expect(markSweptFor(rows, env(), open)).resolves.toBeUndefined();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.text).toBe('select private.sweep_mark($1::text::jsonb) as marked');
    expect(JSON.parse(String(seen[0]?.params[0]))).toEqual([
      { org_id: rows[0]?.orgId, session_id: rows[0]?.sessionId, stage: 'quality_score' },
    ]);
  });
});

describe('evidence fails closed', () => {
  it('without the EVIDENCE binding every read is binding_unavailable', async () => {
    await expect(unavailableEvidence.get('k')).rejects.toThrow(BINDING_UNAVAILABLE);
    await expect(unavailableEvidence.head('k')).rejects.toThrow(BINDING_UNAVAILABLE);
  });
});

// M1 R5-13: one Worker consumes three queues, so queue() dispatches on batch.queue (`<name>-<env>`). The D1 mirror
// path is unchanged; the drafting and member provisioning consumers are stubs until stream A3, and they throw, so
// every message is retried and then dead-lettered (never acked); an unknown queue is an error, never an ack.
describe('dispatchQueue', () => {
  const sides = {
    scoring: () => Promise.reject(new Error('scoring must not run')),
    integrity: () => Promise.reject(new Error('integrity must not run')),
  };
  const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
  const batchOn = (queue: string) => {
    const messages = [fakeMessage(validMessage(), 'a'), fakeMessage(validMessage(), 'b')];
    const counts = { ackAll: 0, retryAll: 0 };
    const batch: MessageBatch<unknown> = {
      ...fakeBatch(messages),
      queue,
      ackAll() {
        counts.ackAll++;
      },
      retryAll() {
        counts.retryAll++;
      },
    };
    return { batch, messages, counts };
  };
  const recorded = () => {
    const seen: [QueueKind, string][] = [];
    const consumer =
      (kind: QueueKind): QueueConsumer =>
      (batch) => {
        seen.push([kind, batch.queue]);
        return Promise.resolve();
      };
    return {
      seen,
      dispatch: dispatchQueue({
        mirror: consumer('mirror'),
        drafting: consumer('drafting'),
        members: consumer('members'),
        messages: consumer('messages'),
        scoring: consumer('scoring'),
        integrity: consumer('integrity'),
      }),
    };
  };

  it('names exactly the three queues of R5-13, the M2 messages queue (R5-9) and the two of the result sides (M4 bridge), each with its own consumer', () => {
    expect(QUEUE_KINDS).toEqual({
      'trace-session-mirror': 'mirror',
      'trace-authoring': 'drafting',
      'trace-admin': 'members',
      'trace-messages': 'messages',
      'trace-scoring': 'scoring',
      'trace-integrity': 'integrity',
    });
    expect(Object.isFrozen(QUEUE_KINDS)).toBe(true);
  });

  it.each([
    ['trace-session-mirror-dev', 'mirror'],
    ['trace-session-mirror-staging', 'mirror'],
    ['trace-session-mirror-test', 'mirror'],
    ['trace-authoring-dev', 'drafting'],
    ['trace-authoring-staging', 'drafting'],
    ['trace-admin-dev', 'members'],
    ['trace-admin-staging', 'members'],
    ['trace-messages-dev', 'messages'],
    ['trace-messages-staging', 'messages'],
    ['trace-scoring-dev', 'scoring'],
    ['trace-scoring-staging', 'scoring'],
    ['trace-integrity-dev', 'integrity'],
    ['trace-integrity-staging', 'integrity'],
  ] as const)('hands a batch of %s to the %s consumer only', async (queue, kind) => {
    expect(queueKindOf(queue)).toBe(kind);
    const r = recorded();
    await r.dispatch(batchOn(queue).batch, env(), ctx);
    expect(r.seen).toEqual([[kind, queue]]);
  });

  it.each([
    'trace-session-mirror',
    'trace-session-mirror-dlq-staging',
    'trace-authoring-dlq-staging',
    'trace-admin-dlq-dev',
    'trace-messages-dlq-staging',
    'trace-scoring-dlq-staging',
    'trace-integrity-dlq-staging',
    'trace-scoring',
    'trace-messages',
    'trace-authoring',
    'trace-admin-staging-old',
    'TRACE-ADMIN-STAGING',
    'trace-quality-staging',
    'trace-evidence-staging',
    'constructor-staging',
    '',
  ])('refuses the unknown queue %j with a constant error and calls no consumer', async (queue) => {
    expect(queueKindOf(queue)).toBeNull();
    const r = recorded();
    const { batch, messages, counts } = batchOn(queue);
    await expect(r.dispatch(batch, env(), ctx)).rejects.toThrow(UNKNOWN_QUEUE);
    expect(r.seen).toEqual([]);
    expect(messages.map((m) => [m.acked(), m.retried()])).toEqual([
      [0, 0],
      [0, 0],
    ]);
    expect(counts).toEqual({ ackAll: 0, retryAll: 0 });
  });

  it('keeps the D1 mirror path: the mirror consumer gets the very batch, env and ctx', async () => {
    const got: unknown[] = [];
    const mirror: QueueConsumer = (b, e, c) => {
      got.push(b, e, c);
      return Promise.resolve();
    };
    const dispatch = dispatchQueue({
      mirror,
      drafting: draftingConsumer,
      members: membersConsumer,
      messages: messagesConsumer,
      ...sides,
    });
    const { batch } = batchOn('trace-session-mirror-staging');
    const e = env();
    await dispatch(batch, e, ctx);
    expect(got).toHaveLength(3);
    expect(got[0]).toBe(batch);
    expect(got[1]).toBe(e);
    expect(got[2]).toBe(ctx);
  });

  it.each([
    ['trace-authoring-staging', DRAFTING_NOT_IMPLEMENTED],
    ['trace-admin-staging', MEMBERS_NOT_IMPLEMENTED],
  ])(
    'the %s stub acks nothing and throws, so every message goes to retry and then the DLQ',
    async (queue, code) => {
      const dispatch = dispatchQueue({
        mirror: () => Promise.reject(new Error('mirror must not run')),
        drafting: draftingConsumer,
        members: membersConsumer,
        messages: messagesConsumer,
        ...sides,
      });
      const { batch, messages, counts } = batchOn(queue);
      await expect(dispatch(batch, env(), ctx)).rejects.toThrow(code);
      expect(code).toMatch(/_not_implemented_until_stream_a3$/);
      expect(messages.map((m) => [m.acked(), m.retried()])).toEqual([
        [0, 0],
        [0, 0],
      ]);
      expect(counts).toEqual({ ackAll: 0, retryAll: 0 });
    },
  );

  // M2 R5-9: the trace-messages consumer is a stub until stream B3; nothing produces to the queue before then.
  it('the trace-messages stub acks nothing and throws, so every message goes to retry and then the DLQ', async () => {
    const dispatch = dispatchQueue({
      mirror: () => Promise.reject(new Error('mirror must not run')),
      drafting: draftingConsumer,
      members: membersConsumer,
      messages: messagesConsumer,
      ...sides,
    });
    const { batch, messages, counts } = batchOn('trace-messages-staging');
    await expect(dispatch(batch, env(), ctx)).rejects.toThrow(MESSAGES_NOT_IMPLEMENTED);
    expect(MESSAGES_NOT_IMPLEMENTED).toBe('messages_not_implemented_until_stream_b3');
    expect(messages.map((m) => [m.acked(), m.retried()])).toEqual([
      [0, 0],
      [0, 0],
    ]);
    expect(counts).toEqual({ ackAll: 0, retryAll: 0 });
  });
});

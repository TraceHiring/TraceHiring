// Sweep (spec d1 §5.1 "Sweep (L-18)", §7.1): the cron asks the database which sessions have a stage
// missing (private.sweep_pending, injected here as pendingStages), reads each session's mirror.json
// from R2 and re-enqueues that message. The consumer's stages are idempotent, so a re-enqueue is safe.
import { createLogger } from '@trace/shared/log';
import type { MirrorQueueMessage, SessionMirrorMessage } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SWEEP_LIMIT,
  NOT_IMPLEMENTED_SWEEP,
  SWEEP_MARK_EVERY,
  notImplementedPendingStages,
  r2TextReader,
  runSweep,
  type PendingStage,
} from './sweep.js';
import {
  mirrorKey,
  ORG_ID,
  RULESET_ID,
  SESSION_ID,
  validMessage,
  validProgress,
  validWithdrawn,
} from './test-fixtures.js';

const row = (patch: Partial<PendingStage> = {}): PendingStage => ({
  orgId: ORG_ID,
  sessionId: SESSION_ID,
  rulesetVersionId: RULESET_ID,
  stage: 'session_mirror',
  ...patch,
});

const setup = (
  rows: readonly unknown[],
  files: Record<string, string | null> = {},
  sendError?: Error,
) => {
  const limits: number[] = [];
  const reads: string[] = [];
  const sent: MirrorQueueMessage[] = [];
  const marks: PendingStage[][] = [];
  const lines: string[] = [];
  const deps = {
    pendingStages: (limit: number) => {
      limits.push(limit);
      return Promise.resolve(rows as readonly PendingStage[]);
    },
    readMirror: (key: string) => {
      reads.push(key);
      return Promise.resolve(files[key] ?? null);
    },
    send: (message: MirrorQueueMessage) => {
      if (sendError !== undefined) return Promise.reject(sendError);
      sent.push(message);
      return Promise.resolve();
    },
    mark: (listed: readonly PendingStage[]) => {
      marks.push([...listed]);
      return Promise.resolve();
    },
    log: createLogger({ service: 'jobs', version: 'dev', sink: (line) => lines.push(line) }),
  };
  return { deps, limits, reads, sent, marks, lines };
};

const fileFor = (msg: SessionMirrorMessage = validMessage()): Record<string, string> => ({
  [mirrorKey(msg.orgId, msg.sessionId)]: JSON.stringify(msg),
});

describe('runSweep', () => {
  it('re-enqueues the message stored in mirror.json for a pending row', async () => {
    const { deps, reads, sent } = setup([row()], fileFor());

    const result = await runSweep(deps);

    expect(reads).toEqual([mirrorKey(ORG_ID, SESSION_ID)]);
    expect(sent).toEqual([validMessage()]);
    expect(result).toEqual({ pending: 1, enqueued: 1, skipped: 0 });
  });

  it('passes the limit to pendingStages: the default, or the injected one', async () => {
    const first = setup([]);
    await runSweep(first.deps);
    expect(first.limits).toEqual([DEFAULT_SWEEP_LIMIT]);

    const second = setup([]);
    await runSweep({ ...second.deps, limit: 7 });
    expect(second.limits).toEqual([7]);
  });

  it('does nothing and logs nothing when no stage is pending', async () => {
    const { deps, reads, sent, lines } = setup([]);

    expect(await runSweep(deps)).toEqual({ pending: 0, enqueued: 0, skipped: 0 });
    expect(reads).toEqual([]);
    expect(sent).toEqual([]);
    expect(lines).toEqual([]);
  });

  it('sends one message for a session with several pending stages', async () => {
    const { deps, sent } = setup(
      [row({ stage: 'quality_score' }), row({ stage: 'integrity_band' })],
      fileFor(),
    );

    const result = await runSweep(deps);

    expect(sent).toHaveLength(1);
    expect(result).toEqual({ pending: 2, enqueued: 1, skipped: 0 });
  });

  it('handles each (session, ruleset) on its own', async () => {
    const otherSession = validMessage({
      sessionId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0aa',
      jobKey: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0aa:session_mirror:' + RULESET_ID,
    });
    const { deps, sent } = setup([row(), row({ sessionId: otherSession.sessionId })], {
      ...fileFor(),
      ...fileFor(otherSession),
    });

    await runSweep(deps);

    expect(sent.map((m) => m.sessionId)).toEqual([SESSION_ID, otherSession.sessionId]);
  });

  it('skips a row whose mirror.json is missing, logs ids only, and carries on', async () => {
    const other = validMessage({ sessionId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0aa' });
    const { deps, sent, lines } = setup(
      [row(), row({ sessionId: other.sessionId })],
      fileFor(other),
    );

    const result = await runSweep(deps);

    expect(sent).toEqual([other]);
    expect(result).toEqual({ pending: 2, enqueued: 1, skipped: 1 });
    expect(lines).toHaveLength(2); // the skip and the summary
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 'warn',
      service: 'jobs',
      event: 'sweep.mirror_missing',
      orgId: ORG_ID,
      data: { sessionId: SESSION_ID, stage: 'session_mirror' },
    });
  });

  // Built at run time so no PII-shaped literal sits in the repo.
  const email = (): string => ['pat', 'example.test'].join('@');

  it.each([
    ['not JSON', '{not json'],
    ['JSON of the wrong shape', JSON.stringify({ hello: 'world' })],
    ['a message with an unknown field', JSON.stringify({ ...validMessage(), extra: 1 })],
    ['an array', '[]'],
  ])('skips an invalid mirror.json (%s) without logging its content', async (_label, content) => {
    const poisoned = content.replace(/\}$/, `,"note":"${email()}"}`);
    for (const text of [content, poisoned]) {
      const { deps, sent, lines } = setup([row()], { [mirrorKey(ORG_ID, SESSION_ID)]: text });

      const result = await runSweep(deps);

      expect(sent).toEqual([]);
      expect(result).toEqual({ pending: 1, enqueued: 0, skipped: 1 });
      expect(JSON.parse(lines[0] ?? '')).toMatchObject({
        event: 'sweep.mirror_invalid',
        data: { sessionId: SESSION_ID, stage: 'session_mirror' },
      });
      const out = lines.join('\n');
      expect(out).not.toContain(email());
      expect(out).not.toContain('hello');
      expect(out).not.toContain('extra');
    }
  });

  it('skips a mirror.json that belongs to another session, org or ruleset', async () => {
    for (const patch of [
      { sessionId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0aa' },
      { orgId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0bb' },
      { rulesetVersionId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0cc' },
    ]) {
      const { deps, sent, lines } = setup([row()], {
        [mirrorKey(ORG_ID, SESSION_ID)]: JSON.stringify(validMessage(patch)),
      });

      const result = await runSweep(deps);

      expect(sent).toEqual([]);
      expect(result.skipped).toBe(1);
      expect(JSON.parse(lines[0] ?? '')).toMatchObject({ event: 'sweep.mirror_mismatch' });
    }
  });

  it('skips a row with a malformed id before touching R2 (no path built from it)', async () => {
    const { deps, reads, sent, lines } = setup([
      row({ sessionId: '../../other/final' }),
      row({ orgId: 'x/y' }),
      { orgId: ORG_ID },
      null,
    ]);

    const result = await runSweep(deps);

    expect(reads).toEqual([]);
    expect(sent).toEqual([]);
    expect(result).toEqual({ pending: 4, enqueued: 0, skipped: 4 });
    expect(lines.join('\n')).not.toContain('../');
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ event: 'sweep.row_invalid' });
  });

  it('keeps sweeping after a failed send, then throws a constant error so it is reported', async () => {
    const { deps, reads, lines } = setup(
      [row(), row({ sessionId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0aa' })],
      {
        ...fileFor(),
        ...fileFor(validMessage({ sessionId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0aa' })),
      },
      new Error(`queue down for ${email()}`),
    );

    await expect(runSweep(deps)).rejects.toThrow('sweep_enqueue_failed');

    expect(reads).toHaveLength(2);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 'error',
      event: 'sweep.enqueue_failed',
    });
    expect(lines.join('\n')).not.toContain(email());
  });

  it('treats a failing R2 read like a failed send, not a missing file', async () => {
    const { deps } = setup([row()], fileFor());
    const readMirror = () => Promise.reject(new Error('r2 down'));

    await expect(runSweep({ ...deps, readMirror })).rejects.toThrow('sweep_enqueue_failed');
  });

  it('lets a pendingStages failure through (the database is down)', async () => {
    const { deps } = setup([]);
    const pendingStages = () => Promise.reject(new Error('db down'));

    await expect(runSweep({ ...deps, pendingStages })).rejects.toThrow('db down');
  });
});

// M3a W1-19: private.sweep_pending lists a session only long after its last possible moment, so one with nothing usable
// in R2 is lost unless a person acts: the session's own object still holds it.
describe('runSweep: a session with nothing to replay reaches a person (M3a W1-19)', () => {
  const other = '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0aa';
  const reported = async (rows: readonly unknown[], files: Record<string, string> = {}) => {
    const errors: string[] = [];
    const { deps, sent, marks } = setup(rows, files);
    await runSweep({ ...deps, report: (e) => errors.push(`${e.name}:${e.message}`) });
    return { errors, sent, marks };
  };

  it.each([
    ['neither file', {}],
    ['a file that is no message', { [mirrorKey(ORG_ID, SESSION_ID)]: '{not json' }],
    [
      "another session's message",
      { [mirrorKey(ORG_ID, SESSION_ID)]: JSON.stringify(validMessage({ sessionId: other })) },
    ],
  ])('%s: one report, which names nobody, and the row is still marked', async (_label, files) => {
    const { errors, marks } = await reported([row()], files);
    expect(errors).toEqual(['SessionStrandedError:']);
    expect(marks).toEqual([[row()]]);
  });

  it('one report for a whole sweep, however many sessions it is about, and the others are still sent', async () => {
    const ids = ['a1', 'a2', 'a3'].map((end) => `3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0${end}`);
    const message = validMessage();
    const { errors, sent } = await reported(
      [...ids.map((sessionId) => row({ sessionId })), row()],
      fileFor(message),
    );
    expect(errors).toEqual(['SessionStrandedError:']);
    expect(sent).toEqual([message]);
  });

  it('is reported before the rows are marked: a run cut short in between must not hide the session for 3 hours', async () => {
    const order: string[] = [];
    const { deps } = setup([row()]);
    await runSweep({
      ...deps,
      report: () => order.push('report'),
      mark: () => {
        order.push('mark');
        return Promise.resolve();
      },
    });
    expect(order).toEqual(['report', 'mark']);
  });

  it('a failed read or send and a failed mark have names of their own: a message never reaches Sentry', async () => {
    const { deps } = setup([row()], fileFor(validMessage()));
    const failed = { ...deps, send: () => Promise.reject(new Error('queue down')) };
    await expect(runSweep(failed)).rejects.toMatchObject({
      name: 'SweepEnqueueError',
      message: 'sweep_enqueue_failed',
    });
    const unmarked = { ...deps, mark: () => Promise.reject(new Error('db down')) };
    await expect(runSweep(unmarked)).rejects.toMatchObject({
      name: 'SweepMarkError',
      message: 'sweep_mark_failed',
    });
  });

  it('no report when everything was sent, nothing was listed, or a read failed (that has its own error)', async () => {
    expect((await reported([row()], fileFor(validMessage()))).errors).toEqual([]);
    expect((await reported([])).errors).toEqual([]);
    const { deps } = setup([row()]);
    const errors: string[] = [];
    await expect(
      runSweep({
        ...deps,
        readMirror: () => Promise.reject(new Error('r2 down')),
        report: (e) => errors.push(`${e.name}:${e.message}`),
      }),
    ).rejects.toThrow('sweep_enqueue_failed');
    expect(errors).toEqual([]);
  });
});

describe('notImplementedPendingStages', () => {
  it('rejects with a constant error until stream R2 backs it with private.sweep_pending', async () => {
    await expect(notImplementedPendingStages(10)).rejects.toThrow(NOT_IMPLEMENTED_SWEEP);
  });
});

describe('r2TextReader', () => {
  const bucket = (objects: Record<string, string>) =>
    ({
      get: (key: string) =>
        Promise.resolve(
          key in objects ? { text: () => Promise.resolve(objects[key] ?? '') } : null,
        ),
    }) as unknown as R2Bucket;

  it('returns the object text, or null when the key is absent', async () => {
    const read = r2TextReader(bucket({ 'a/b.json': '{"x":1}' }));

    expect(await read('a/b.json')).toBe('{"x":1}');
    expect(await read('missing.json')).toBeNull();
  });
});

// M3a §3.7 (A-24), §4.3: a session with no mirror.json may have been suspended; its latest progress message sits in
// suspend.json and is replayed instead. The final (mirror.json) wins when both exist.
describe('runSweep: suspend.json (M3a)', () => {
  const suspendKey = (orgId: string, sessionId: string): string =>
    `sessions/${orgId}/${sessionId}/suspend.json`;
  const suspended = validProgress({
    mirrorSeq: 4,
    kind: 'suspend',
    state: 'suspended_awaiting_reschedule',
    authority: { ...validProgress().authority, suspendedAt: '2026-10-15T09:40:00.000Z' },
  });

  it('replays suspend.json when there is no mirror.json', async () => {
    const { deps, reads, sent } = setup([row()], {
      [suspendKey(ORG_ID, SESSION_ID)]: JSON.stringify(suspended),
    });

    const result = await runSweep(deps);

    expect(reads).toEqual([mirrorKey(ORG_ID, SESSION_ID), suspendKey(ORG_ID, SESSION_ID)]);
    expect(sent).toEqual([suspended]);
    expect(result).toEqual({ pending: 1, enqueued: 1, skipped: 0 });
  });

  it('mirror.json wins when both exist (suspend.json is not read)', async () => {
    const { deps, reads, sent } = setup([row()], {
      ...fileFor(),
      [suspendKey(ORG_ID, SESSION_ID)]: JSON.stringify(suspended),
    });

    await runSweep(deps);

    expect(reads).toEqual([mirrorKey(ORG_ID, SESSION_ID)]);
    expect(sent).toEqual([validMessage()]);
  });

  // M3b W0-10: a withdrawn session writes its last message to mirror.json, like every final one.
  it('replays the last message of a withdrawn session from mirror.json', async () => {
    const { deps, sent } = setup([row()], {
      [mirrorKey(ORG_ID, SESSION_ID)]: JSON.stringify(validWithdrawn()),
      [suspendKey(ORG_ID, SESSION_ID)]: JSON.stringify(suspended),
    });
    expect(await runSweep(deps)).toEqual({ pending: 1, enqueued: 1, skipped: 0 });
    expect(sent).toEqual([validWithdrawn()]);
  });

  it('a progress message in mirror.json is still invalid: only a final one belongs there', async () => {
    const { deps, sent, lines } = setup([row()], {
      [mirrorKey(ORG_ID, SESSION_ID)]: JSON.stringify(suspended),
    });
    expect((await runSweep(deps)).skipped).toBe(1);
    expect(sent).toEqual([]);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ event: 'sweep.mirror_invalid' });
  });

  it('an invalid suspend.json is skipped without logging its content', async () => {
    const { deps, sent, lines } = setup([row()], {
      [suspendKey(ORG_ID, SESSION_ID)]: JSON.stringify({ ...suspended, note: 'secret words' }),
    });

    const result = await runSweep(deps);

    expect(sent).toEqual([]);
    expect(result.skipped).toBe(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ event: 'sweep.mirror_invalid' });
    expect(lines.join('\n')).not.toContain('secret words');
  });

  it('a suspend.json of another session, org or ruleset is skipped', async () => {
    for (const patch of [
      { sessionId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0aa' },
      { orgId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0bb' },
      { rulesetVersionId: '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0cc' },
    ]) {
      const { deps, sent, lines } = setup([row()], {
        [suspendKey(ORG_ID, SESSION_ID)]: JSON.stringify({ ...suspended, ...patch }),
      });

      const result = await runSweep(deps);

      expect(sent).toEqual([]);
      expect(result.skipped).toBe(1);
      expect(JSON.parse(lines[0] ?? '')).toMatchObject({ event: 'sweep.mirror_mismatch' });
    }
  });

  it('a row with neither file is skipped as missing', async () => {
    const { deps, sent, lines } = setup([row()]);

    const result = await runSweep(deps);

    expect(sent).toEqual([]);
    expect(result.skipped).toBe(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ event: 'sweep.mirror_missing' });
  });
});

// Spec m3a W1-14: a row that was replayed, or that has nothing to replay, is marked, so private.sweep_pending leaves it
// out for 3 hours. A row whose R2 read or send failed is not: the next minute's sweep tries it again.
describe('runSweep: sweep marks (M3a W1-14)', () => {
  const OTHER = '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0aa';

  it('marks rows after their messages were sent, a few in one call', async () => {
    const other = validMessage({ sessionId: OTHER });
    const { deps, marks } = setup([row(), row({ sessionId: OTHER })], {
      ...fileFor(),
      ...fileFor(other),
    });
    const order: string[] = [];

    await runSweep({
      ...deps,
      send: (m) => Promise.resolve(void order.push(`send:${m.sessionId}`)),
      mark: (rows) => {
        order.push('mark');
        return deps.mark(rows);
      },
    });

    expect(order).toEqual([`send:${SESSION_ID}`, `send:${OTHER}`, 'mark']);
    expect(marks).toEqual([[row(), row({ sessionId: OTHER })]]);
  });

  it('marks every listed stage of a session, not only the one that sent the message', async () => {
    const rows = [row({ stage: 'quality_score' }), row({ stage: 'integrity_band' })];
    const { deps, sent, marks } = setup(rows, fileFor());

    await runSweep(deps);

    expect(sent).toHaveLength(1);
    expect(marks).toEqual([rows]);
  });

  it.each([
    ['missing', undefined],
    ['invalid', '{not json'],
    ['mismatching', JSON.stringify(validMessage({ sessionId: OTHER }))],
  ])('marks every listed stage of a skipped row (%s mirror.json)', async (_label, text) => {
    const rows = [row({ stage: 'quality_score' }), row({ stage: 'integrity_band' })];
    const { deps, marks } = setup(
      rows,
      text === undefined ? {} : { [mirrorKey(ORG_ID, SESSION_ID)]: text },
    );

    const result = await runSweep(deps);

    expect(result).toEqual({ pending: 2, enqueued: 0, skipped: 1 });
    expect(marks).toEqual([rows]);
  });

  it('marks nothing for a failed send or a failed R2 read, on any stage, and still marks the others', async () => {
    const other = validMessage({ sessionId: OTHER });
    const rows = [
      row({ stage: 'quality_score' }),
      row({ sessionId: OTHER }),
      row({ stage: 'integrity_band' }),
    ];
    const files = { ...fileFor(), ...fileFor(other) };

    const send = setup(rows, files);
    await expect(
      runSweep({
        ...send.deps,
        send: (m) =>
          m.sessionId === SESSION_ID ? Promise.reject(new Error('down')) : Promise.resolve(),
      }),
    ).rejects.toThrow('sweep_enqueue_failed');
    expect(send.marks).toEqual([[row({ sessionId: OTHER })]]);

    const read = setup(rows, files);
    await expect(
      runSweep({
        ...read.deps,
        readMirror: (key) =>
          key.includes(SESSION_ID)
            ? Promise.reject(new Error('r2 down'))
            : read.deps.readMirror(key),
      }),
    ).rejects.toThrow('sweep_enqueue_failed');
    expect(read.marks).toEqual([[row({ sessionId: OTHER })]]);
  });

  // Security review: one call at the end would leave nothing marked if the invocation is killed every time.
  it('marks in small groups, so a sweep that is cut short keeps the marks of what it already sent', async () => {
    const ids = Array.from(
      { length: SWEEP_MARK_EVERY + 1 },
      (_, i) => `3f2b8c1e-9a47-4d6b-8e15-7c0a2d95${i.toString(16).padStart(4, '0')}`,
    );
    const files = Object.assign({}, ...ids.map((id) => fileFor(validMessage({ sessionId: id }))));
    const { deps, sent, marks } = setup(
      ids.map((sessionId) => row({ sessionId })),
      files as Record<string, string>,
    );
    const seenAtSend: number[] = [];

    await runSweep({
      ...deps,
      send: (m) => {
        seenAtSend.push(marks.flat().length);
        return deps.send(m);
      },
    });

    expect(sent).toHaveLength(ids.length);
    expect(marks.map((m) => m.length)).toEqual([SWEEP_MARK_EVERY, 1]);
    // The last message goes out when the first group is already marked.
    expect(seenAtSend.at(-1)).toBe(SWEEP_MARK_EVERY);
  });

  it('a failed mark does not stop the sweep: the other rows are still sent and marked', async () => {
    const ids = Array.from(
      { length: SWEEP_MARK_EVERY + 1 },
      (_, i) => `3f2b8c1e-9a47-4d6b-8e15-7c0a2d95${i.toString(16).padStart(4, '0')}`,
    );
    const files = Object.assign({}, ...ids.map((id) => fileFor(validMessage({ sessionId: id }))));
    const { deps, sent, marks } = setup(
      ids.map((sessionId) => row({ sessionId })),
      files as Record<string, string>,
    );
    let calls = 0;

    await expect(
      runSweep({
        ...deps,
        mark: (rows) => {
          calls += 1;
          return calls === 1 ? Promise.reject(new Error('down')) : deps.mark(rows);
        },
      }),
    ).rejects.toThrow(/^sweep_mark_failed$/);
    expect(sent).toHaveLength(ids.length);
    expect(marks.map((m) => m.length)).toEqual([1]);
  });

  it('never marks a malformed row, and does not call mark when there is nothing to mark', async () => {
    const malformed = setup([row({ sessionId: 'not-a-uuid' }), null]);
    await runSweep(malformed.deps);
    expect(malformed.marks).toEqual([]);

    const empty = setup([]);
    await runSweep(empty.deps);
    expect(empty.marks).toEqual([]);
  });

  it('reports a failed mark by a constant: the messages were sent, and the next sweep repeats them', async () => {
    const { deps, sent, lines } = setup([row()], fileFor());

    await expect(
      runSweep({ ...deps, mark: () => Promise.reject(new Error('secret words')) }),
    ).rejects.toThrow(/^sweep_mark_failed$/);

    expect(sent).toHaveLength(1);
    expect(lines.map((l) => (JSON.parse(l) as { event: string }).event)).toEqual([
      'sweep.mark_failed',
      'sweep.completed',
    ]);
    expect(lines.join('\n')).not.toContain('secret words');
  });
});

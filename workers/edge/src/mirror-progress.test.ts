// AT-M3a-10, edge half (specs/m3a-session-authority.md A-14, §3.7): progress mirrors. Built and stored in their
// transition's transaction (start, a package v2 section close, suspension, tails) and sent by the alarm it arms;
// `mirrorSeq` is one counter across progress and final mirrors and the final takes the next; once the final is pending,
// unsent progress mirrors are dropped; a failed send backs off as the final does and gives up after 24 h. That no route
// waits for one is proved in session-do.no-wait.test.ts (W1-10). Ids, times and counts only: no answer, event, nonce or
// key. The consumer half is in workers/jobs.
import { DEVICE_CHECK_UNKNOWN } from '@trace/shared/contracts/m3b';
import { SessionMirrorMessage, SessionProgressMessage } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { progressMessage, type MirrorSource } from './mirror-progress.js';
import { MIRROR_GIVE_UP_MS } from './session-core.js';
import { initialConn } from './session-connectivity.js';
import { CONNECTIVITY_POLICY_V1 } from '@trace/shared/connectivity-policy';
import {
  AUTH,
  choice,
  coreHarness,
  finish,
  fireDue,
  makePackageV2,
  POOL,
  serveCore,
  startCore,
  startCoreV2,
  text,
  WRITTEN,
} from './session.test-helpers.js';
import { CONSENT, RULESET, TEST_VERSION } from './session.test-helpers.js';
import { INVITATION, ORG, SESSION } from './token.test-helpers.js';

describe('progress mirrors (A-14)', () => {
  it('start sends one progress mirror that fits the contract: ids, times and zero counters only', async () => {
    const h = await coreHarness();
    const { view, startedAt } = await startCore(h);
    expect(h.progress).toHaveLength(1);
    const message = SessionProgressMessage.parse(h.progress[0]);
    expect(message).toEqual({
      v: 1,
      jobKind: 'session_progress',
      mirrorSeq: 1,
      kind: 'start',
      sessionId: SESSION,
      orgId: ORG,
      invitationId: INVITATION,
      testVersionId: TEST_VERSION,
      rulesetVersionId: RULESET,
      consentId: CONSENT,
      receiptRef: expect.stringMatching(/^[0-9A-HJKMNP-TV-Z]{8}$/),
      state: 'in_progress',
      startedAt,
      deadlineAt: view.deadlineAt,
      authority: {
        policyId: 'conn-v1',
        creditedSeconds: 0,
        creditedResumes: 0,
        reloginCount: 0,
        amnestyRelogins: 0,
        streamCount: 1,
        outageCount: 0,
        outageSecondsSum: 0,
        outagesNearThreshold: 0,
        pausedEditRefusals: 0,
        nonceMismatches: 0,
        clockRegressions: 0,
        chainHead: expect.stringMatching(/^[0-9a-f]{64}$/),
        chainLength: 1,
        lastEventSeq: 0,
        suspendedAt: null,
        outages: [],
        tails: [],
      },
      // M3b §3.4: on every message.
      extraTimeSeconds: 0,
      accommodationApplied: false,
      device: DEVICE_CHECK_UNKNOWN,
    });
    expect(h.kv.get('pmirror:1')).toEqual(message);
    // The alarm delivered it: the outbox is empty. No final mirror exists before the session is finished.
    expect(h.kv.get<{ progress: { pending: number[] } }>('meta')?.progress.pending).toEqual([]);
    expect(h.queue.sent).toEqual([]);
  });

  it('a package v2 section close sends a section mirror; the final takes the next mirrorSeq', async () => {
    const h = await coreHarness(makePackageV2({ timed: true }));
    const { view } = await startCoreV2(h);
    await h.core.item(AUTH, 1);
    h.clock.ms += 1000;
    await h.core.events(AUTH, {
      streamId: view.streamId,
      events: [choice(1, 1, 'a'), finish(2, POOL)],
    });
    await fireDue(h);
    expect(h.progress.map((p) => [p.kind, p.mirrorSeq])).toEqual([
      ['start', 1],
      ['section', 2],
    ]);
    h.clock.ms += 1000;
    await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 2 });
    expect(SessionMirrorMessage.parse(h.queue.sent[0]).mirrorSeq).toBe(3);
  });

  it('no answer text, event, nonce or key in any progress mirror', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await serveCore(h, [WRITTEN]);
    await h.core.bufferKey(AUTH, 'K'.repeat(43));
    h.clock.ms += 1000;
    await h.core.events(AUTH, {
      streamId: view.streamId,
      events: [text(1, WRITTEN, 0, 0, 'secret answer words')],
    });
    // Silence past S: the suspension builds the second progress mirror of this session.
    h.clock.ms += 31 * 60_000;
    await h.core.alarm();
    const wire = JSON.stringify(h.progress);
    for (const banned of ['secret answer', 'K'.repeat(43), 'nonce0', '"i"', 'events']) {
      expect(wire).not.toContain(banned);
    }
    expect(h.progress.map((p) => p.kind)).toEqual(['start', 'suspend']);
  });

  it('a failed send backs off 5 s then 15 s with the same message; nothing is sent twice', async () => {
    const h = await coreHarness();
    h.progressState.fail = 2;
    const { view } = await startCore(h);
    expect(h.progress).toEqual([]);
    const t0 = h.clock.ms;
    expect(h.alarm.at).toBe(t0 + 5_000);
    h.clock.ms = t0 + 5_000;
    await h.core.alarm();
    expect(h.alarm.at).toBe(t0 + 5_000 + 15_000);
    h.clock.ms = t0 + 20_000;
    await h.core.alarm();
    expect(h.progress.map((p) => p.mirrorSeq)).toEqual([1]);
    expect(h.ops.filter((op) => op.startsWith('progress'))).toEqual([
      'progress:fail',
      'progress:fail',
      'progress',
    ]);
    expect(view.state).toBe('in_progress');
  });

  it('once the final is pending, unsent progress mirrors are dropped (the final supersedes them)', async () => {
    const h = await coreHarness();
    h.progressState.fail = 1;
    const { view } = await startCore(h);
    h.clock.ms += 1000;
    await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 0 });
    expect(SessionMirrorMessage.parse(h.queue.sent[0]).mirrorSeq).toBe(2);
    h.clock.ms += 60_000;
    await h.core.alarm();
    expect(h.progress).toEqual([]);
    expect(h.alarm.at).toBeNull();
  });

  it('gives up 24 h after the oldest pending mirror was built, logging ids and counts only', async () => {
    const h = await coreHarness();
    h.progressState.fail = 10_000;
    const { view } = await startCore(h);
    const t0 = h.clock.ms;
    // The session is suspended meanwhile (one more pending mirror); every retry fails.
    let guard = 0;
    while (h.alarm.at !== null && h.lines.length === 0 && guard < 1000) {
      h.clock.ms = h.alarm.at;
      await h.core.alarm();
      guard += 1;
    }
    expect(h.clock.ms - t0).toBeGreaterThanOrEqual(MIRROR_GIVE_UP_MS);
    expect(h.clock.ms - t0).toBeLessThanOrEqual(MIRROR_GIVE_UP_MS + 300_000);
    const lines = h.lines.map(
      (l) => JSON.parse(l) as { event: string; data: Record<string, unknown> },
    );
    expect(lines.map((l) => l.event)).toEqual(['session.mirror_failed']);
    expect(Object.keys(lines[0]?.data ?? {}).sort()).toEqual(['failures', 'sessionId']);
    expect(h.kv.get<{ progress: { pending: number[] } }>('meta')?.progress.pending).toEqual([]);
    expect(view.state).toBe('in_progress');
  });

  it('is never built for a finished session', () => {
    const source: MirrorSource = {
      sessionId: SESSION,
      orgId: ORG,
      invitationId: INVITATION,
      testVersionId: TEST_VERSION,
      rulesetVersionId: RULESET,
      consentId: CONSENT,
      receiptRef: 'ABCDEFGH',
      state: 'submitted',
      startedAt: 0,
      deadlineAt: 1000,
      streamCount: 1,
      gseqHw: 0,
      conn: initialConn(CONNECTIVITY_POLICY_V1, 0),
      chain: { head: 'a'.repeat(64), length: 1 },
    };
    expect(() => progressMessage(source, 'start', 1)).toThrow('progress_after_final');
  });
});

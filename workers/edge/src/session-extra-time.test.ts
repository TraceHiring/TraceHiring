// AT-M3b-09, edge half (specs/m3b-candidate-experience.md B-12, B-14): the deadline holds the pinned extra time, a timed
// package's sections grow by their own floors, and neither the client nor a later login changes it. Synthetic data only.
import { SessionViewV2 } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { GRACE_MS } from './session-core.js';
import { sectionClocks, readHeader } from './session-core-v2.js';
import { extraTimeOf } from './session-extras.js';
import {
  attachView,
  AUTH,
  coreHarness,
  DURATION_SECONDS,
  extras,
  keepAlive,
  liveView,
  makePackage,
  makePackageV2,
  sessionHarness,
  startCore,
  startCoreV2,
  startInput,
  type CoreHarness,
} from './session.test-helpers.js';

const S = 1000;
const granted = (grantedPct: number, extraTimeSeconds: number) => ({
  extras: extras({ grantedPct, extraTimeSeconds }),
});
/** Three sections whose floors at 33 % (33, 33 and 330 s) add up to less than the floor of the total (396 s of 1,201 s). */
const uneven = () => {
  const pkg = makePackageV2({ timed: true });
  const limits = [101, 102, 1001];
  return {
    ...pkg,
    durationSeconds: 1204,
    sections: pkg.sections.map((s, i) => ({ ...s, timeLimitSeconds: limits[i] ?? 60 })),
  };
};

describe('extra time in the session (B-12)', () => {
  it('an untimed test ends later by the floor of its share, shown in the view and the messages', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h, granted(50, 600));
    expect(Date.parse(view.deadlineAt) - Date.parse(view.startedAt)).toBe(
      (DURATION_SECONDS + 600) * S,
    );
    expect(view.extraTimeSeconds).toBe(600);
    expect(h.progress[0]).toMatchObject({ extraTimeSeconds: 600, deadlineAt: view.deadlineAt });
  });

  it('auto-submits at the longer deadline plus the grace, not before', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h, granted(100, DURATION_SECONDS));
    const end = Date.parse(view.deadlineAt) + GRACE_MS;
    await keepAlive(h, view.streamId, 1, end - 1);
    await h.core.alarm();
    expect(attachView(await h.core.attach(AUTH)).state).toBe('in_progress');
    h.clock.ms = end;
    await h.core.alarm();
    expect(h.queue.sent[0]).toMatchObject({ state: 'auto_submitted', extraTimeSeconds: 1200 });
  });

  it('a timed test scales each section with its own floor, and the total is their sum', async () => {
    const pkg = uneven();
    const own = 33 + 33 + 330;
    expect(extraTimeOf(pkg, 33)).toBe(own);
    expect(Math.floor((1204 * 33) / 100)).toBeGreaterThan(own);
    const h = await coreHarness(pkg);
    // api rounds the total once, so its number may be a little higher: the sections' sum counts.
    const { view } = await startCoreV2(h, { durationSeconds: 1204, ...granted(33, own + 1) });
    expect(view.extraTimeSeconds).toBe(own);
    const t0 = Date.parse(view.startedAt);
    expect(Date.parse(view.deadlineAt) - t0).toBe((1204 + own) * S);
    expect(Date.parse(view.sections[0]?.deadlineAt ?? '') - t0).toBe((101 + 33) * S);
    const clocks = sectionClocks(
      readHeader(h.kv),
      { startedAt: t0, deadlineAt: Date.parse(view.deadlineAt), endAt: null, finishes: {} },
      t0 + (101 + 33 + 102 + 33) * S,
    );
    expect(clocks.map((c) => c.state)).toEqual(['closed', 'closed', 'open']);
    expect(clocks[2]?.deadlineAt).toBe(Date.parse(view.deadlineAt));
  });

  it('refuses a start whose share is more than api granted the token and the database for', async () => {
    const h = await coreHarness();
    expect(await h.core.start(startInput(h.sha256, granted(50, 599)))).toEqual({
      ok: false,
      error: 'unavailable',
      pkg: 'mismatch',
    });
    expect(h.kv.map.size).toBe(0);
  });

  it('a new login keeps the first numbers', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h, granted(25, 300));
    h.clock.ms += 10 * S;
    const again = await h.core.start(startInput(h.sha256, granted(100, DURATION_SECONDS)));
    if (!again.ok || again.kind !== 'live') throw new Error('refused');
    expect(again.view).toMatchObject({ extraTimeSeconds: 300, deadlineAt: view.deadlineAt });
  });

  it('an object that lost its session gives the granted time again, from the stored start', async () => {
    const h = await coreHarness();
    const grantStartedAt = new Date(h.clock.ms - 60 * S).toISOString();
    const { view } = await startCore(h, { grantStartedAt, ...granted(25, 300) });
    expect(Date.parse(view.deadlineAt)).toBe(Date.parse(grantStartedAt) + 1500 * S);
  });

  it("takes api's grant through the route, whatever the request says", async () => {
    const h = await sessionHarness({ grant: { grantedPct: 25, extraTimeSeconds: 300 } });
    const lobby = await h.login();
    const body = { rulesAcknowledged: true, photo: { skippedReason: 'declined' } };
    const bad = await h.request('POST', '/v1/session/start', {
      token: lobby,
      json: { ...body, extraTimeSeconds: 1200, grantedPct: 100 },
    });
    expect(bad.status).toBe(400);
    h.clock.ms += 30 * S;
    const { view } = await h.startSession();
    expect(view.extraTimeSeconds).toBe(300);
  });

  it('the grant’s help contact is pinned and shown, also after a reload (W0-21)', async () => {
    const support = { email: 'help@example.test', whatsapp: null };
    const h = await sessionHarness({ grant: { support } });
    const { token, view } = await h.startSession();
    expect(view.support).toEqual(support);
    const res = await h.request('POST', '/v1/session/attach', { token, json: {} });
    expect(((await res.json()) as { view: { support: unknown } }).view.support).toEqual(support);
    const without = await sessionHarness();
    expect((await without.startSession()).view.support).toEqual({ email: null, whatsapp: null });
  });

  it('a v2 view of a session without a grant says 0', async () => {
    const h: CoreHarness = await coreHarness(makePackageV2());
    await startCoreV2(h);
    expect(SessionViewV2.parse(liveView(await h.core.attach(AUTH))).extraTimeSeconds).toBe(0);
    expect(extraTimeOf(makePackage(), 0)).toBe(0);
  });
});

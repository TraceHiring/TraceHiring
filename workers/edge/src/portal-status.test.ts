// GET /v1/portal/status (specs/m3b-candidate-experience.md B-29, §7.1, §11, rulings W2-1, W2-6; CLAUDE.md rules 1, 2, 5, 6):
// api's answer for the caller's own invitation, rebuilt field by field, with the withdrawal that the session object or the
// lobby record holds while api does not show it yet (W2-1, W2-6). No score, band, flag, person or outcome. Through the real
// app and objects on fakes.
import { PortalStatusRes } from '@trace/shared/contracts/m3b';
import { describe, expect, it } from 'vitest';
import { createHarness, NOW_MS, type ApiImpl, type Harness } from './edge.test-helpers.js';
import type { LobbyRecord, LobbyWithdrawal } from './lobby-record.js';
import { PORTAL_LIMITS, RESEND_AFTER_MS } from './otp-core.js';
import { sessionHarness, suspendAlarm } from './session.test-helpers.js';
import { INVITATION } from './token.test-helpers.js';

const iso = (ms: number) => new Date(ms).toISOString();
const STATUS: PortalStatusRes = {
  title: 'Demo assessment',
  progress: 'submitted',
  consentLanguage: 'hi',
  submittedAt: iso(NOW_MS - 3_600_000),
  receiptRef: '8F2K4M6P',
  reportDueAt: iso(NOW_MS + 7 * 86_400_000),
  extraTime: { status: 'approved', requestedPct: 50, grantedPct: 50, decisionDueAt: null },
  support: { email: 'help@example.test', whatsapp: null },
  withdrawal: null,
  media: {
    startPhoto: true,
    voiceAnswers: [{ number: 1, attempt: 2, durationMs: 41_000, complete: false }],
  },
};
// §11. `decisionDueAt` is the contract's own field: when the extra-time request is answered, not a hiring decision.
const FORBIDDEN_KEY =
  /score|band|flag|integrity|quality|reviewer|not_used|outcome|decision(?!DueAt)|reject|shortlist|rank|percentile/i;

const setup = async (answer: unknown = STATUS, overrides: ApiImpl = {}) => {
  const h = await createHarness({ statusGet: async () => answer, ...overrides });
  const token = await h.loginPortal();
  return { h, token };
};
const status = (h: Harness, token: string) => h.request('GET', '/v1/portal/status', { token });
const hold = (h: Harness, state: LobbyWithdrawal['state']) =>
  h.otp.kvs.get(INVITATION)?.put<LobbyRecord>('lobby:record', {
    v: 1,
    flags: null,
    declared: false,
    proposed: null,
    withdrawal: { at: NOW_MS - 60_000, state, attempts: 1 },
  });
const keys = (value: unknown): string[] =>
  value === null || typeof value !== 'object'
    ? []
    : Object.entries(value).flatMap(([k, v]) => [k, ...keys(v)]);

describe('GET /v1/portal/status', () => {
  it('copies api’s fields, asked with the raw portal token', async () => {
    const { h, token } = await setup();
    const res = await status(h, token);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(await res.json()).toEqual(STATUS);
    expect(h.calls.filter((c) => c.method === 'statusGet').map((c) => c.input)).toEqual([
      { portalToken: token },
    ]);
  });

  it('carries no key about scoring, integrity or a decision (rules 1, 2, 5)', async () => {
    const { h, token } = await setup();
    const found = keys(await (await status(h, token)).json());
    expect(found).toContain('voiceAnswers');
    expect(found.filter((k) => FORBIDDEN_KEY.test(k))).toEqual([]);
  });

  it.each([
    ['a score', { ...STATUS, score: 71 }],
    ['a band', { ...STATUS, media: { ...STATUS.media, band: 'review' } }],
    [
      'another field on a voice answer',
      {
        ...STATUS,
        media: { startPhoto: true, voiceAnswers: [{ ...STATUS.media.voiceAnswers[0], id: 'x' }] },
      },
    ],
  ])('an api answer with %s is 503, never passed on', async (_name, answer) => {
    const { h, token } = await setup(answer);
    const res = await status(h, token);
    expect([res.status, await res.json()]).toEqual([503, { error: 'unavailable' }]);
  });

  it.each(['pending', 'recorded', 'refused'] as const)(
    'W2-1: a %s withdrawal of the lobby record that api does not show yet reads as withdrawn',
    async (state) => {
      const { h, token } = await setup({ ...STATUS, progress: 'not_started' });
      hold(h, state);
      expect(await (await status(h, token)).json()).toEqual({
        ...STATUS,
        progress: 'withdrawn',
        reportDueAt: null,
        withdrawal: { status: 'recorded', requestedAt: iso(NOW_MS - 60_000) },
      });
    },
  );

  it('W2-1: once api shows the withdrawal, its answer stands, without a report date (W2-6)', async () => {
    const answer = {
      ...STATUS,
      withdrawal: { status: 'processing', requestedAt: iso(NOW_MS - 30_000) },
    };
    const { h, token } = await setup(answer);
    hold(h, 'recorded');
    expect(await (await status(h, token)).json()).toEqual({ ...answer, reportDueAt: null });
    expect(h.session.calls).toEqual([]);
  });

  it('an error shows its constant code and no more; a failing object call too', async () => {
    const { h, token } = await setup(STATUS, {
      statusGet: () => Promise.reject(new Error('step_required')),
    });
    const res = await status(h, token);
    expect([res.status, await res.json()]).toEqual([403, { error: 'step_required' }]);

    const other = await setup();
    const core = other.h.otp.cores.get(INVITATION);
    if (core === undefined) throw new Error('no object');
    core.lobbyRecord = () => Promise.reject(new Error('object reset'));
    const failed = await status(other.h, other.token);
    expect([failed.status, await failed.json()]).toEqual([503, { error: 'unavailable' }]);
  });

  it('takes a portal token only, with its own budget per minute', async () => {
    const h = await createHarness({ statusGet: async () => STATUS });
    const lobby = await h.login();
    const refused = await status(h, lobby);
    expect([refused.status, await refused.json()]).toEqual([401, { error: 'token_invalid' }]);
    h.clock.ms += 30_000;
    const token = await h.loginPortal();
    for (let n = 0; n < PORTAL_LIMITS.portal_status; n += 1) {
      expect((await status(h, token)).status).toBe(200);
    }
    expect((await status(h, token)).status).toBe(429);
  });
});

describe('the withdrawal a session object holds (W2-6)', () => {
  /** A started test whose candidate is on the status page; api shows no withdrawal. */
  const started = async () => {
    const h = await sessionHarness({
      overrides: { statusGet: async () => ({ ...STATUS, progress: 'in_progress' }) },
    });
    const { token: session, view } = await h.startSession();
    h.clock.ms += RESEND_AFTER_MS;
    const token = await h.loginPortal();
    const found = h.session.sessions.get(INVITATION);
    if (found === undefined) throw new Error('no session object');
    return { h, token, session, streamId: view.streamId, core: found.core };
  };
  const shown = async (h: Harness, token: string) => {
    const res = await status(h, token);
    expect(res.status).toBe(200);
    return PortalStatusRes.parse(await res.json());
  };
  const withdrawnAt = (ms: number) => ({
    ...STATUS,
    progress: 'withdrawn',
    reportDueAt: null,
    withdrawal: { status: 'recorded', requestedAt: iso(ms) },
  });

  it('withdrawn during the test: shown with its time before the last message lands', async () => {
    const { h, token, session } = await started();
    h.queue.state.fail = 1_000;
    const json = { confirm: 'withdraw' };
    const res = await h.request('POST', '/v1/session/withdraw', { token: session, json });
    expect(res.status).toBe(200);
    const at = h.clock.ms;
    h.clock.ms += 5_000;
    expect(await shown(h, token)).toEqual(withdrawnAt(at));
  });

  it.each(['submitted', 'suspended'])('withdrawn after a %s test: the same', async (kind) => {
    const { h, session, streamId, core } = await started();
    if (kind === 'submitted') {
      const json = { streamId, finalSeq: 0 };
      await h.request('POST', '/v1/session/submit', { token: session, json });
    } else {
      h.clock.ms = suspendAlarm(h.clock.ms) + 1;
      await core.alarm();
    }
    h.clock.ms += RESEND_AFTER_MS;
    const token = await h.loginPortal();
    expect((await shown(h, token)).withdrawal).toBeNull();
    await core.withdrawAfterEnd();
    const at = h.clock.ms;
    h.clock.ms += 5_000;
    // Its own time, also while the request of the lobby record still waits.
    hold(h, 'pending');
    expect(await shown(h, token)).toEqual(withdrawnAt(at));
  });

  it('while the test runs a request that is only pending is not shown: it may be answered `conflict`', async () => {
    const { h, token, core } = await started();
    hold(h, 'pending');
    const running = { ...STATUS, progress: 'in_progress' };
    expect(await shown(h, token)).toEqual(running);
    core.withdrawal = () => Promise.resolve({ running: false, at: null });
    expect(await shown(h, token)).toEqual(withdrawnAt(NOW_MS - 60_000));
  });

  it('a session object that does not answer is 503, never "not withdrawn"', async () => {
    const { h, token, core } = await started();
    core.withdrawal = () => Promise.reject(new Error('object reset'));
    const res = await status(h, token);
    expect([res.status, await res.json()]).toEqual([503, { error: 'unavailable' }]);
  });
});

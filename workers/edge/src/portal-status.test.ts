// GET /v1/portal/status (specs/m3b-candidate-experience.md B-29, §7.1, §11, rulings W2-1, W2-6; CLAUDE.md rules 1, 2, 5, 6):
// api's answer for the caller's own invitation, rebuilt field by field, with the withdrawal that the session object or the
// lobby record holds while api does not show it yet (W2-1, W2-6). No score, band, flag, person or outcome. Through the real
// app and objects on fakes.
import { PortalStatusRes } from '@trace/shared/contracts/m3b';
import { describe, expect, it } from 'vitest';
import { createHarness, NOW_MS, type ApiImpl, type Harness } from './edge.test-helpers.js';
import type { LobbyRecord } from './lobby-record.js';
import { PORTAL_LIMITS, RESEND_AFTER_MS } from './otp-core.js';
import { sessionHarness, suspendAlarm } from './session.test-helpers.js';
import { INVITATION } from './token.test-helpers.js';

const iso = (ms: number) => new Date(ms).toISOString();
const VOICE = { number: 1, attempt: 2, durationMs: 41_000, complete: false } as const;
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
    voiceAnswers: [VOICE],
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
const hold = (h: Harness, state: 'pending' | 'recorded' | 'refused', marked = true) =>
  h.otp.kvs.get(INVITATION)?.put<LobbyRecord>('lobby:record', {
    v: 1,
    flags: null,
    declared: false,
    proposed: null,
    withdrawal: { at: NOW_MS - 60_000, state, attempts: 1, marked },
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
        media: { startPhoto: true, voiceAnswers: [{ ...VOICE, id: 'x' }] },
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

/** While api knows only that the test began, nobody can say yet what is stored of it. */
const RUNNING = {
  ...STATUS,
  progress: 'in_progress',
  submittedAt: null,
  receiptRef: null,
} as const;

describe('a test that ended before api heard of it (B-20, B-29)', () => {
  /** Its last message waits for a recording, or the queue is away: api still answers "in progress". */
  const ended = async (answer: PortalStatusRes = RUNNING) => {
    const h = await sessionHarness({ overrides: { statusGet: async () => answer } });
    const { token: session, view } = await h.startSession();
    h.queue.state.fail = 1_000;
    h.clock.ms += RESEND_AFTER_MS;
    const token = await h.loginPortal();
    const shown = async () => PortalStatusRes.parse(await (await status(h, token)).json());
    const submit = async () => {
      const json = { streamId: view.streamId, finalSeq: 0 };
      const res = await h.request('POST', '/v1/session/submit', { token: session, json });
      return (await res.json()) as { receiptRef: string; submittedAt: string };
    };
    return { h, shown, submit };
  };

  it('is submitted, with the time and the reference of the receipt, and no list of what is stored', async () => {
    const { shown, submit } = await ended();
    expect(await shown()).toEqual({ ...RUNNING, media: null });
    const { receiptRef, submittedAt } = await submit();
    expect(await shown()).toEqual({
      ...RUNNING,
      ...{ progress: 'submitted', submittedAt, receiptRef, media: null },
    });
  });

  it('also when api does not even know that it began', async () => {
    const { shown, submit } = await ended({ ...RUNNING, progress: 'not_started' });
    const { receiptRef } = await submit();
    expect(await shown()).toMatchObject({ progress: 'submitted', receiptRef, media: null });
  });

  it('once api has it, its answer stands', async () => {
    const { shown, submit } = await ended(STATUS);
    await submit();
    expect(await shown()).toEqual(STATUS);
  });

  it('its link ran out before api heard of the submit: submitted all the same', async () => {
    const { shown, submit } = await ended({ ...RUNNING, progress: 'closed' });
    const { receiptRef, submittedAt } = await submit();
    expect(await shown()).toEqual({
      ...RUNNING,
      ...{ progress: 'submitted', submittedAt, receiptRef, media: null },
    });
  });

  it.each(['in_progress', 'not_started', 'closed'] as const)(
    'runs, and then is on hold, while api says %s: the session object knows, and nothing is called empty',
    async (progress) => {
      const media = { startPhoto: false, voiceAnswers: [] };
      const { h, shown } = await ended({ ...RUNNING, progress, media });
      // A link that ran out stays "closed" for a test that runs: nobody can open it again.
      const runs = progress === 'closed' ? 'closed' : 'in_progress';
      expect(await shown()).toEqual({ ...RUNNING, progress: runs, media: null });
      h.clock.ms = suspendAlarm(h.clock.ms) + 1;
      await h.session.sessions.get(INVITATION)?.core.alarm();
      h.clock.ms += RESEND_AFTER_MS;
      const token = await h.loginPortal();
      const res = PortalStatusRes.parse(await (await status(h, token)).json());
      expect(res).toEqual({ ...RUNNING, progress: 'on_hold', media: null });
    },
  );
});

describe('a test on hold that api knows of (CONF-2)', () => {
  const ON_HOLD: PortalStatusRes = {
    ...{ ...RUNNING, progress: 'on_hold', reportDueAt: null },
    media: { startPhoto: true, voiceAnswers: [] },
  };
  /** `mayGrow` is the session object's word (session-withdrawal.test.ts). */
  const shown = async (mayGrow: boolean) => {
    const h = await sessionHarness({ overrides: { statusGet: async () => ON_HOLD } });
    await h.startSession();
    const core = h.session.sessions.get(INVITATION)?.core;
    if (core === undefined) throw new Error('no session');
    h.clock.ms = suspendAlarm(h.clock.ms) + 1;
    await core.alarm();
    const says = await core.withdrawal();
    core.withdrawal = async () => ({ ...says, ...(mayGrow ? { mayGrow } : {}) });
    h.clock.ms += RESEND_AFTER_MS;
    const token = await h.loginPortal();
    return PortalStatusRes.parse(await (await status(h, token)).json());
  };

  it('no list, and never "no spoken answer", while a recording is on its way; else api’s list', async () => {
    expect(await shown(true)).toEqual({ ...ON_HOLD, media: null });
    expect(await shown(false)).toEqual(ON_HOLD);
  });
});

describe('a start photo of somebody who never started (B-29, rule 8)', () => {
  /** api finds a photo by its session only, so it says that there is none. */
  const NONE = { startPhoto: false, voiceAnswers: [] };
  const LOBBY: PortalStatusRes = {
    ...RUNNING,
    ...{ progress: 'not_started', reportDueAt: null, media: NONE },
  };
  const uploaded = (h: Harness) => h.otp.cores.get(INVITATION)?.takePhotoSlot();
  const mediaOf = async (h: Harness, token: string) => {
    const res = await status(h, token);
    expect(res.status).toBe(200);
    return PortalStatusRes.parse(await res.json()).media;
  };

  it.each(['not_started', 'closed'] as const)(
    '%s: the page says what the lobby has, before and after the upload',
    async (progress) => {
      const { h, token } = await setup({ ...LOBBY, progress });
      expect(await mediaOf(h, token)).toEqual(NONE);
      uploaded(h);
      expect(await mediaOf(h, token)).toEqual({ ...NONE, startPhoto: true });
    },
  );

  it('also after a withdrawal from the lobby, whether api knows of it or not', async () => {
    const { h, token } = await setup(LOBBY);
    uploaded(h);
    hold(h, 'recorded');
    expect(await mediaOf(h, token)).toEqual({ ...NONE, startPhoto: true });
    const withdrawal = { status: 'recorded', requestedAt: iso(NOW_MS) };
    const later = await setup({ ...LOBBY, progress: 'withdrawn', withdrawal });
    uploaded(later.h);
    expect(await mediaOf(later.h, later.token)).toEqual({ ...NONE, startPhoto: true });
  });

  it('while it is being deleted nobody can say; once that is done, api can', async () => {
    const withdrawal = { status: 'processing', requestedAt: iso(NOW_MS) };
    const { h, token } = await setup({ ...LOBBY, progress: 'withdrawn', withdrawal });
    uploaded(h);
    expect(await mediaOf(h, token)).toBeNull();
    const done = { ...withdrawal, status: 'done' };
    const later = await setup({ ...LOBBY, progress: 'withdrawn', withdrawal: done });
    uploaded(later.h);
    expect(await mediaOf(later.h, later.token)).toEqual(NONE);
  });

  it('a withdrawal that api has before the list of its test: not called empty', async () => {
    const answer: PortalStatusRes = {
      ...LOBBY,
      progress: 'withdrawn',
      withdrawal: { status: 'recorded', requestedAt: iso(NOW_MS) },
    };
    const h = await sessionHarness({ overrides: { statusGet: async () => answer } });
    await h.startSession();
    h.clock.ms += RESEND_AFTER_MS;
    expect(await mediaOf(h, await h.loginPortal())).toBeNull();
  });

  it('a lobby that does not answer is 503, never "no photo"', async () => {
    const { h, token } = await setup(LOBBY);
    const core = h.otp.cores.get(INVITATION);
    if (core === undefined) throw new Error('no object');
    core.photoKept = () => {
      throw new Error('object reset');
    };
    const res = await status(h, token);
    expect([res.status, await res.json()]).toEqual([503, { error: 'unavailable' }]);
  });
});

describe('a withdrawal from a test of which nothing is stored (CONF-1, B-29)', () => {
  const EMPTY = { startPhoto: false, voiceAnswers: [] };
  /** A test that its candidate withdrew from, during it or on hold; api lists the withdrawal and, by itself, nothing stored. */
  const withdrawnFrom = async (where: 'running' | 'on hold') => {
    const answer: { now: PortalStatusRes } = { now: RUNNING };
    const h = await sessionHarness({ overrides: { statusGet: async () => answer.now } });
    const { token: session } = await h.startSession();
    const core = h.session.sessions.get(INVITATION)?.core;
    if (core === undefined) throw new Error('no session');
    if (where === 'running') {
      const json = { confirm: 'withdraw' };
      const res = await h.request('POST', '/v1/session/withdraw', { token: session, json });
      expect(res.status).toBe(200);
    } else {
      h.clock.ms = suspendAlarm(h.clock.ms) + 1;
      await core.alarm();
      expect(await core.withdrawAfterEnd()).toMatchObject({ ok: true });
    }
    const requestedAt = iso(h.clock.ms);
    const listed = (state: 'recorded' | 'processing' | 'done'): PortalStatusRes => ({
      ...{ ...RUNNING, progress: 'withdrawn', reportDueAt: null },
      ...{ withdrawal: { status: state, requestedAt }, media: EMPTY },
    });
    answer.now = listed('recorded');
    h.clock.ms += RESEND_AFTER_MS;
    const token = await h.loginPortal();
    const media = async () => PortalStatusRes.parse(await (await status(h, token)).json()).media;
    return { h, core, answer, listed, media };
  };

  it.each(['running', 'on hold'] as const)(
    '%s: the page says so as soon as api lists the withdrawal, and promises no list',
    async (where) => {
      const { media } = await withdrawnFrom(where);
      expect(await media()).toEqual(EMPTY);
    },
  );

  it('not before api lists it', async () => {
    const { answer, media } = await withdrawnFrom('running');
    answer.now = { ...RUNNING, progress: 'not_started', media: EMPTY };
    expect(await media()).toBeNull();
  });

  it('something is stored that api does not list yet: never called empty', async () => {
    const { core, media } = await withdrawnFrom('running');
    const { nothingKept, ...says } = await core.withdrawal();
    expect(nothingKept).toBe(true);
    core.withdrawal = async () => says;
    expect(await media()).toBeNull();
  });

  it('nor while a message about a recording has not left', async () => {
    const { core, media } = await withdrawnFrom('on hold');
    const says = await core.withdrawal();
    core.withdrawal = async () => ({ ...says, mayGrow: true });
    expect(await media()).toBeNull();
  });

  it('nor when a photo was uploaded in the lobby: whether its copy is gone nobody can say', async () => {
    const { h, media } = await withdrawnFrom('running');
    const core = h.otp.cores.get(INVITATION);
    if (core === undefined) throw new Error('no object');
    core.photoKept = () => true;
    expect(await media()).toBeNull();
  });

  it('while the deletion runs nobody can say; once that is done, api can', async () => {
    const { answer, listed, media } = await withdrawnFrom('running');
    answer.now = listed('processing');
    expect(await media()).toBeNull();
    answer.now = listed('done');
    expect(await media()).toEqual(EMPTY);
  });
});

describe('the withdrawal a session object holds (W2-6)', () => {
  /** A started test whose candidate is on the status page; api shows no withdrawal. */
  const started = async (answer: PortalStatusRes = RUNNING) => {
    const h = await sessionHarness({
      overrides: { statusGet: async () => answer },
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
    ...RUNNING,
    progress: 'withdrawn',
    reportDueAt: null,
    media: null,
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

  it('the same when api has not even heard of the start: nothing is called empty', async () => {
    const { h, token, session } = await started({
      ...{ ...RUNNING, progress: 'not_started' },
      media: { startPhoto: false, voiceAnswers: [] },
    });
    h.queue.state.fail = 1_000;
    const json = { confirm: 'withdraw' };
    await h.request('POST', '/v1/session/withdraw', { token: session, json });
    expect(await shown(h, token)).toEqual(withdrawnAt(h.clock.ms));
  });

  it.each(['submitted', 'suspended'])('withdrawn after a %s test: the same', async (kind) => {
    const { h, session, streamId, core } = await started();
    let receipt = {};
    if (kind === 'submitted') {
      const json = { streamId, finalSeq: 0 };
      const res = await h.request('POST', '/v1/session/submit', { token: session, json });
      receipt = (await res.json()) as object;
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
    expect(await shown(h, token)).toEqual({ ...withdrawnAt(at), ...receipt });
  });

  it('a request is shown once no test can start any more; before that it may be answered `conflict` (W2-6)', async () => {
    const { h, token } = await started();
    hold(h, 'pending', false);
    expect(await shown(h, token)).toEqual({ ...RUNNING, media: null });
    hold(h, 'pending', true);
    expect(await shown(h, token)).toEqual(withdrawnAt(NOW_MS - 60_000));
  });

  it('a session object that does not answer is 503, never "not withdrawn"', async () => {
    const { h, token, core } = await started();
    core.withdrawal = () => Promise.reject(new Error('object reset'));
    const res = await status(h, token);
    expect([res.status, await res.json()]).toEqual([503, { error: 'unavailable' }]);
  });
});

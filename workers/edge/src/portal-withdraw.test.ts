// AT-M3b-36, portal path (specs/m3b-candidate-experience.md §3.6, B-27, L8, W0-14, E19, E20): POST /v1/portal/withdraw,
// from the status page, at every stage a candidate can be in. Through the real app, `OtpCore`, `LobbyCore` and session core
// on fakes. Synthetic data only.
import { OtpVerifyPortalRes } from '@trace/shared/contracts/candidate';
import { PortalStatusRes, WithdrawRes } from '@trace/shared/contracts/m3b';
import { describe, expect, it } from 'vitest';
import { createHarness, LINK, NOW_MS, SLOT_A, type Harness } from './edge.test-helpers.js';
import type { LobbyRecord } from './lobby-record.js';
import { RESEND_AFTER_MS } from './otp-core.js';
import { vStart } from './session-voice.test-helpers.js';
import {
  fireDue,
  makePackageV3,
  postEvents,
  sessionHarness,
  startInput,
  suspendAlarm,
  VOICE_POSITIONS,
  type SessionRouteHarness,
} from './session.test-helpers.js';
import { INVITATION } from './token.test-helpers.js';

const CONFIRM = { confirm: 'withdraw' };
const done = async () => ({ state: 'withdrawn' });
const down = () => Promise.reject(new Error('unavailable'));
const statusAnswer: PortalStatusRes = {
  title: 'Demo assessment',
  progress: 'not_started',
  consentLanguage: 'en',
  submittedAt: null,
  receiptRef: null,
  reportDueAt: null,
  extraTime: null,
  support: { email: null, whatsapp: null },
  withdrawal: null,
  media: { startPhoto: false, voiceAnswers: [] },
};
const api = { consentWithdraw: done, statusGet: async () => statusAnswer };

const login = async (h: Harness, purpose: 'status' | 'manage' = 'status') => {
  h.clock.ms += RESEND_AFTER_MS;
  const sent = await h.request('POST', '/v1/otp/request', { json: { token: LINK(), purpose } });
  expect(sent.status).toBe(200);
  const res = await h.request('POST', '/v1/otp/verify', {
    json: { token: LINK(), code: h.codes().at(-1) },
  });
  return OtpVerifyPortalRes.parse(await res.json()).portalToken;
};
const withdraw = (h: Harness, token: string, json: unknown = CONFIRM) =>
  h.request('POST', '/v1/portal/withdraw', { token, json });
const answerOf = async (res: Response) => [res.status, await res.json()];
const taken = (pending: boolean) => [200, WithdrawRes.parse({ state: 'withdrawn', pending })];
const tries = (h: Harness) => h.calls.filter((c) => c.method === 'consentWithdraw');
const record = (h: Harness) => h.otp.kvs.get(INVITATION)?.get<LobbyRecord>('lobby:record');
const session = (h: Harness) => {
  const found = h.session.sessions.get(INVITATION);
  if (found === undefined) throw new Error('no session object');
  return found;
};
const meta = (h: Harness) =>
  session(h).kv.get<{ state: string; withdrawnAfterEndAt?: number; settle?: object }>('meta');
const finals = (h: Harness) => h.queue.sent.filter((m) => m.jobKind === 'session_mirror');
const submit = (h: SessionRouteHarness, token: string, streamId: string, finalSeq = 0) =>
  h.request('POST', '/v1/session/submit', { token, json: { streamId, finalSeq } });
const alarms = async (h: Harness) => {
  const { core, alarm } = session(h);
  await fireDue({ clock: h.clock, core, alarm });
};

describe('POST /v1/portal/withdraw, never started (the lobby order)', () => {
  it.each(['status', 'manage'] as const)(
    'a %s login: told to api with its own token, and no test may start',
    async (purpose) => {
      const h = await createHarness(api);
      const token = await login(h, purpose);
      expect(await answerOf(await withdraw(h, token))).toEqual(taken(false));
      expect(tries(h).map((c) => c.input)).toEqual([{ token, confirm: 'withdraw' }]);
      expect(record(h)?.withdrawal?.state).toBe('recorded');
      expect(await session(h).core.start(startInput('0'.repeat(64)))).toEqual({
        ok: false,
        error: 'withdrawn',
      });
    },
  );

  it('api down: recorded and pending, the alarm goes on, and the status page says withdrawn', async () => {
    const h = await createHarness({ ...api, consentWithdraw: down });
    const token = await login(h);
    expect(await answerOf(await withdraw(h, token))).toEqual(taken(true));
    expect(record(h)?.withdrawal?.state).toBe('pending');
    expect(h.otp.alarms.get(INVITATION)).not.toBeNull();
    const status = await h.request('GET', '/v1/portal/status', { token });
    expect(PortalStatusRes.parse(await status.json())).toMatchObject({
      progress: 'withdrawn',
      withdrawal: { status: 'recorded' },
    });
    (h.env.API as unknown as Record<string, unknown>).consentWithdraw = done;
    await h.otp.fireAlarm(INVITATION);
    expect(record(h)?.withdrawal?.state).toBe('recorded');
  });

  it.each(['recorded', 'pending'])(
    'while it is %s a reschedule is 409 `withdrawn`, and api is not asked',
    async (state) => {
      const h = await createHarness({ ...api, consentWithdraw: state === 'pending' ? down : done });
      const token = await login(h, 'manage');
      const reschedule = () =>
        h.request('POST', '/v1/portal/reschedule', { token, json: { toSlotId: SLOT_A } });
      expect((await reschedule()).status).toBe(200);
      const before = h.calls.filter((c) => c.method === 'portalReschedule').length;
      await withdraw(h, token);
      expect(record(h)?.withdrawal?.state).toBe(state);
      expect(await answerOf(await reschedule())).toEqual([409, { error: 'withdrawn' }]);
      expect(h.calls.filter((c) => c.method === 'portalReschedule')).toHaveLength(before);
      // The status page and a repeated withdrawal are still answered.
      expect((await h.request('GET', '/v1/portal/status', { token })).status).toBe(200);
      expect((await withdraw(h, token)).status).toBe(200);
    },
  );

  it('a repeated call answers the same and tells api once', async () => {
    const h = await createHarness(api);
    const token = await login(h);
    for (let n = 0; n < 2; n += 1) {
      expect(await answerOf(await withdraw(h, token))).toEqual(taken(false));
    }
    expect(tries(h)).toHaveLength(1);
  });

  it.each([{}, { confirm: 'WITHDRAW' }, { confirm: true }, { confirm: 'withdraw', reason: 'x' }])(
    'a body without the literal (%j) is 400 and withdraws nothing',
    async (json) => {
      const h = await createHarness(api);
      const res = await withdraw(h, await login(h), json);
      expect(await answerOf(res)).toEqual([400, { error: 'bad_request' }]);
      expect(tries(h)).toEqual([]);
      expect(record(h)).toBeUndefined();
    },
  );

  it('a body over the lobby cap is 413; a lobby token is refused', async () => {
    const h = await createHarness(api);
    const big = await withdraw(h, await login(h), { ...CONFIRM, pad: 'x'.repeat(5000) });
    expect(big.status).toBe(413);
    h.clock.ms = NOW_MS + 10 * 60_000;
    const res = await withdraw(h, await h.login());
    expect(await answerOf(res)).toEqual([401, { error: 'token_invalid' }]);
    expect(tries(h)).toEqual([]);
  });
});

describe('POST /v1/portal/withdraw, after the end (E19, E20)', () => {
  const ended = async (consentWithdraw: () => Promise<unknown> = done) => {
    const h = await sessionHarness({ overrides: { ...api, consentWithdraw } });
    const { token, view } = await h.startSession();
    return { h, token, streamId: view.streamId };
  };

  it('submitted: the session takes it first, then api; the state stays', async () => {
    const { h, token, streamId } = await ended();
    expect((await submit(h, token, streamId)).status).toBe(200);
    const portal = await login(h);
    expect(await answerOf(await withdraw(h, portal))).toEqual(taken(false));
    expect(meta(h)).toMatchObject({ state: 'submitted', withdrawnAfterEndAt: h.clock.ms });
    expect(tries(h).map((c) => c.input)).toEqual([{ token: portal, confirm: 'withdraw' }]);
    expect(record(h)?.withdrawal ?? null).toBeNull();
  });

  it('submitted and api down: 503 once the last message is gone, and a repeat gets through', async () => {
    const { h, token, streamId } = await ended(down);
    await submit(h, token, streamId);
    const portal = await login(h);
    expect(await answerOf(await withdraw(h, portal))).toEqual([503, { error: 'unavailable' }]);
    (h.env.API as unknown as Record<string, unknown>).consentWithdraw = done;
    expect(await answerOf(await withdraw(h, portal))).toEqual(taken(false));
  });

  it('settling: the window closes at once and the final message carries it', async () => {
    const h = await sessionHarness({ pkg: makePackageV3(), overrides: api });
    const { token, view } = await h.startSession();
    const [first] = VOICE_POSITIONS;
    await h.request('GET', `/v1/session/items/${first}`, { token });
    await postEvents(h, token, view.streamId, [vStart(1, first)]);
    expect((await submit(h, token, view.streamId, 1)).status).toBe(200);
    expect(meta(h)?.settle).toBeDefined();
    expect(finals(h)).toEqual([]);
    expect(await answerOf(await withdraw(h, await login(h)))).toEqual(taken(false));
    expect(meta(h)?.settle).toBeUndefined();
    await alarms(h);
    expect(session(h).kv.get('bufkey')).toBeUndefined();
    expect(finals(h)).toEqual([
      expect.objectContaining({ withdrawnAfterEndAt: expect.any(String) }),
    ]);
  });

  it('suspended: the tail window closes at once', async () => {
    const { h } = await ended();
    h.clock.ms = suspendAlarm(h.clock.ms) + 1;
    const portal = await login(h);
    expect(await answerOf(await withdraw(h, portal))).toEqual(taken(false));
    expect(meta(h)).toMatchObject({
      state: 'suspended_awaiting_reschedule',
      tailClosed: true,
      withdrawnAfterEndAt: h.clock.ms,
    });
    expect(tries(h)).toHaveLength(1);
  });

  it('a running test: 409 conflict, and nothing is withdrawn', async () => {
    const { h, token } = await ended();
    const res = await withdraw(h, await login(h));
    expect(await answerOf(res)).toEqual([409, { error: 'conflict' }]);
    expect(tries(h)).toEqual([]);
    expect(record(h)?.withdrawal ?? null).toBeNull();
    expect(meta(h)?.withdrawnAfterEndAt).toBeUndefined();
    const attach = await h.request('POST', '/v1/session/attach', { token, json: {} });
    expect(attach.status).toBe(200);
  });
});

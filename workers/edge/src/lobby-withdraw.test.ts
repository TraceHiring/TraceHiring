// The withdrawal from the lobby (specs/m3b-candidate-experience.md §3.6, W0-14, SR3-6, SR3-7; security review M1, M2): while it
// stands every lobby route and a lobby code answer 409 `withdrawn`, whatever Postgres says; what api did not take is repeated
// with a fresh token each time and none is ever stored; a final refusal stops it and names ids only. Through the real app and
// both real objects on fakes. Synthetic data only.
import { WithdrawRes } from '@trace/shared/contracts/m3b';
import { describe, expect, it } from 'vitest';
import { sha256HexBytes } from './encoding.js';
import { LINK, MapKv, NOTICE_ID, NOTICE_SHA, testJpeg, type Harness } from './edge.test-helpers.js';
import { LobbyCore } from './lobby-core.js';
import type { LobbyRecord, WithdrawBeforeStart } from './lobby-record.js';
import { fireDue, sessionHarness, startInput, suspendAlarm } from './session.test-helpers.js';
import { INVITATION, ORG } from './token.test-helpers.js';

const boom = (code: string) => () => Promise.reject(new Error(code));
const done = async () => ({ state: 'withdrawn' });
const CONFIRM = { confirm: 'withdraw' };

/** A session harness whose `consentWithdraw` a test can switch. */
const harness = async (answer: () => Promise<unknown> = done) => {
  const api = { answer };
  const h = await sessionHarness({
    overrides: {
      consentWithdraw: () => api.answer(),
      accommodationDeclare: async () => ({
        extraTime: null,
        flags: { applied: true, cameraOff: true, micMonitoringOff: false },
      }),
    },
  });
  return { h, api };
};
const withdraw = (h: Harness, token: string, json: unknown = CONFIRM) =>
  h.request('POST', '/v1/lobby/withdraw', { token, json });
const kv = (h: Harness) => h.otp.kvs.get(INVITATION);
const record = (h: Harness) => kv(h)?.get<LobbyRecord>('lobby:record');
const tries = (h: Harness) => h.calls.filter((c) => c.method === 'consentWithdraw');

/** Every request a page past the one-time code can make. */
const lobbyRequests = async (): Promise<[string, string, Parameters<Harness['request']>[2]][]> => {
  const jpeg = testJpeg(640, 480);
  const consent = { noticeVersionId: NOTICE_ID, renderedSha256: NOTICE_SHA, accepted: true };
  const declaration = { declarationId: NOTICE_ID, kinds: [], extraTime: null };
  return [
    ['POST', 'lobby/age', { json: { adult: true } }],
    ['GET', 'lobby/notice', {}],
    ['POST', 'lobby/consent', { json: consent }],
    ['POST', 'lobby/netcheck', { body: new Uint8Array(8) }],
    ['POST', 'lobby/accommodations', { json: declaration }],
    ['POST', 'lobby/extra-time/start-now', { json: {} }],
    [
      'PUT',
      'lobby/photo',
      {
        body: jpeg,
        headers: { 'content-type': 'image/jpeg', 'x-photo-sha256': await sha256HexBytes(jpeg) },
      },
    ],
    [
      'POST',
      'session/start',
      { json: { rulesAcknowledged: true, photo: { skippedReason: 'declined' } } },
    ],
  ];
};

describe('POST /v1/lobby/withdraw', () => {
  it('needs the literal confirmation; withdraws once api took it, and answers a repeat the same', async () => {
    const { h } = await harness();
    const token = await h.login();
    expect((await withdraw(h, token, { confirm: 'WITHDRAW' })).status).toBe(400);
    expect(record(h)).toBeUndefined();
    for (let n = 0; n < 2; n += 1) {
      const res = await withdraw(h, token);
      expect(WithdrawRes.parse(await res.json())).toEqual({ state: 'withdrawn', pending: false });
    }
    expect(tries(h).map((c) => c.input)).toEqual([{ token, confirm: 'withdraw' }]);
    expect(record(h)?.withdrawal).toMatchObject({ state: 'recorded', at: h.clock.ms });
  });

  it('lets the declared flags go', async () => {
    const { h } = await harness();
    const token = await h.login();
    const kinds = ['no_camera'];
    await h.request('POST', '/v1/lobby/accommodations', {
      token,
      json: { declarationId: NOTICE_ID, kinds, extraTime: null },
    });
    expect(record(h)?.flags).toMatchObject({ cameraOff: true });
    await withdraw(h, token);
    expect(record(h)).toMatchObject({ flags: null, proposed: null, declared: true });
  });

  it('and the declarations api never answered for, displaced ones too', async () => {
    const { h } = await harness();
    const token = await h.login();
    const core = h.otp.cores.get(INVITATION);
    const flags = { applied: true, cameraOff: true, micMonitoringOff: false };
    await core?.proposeDeclaration('declaration-1', flags);
    await core?.proposeDeclaration('declaration-2', { ...flags, cameraOff: false });
    expect(kv(h)?.get<unknown[]>('lobby:proposed_earlier')).toHaveLength(1);
    await withdraw(h, token);
    expect(record(h)).toMatchObject({ flags: null, proposed: null });
    expect(kv(h)?.get('lobby:proposed_earlier')).toBeUndefined();
  });

  it.each(['recorded', 'pending'])(
    'while it is %s every lobby route and a lobby code answer 409, and nothing reaches api or R2',
    async (state) => {
      const { h } = await harness(state === 'recorded' ? done : boom('unavailable'));
      // Two logins: a code sent before the withdrawal is refused after it too.
      const token = await h.login();
      h.clock.ms += 30_000;
      expect((await h.request('POST', '/v1/otp/request', { json: { token: LINK() } })).status).toBe(
        200,
      );
      const code = h.codes().at(-1) ?? '';
      const res = await withdraw(h, token);
      expect(await res.json()).toEqual({ state: 'withdrawn', pending: state === 'pending' });
      const before = h.calls.length;
      for (const [method, path, init] of await lobbyRequests()) {
        const answer = await h.request(method, `/v1/${path}`, { ...init, token });
        expect(answer.status, path).toBe(409);
        expect(await answer.json(), path).toEqual({ error: 'withdrawn' });
      }
      expect(h.calls).toHaveLength(before);
      const verify = await h.request('POST', '/v1/otp/verify', { json: { token: LINK(), code } });
      expect(await verify.json()).toEqual({ error: 'withdrawn' });
      h.clock.ms += 30_000;
      const again = await h.request('POST', '/v1/otp/request', { json: { token: LINK() } });
      expect(await again.json()).toEqual({ error: 'withdrawn' });
      expect(h.calls.slice(before).map((c) => c.method)).not.toContain('messagingSend');
      expect(h.evidence.objects.size).toBe(0);
    },
  );

  it('an upload that was on its way when the withdrawal came takes no slot', async () => {
    const { h } = await harness();
    const token = await h.login();
    const api = h.env.API as unknown as Record<string, (i: unknown) => Promise<unknown>>;
    const permit = api.photoPermit;
    api.photoPermit = async (input) => {
      await withdraw(h, token);
      return permit?.(input);
    };
    const photo = (await lobbyRequests()).find(([, path]) => path === 'lobby/photo');
    const res = await h.request('PUT', '/v1/lobby/photo', { ...photo?.[2], token });
    expect(res.status).toBe(409);
    expect(h.evidence.objects.size).toBe(0);
  });

  it('a portal login for the time slot or the status page still works', async () => {
    const { h } = await harness();
    await withdraw(h, await h.login());
    h.clock.ms += 30_000;
    expect(await h.loginPortal()).toMatch(/^eyJ/);
  });
});

describe('a withdrawal api did not take (W0-14)', () => {
  it('is repeated through an outage of two hours, each time with a new token, none of them stored', async () => {
    const { h, api } = await harness(boom('the database is down'));
    const token = await h.login();
    expect(await (await withdraw(h, token)).json()).toEqual({ state: 'withdrawn', pending: true });
    const from = h.clock.ms;
    const seen = new Set<string>([token]);
    const check = () => {
      const stored = JSON.stringify([...(kv(h)?.map ?? [])]);
      for (const { input } of tries(h)) {
        seen.add(String(input.token));
        expect(stored).not.toContain(String(input.token).split('.')[1]);
      }
      for (const { input } of h.calls.filter((c) => c.method === 'portalMint')) {
        expect(stored).not.toContain(input.nonce);
      }
    };
    while (h.clock.ms < from + 2 * 3_600_000) {
      await h.otp.fireAlarm(INVITATION);
      check();
      expect(record(h)?.withdrawal?.state).toBe('pending');
    }
    // 5 s, 15 s, 60 s, then every 5 minutes.
    expect(tries(h).length).toBeGreaterThan(24);
    expect(tries(h).length).toBeLessThan(30);
    expect(seen.size).toBe(tries(h).length);
    api.answer = done;
    await h.otp.fireAlarm(INVITATION);
    expect(record(h)?.withdrawal?.state).toBe('recorded');
    expect(h.otp.alarms.get(INVITATION)).toBeNull();
    const mint = h.calls.filter((c) => c.method === 'portalMint').at(-1)?.input;
    expect(mint).toEqual({
      invitationId: INVITATION,
      orgId: ORG,
      nonce: expect.any(String),
      purpose: 'status',
    });
    // A repeated request changes nothing more.
    const n = tries(h).length;
    expect(await h.otp.cores.get(INVITATION)?.withdraw(token)).toEqual({ pending: false });
    expect(tries(h)).toHaveLength(n);
  });

  it('a key rotated meanwhile, or a refused first token, is not final', async () => {
    const { h, api } = await harness(boom('token_invalid'));
    const token = await h.login();
    await withdraw(h, token);
    await h.otp.fireAlarm(INVITATION);
    expect(record(h)?.withdrawal).toMatchObject({ state: 'pending', attempts: 2 });
    // The first try's own token may be refused for good where a fresh portal one is taken.
    const other = await harness(boom('link_expired'));
    await withdraw(other.h, await other.h.login());
    expect(record(other.h)?.withdrawal?.state).toBe('pending');
    other.api.answer = done;
    await other.h.otp.fireAlarm(INVITATION);
    expect(record(other.h)?.withdrawal?.state).toBe('recorded');
    api.answer = boom('withdrawn');
    await h.otp.fireAlarm(INVITATION);
    expect(record(h)?.withdrawal?.state).toBe('recorded');
  });

  it('a final refusal stops the alarm, logs ids only and keeps the lobby closed', async () => {
    const { h } = await harness(boom('step_required'));
    const token = await h.login();
    await withdraw(h, token);
    await h.otp.fireAlarm(INVITATION);
    expect(record(h)?.withdrawal).toMatchObject({ state: 'refused' });
    expect(h.otp.alarms.get(INVITATION)).toBeNull();
    const lines = h.lines.map((l) => JSON.parse(l) as { event: string; data: unknown });
    expect(lines.filter((l) => l.event === 'withdrawal.unrecorded').map((l) => l.data)).toEqual([
      // The redactor hides the synthetic id, which is all digits.
      { invitationId: expect.any(String) },
    ]);
    const res = await withdraw(h, token);
    expect(await res.json()).toEqual({ state: 'withdrawn', pending: true });
    expect((await h.request('GET', '/v1/lobby/notice', { token })).status).toBe(409);
  });

  it.each([
    ['got through', done, 'recorded'],
    ['got through and its answer was lost', boom('unavailable'), 'pending'],
  ])(
    'a refusal is not final while an earlier try is out, which then %s',
    async (_how, end, state) => {
      let answerPage = (): void => undefined;
      const { h, api } = await harness(
        () =>
          new Promise((resolve, reject) => (answerPage = () => void end().then(resolve, reject))),
      );
      const page = withdraw(h, await h.login());
      await expect.poll(() => tries(h).length).toBe(1);
      // The page's try hangs until the object's alarm comes, and api refuses that second one for good.
      api.answer = boom('step_required');
      await h.otp.fireAlarm(INVITATION);
      expect(tries(h)).toHaveLength(2);
      expect(record(h)?.withdrawal?.state).toBe('pending');
      expect(h.lines.join()).not.toContain('withdrawal.unrecorded');
      expect(h.otp.alarms.get(INVITATION)).toBeGreaterThan(h.clock.ms);

      answerPage();
      expect((await page).status).toBe(200);
      expect(record(h)?.withdrawal?.state).toBe(state);
      if (state === 'recorded') return;
      // The next try hears that it is withdrawn already.
      api.answer = boom('withdrawn');
      await h.otp.fireAlarm(INVITATION);
      expect(record(h)?.withdrawal?.state).toBe('recorded');
    },
  );

  it('also one that died in a try of its alarm; an alarm that comes early only waits', async () => {
    const { h, api } = await harness(boom('unavailable'));
    await withdraw(h, await h.login());
    const at = h.otp.alarms.get(INVITATION) ?? 0;
    expect(at).toBe(h.clock.ms + 5_000);
    const core = h.otp.cores.get(INVITATION);
    h.otp.alarms.set(INVITATION, null);
    h.clock.ms = at - 1;
    await core?.alarm();
    expect(tries(h)).toHaveLength(1);
    expect(h.otp.alarms.get(INVITATION)).toBe(at);

    h.clock.ms = at;
    h.otp.alarms.set(INVITATION, null);
    api.answer = () => new Promise(() => undefined);
    void core?.alarm();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(tries(h)).toHaveLength(2);
    expect(h.otp.alarms.get(INVITATION)).toBe(at + 60_000);
    api.answer = done;
    await h.otp.fireAlarm(INVITATION);
    expect(record(h)?.withdrawal?.state).toBe('recorded');
  });

  it('an object that died inside a try comes back for it', async () => {
    const { h, api } = await harness(() => new Promise(() => undefined));
    const token = await h.login();
    void withdraw(h, token);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.otp.alarms.get(INVITATION)).toBe(h.clock.ms + 60_000);
    api.answer = done;
    await h.otp.fireAlarm(INVITATION);
    expect(record(h)?.withdrawal?.state).toBe('recorded');
  });
});

/** Another tab started the test; this one still holds a lobby token (its nonce put back). */
const oldTab = async (api = done) => {
  const { h } = await harness(api);
  const { token: session, view } = await h.startSession();
  h.clock.ms += 30_000;
  const lobby = await h.login();
  return { h, session, view, lobby };
};

describe('a Worker that dies in between, and a candidate who never comes back (W1-18, D1-SEC-3)', () => {
  /** The first request of the withdrawal, cut off for good where `die` puts itself. */
  const cutOff = async (die: (h: Harness, dead: Promise<never>) => void, answer = done) => {
    const { h, api } = await harness(answer);
    const token = await h.login();
    const dead = new Promise<never>(() => undefined);
    die(h, dead);
    void withdraw(h, token);
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { h, api, token };
  };
  const sessionCore = (h: Harness) => {
    h.session.ns.get({ name: INVITATION });
    const core = h.session.sessions.get(INVITATION)?.core;
    if (core === undefined) throw new Error('no session object');
    return core;
  };
  const settledByAlarm = async (h: Harness) => {
    expect(record(h)?.withdrawal).toMatchObject({ state: 'pending' });
    await h.otp.fireAlarm(INVITATION);
    expect(record(h)?.withdrawal).toMatchObject({ state: 'recorded' });
    const start = await sessionCore(h).start(startInput('0'.repeat(64)));
    expect(start).toEqual({ ok: false, error: 'withdrawn' });
    expect(h.otp.alarms.get(INVITATION)).toBeNull();
  };

  it('after the request was written down: the alarm marks the session and tells api', async () => {
    const { h } = await cutOff((x, dead) => {
      const core = sessionCore(x);
      const real = core.withdrawBeforeStart.bind(core);
      let first = true;
      core.withdrawBeforeStart = () => {
        if (!first) return real();
        first = false;
        return dead;
      };
    });
    expect(tries(h)).toEqual([]);
    expect(h.session.sessions.get(INVITATION)?.kv.map.size).toBe(0);
    await settledByAlarm(h);
    expect(tries(h)).toHaveLength(1);
  });

  it('after the mark, before its answer: the same', async () => {
    const { h } = await cutOff((x, dead) => {
      const core = sessionCore(x);
      const real = core.withdrawBeforeStart.bind(core);
      let first = true;
      core.withdrawBeforeStart = async () => {
        const out = await real();
        if (!first) return out;
        first = false;
        return dead;
      };
    });
    expect(h.session.sessions.get(INVITATION)?.kv.map.size).toBe(1);
    await settledByAlarm(h);
  });

  it('after api took it, before its answer: told again, and recorded once', async () => {
    let n = 0;
    const { h } = await cutOff(
      () => undefined,
      () => {
        n += 1;
        return n === 1 ? new Promise(() => undefined) : Promise.reject(new Error('withdrawn'));
      },
    );
    expect(tries(h)).toHaveLength(1);
    await settledByAlarm(h);
    expect(tries(h)).toHaveLength(2);
  });

  it('the session object does not answer: 503, the lobby is closed, and the alarm finds out', async () => {
    const { h } = await harness();
    const token = await h.login();
    const core = sessionCore(h);
    const real = core.withdrawBeforeStart.bind(core);
    core.withdrawBeforeStart = () => Promise.reject(new Error('object reset'));
    expect((await withdraw(h, token)).status).toBe(503);
    expect((await h.request('GET', '/v1/lobby/notice', { token })).status).toBe(409);
    core.withdrawBeforeStart = real;
    await settledByAlarm(h);
  });

  it('a session that turns out to run takes the request back, by the alarm too', async () => {
    const { h, lobby } = await oldTab();
    const core = sessionCore(h);
    const real = core.withdrawBeforeStart.bind(core);
    core.withdrawBeforeStart = () => Promise.reject(new Error('object reset'));
    expect((await withdraw(h, lobby)).status).toBe(503);
    core.withdrawBeforeStart = real;
    await h.otp.fireAlarm(INVITATION);
    expect(record(h)?.withdrawal).toBeNull();
    expect(h.otp.alarms.get(INVITATION)).toBeNull();
    expect(tries(h)).toEqual([]);
    expect((await h.request('GET', '/v1/lobby/notice', { token: lobby })).status).toBe(200);
  });

  it('after the end of a test: the alarm closes the session’s windows and tells api', async () => {
    const { h, session, view, lobby } = await oldTab(boom('unavailable') as typeof done);
    const json = { streamId: view.streamId, finalSeq: 0 };
    await h.request('POST', '/v1/session/submit', { token: session, json });
    expect((await withdraw(h, lobby)).status).toBe(503);
    (h.env.API as unknown as Record<string, unknown>).consentWithdraw = done;
    await h.otp.fireAlarm(INVITATION);
    // The test was withdrawn from, not the lobby: the receipt is still the answer of a login.
    expect(record(h)?.withdrawal).toBeNull();
    expect(h.otp.alarms.get(INVITATION)).toBeNull();
    const meta = h.session.sessions.get(INVITATION)?.kv.get<object>('meta');
    expect(meta).toMatchObject({ withdrawnAfterEndAt: expect.any(Number) });
  });
});

describe('a withdrawal from a lobby tab when a session exists (SR3-7)', () => {
  it('a running one is not touched: 409 conflict, no mark, no call', async () => {
    const { h, session, lobby } = await oldTab();
    const res = await withdraw(h, lobby);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'conflict' });
    expect(record(h)?.withdrawal ?? null).toBeNull();
    expect(tries(h)).toEqual([]);
    const attach = await h.request('POST', '/v1/session/attach', { token: session, json: {} });
    expect(attach.status).toBe(200);
  });

  it('after the final mirror it asks with a portal token, and says yes only when api did', async () => {
    const { h, session, view, lobby } = await oldTab(boom('unavailable') as typeof done);
    const json = { streamId: view.streamId, finalSeq: 0 };
    expect((await h.request('POST', '/v1/session/submit', { token: session, json })).status).toBe(
      200,
    );
    expect((await withdraw(h, lobby)).status).toBe(503);
    expect(tries(h)[0]?.input.token).not.toBe(lobby);
    expect(h.calls.at(-2)).toMatchObject({ method: 'portalMint', input: { purpose: 'status' } });
    // Written down all the same: the alarm goes on if the candidate does not.
    expect(record(h)?.withdrawal).toMatchObject({ state: 'pending' });
    const api = h.env.API as unknown as Record<string, unknown>;
    // api took an earlier one whose answer was lost: the same yes.
    api.consentWithdraw = boom('withdrawn');
    expect(await (await withdraw(h, lobby)).json()).toEqual({ state: 'withdrawn', pending: false });
    api.consentWithdraw = done;
    expect(await (await withdraw(h, lobby)).json()).toEqual({
      state: 'withdrawn',
      pending: false,
    });
  });

  it('while the final mirror is still to be built it follows with it, Postgres down or not', async () => {
    const { h, session, view, lobby } = await oldTab(boom('unavailable') as typeof done);
    // The final attempt dies before the message is built.
    const core = h.session.sessions.get(INVITATION);
    const list = core?.kv.list.bind(core.kv);
    if (core === undefined || list === undefined) throw new Error('no session');
    core.kv.list = (options) => {
      if (options.prefix === 'chain:') throw new Error('down');
      return list(options);
    };
    const json = { streamId: view.streamId, finalSeq: 0 };
    await h.request('POST', '/v1/session/submit', { token: session, json });
    core.kv.list = list;
    expect(await (await withdraw(h, lobby)).json()).toEqual({ state: 'withdrawn', pending: true });
    h.clock.ms = core.alarm.at ?? h.clock.ms;
    await fireDue({ clock: h.clock, core: core.core, alarm: core.alarm });
    expect(h.queue.sent.at(-1)).toMatchObject({
      jobKind: 'session_mirror',
      withdrawnAfterEndAt: expect.any(String),
    });
  });

  it('one that was withdrawn during the test is said again, and api is not asked for another (D1-SPEC-3)', async () => {
    const { h, session, lobby } = await oldTab();
    h.queue.state.fail = 1_000;
    await h.request('POST', '/v1/session/withdraw', { token: session, json: CONFIRM });
    const before = h.calls.length;
    for (let n = 0; n < 2; n += 1) {
      expect(await (await withdraw(h, lobby)).json()).toEqual({
        state: 'withdrawn',
        pending: true,
      });
    }
    expect(h.calls).toHaveLength(before);
    // Its last message failed for good: then api is the only way left.
    const core = h.session.sessions.get(INVITATION);
    while (core !== undefined && core.alarm.at !== null) {
      h.clock.ms = Math.max(h.clock.ms, core.alarm.at);
      await core.core.alarm();
    }
    h.clock.ms += 30_000;
    const res = await withdraw(h, await h.login());
    expect(await res.json()).toEqual({ state: 'withdrawn', pending: false });
    expect(tries(h)).toHaveLength(1);
  });

  it('a suspended one is asked for at once too', async () => {
    const { h, lobby } = await oldTab();
    h.clock.ms = suspendAlarm(h.clock.ms) + 1;
    // The lobby token outlived its 30 minutes: mint one more login's worth.
    h.clock.ms += 30_000;
    const fresh = await h.login();
    expect(fresh).not.toBe(lobby);
    const res = await withdraw(h, fresh);
    expect(await res.json()).toEqual({ state: 'withdrawn', pending: false });
  });
});

describe('two withdrawals at once, the session object slow (L8)', () => {
  /** The object on a session object whose answers the test gives one by one, and an api that can be down. */
  const slow = async ({ failFirst = false } = {}) => {
    const answers: ((found: WithdrawBeforeStart) => void)[] = [];
    const s = { up: false, told: 0, alarm: null as number | null, now: 1_000_000 };
    const kv = new MapKv();
    const { h } = await harness();
    const core = new LobbyCore(kv, {
      now: () => s.now,
      alarm: {
        set: async (at) => void (s.alarm = at),
        clear: async () => void (s.alarm = null),
      },
      api: {
        portalMint: async () => ({ portalToken: 'minted' }),
        consentWithdraw: async () => {
          if (!s.up) throw new Error('unavailable');
          s.told += 1;
        },
      },
      session: () => ({
        withdrawBeforeStart: () =>
          new Promise<WithdrawBeforeStart>((resolve, reject) => {
            const lost = failFirst && answers.length === 0;
            answers.push(lost ? () => reject(new Error('object reset')) : resolve);
          }),
        withdrawAfterEnd: async () => ({ ok: true, duringTest: false, mirrorFollows: false }),
      }),
    });
    const standing = () => kv.get<LobbyRecord>('lobby:record')?.withdrawal?.state;
    return { s, core, answers, token: await h.login(), standing };
  };

  it('a late "in progress" of the older one drops nothing the newer one still needs', async () => {
    for (const lateBeforeApi of [true, false]) {
      const { s, core, answers, token, standing } = await slow();
      const older = core.withdraw(token);
      await expect.poll(() => answers.length).toBe(1);
      const newer = core.withdraw(token);
      await expect.poll(() => answers.length).toBe(2);
      // The test ended in between: the older question was answered before that, the newer one after.
      if (lateBeforeApi) {
        answers[0]?.({ session: 'in_progress' });
        expect(await older).toEqual({ error: 'unavailable' });
      }
      answers[1]?.({ session: 'over' });
      expect(await newer).toEqual({ error: 'unavailable' });
      answers[0]?.({ session: 'in_progress' });
      expect(await older).toEqual({ error: 'unavailable' });
      expect(standing()).toBe('pending');
      expect(s.alarm).not.toBeNull();
      s.up = true;
      s.now = s.alarm ?? 0;
      const again = core.alarm();
      await expect.poll(() => answers.length).toBe(3);
      answers[2]?.({ session: 'over' });
      await again;
      expect(s.told).toBe(1);
      expect(standing()).toBeUndefined();
      expect(s.alarm).toBeNull();
    }
  });

  it('the newest one that hears "in progress" after the other ends it: nothing was withdrawn', async () => {
    const { s, core, answers, token, standing } = await slow();
    const both = [core.withdraw(token), core.withdraw(token)];
    await expect.poll(() => answers.length).toBe(2);
    for (const answer of answers) answer({ session: 'in_progress' });
    // The first call writes the request down before it asks, so the second one asks first and is the older try. Only the
    // one that closed the request says that nothing was withdrawn; the other could not know it yet.
    expect(await Promise.all(both)).toEqual([{ error: 'conflict' }, { error: 'unavailable' }]);
    expect(standing()).toBeUndefined();
    expect(s.alarm).toBeNull();
  });

  it('while another is out the newest one ends nothing: the alarm asks again, and ends it', async () => {
    const { s, core, answers, token, standing } = await slow();
    const both = [core.withdraw(token), core.withdraw(token)];
    await expect.poll(() => answers.length).toBe(2);
    for (const answer of [...answers].reverse()) answer({ session: 'in_progress' });
    // The request stands, so no page is told that nothing was withdrawn.
    expect(await Promise.all(both)).toEqual([{ error: 'unavailable' }, { error: 'unavailable' }]);
    expect(standing()).toBe('pending');
    expect(s.alarm).toBe(s.now + 60_000);
    s.now = s.alarm ?? 0;
    const again = core.alarm();
    await expect.poll(() => answers.length).toBe(3);
    answers[2]?.({ session: 'in_progress' });
    await again;
    expect(standing()).toBeUndefined();
    expect(s.alarm).toBeNull();
    expect(s.told).toBe(0);
  });

  /** The alarm's next try, with api up again, tells api once and ends the request. */
  const told = async ({ s, core, answers, standing }: Awaited<ReturnType<typeof slow>>) => {
    expect(standing()).toBe('pending');
    expect(s.alarm).not.toBeNull();
    s.up = true;
    s.now = s.alarm ?? 0;
    const n = answers.length;
    const again = core.alarm();
    await expect.poll(() => answers.length).toBe(n + 1);
    answers[n]?.({ session: 'over' });
    await again;
    expect(s.told).toBe(1);
    expect(standing()).toBeUndefined();
    expect(s.alarm).toBeNull();
  };

  it.each([
    ['the newest one hears "in progress" first, the older one then that the test is over', true],
    ['the older one hears that the test is over first, the newest one then "in progress"', false],
  ])('%s, and api is down: the request stands until api has it', async (_name, newestFirst) => {
    const all = await slow();
    const { core, answers, token } = all;
    const older = core.withdraw(token);
    await expect.poll(() => answers.length).toBe(1);
    const newest = core.withdraw(token);
    await expect.poll(() => answers.length).toBe(2);
    const hears = {
      older: async () => {
        answers[0]?.({ session: 'over' });
        expect(await older).toEqual({ error: 'unavailable' });
      },
      newest: async () => {
        answers[1]?.({ session: 'in_progress' });
        expect(await newest).toEqual({ error: 'unavailable' });
      },
    };
    await hears[newestFirst ? 'newest' : 'older']();
    await hears[newestFirst ? 'older' : 'newest']();
    await told(all);
  });

  it('the older one got no answer: the newest one’s "in progress" does not end what the older one may have found', async () => {
    const all = await slow({ failFirst: true });
    const { core, answers, token } = all;
    const older = core.withdraw(token);
    await expect.poll(() => answers.length).toBe(1);
    const newest = core.withdraw(token);
    await expect.poll(() => answers.length).toBe(2);
    answers[0]?.({ session: 'over' });
    expect(await older).toEqual({ error: 'unavailable' });
    answers[1]?.({ session: 'in_progress' });
    expect(await newest).toEqual({ error: 'unavailable' });
    await told(all);
  });

  it('a late "in progress" says nothing about a withdrawal that a newer try has carried through', async () => {
    const { s, core, answers, token, standing } = await slow();
    s.up = true;
    const newest = core.withdraw(token);
    const older = core.withdraw(token);
    await expect.poll(() => answers.length).toBe(2);
    // The second call asks first, so it is the older try. The test ends between the two answers.
    answers[1]?.({ session: 'over' });
    expect(await newest).toEqual({ pending: false });
    expect(s.told).toBe(1);
    expect(standing()).toBeUndefined();
    answers[0]?.({ session: 'in_progress' });
    expect(await older).toEqual({ error: 'unavailable' });
  });
});

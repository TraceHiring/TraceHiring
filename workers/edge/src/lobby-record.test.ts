// The lobby record of the InviteOtpDO (specs/m3b-candidate-experience.md B-10, B-43, W0-14, W0-22; security review L2, spec
// review M1): the first flags of a declaration win, a lost answer never loses them, the first start takes them over, and a
// status login is no manage login. Through the real routes and OtpCore on fakes. Synthetic data only.
import { AccommodationsRes, NO_ACCOMMODATION } from '@trace/shared/contracts/m3b';
import { describe, expect, it, vi } from 'vitest';
import { sha256HexBytes } from './encoding.js';
import { createHarness, LINK, MapKv, testJpeg, type Harness } from './edge.test-helpers.js';
import { NETCHECK_WINDOW_MS } from './lobby-core.js';
import { OtpCore, RESEND_AFTER_MS } from './otp-core.js';
import { startPhotoUploadKey } from './routes-session.js';
import { sessionHarness } from './session.test-helpers.js';
import { INVITATION, ORG, SESSION } from './token.test-helpers.js';

const ID = (n: number) => `d1d1d1d1-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CAMERA_OFF = { applied: true, cameraOff: true, micMonitoringOff: false };
const VOICE_OFF = { applied: true, cameraOff: false, micMonitoringOff: true };
const boom = (code: string) => () => Promise.reject(new Error(code));
/** api stores the declaration and answers as D2 does: the flags of the kinds it was given. */
const accepts = async () => ({ extraTime: null, flags: NO_ACCOMMODATION });

const declare = (h: Harness, token: string, id: number, kinds: string[]) =>
  h.request('POST', '/v1/lobby/accommodations', {
    token,
    json: { declarationId: ID(id), kinds, extraTime: null },
  });
const record = (h: Harness) => {
  const core = h.otp.cores.get(INVITATION);
  if (core === undefined) throw new Error('no object');
  return core.lobbyRecord();
};
const putPhoto = async (h: Harness, token: string) => {
  const body = testJpeg(640, 480);
  return h.request('PUT', '/v1/lobby/photo', {
    token,
    body,
    headers: { 'content-type': 'image/jpeg', 'x-photo-sha256': await sha256HexBytes(body) },
  });
};

describe('the declaration (W0-22)', () => {
  it('keeps three flags and no kind, and answers them', async () => {
    const h = await createHarness({ accommodationDeclare: accepts });
    const token = await h.login();
    const res = await declare(h, token, 1, ['no_camera', 'screen_reader']);
    expect(res.status).toBe(200);
    expect(AccommodationsRes.parse(await res.json()).flags).toEqual(CAMERA_OFF);
    expect(await record(h)).toMatchObject({ flags: CAMERA_OFF, declared: true, proposed: null });
    const stored = JSON.stringify([...(h.otp.kvs.get(INVITATION)?.map ?? [])]);
    expect(stored).not.toMatch(/no_camera|screen_reader/);
    // api gets the kinds, to encrypt them.
    expect(h.calls.at(-1)?.input).toMatchObject({ kinds: ['no_camera', 'screen_reader'] });
  });

  it('a replay with other kinds changes nothing and is answered the first flags', async () => {
    const h = await createHarness({ accommodationDeclare: accepts });
    const token = await h.login();
    await declare(h, token, 1, ['no_camera']);
    const replay = await declare(h, token, 1, []);
    expect(((await replay.json()) as { flags: unknown }).flags).toEqual(CAMERA_OFF);
    expect((await record(h)).flags).toEqual(CAMERA_OFF);
  });

  it('api stored it and the answer was lost: the flags hold at once, and a later lobby answer confirms them', async () => {
    const h = await createHarness({ accommodationDeclare: boom('connection lost') });
    const token = await h.login();
    expect((await declare(h, token, 1, ['no_camera'])).status).toBe(503);
    expect(await record(h)).toMatchObject({ flags: null, proposed: { flags: CAMERA_OFF } });
    // No photo is taken meanwhile, nor after the reload.
    expect((await putPhoto(h, token)).status).toBe(409);
    const core = h.otp.cores.get(INVITATION);
    expect(await core?.confirmDeclaration()).toEqual(CAMERA_OFF);
    expect(await core?.confirmDeclaration()).toEqual(CAMERA_OFF);
    expect(await record(h)).toMatchObject({ flags: CAMERA_OFF, declared: true });
    const photo = await putPhoto(h, token);
    expect(photo.status).toBe(409);
    expect(await photo.json()).toEqual({ error: 'conflict' });
    expect(h.evidence.objects.size).toBe(0);
  });

  it('a retry with other kinds under the same id keeps what was proposed first', async () => {
    let fail = true;
    const h = await createHarness({
      accommodationDeclare: () => (fail ? Promise.reject(new Error('unavailable')) : accepts()),
    });
    const token = await h.login();
    await declare(h, token, 1, ['no_camera']);
    fail = false;
    await declare(h, token, 1, ['no_voice']);
    expect((await record(h)).flags).toEqual(CAMERA_OFF);
  });

  it('a refused declaration leaves nothing behind; the next one stands', async () => {
    let answer: () => Promise<unknown> = boom('bad_request');
    const h = await createHarness({ accommodationDeclare: () => answer() });
    const token = await h.login();
    expect((await declare(h, token, 1, ['no_camera'])).status).toBe(400);
    expect(await record(h)).toMatchObject({ flags: null, proposed: null, declared: false });
    answer = accepts;
    await declare(h, token, 2, ['no_voice']);
    expect((await record(h)).flags).toEqual(VOICE_OFF);
  });

  it.each(['step_required', 'link_expired', 'link_revoked', 'closed', 'not_eligible', 'conflict'])(
    'refused with %s it stands for nothing: the photo and the start go on without it',
    async (code) => {
      const h = await sessionHarness({ overrides: { accommodationDeclare: boom(code) } });
      const token = await h.login();
      expect((await declare(h, token, 1, ['no_camera'])).ok).toBe(false);
      expect(await record(h)).toMatchObject({ flags: null, proposed: null, declared: false });
      expect((await putPhoto(h, token)).status).toBe(200);
      const res = await h.request('POST', '/v1/session/start', {
        token,
        json: { rulesAcknowledged: true, photo: { skippedReason: 'declined' } },
      });
      const body = (await res.json()) as { view: { accommodationFlags: unknown } };
      expect(body.view.accommodationFlags).toEqual(NO_ACCOMMODATION);
    },
  );

  it.each(['unavailable', 'rate_limited', 'token_invalid', 'token_expired', 'superseded'])(
    'after %s api may hold it, so it stands',
    async (code) => {
      const h = await createHarness({ accommodationDeclare: boom(code) });
      await declare(h, await h.login(), 1, ['no_camera']);
      expect((await record(h)).proposed?.flags).toEqual(CAMERA_OFF);
    },
  );

  it('the answer is this record’s and never api’s: not on a replay, not when the record has let go (D2-SEC-3)', async () => {
    let during: (() => Promise<unknown>) | null = null;
    // The first time api read the kinds; a replay it answers without knowing them, so with no flags at all.
    let known: typeof VOICE_OFF | null = VOICE_OFF;
    const h = await createHarness({
      accommodationDeclare: async () => {
        await during?.();
        const flags = known;
        known = null;
        return { extraTime: null, flags };
      },
    });
    const token = await h.login();
    for (let n = 0; n < 2; n += 1) {
      const res = await declare(h, token, 1, ['no_camera']);
      expect(((await res.json()) as { flags: unknown }).flags).toEqual(CAMERA_OFF);
    }
    during = async () => h.otp.cores.get(INVITATION)?.clearFlags();
    const late = await declare(h, token, 1, ['no_camera']);
    expect(late.status).toBe(410);
    expect(await late.json()).toEqual({ error: 'closed' });
  });

  it('the maximum fixed with the request reaches the candidate, none when api names none (RE6-2)', async () => {
    const extraTime = {
      ...{ status: 'pending', requestedPct: 25, grantedPct: null },
      decisionDueAt: '2026-10-21T10:00:00.000Z',
    };
    for (const fixed of [{ extraTimeAutoMaxPct: 10 }, { extraTimeAutoMaxPct: 0 }, {}]) {
      const h = await createHarness({
        accommodationDeclare: async () => ({ ...(await accepts()), extraTime, ...fixed }),
      });
      const res = await declare(h, await h.login(), 1, []);
      expect(await res.json()).toEqual({ extraTime, flags: NO_ACCOMMODATION, ...fixed });
    }
  });

  it('two pages at once: the one api stored decides, whichever proposal came last', async () => {
    for (const refusedFirst of [true, false]) {
      let open: () => void = () => undefined;
      const second = new Promise<void>((resolve) => {
        open = resolve;
      });
      const h = await createHarness({
        accommodationDeclare: async (input) => {
          if (input.declarationId === ID(1)) {
            await second;
            return accepts();
          }
          if (!refusedFirst) setTimeout(open, 0);
          if (!refusedFirst) await new Promise((resolve) => setTimeout(resolve, 20));
          throw new Error('conflict');
        },
      });
      const token = await h.login();
      const one = declare(h, token, 1, ['no_camera']);
      await new Promise((resolve) => setTimeout(resolve, 5));
      const two = declare(h, token, 2, ['no_voice']);
      if (refusedFirst) {
        expect((await two).status).toBe(409);
        open();
      }
      expect(((await (await one).json()) as { flags: unknown }).flags).toEqual(CAMERA_OFF);
      expect((await two).status).toBe(409);
      expect(await record(h)).toMatchObject({ flags: CAMERA_OFF, declared: true, proposed: null });
    }
  });

  it('a second declaration refused because an unanswered one was stored brings that one back', async () => {
    let answer: () => Promise<unknown> = boom('unavailable');
    const h = await createHarness({ accommodationDeclare: () => answer() });
    const token = await h.login();
    await declare(h, token, 1, ['no_camera']);
    answer = boom('conflict');
    expect((await declare(h, token, 2, [])).status).toBe(409);
    expect((await record(h)).proposed).toEqual({ declarationId: ID(1), flags: CAMERA_OFF });
  });

  it('a second declaration never replaces a stored one', async () => {
    let answer: () => Promise<unknown> = accepts;
    const h = await createHarness({ accommodationDeclare: () => answer() });
    const token = await h.login();
    await declare(h, token, 1, ['no_camera']);
    answer = boom('conflict');
    expect((await declare(h, token, 2, [])).status).toBe(409);
    expect(await record(h)).toMatchObject({ flags: CAMERA_OFF, proposed: null, declared: true });
  });

  it('an invitation that is over lets the flags go; `link_expired` keeps them (D1-SEC-6, W2-9)', async () => {
    for (const [code, kept] of [
      ['link_expired', CAMERA_OFF],
      ['unavailable', CAMERA_OFF],
      ['link_revoked', null],
      ['withdrawn', null],
      ['not_eligible', null],
    ] as const) {
      const h = await createHarness({ accommodationDeclare: accepts, noticeGet: boom(code) });
      const token = await h.login();
      await declare(h, token, 1, ['no_camera']);
      expect((await h.request('GET', '/v1/lobby/notice', { token })).ok).toBe(false);
      expect(await record(h), code).toMatchObject({ flags: kept, declared: true });
    }
  });

  it('a clearing that fails hides no answer: the page hears that its invitation is over', async () => {
    const h = await createHarness({
      accommodationDeclare: accepts,
      noticeGet: boom('link_revoked'),
    });
    const token = await h.login();
    const core = h.otp.cores.get(INVITATION);
    if (core === undefined) throw new Error('no object');
    core.clearFlags = () => Promise.reject(new Error('object reset'));
    const res = await h.request('GET', '/v1/lobby/notice', { token });
    expect([res.status, await res.json()]).toEqual([410, { error: 'link_revoked' }]);
  });

  it('nor does a proposal that cannot be dropped: the page hears why api refused its declaration', async () => {
    let answer: () => Promise<unknown> = boom('conflict');
    const h = await createHarness({ accommodationDeclare: () => answer() });
    const token = await h.login();
    const core = h.otp.cores.get(INVITATION);
    if (core === undefined) throw new Error('no object');
    const drop = vi.spyOn(core, 'dropProposal').mockRejectedValueOnce(new Error('object reset'));
    const res = await declare(h, token, 1, ['no_camera']);
    expect([res.status, await res.json()]).toEqual([409, { error: 'conflict' }]);
    expect(drop).toHaveBeenCalledWith(ID(1));
    // What stays is on the safe side, and the next refusal takes it away.
    expect((await record(h)).proposed?.flags).toEqual(CAMERA_OFF);
    await declare(h, token, 1, ['no_camera']);
    expect((await record(h)).proposed).toBeNull();
    answer = accepts;
    const next = await declare(h, token, 2, []);
    expect(((await next.json()) as { flags: unknown }).flags).toEqual(NO_ACCOMMODATION);
  });

  it('while several are unanswered, what any of them switched off stays off (D1-SEC-5)', async () => {
    let answer: () => Promise<unknown> = boom('unavailable');
    const h = await createHarness({ accommodationDeclare: () => answer() });
    const token = await h.login();
    // api stored the first and its answer was lost; the page then declared nothing, twice.
    await declare(h, token, 1, ['no_camera']);
    await declare(h, token, 2, []);
    await declare(h, token, 3, ['no_voice']);
    const both = { applied: true, cameraOff: true, micMonitoringOff: true };
    expect((await record(h)).proposed?.flags).toEqual(both);
    expect((await putPhoto(h, token)).status).toBe(409);
    // One that api refused for good counts no more.
    answer = boom('step_required');
    await declare(h, token, 3, []);
    expect((await record(h)).proposed?.flags).toEqual(CAMERA_OFF);
    // A lobby answer says that one is stored, not which.
    expect(await h.otp.cores.get(INVITATION)?.confirmDeclaration()).toEqual(CAMERA_OFF);
    expect(await record(h)).toMatchObject({ flags: CAMERA_OFF, declared: true, proposed: null });
  });

  it('after a withdrawal no declaration is taken, also one that was on its way', async () => {
    const h = await sessionHarness({
      overrides: {
        accommodationDeclare: accepts,
        consentWithdraw: async () => ({ state: 'withdrawn' }),
      },
    });
    const token = await h.login();
    const core = h.otp.cores.get(INVITATION);
    if (core === undefined) throw new Error('no object');
    // The gate let the request through, then the withdrawal came.
    const gate = core.lobbyGate.bind(core);
    core.lobbyGate = async (nonce, bucket) => {
      const out = await gate(nonce, bucket);
      if (bucket === 'accommodations') await core.withdraw(token);
      return out;
    };
    const res = await declare(h, token, 1, ['no_camera']);
    expect(await res.json()).toEqual({ error: 'withdrawn' });
    expect(h.calls.map((c) => c.method)).not.toContain('accommodationDeclare');
    expect(await record(h)).toMatchObject({ flags: null, proposed: null });
    expect(await core.proposeDeclaration(ID(2), CAMERA_OFF)).toBe(false);
  });
});

describe('the first start takes the flags over (B-10)', () => {
  const START = { rulesAcknowledged: true, photo: { skippedReason: 'no_camera' } };
  const started = async (h: Harness, token: string, photo: unknown = START.photo) =>
    h.request('POST', '/v1/session/start', { token, json: { ...START, photo } });

  it('the session pins them and the record lets them go, but stays declared', async () => {
    const h = await sessionHarness({ overrides: { accommodationDeclare: accepts } });
    const token = await h.login();
    await declare(h, token, 1, ['no_camera']);
    const res = await started(h, token);
    const body = (await res.json()) as { view: { accommodationFlags: unknown } };
    expect(body.view.accommodationFlags).toEqual(CAMERA_OFF);
    expect(await record(h)).toMatchObject({ flags: null, declared: true });
    // api and the messages learn `declined`, whatever reason the page gave (W0-19).
    const grant = h.calls.find((c) => c.method === 'sessionGrant');
    expect(grant?.input.photo).toEqual({ skippedReason: 'declined' });
  });

  it('a start that failed keeps them for the next try', async () => {
    const h = await sessionHarness({ overrides: { accommodationDeclare: accepts } });
    const token = await h.login();
    await declare(h, token, 1, ['no_voice']);
    h.packages.state.failGets = 1;
    expect((await started(h, token)).status).toBe(503);
    expect((await record(h)).flags).toEqual(VOICE_OFF);
    const body = (await (await started(h, token)).json()) as { view: Record<string, unknown> };
    expect(body.view.accommodationFlags).toEqual(VOICE_OFF);
  });

  it('a photo uploaded before the declaration is not taken over, and its copy goes', async () => {
    const h = await sessionHarness({ overrides: { accommodationDeclare: accepts } });
    const token = await h.login();
    const photo = await putPhoto(h, token);
    const { sha256 } = (await photo.json()) as { sha256: string };
    await declare(h, token, 1, ['no_camera']);
    expect((await started(h, token, { sha256 })).status).toBe(200);
    expect([...h.evidence.objects.keys()].filter((k) => k.includes('start_photo'))).toEqual([]);
    expect(h.ops).toContain(`delete:${startPhotoUploadKey(ORG, SESSION)}`);
  });
});

describe('the lobby routes of §7.1', () => {
  it('passes the asked language on, and only a known one', async () => {
    const h = await createHarness();
    const token = await h.login();
    expect((await h.request('GET', '/v1/lobby/notice?language=hi', { token })).status).toBe(200);
    expect(h.calls.at(-1)?.input).toEqual({ lobbyToken: token, language: 'hi' });
    await h.request('GET', '/v1/lobby/notice', { token });
    expect(h.calls.at(-1)?.input).toEqual({ lobbyToken: token });
    expect((await h.request('GET', '/v1/lobby/notice?language=ta', { token })).status).toBe(400);
  });

  it('the network check takes at most 64 KiB, answers 64 KiB of zeros, 3 times in 10 minutes', async () => {
    const h = await createHarness();
    const token = await h.login();
    const check = (bytes: number) =>
      h.request('POST', '/v1/lobby/netcheck', { token, body: new Uint8Array(bytes).fill(7) });
    expect((await check(65_537)).status).toBe(413);
    for (let i = 0; i < 3; i += 1) {
      const res = await check(65_536);
      expect(res.status).toBe(200);
      const body = new Uint8Array(await res.arrayBuffer());
      expect(body.length).toBe(65_536);
      expect(body.every((b) => b === 0)).toBe(true);
    }
    const over = await check(10);
    expect(over.status).toBe(429);
    expect(over.headers.get('retry-after')).toBe('600');
    expect(h.calls.every((c) => c.method !== 'photoPermit')).toBe(true);
    h.clock.ms += NETCHECK_WINDOW_MS;
    expect((await check(10)).status).toBe(200);
  });

  it('a waiting request is switched to the automatic amount by its own route', async () => {
    const extraTime = {
      status: 'auto_approved',
      requestedPct: 50,
      grantedPct: 25,
      decisionDueAt: null,
    };
    const h = await createHarness({ extraTimeStartNow: async () => ({ extraTime }) });
    const token = await h.login();
    const res = await h.request('POST', '/v1/lobby/extra-time/start-now', { token, json: {} });
    expect(await res.json()).toEqual({ extraTime });
    expect(h.calls.at(-1)).toEqual({ method: 'extraTimeStartNow', input: { lobbyToken: token } });
  });

  it('none of them works without a lobby token', async () => {
    const h = await createHarness();
    const portal = await h.loginPortal();
    for (const path of ['netcheck', 'accommodations', 'extra-time/start-now']) {
      for (const token of [undefined, portal]) {
        const init = token === undefined ? { json: {} } : { token, json: {} };
        expect((await h.request('POST', `/v1/lobby/${path}`, init)).status, path).toBe(401);
      }
    }
    expect(LINK()).toHaveLength(43);
  });
});

describe('a status login (B-29)', () => {
  const login = async (purpose: 'status' | 'manage') => {
    const kv = new MapKv();
    const clock = { ms: 1_790_000_000_000 };
    const core = new OtpCore(kv, { now: () => clock.ms });
    const enter = async (as: 'status' | 'manage' | 'lobby') => {
      clock.ms += RESEND_AFTER_MS;
      const issued = await core.issue(as);
      if (!issued.ok) throw new Error(issued.error);
      const verified = await core.verify(issued.code);
      if (!verified.ok) throw new Error(verified.error);
      return verified;
    };
    return { core, enter, first: await enter(purpose) };
  };

  it('opens status and withdraw, never slots or reschedule', async () => {
    const { core, first } = await login('status');
    expect(first.purpose).toBe('status');
    expect(await core.portalGate(first.nonce, 'portal_status')).toEqual({ ok: true });
    expect(await core.portalGate(first.nonce, 'portal_withdraw')).toEqual({ ok: true });
    for (const bucket of ['portal_slots', 'portal_reschedule'] as const) {
      expect(await core.portalGate(first.nonce, bucket)).toEqual({
        ok: false,
        error: 'token_invalid',
      });
    }
    expect(await core.lobbyGate(first.nonce, 'age')).toMatchObject({ ok: false });
  });

  it('a manage login opens all four, and replaces a status one', async () => {
    const { core, enter, first } = await login('status');
    const manage = await enter('manage');
    for (const bucket of ['portal_status', 'portal_withdraw', 'portal_slots'] as const) {
      expect(await core.portalGate(manage.nonce, bucket)).toEqual({ ok: true });
    }
    expect(await core.portalGate(first.nonce, 'portal_status')).toMatchObject({
      error: 'superseded',
    });
  });
});

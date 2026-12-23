// AT-M3b-37, edge half (specs/m3b-candidate-experience.md B-29, SR-5, W0-27, §3.6): the OTP purpose `status`. api's
// `portalCheck` decides before a code is issued, its code gives a portal token for the status page and never a lobby
// token, and it also works on a link that expired or was revoked, where every other answer stays what it was. Through the
// real app and the real object on fakes. Synthetic data only.
import { OtpVerifyPortalRes } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from './encoding.js';
import { createHarness, LINK, type ApiImpl, type Harness } from './edge.test-helpers.js';
import { RESEND_AFTER_MS } from './otp-core.js';
import { driveHarness, sessionHarness } from './session.test-helpers.js';
import { INVITATION, ORG } from './token.test-helpers.js';

type Purpose = 'lobby' | 'manage' | 'status';

const send = (h: Harness, purpose?: Purpose) =>
  h.request('POST', '/v1/otp/request', {
    json: purpose === undefined ? { token: LINK() } : { token: LINK(), purpose },
  });
const requestCode = async (h: Harness, purpose?: Purpose) => {
  expect((await send(h, purpose)).status).toBe(200);
  return h.codes().at(-1) ?? '';
};
const verify = (h: Harness, code: string) =>
  h.request('POST', '/v1/otp/verify', { json: { token: LINK(), code } });
const answerOf = async (res: Response) => [res.status, await res.json()];
const apiCalls = (h: Harness, method: string) => h.calls.filter((c) => c.method === method);
const kv = (h: Harness) => h.otp.kvs.get(INVITATION);
const wrong = (code: string) => (code === '000000' ? '000001' : '000000');

/** A harness whose link state a test can change. */
const linked = async (state = 'sent', overrides: ApiImpl = {}) => {
  const link = { state };
  const h = await createHarness({
    inviteResolve: async () => ({
      invitationId: INVITATION,
      orgId: ORG,
      candidateId: INVITATION,
      state: link.state,
    }),
    ...overrides,
  });
  return { h, link };
};

const DEAD = [
  ['expired', 'link_expired'],
  ['revoked', 'link_revoked'],
] as const;

describe('purpose `status` (B-29)', () => {
  it.each(['otp_verified', 'started', 'submitted', 'withdrawn', 'expired', 'revoked'])(
    'a %s invitation: api is asked first, the code is sent and gives a portal token for the status page',
    async (state) => {
      const { h } = await linked(state);
      const code = await requestCode(h, 'status');
      expect(apiCalls(h, 'portalCheck').map((c) => c.input)).toEqual([
        { invitationId: INVITATION, orgId: ORG, purpose: 'status' },
      ]);
      expect(apiCalls(h, 'messagingSend')[0]?.input.purpose).toBe('status');
      const res = await verify(h, code);
      expect(res.status).toBe(200);
      const body = OtpVerifyPortalRes.parse(await res.json());
      expect(Object.keys(body).sort()).toEqual(['expiresAt', 'portalToken']);
      expect(apiCalls(h, 'lobbyMint')).toEqual([]);
      const mint = apiCalls(h, 'portalMint')[0]?.input;
      expect(mint).toEqual({
        invitationId: INVITATION,
        orgId: ORG,
        nonce: expect.any(String),
        purpose: 'status',
      });
      expect(kv(h)?.get('portal:nonce_hash')).toBe(await sha256Hex(String(mint?.nonce)));
      expect(kv(h)?.get('portal:purpose')).toBe('status');
      expect(kv(h)?.get('lobby:nonce_hash')).toBeUndefined();
    },
  );

  it('api’s refusal sends no code, issues none and uses no send budget', async () => {
    const { h } = await linked('otp_verified', {
      portalCheck: () => Promise.reject(new Error('step_required')),
    });
    for (let n = 0; n < 5; n += 1) {
      expect(await answerOf(await send(h, 'status'))).toEqual([403, { error: 'step_required' }]);
    }
    expect(apiCalls(h, 'messagingSend')).toEqual([]);
    expect(h.otp.calls.map((c) => c.method)).not.toContain('issue');
    expect(kv(h)?.get('otp:issues')).toBeUndefined();
  });

  it('a blocked_age invitation is refused at both steps, and api is not asked', async () => {
    const { h, link } = await linked();
    const code = await requestCode(h, 'status');
    link.state = 'blocked_age';
    const before = h.calls.length;
    expect(await answerOf(await send(h, 'status'))).toEqual([403, { error: 'not_eligible' }]);
    expect(await answerOf(await verify(h, code))).toEqual([403, { error: 'not_eligible' }]);
    expect(h.calls.slice(before).map((c) => c.method)).toEqual(['inviteResolve', 'inviteResolve']);
  });

  it('works while the lobby is closed, at request and at verify', async () => {
    const h = await driveHarness();
    h.clock.ms = h.na() + 1000;
    const code = await requestCode(h, 'status');
    const res = await verify(h, code);
    expect(res.status).toBe(200);
    OtpVerifyPortalRes.parse(await res.json());
  });

  it('`manage` is as it was: neither RPC input gains a field', async () => {
    const { h } = await linked();
    expect((await verify(h, await requestCode(h, 'manage'))).status).toBe(200);
    for (const method of ['portalCheck', 'portalMint']) {
      expect(Object.keys(apiCalls(h, method)[0]?.input ?? {})).not.toContain('purpose');
    }
    expect(kv(h)?.get('portal:purpose')).toBe('manage');
  });

  it('a lobby code never gives a portal token, nor a status code a lobby token', async () => {
    const { h } = await linked();
    const lobby = await (await verify(h, await requestCode(h))).json();
    expect(Object.keys(lobby as object)).not.toContain('portalToken');
    expect(apiCalls(h, 'portalMint')).toEqual([]);
    h.clock.ms += RESEND_AFTER_MS;
    const status = await (await verify(h, await requestCode(h, 'status'))).json();
    expect(Object.keys(status as object)).not.toContain('lobbyToken');
    expect(apiCalls(h, 'lobbyMint')).toHaveLength(1);
  });

  it('its token is refused on slots, reschedule and every lobby and session route', async () => {
    const h = await sessionHarness();
    const token = OtpVerifyPortalRes.parse(
      await (await verify(h, await requestCode(h, 'status'))).json(),
    ).portalToken;
    const before = h.calls.length;
    const routes: [string, string][] = [
      ['GET', '/v1/portal/slots'],
      ['POST', '/v1/portal/reschedule'],
      ['POST', '/v1/lobby/age'],
      ['GET', '/v1/lobby/notice'],
      ['POST', '/v1/lobby/consent'],
      ['PUT', '/v1/lobby/photo'],
      ['POST', '/v1/lobby/netcheck'],
      ['POST', '/v1/lobby/accommodations'],
      ['POST', '/v1/lobby/extra-time/start-now'],
      ['POST', '/v1/lobby/withdraw'],
      ['POST', '/v1/session/start'],
      ['POST', '/v1/session/attach'],
      ['POST', '/v1/session/buffer-key'],
      ['GET', '/v1/session/items/1'],
      ['POST', '/v1/session/events'],
      ['POST', '/v1/session/submit'],
      ['POST', '/v1/session/withdraw'],
      ['PUT', '/v1/session/voice/1/1/0'],
      ['GET', `/v1/session/media/${'a'.repeat(64)}`],
    ];
    for (const [method, path] of routes) {
      const res = await h.request(method, path, {
        token,
        ...(method === 'GET' ? {} : { json: { toSlotId: ORG } }),
      });
      expect([path, ...(await answerOf(res))]).toEqual([path, 401, { error: 'token_invalid' }]);
    }
    expect(h.calls).toHaveLength(before);
    expect(h.session.names).toEqual([]);
  });
});

describe('a link that expired or was revoked (W0-27, §3.6)', () => {
  it.each(DEAD)('%s: a lobby or a manage code is still not sent', async (state, error) => {
    const { h } = await linked(state);
    for (const purpose of ['lobby', 'manage'] as const) {
      expect(await answerOf(await send(h, purpose))).toEqual([410, { error }]);
    }
    expect(apiCalls(h, 'messagingSend')).toEqual([]);
    expect(apiCalls(h, 'portalCheck')).toEqual([]);
  });

  it.each(DEAD)(
    '%s: the right code of another purpose is the link’s answer, and is not used up',
    async (state, error) => {
      for (const purpose of ['lobby', 'manage'] as const) {
        const { h, link } = await linked();
        const code = await requestCode(h, purpose);
        link.state = state;
        expect(await answerOf(await verify(h, code))).toEqual([410, { error }]);
        expect(apiCalls(h, 'lobbyMint')).toEqual([]);
        expect(apiCalls(h, 'portalMint')).toEqual([]);
        expect(kv(h)?.get('otp:challenge')).toBeDefined();
      }
    },
  );

  const sixWrong = async (state: string, purpose: Purpose | null) => {
    const { h, link } = await linked();
    const code = purpose === null ? '123456' : await requestCode(h, purpose);
    link.state = state;
    const seen = [];
    for (let n = 0; n < 6; n += 1) seen.push(await answerOf(await verify(h, wrong(code))));
    return { h, code, seen };
  };

  it.each(DEAD)(
    '%s: without a pending status code a wrong one is the link’s answer, and the lock still counts',
    async (state, error) => {
      const none = await sixWrong(state, null);
      expect(none.seen).toEqual(Array(6).fill([410, { error }]));
      for (const purpose of ['lobby', 'manage'] as const) {
        const pending = await sixWrong(state, purpose);
        expect(pending.seen).toEqual(none.seen);
        expect(kv(pending.h)?.get('otp:lock_until')).toBeDefined();
        expect(pending.h.lines.filter((l) => l.includes('otp.locked'))).toHaveLength(1);
        // Locked: the right code reads the same too.
        expect(await answerOf(await verify(pending.h, pending.code))).toEqual([410, { error }]);
      }
    },
  );

  it.each(DEAD)(
    '%s: a pending status code that is mistyped is otp_wrong, then otp_locked',
    async (state) => {
      const { h, code, seen } = await sixWrong(state, 'status');
      const wrongOne = [401, { error: 'otp_wrong' }];
      const locked = [429, { error: 'otp_locked' }];
      expect(seen).toEqual([wrongOne, wrongOne, wrongOne, wrongOne, locked, locked]);
      expect(h.lines.filter((l) => l.includes('otp.locked'))).toHaveLength(1);
      const res = await verify(h, code);
      expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(await answerOf(res)).toEqual(locked);
    },
  );

  it.each(DEAD)('%s: one mistyped status code, then the right one', async (state) => {
    const { h } = await linked(state);
    const code = await requestCode(h, 'status');
    expect(await answerOf(await verify(h, wrong(code)))).toEqual([401, { error: 'otp_wrong' }]);
    expect((await verify(h, code)).status).toBe(200);
  });
});

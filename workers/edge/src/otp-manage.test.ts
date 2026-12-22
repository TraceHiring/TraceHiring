// SEC-B6-1 (server half, stream B2): POST /v1/otp/request with purpose `manage` asks api `portalCheck` whether a
// self-reschedule is still possible before the object issues a code (specs/m2-scheduling-invites.md M2-11, E10, E11,
// R5-19, R5-66 c; build-notes 2026-11-28 "Decision (d) amended"). A refusal answers its constant code (409
// `reschedule_used` / `too_late_to_reschedule`) with no challenge issued, no send budget used and nothing sent; an
// answer that does not fit, a missing method or a thrown runtime failure is 503. A lobby request never asks. The
// peek's `sessionLive` reaches the pre-check for a drive row. Fakes stand for api. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { createHarness, LINK, NOW_MS, type ApiImpl, type Harness } from './edge.test-helpers.js';
import { INVITATION } from './token.test-helpers.js';

const manage = (h: Harness) =>
  h.request('POST', '/v1/otp/request', { json: { token: LINK(), purpose: 'manage' } });

const otpMethods = (h: Harness) => h.otp.calls.map((c) => c.method);
const apiCalls = (h: Harness, method: string) => h.calls.filter((c) => c.method === method);

const refusing = (code: string): ApiImpl => ({
  portalCheck: async () => {
    throw new Error(code);
  },
});

/** A drive row before its start, as api answers it (wait_lobby: the manage entry is shown, R5-23 decision g). */
const driveResolve: ApiImpl = {
  inviteResolve: async () => ({
    invitationId: INVITATION,
    orgId: '11111111-1111-4111-8111-111111111111',
    candidateId: '33333333-3333-4333-8333-333333333333',
    state: 'sent',
    title: 'Demo assessment',
    durationMinutes: 20,
    schedule: {
      mode: 'scheduled',
      phase: 'wait_lobby',
      slotStartsAt: new Date(NOW_MS + 6 * 3600_000).toISOString(),
      lobbyOpensAt: new Date(NOW_MS + 5.5 * 3600_000).toISOString(),
      startWindowEndsAt: new Date(NOW_MS + 6.25 * 3600_000).toISOString(),
      deadlineAt: new Date(NOW_MS + 48 * 3600_000).toISOString(),
    },
  }),
};

describe('manage OTP pre-check (SEC-B6-1)', () => {
  it.each(['reschedule_used', 'too_late_to_reschedule'])(
    'api refusing with %s: 409, no challenge issued and nothing sent',
    async (refusal) => {
      const h = await createHarness(refusing(refusal));
      const res = await manage(h);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: refusal });
      expect(otpMethods(h)).not.toContain('issue');
      expect(apiCalls(h, 'messagingSend')).toEqual([]);
      expect(h.otp.kvs.get(INVITATION)?.get('otp:challenge')).toBeUndefined();
      // The send budget was not touched: a lobby request right after still issues a code.
      const lobby = await h.request('POST', '/v1/otp/request', { json: { token: LINK() } });
      expect(lobby.status).toBe(200);
    },
  );

  it('a dead link refused by api (link_revoked) is answered as is, before any issue', async () => {
    const h = await createHarness(refusing('link_revoked'));
    const res = await manage(h);
    expect(res.status).toBe(410);
    expect(otpMethods(h)).not.toContain('issue');
  });

  it('allowed: the pre-check gets the invitation and org from the lookup only, then the code is sent', async () => {
    const h = await createHarness();
    const res = await manage(h);
    expect(res.status).toBe(200);
    const [checkCall] = apiCalls(h, 'portalCheck');
    expect(Object.keys(checkCall?.input ?? {}).sort()).toEqual(['invitationId', 'orgId']);
    expect(checkCall?.input.invitationId).toBe(INVITATION);
    const methods = h.calls.map((c) => c.method);
    expect(methods.indexOf('portalCheck')).toBeLessThan(methods.indexOf('messagingSend'));
    expect(otpMethods(h)).toContain('issue');
    expect(apiCalls(h, 'messagingSend')[0]?.input.purpose).toBe('manage');
  });

  it('a drive row: the peek’s sessionLive reaches the pre-check', async () => {
    const h = await createHarness(driveResolve);
    expect((await manage(h)).status).toBe(200);
    expect(apiCalls(h, 'portalCheck')[0]?.input).toMatchObject({ sessionLive: false });
  });

  it('a lobby request never asks the pre-check', async () => {
    const h = await createHarness(refusing('reschedule_used'));
    const res = await h.request('POST', '/v1/otp/request', { json: { token: LINK() } });
    expect(res.status).toBe(200);
    expect(apiCalls(h, 'portalCheck')).toEqual([]);
  });

  it('an answer that does not fit, or a runtime failure, is 503 and issues nothing', async () => {
    for (const impl of [
      { portalCheck: async () => ({ ok: true, extra: 1 }) },
      { portalCheck: async () => ({ ok: false }) },
      refusing('Internal error: overloaded'),
    ] satisfies ApiImpl[]) {
      const h = await createHarness(impl);
      const res = await manage(h);
      expect(res.status).toBe(503);
      expect(otpMethods(h)).not.toContain('issue');
      expect(apiCalls(h, 'messagingSend')).toEqual([]);
    }
  });

  it('a binding without the method fails closed (503) and issues nothing', async () => {
    const h = await createHarness();
    delete (h.env.API as unknown as Record<string, unknown>).portalCheck;
    const res = await manage(h);
    expect(res.status).toBe(503);
    expect(otpMethods(h)).not.toContain('issue');
  });
});

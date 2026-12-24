// What the candidate service refuses when a row is not as it should be, or changed under its hands (specs/d1-demo-slice.md
// §4.1, §4.2; m2-scheduling-invites.md R5-19, R5-63, DB-B2-4; m3b-candidate-experience.md B-10; plan gate G12): no token without
// a consent and a verified code, no mail without a recipient and its key, no answer made up from a missing window, and a
// request that lost a race says what the winner left. Found by the coverage list (M3A-REV-10). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { ORG, TV } from './candidate.test-helpers.js';
import {
  at,
  claimsOf,
  code,
  grant,
  LINK,
  m2Setup,
  MIN,
  NONCE,
  scheduledInvite,
  T0,
  toConsented,
  type M2Ctx,
} from './schedule.test-helpers.js';
import { createCandidateService } from './service.js';
import { GuardRefusal, type OrgStore } from './store.js';
import { sha256Hex } from './encoding.js';
import { signCandidateToken } from './token.js';

/** The service on a store with some methods replaced; each gets the real store of its transaction. */
const altered = (ctx: M2Ctx, change: (s: OrgStore) => Partial<OrgStore>) =>
  createCandidateService({
    ...ctx.deps,
    store: {
      ...ctx.deps.store,
      withOrg: (orgId, fn) => ctx.deps.store.withOrg(orgId, (s) => fn({ ...s, ...change(s) })),
    },
  });
const lobbyTokenOf = (ctx: M2Ctx, inv: { id: string; candidateId: string }) => {
  const iat = Math.floor(ctx.fake.clock.now / 1000);
  const ids = { sub: inv.candidateId, candidate_id: inv.candidateId, invitation_id: inv.id };
  return signCandidateToken(ctx.keys.signer, {
    ...{ ...ids, org_id: ORG, typ: 'lobby', nonce: NONCE },
    ...{ iat, exp: iat + 1800 },
  });
};
const mint = (id: string) => ({ invitationId: id, orgId: ORG, nonce: NONCE });
const otp = (id: string) => ({
  ...{ invitationId: id, orgId: ORG, code: '123456', idempotencyKey: 'challenge-1' },
  purpose: 'lobby' as const,
});
const noWindow = () => ({ window: async () => null });

describe('sessionGrant: no session token without what a session needs', () => {
  it('an adult without a consent, or whose consent gave no session id: step_required (D1-13)', async () => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation({ status: 'otp_verified', adultSelfDeclared: true });
    const token = await lobbyTokenOf(ctx, inv);
    expect(await code(grant(ctx, token))).toBe('step_required');
    ctx.fake.lobbyAsGateway(inv.id);
    expect(await code(grant(ctx, token))).toBe('ok');
    const { sessionId } = inv;
    inv.sessionId = null;
    expect(await code(grant(ctx, token))).toBe('step_required');
    inv.sessionId = sessionId;
    ctx.fake.consents.clear();
    expect(await code(grant(ctx, token))).toBe('step_required');
  });

  // Everything else a grant needs is there, the consent too, so only the adult check of the grant itself can refuse.
  it.each(['otp_verified', 'started'] as const)(
    'a %s row with a consent but without a self-declared adult: step_required (rule 9, D1-13)',
    async (status) => {
      const ctx = await m2Setup();
      const inv = ctx.fake.addInvitation();
      const { lobbyToken } = await toConsented(ctx, inv.id);
      Object.assign(inv, status === 'started' ? { status, startedAt: at(T0) } : { status });
      expect(await code(grant(ctx, lobbyToken))).toBe('ok');
      for (const adultSelfDeclared of [null, false]) {
        Object.assign(inv, { adultSelfDeclared });
        expect(await code(grant(ctx, lobbyToken))).toBe('step_required');
      }
    },
  );

  it('a consent on a row whose code was never verified: step_required', async () => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation();
    await toConsented(ctx, inv.id);
    inv.status = 'sent';
    expect(await code(grant(ctx, await lobbyTokenOf(ctx, inv)))).toBe('step_required');
  });

  it.each([
    ['published', 'ok'],
    ['retired', 'ok'],
    ['draft', 'unavailable'],
  ] as const)('a test version that is %s: %s', async (status, answer) => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation();
    const { lobbyToken } = await toConsented(ctx, inv.id);
    Object.assign(ctx.fake.testVersions.get(TV) ?? {}, { status });
    expect(await code(grant(ctx, lobbyToken))).toBe(answer);
  });

  it('a drive row without a window is unavailable, never a start at any time (R5-63)', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 20);
    const { lobbyToken } = await toConsented(ctx, inv.id);
    ctx.setNow(T0 + 20 * MIN);
    const start = {
      lobbyToken,
      rulesAcknowledged: true,
      photo: { skippedReason: 'declined' },
    } as const;
    expect(await code(altered(ctx, noWindow).sessionGrant(start))).toBe('unavailable');
    expect(await code(ctx.svc.sessionGrant(start))).toBe('ok');
  });

  it('a drive row that has no grant time yet gets the token’s (R5-66 a)', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 20);
    const { lobbyToken } = await toConsented(ctx, inv.id);
    inv.sessionGrantExp = null;
    ctx.setNow(T0 + 20 * MIN);
    const { sessionToken } = await grant(ctx, lobbyToken);
    expect(inv.sessionGrantExp).toBe(at(Number(claimsOf(sessionToken).exp) * 1000));
  });
});

describe('sessionStarted', () => {
  const started = (ctx: M2Ctx, inv: { id: string; sessionId: string | null }) => ({
    invitationId: inv.id,
    orgId: ORG,
    sessionId: inv.sessionId ?? '',
    startedAt: at(ctx.fake.clock.now),
  });
  const consented = async () => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation();
    await toConsented(ctx, inv.id);
    return { ctx, inv };
  };

  it('needs a verified code and an adult, whatever the caller says', async () => {
    for (const patch of [{ status: 'sent' }, { adultSelfDeclared: null }] as const) {
      const { ctx, inv } = await consented();
      Object.assign(inv, patch);
      expect(await code(ctx.svc.sessionStarted(started(ctx, inv)))).toBe('step_required');
      expect(inv.startedAt).toBeNull();
    }
  });

  it('two at once: the one that wrote nothing answers what the other one stored', async () => {
    const { ctx, inv } = await consented();
    const first = at(T0 - 5_000);
    const svc = altered(ctx, () => ({
      markStarted: async () => {
        Object.assign(inv, { status: 'started', startedAt: first });
        return null;
      },
    }));
    expect(await svc.sessionStarted(started(ctx, inv))).toEqual({ startedAt: first });
  });

  it('a start that nobody stored is no start: unavailable, so the edge tries again', async () => {
    const { ctx, inv } = await consented();
    const svc = altered(ctx, () => ({ markStarted: async () => null }));
    expect(await code(svc.sessionStarted(started(ctx, inv)))).toBe('unavailable');
    expect(inv.status).toBe('otp_verified');
  });
});

describe('lobbyMint', () => {
  it('two logins at once: the one that moved nothing goes on with the row as it is now', async () => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation();
    const svc = altered(ctx, (s) => ({
      moveStatus: async (id, from, to) => {
        await s.moveStatus(id, from, to);
        return false;
      },
    }));
    const out = await svc.lobbyMint(mint(inv.id));
    expect(claimsOf(out.lobbyToken)).toMatchObject({ typ: 'lobby', invitation_id: inv.id });
    expect(out.next).toBe('age');
  });

  it('a row that is gone when it is read again: no token', async () => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation();
    const svc = altered(ctx, () => ({
      moveStatus: async () => {
        ctx.fake.invitations.delete(inv.id);
        return false;
      },
    }));
    expect(await code(svc.lobbyMint(mint(inv.id)))).toBe('invalid_link');
  });

  it('a drive row whose start window ended while the row was written: lobby_closed, no token', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 20);
    // The lobby is open at the first look; the window and its minute of grace are over at the second.
    ctx.setNow(T0 + 35 * MIN);
    const svc = altered(ctx, (s) => ({
      moveStatus: async (...args) => {
        ctx.setNow(T0 + 36 * MIN);
        return s.moveStatus(...args);
      },
    }));
    expect(await code(svc.lobbyMint(mint(inv.id)))).toBe('lobby_closed');
  });

  it('says what comes next: the age, then the consent, then the photo', async () => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation();
    const next = async () => (await ctx.svc.lobbyMint(mint(inv.id))).next;
    expect(await next()).toBe('age');
    inv.adultSelfDeclared = true;
    expect(await next()).toBe('consent');
    ctx.fake.lobbyAsGateway(inv.id);
    expect(await next()).toBe('photo');
  });

  it('a drive row without a window: unavailable for the link, the code and the login (fail closed)', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 20);
    const svc = altered(ctx, noWindow);
    expect(await code(svc.inviteResolve({ token: LINK }))).toBe('unavailable');
    expect(await code(svc.messagingSend(otp(inv.id)))).toBe('unavailable');
    expect(await code(svc.lobbyMint(mint(inv.id)))).toBe('unavailable');
    expect(ctx.mails).toEqual([]);
  });
});

describe('the one-time code is sent only to a stored recipient', () => {
  it('no address on a row without a drive: unavailable, and the row is not `sent`', async () => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation({ status: 'created', contactEmail: null });
    expect(await code(ctx.svc.messagingSend(otp(inv.id)))).toBe('unavailable');
    expect(inv.status).toBe('created');
  });

  it('a drive row without its recipient, or without the key of it: unavailable, no mail', async () => {
    for (const lose of ['recipients', 'orgKeys'] as const) {
      const ctx = await m2Setup();
      const { inv } = await scheduledInvite(ctx, 20, {}, { status: 'created' });
      ctx.fake[lose].clear();
      expect(await code(ctx.svc.messagingSend(otp(inv.id)))).toBe('unavailable');
      expect(ctx.mails).toEqual([]);
      expect(inv.status).toBe('created');
    }
  });
});

describe('inviteResolve', () => {
  it('a test version that cannot be read: the link still answers, without a title and a length', async () => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation({ linkHash: await sha256Hex(LINK) });
    ctx.fake.testVersions.clear();
    const out = await ctx.svc.inviteResolve({ token: LINK });
    expect(out).toEqual({
      invitationId: inv.id,
      orgId: ORG,
      candidateId: inv.candidateId,
      state: 'sent',
    });
  });
});

describe('portalReschedule', () => {
  const world = async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 600);
    const to = ctx.fake.addSlot({ startsAt: at(T0 + 900 * MIN) });
    const { portalToken } = await ctx.svc.portalMint(mint(inv.id));
    return { ctx, move: { portalToken, toSlotId: to.id } };
  };

  it('a refusal of the database that this code does not know is unavailable, not a wrong reason', async () => {
    const { ctx, move } = await world();
    const svc = altered(ctx, () => ({
      selfReschedule: () => Promise.reject(new GuardRefusal('something new')),
    }));
    expect(await code(svc.portalReschedule(move))).toBe('unavailable');
  });

  it('a moved row without a window afterwards is unavailable', async () => {
    const { ctx, move } = await world();
    let moved = false;
    const svc = altered(ctx, (s) => ({
      selfReschedule: async (...args) => {
        await s.selfReschedule(...args);
        moved = true;
      },
      window: async (id) => (moved ? null : s.window(id)),
    }));
    expect(await code(svc.portalReschedule(move))).toBe('unavailable');
  });
});

describe('a declaration is stored encrypted or not at all (B-10, E18)', () => {
  const declare = async (
    ctx: M2Ctx,
    svc: Pick<M2Ctx['svc'], 'accommodationDeclare'>,
  ): Promise<string> => {
    const inv = ctx.fake.addInvitation();
    const { lobbyToken } = await toConsented(ctx, inv.id);
    return code(
      svc.accommodationDeclare({
        lobbyToken,
        declarationId: '12121212-3434-4565-8787-909090909090',
        kinds: ['no_camera'],
        extraTime: null,
      }),
    );
  };

  it('a key service that does not answer, or gives a key that cannot encrypt: unavailable', async () => {
    const readOnly = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'decrypt',
    ]);
    const faults = [
      { generateDataKey: () => Promise.reject(new Error('kms unavailable')) },
      {
        generateDataKey: async () => ({
          ...{ keyVersion: 1, kmsKeyRef: 'dev:1', wrapped: 'd'.repeat(64), plaintext: readOnly },
        }),
      },
    ];
    for (const fault of faults) {
      const ctx = await m2Setup();
      const { km } = ctx.gateway;
      const svc = createCandidateService({
        ...ctx.deps,
        keyManager: () => ({ ...km, ...fault }) as typeof km,
      });
      expect(await declare(ctx, svc)).toBe('unavailable');
      expect(ctx.gateway.declared).toEqual([]);
    }
    const ctx = await m2Setup();
    expect(await declare(ctx, ctx.svc)).toBe('ok');
    expect(ctx.gateway.declared).toHaveLength(1);
  });
});

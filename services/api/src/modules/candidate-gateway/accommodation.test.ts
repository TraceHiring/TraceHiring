// AT-M3b-08 (the api's half) and AT-M3b-14's storage (specs/m3b-candidate-experience.md B-10, B-11, W0-12, W0-19, W0-23):
// the declaration through the candidate service, which encrypts it, and the real gateway steps on the database double. The
// gateway gets a ciphertext of one length whatever was declared; the extra-time request is decided by the policy; the same
// declaration again changes nothing. The real guards are pgTAP's (rls_m3b_extra_time). Synthetic data only.
import {
  AccommodationKind,
  decodeDeclaration,
  NO_ACCOMMODATION,
  type AccommodationsReq,
} from '@trace/shared/contracts/m3b';
import { createLogger } from '@trace/shared/log';
import { describe, expect, it } from 'vitest';
import { runCandidateMethod } from '../candidate/candidate-rpc.js';
import {
  ORG,
  codeOf,
  gatewayDeps,
  gatewaySetup,
  openDeclaration,
  type FakeInvitation,
} from '../candidate/candidate.test-helpers.js';
import type { CandidateDeps } from '../candidate/service.js';
import { accommodationDeclare, extraTimeStartNow, lobbyContext } from './steps.js';
import { SQL } from './sql.js';

const ID = 'abababab-abab-4bab-8bab-000000000001';
const OTHER_ID = 'abababab-abab-4bab-8bab-000000000002';
const KINDS = AccommodationKind.options;
/** All 16 combinations of the four kinds. */
const COMBINATIONS = Array.from({ length: 16 }, (_, bits) =>
  KINDS.filter((_kind, i) => (bits & (1 << i)) !== 0),
);

const setup = async () => {
  const s = await gatewaySetup(SQL);
  const { deps: stubs, km } = gatewayDeps();
  const lines: string[] = [];
  const log = createLogger({ service: 'api', version: 'dev', sink: (l) => lines.push(l) });
  const deps: CandidateDeps = {
    ...stubs,
    store: s.fake.store,
    signer: async () => s.keys.signer,
    verifyKeys: async () => s.keys.keys,
    outbox: { write: async () => Promise.reject(new Error('unused')) },
    gateway: {
      lobbyContext: (token) => lobbyContext(s.env, token, s.rt),
      accommodationDeclare: (input) => accommodationDeclare(s.env, input, s.rt),
    },
    now: s.rt.now,
    newId: () => 'unused',
    newNonce: () => 'unused',
  };
  const declare = async (inv: FakeInvitation, req: Partial<AccommodationsReq> = {}) =>
    runCandidateMethod(
      'accommodationDeclare',
      {
        lobbyToken: await s.tokenFor(inv),
        declarationId: ID,
        kinds: [],
        extraTime: null,
        ...req,
      },
      () => ({ deps, close: async () => {} }),
      log,
    );
  const startNow = async (inv: FakeInvitation) =>
    extraTimeStartNow(s.env, await s.tokenFor(inv), s.rt);
  const maxPct = (pct: number) => {
    const policy = s.fake.policies.get(ORG);
    if (policy !== undefined) policy.autoMaxPct = pct;
  };
  /** The org's contacts key, as an operator tool with the KeyManager would get it. */
  const contactsKey = async () => {
    const stored = s.fake.orgKeys.get(`${ORG}:contacts:1`);
    if (stored === undefined) throw new Error('no key');
    return km.unwrap(ORG, 'contacts', stored.wrappedDek, stored.kmsKeyRef, stored.keyVersion);
  };
  return { ...s, deps, declare, startNow, maxPct, contactsKey, lines };
};

describe('the declaration is stored as a ciphertext that names nothing (B-10, W0-19, W0-23)', () => {
  it('all 16 combinations of kinds give ciphertexts of one length, and each decrypts to what was declared', async () => {
    const s = await setup();
    const lengths = new Set<number>();
    for (const [i, kinds] of COMBINATIONS.entries()) {
      const inv = s.consented();
      const declarationId = `abababab-abab-4bab-8bab-${String(i).padStart(12, '0')}`;
      await s.declare(inv, { declarationId, kinds });
      const { payloadCt } = s.fake.accommodations.get(inv.id) ?? { payloadCt: '' };
      lengths.add(payloadCt.length);
      const text = await openDeclaration(await s.contactsKey(), inv.id, payloadCt);
      expect(decodeDeclaration(text)).toEqual({
        kinds,
        declaredAt: new Date(s.fake.clock.now).toISOString(),
      });
    }
    expect(COMBINATIONS).toHaveLength(16);
    expect(lengths.size).toBe(1);
  });

  it('a ciphertext moved to another invitation does not decrypt', async () => {
    const s = await setup();
    const inv = s.consented();
    const other = s.consented();
    await s.declare(inv, { kinds: ['no_camera'] });
    const { payloadCt } = s.fake.accommodations.get(inv.id) ?? { payloadCt: '' };
    const key = await s.contactsKey();
    await expect(openDeclaration(key, other.id, payloadCt)).rejects.toThrow('decrypt_failed');
  });

  it('no kind reaches the gateway, a log line, an error or the answer; the answer has the three flags', async () => {
    const s = await setup();
    const out = await s.declare(s.consented(), { kinds: [...KINDS] });
    expect(out).toEqual({
      extraTime: null,
      flags: { applied: true, cameraOff: true, micMonitoringOff: true },
    });
    const failing = s.consented();
    s.fake.gatewayFaults.push({
      text: SQL.declareAccommodation,
      error: Object.assign(new Error(`no_camera screen_reader ${failing.id}`), { code: '08006' }),
    });
    expect(
      await codeOf(s.declare(failing, { declarationId: OTHER_ID, kinds: ['no_camera'] })),
    ).toBe('unavailable');
    expect(s.lines).toHaveLength(1);
    const seen = JSON.stringify([s.fake.gatewayCalls.map((c) => c.params), s.lines, out]);
    for (const kind of KINDS) expect(seen).not.toContain(kind);
    expect(s.lines.join()).not.toContain(failing.id);
  });

  it('nothing declared is a declaration too: no flag is set', async () => {
    const s = await setup();
    const inv = s.consented();
    expect((await s.declare(inv)).flags).toEqual({
      applied: false,
      cameraOff: false,
      micMonitoringOff: false,
    });
    expect(s.fake.accommodations.has(inv.id)).toBe(true);
  });

  it('uses the org’s stored contacts key, and creates it, and no other, on first use (D2-DB-4)', async () => {
    const s = await setup();
    await s.declare(s.consented());
    const first = structuredClone([...s.fake.orgKeys]);
    expect(first.map(([k]) => k)).toEqual([`${ORG}:contacts:1`]);
    await s.declare(s.consented(), { declarationId: OTHER_ID });
    expect([...s.fake.orgKeys]).toEqual(first);
  });

  it('without a KeyManager it is unavailable and nothing is stored, never plain text (E18)', async () => {
    const s = await setup();
    s.deps.keyManager = () => null;
    expect(await codeOf(s.declare(s.consented(), { kinds: ['no_voice'] }))).toBe('unavailable');
    expect(s.fake.accommodations.size).toBe(0);
    expect(s.fake.gatewayCalls).toEqual([]);
  });
});

describe('when a declaration is possible', () => {
  it('only after the consent, only once, only before the start and on a live link', async () => {
    const s = await setup();
    expect(await codeOf(s.declare(s.adult()))).toBe('step_required');
    expect(await codeOf(s.declare(s.consented({ status: 'withdrawn' })))).toBe('withdrawn');
    expect(await codeOf(s.declare(s.consented({ status: 'revoked' })))).toBe('link_revoked');
    expect(
      await codeOf(
        s.declare(s.consented({ status: 'started', startedAt: '2026-10-17T07:59:00Z' })),
      ),
    ).toBe('step_required');
    const late = s.consented({ expiresAt: new Date(s.fake.clock.now - 1000).toISOString() });
    expect(await codeOf(s.declare(late))).toBe('link_expired');
    expect(s.fake.accommodations.size).toBe(0);
  });

  it('the same declaration again is a no-op that answers the stored request; another one is a conflict', async () => {
    const s = await setup();
    const inv = s.consented();
    const ask = { pct: 50, choice: 'ask' } as const;
    const first = await s.declare(inv, { extraTime: ask });
    expect(first.extraTime?.status).toBe('pending');
    const stored = structuredClone([...s.fake.accommodations]);
    // T4: a replay with other kinds answers no flags at all, never its own.
    const replay = await s.declare(inv, { extraTime: ask, kinds: ['no_camera'] });
    expect(replay).toEqual({ extraTime: first.extraTime, flags: null, extraTimeAutoMaxPct: 25 });
    // A replay adds no request that the first did not make.
    const plain = s.consented();
    await s.declare(plain, { declarationId: OTHER_ID });
    expect(
      (await s.declare(plain, { declarationId: OTHER_ID, extraTime: ask })).extraTime,
    ).toBeNull();
    expect(await codeOf(s.declare(inv, { declarationId: OTHER_ID }))).toBe('conflict');
    expect([...s.fake.accommodations].slice(0, 1)).toEqual(stored);
    expect(s.fake.extraTime.size).toBe(1);
  });

  it('a replay says that it is one, whatever kinds it carries, and changes nothing stored (D2-SEC-3)', async () => {
    const s = await setup();
    const inv = s.consented();
    const input = async (payloadCt: string) => ({
      lobbyToken: await s.tokenFor(inv),
      declarationId: ID,
      payloadCt,
      keyVersion: 1,
      extraTime: null,
    });
    const send = async (ct: string) => accommodationDeclare(s.env, await input(ct), s.rt);
    expect(await send('v1.1.first')).toEqual({ extraTime: null, replayed: false });
    expect(await send('v1.1.other')).toEqual({ extraTime: null, replayed: true });
    expect(s.fake.accommodations.get(inv.id)?.payloadCt).toBe('v1.1.first');
  });

  it('a double click: the second insert waits for the first and finds its request', async () => {
    const s = await setup();
    const inv = s.consented();
    const extraTime = { pct: 25, choice: 'ask' } as const;
    s.fake.gatewayRaces.push({
      text: SQL.declareAccommodation,
      run: () => {
        s.fake.accommodations.set(inv.id, {
          declarationId: ID,
          payloadCt: 'v1.1.x',
          keyVersion: 1,
        });
        s.fake.extraTime.set(inv.id, {
          choice: 'auto',
          requestedPct: 25,
          policyMaxPct: 25,
          status: 'auto_approved',
          grantedPct: 25,
          decisionDueAt: null,
          rescheduleUsed: false,
        });
      },
    });
    expect((await s.declare(inv, { extraTime })).extraTime?.grantedPct).toBe(25);
    expect(s.ran(SQL.requestExtraTime)).toBe(0);
  });
});

describe('extra time (B-11, F-M3b-2)', () => {
  it.each([
    // policy maximum, asked, choice, expected status and grant
    [25, 25, 'ask', 'auto_approved', 25],
    [25, 25, 'start_now', 'auto_approved', 25],
    [10, 25, 'ask', 'pending', null],
    [10, 50, 'start_now', 'auto_approved', 10],
    [0, 25, 'start_now', 'auto_approved', 0],
    [25, 100, 'ask', 'pending', null],
  ] as const)(
    'policy %i %%: +%i %% with "%s" is %s, granted %s',
    async (max, pct, choice, status, grantedPct) => {
      const s = await setup();
      s.maxPct(max);
      const { extraTime } = await s.declare(s.consented(), { extraTime: { pct, choice } });
      expect(extraTime).toEqual({
        status,
        requestedPct: pct,
        grantedPct,
        decisionDueAt:
          status === 'pending'
            ? new Date(s.fake.clock.now + (47 * 60 + 55) * 60_000).toISOString()
            : null,
      });
    },
  );

  // RE6-2: the login told the maximum of that moment; what is granted is the one fixed with the request.
  it('answers the maximum that was fixed with the request, also to a replay after the policy changed', async () => {
    const s = await setup();
    const inv = s.consented();
    s.maxPct(25);
    expect((await lobbyContext(s.env, await s.tokenFor(inv), s.rt)).extraTimeAutoMaxPct).toBe(25);
    s.maxPct(10); // the employer, while the candidate reads the rules
    const extraTime = { pct: 25, choice: 'ask' } as const;
    const first = await s.declare(inv, { extraTime });
    expect(first).toMatchObject({ extraTime: { status: 'pending' }, extraTimeAutoMaxPct: 10 });
    s.maxPct(20);
    expect((await s.declare(inv, { extraTime })).extraTimeAutoMaxPct).toBe(10);
    expect((await s.startNow(inv)).extraTime.grantedPct).toBe(10);
    // Nothing was fixed without a request, and the answer names nothing.
    const without = await s.declare(s.consented(), { declarationId: OTHER_ID });
    expect(without).toEqual({ extraTime: null, flags: NO_ACCOMMODATION });
  });

  it('the declaration and the request commit together or not at all', async () => {
    const s = await setup();
    const inv = s.consented();
    s.fake.gatewayFaults.push({
      text: SQL.requestExtraTime,
      error: Object.assign(new Error('lost'), { code: '08006' }),
    });
    const extraTime = { pct: 50, choice: 'ask' } as const;
    expect(await codeOf(s.declare(inv, { extraTime }))).toBe('unavailable');
    expect(s.fake.accommodations.size).toBe(0);
    // The retry with the same id stores both.
    expect((await s.declare(inv, { extraTime })).extraTime?.status).toBe('pending');
  });

  it('a waiting candidate starts now with the automatic amount of the request, and a second tap changes nothing', async () => {
    const s = await setup();
    s.maxPct(10);
    const inv = s.consented();
    await s.declare(inv, { extraTime: { pct: 75, choice: 'ask' } });
    s.maxPct(25);
    const { extraTime } = await s.startNow(inv);
    expect(extraTime).toMatchObject({ status: 'auto_approved', requestedPct: 75, grantedPct: 10 });
    expect((await s.startNow(inv)).extraTime).toEqual(extraTime);
    expect(s.ran(SQL.startNow)).toBe(1);
  });

  it('a decision that came first stands, also when it lands during the tap', async () => {
    const s = await setup();
    const inv = s.consented();
    await s.declare(inv, { extraTime: { pct: 50, choice: 'ask' } });
    s.fake.gatewayRaces.push({
      text: SQL.startNow,
      run: () => {
        Object.assign(s.fake.extraTime.get(inv.id) ?? {}, { status: 'approved', grantedPct: 50 });
      },
    });
    expect((await s.startNow(inv)).extraTime).toMatchObject({ status: 'approved', grantedPct: 50 });
  });

  it('without a request there is nothing to change', async () => {
    const s = await setup();
    expect(await codeOf(s.startNow(s.consented()))).toBe('conflict');
    expect(await codeOf(s.startNow(s.consented({ status: 'withdrawn' })))).toBe('withdrawn');
  });
});

describe('lobbyContext (B-43, W1-5, W0-21)', () => {
  it('answers the candidate’s own state and the employer’s contact', async () => {
    const s = await setup();
    s.maxPct(10);
    const inv = s.consented();
    const context = async () => lobbyContext(s.env, await s.tokenFor(inv), s.rt);
    expect(await context()).toEqual({
      uses: { voice: false, microphone: false },
      extraTimeAutoMaxPct: 10,
      accommodationsDeclared: false,
      extraTime: null,
      support: { email: null, whatsapp: null },
    });
    Object.assign(s.fake.policies.get(ORG) ?? {}, {
      supportEmail: 'help@example.test',
      supportWhatsapp: '+910000000000',
    });
    await s.declare(inv, { kinds: ['no_camera'], extraTime: { pct: 50, choice: 'ask' } });
    const after = await context();
    expect(after).toMatchObject({
      accommodationsDeclared: true,
      extraTime: { status: 'pending', requestedPct: 50 },
      support: { email: 'help@example.test', whatsapp: '+910000000000' },
    });
    expect(JSON.stringify(after)).not.toContain('camera');
  });

  it.each([
    [false, null, false],
    [false, 'off', false],
    [false, 'on', true],
    [true, null, true],
  ])('voice section %s and mic_speech_presence %s: microphone %s', async (voice, mic, uses) => {
    const s = await setup();
    const inv = s.consented();
    if (voice) s.fake.voiceVersions.add(inv.testVersionId);
    const ruleset = s.fake.testVersions.get(inv.testVersionId)?.rulesetVersionId ?? '';
    if (mic !== null) {
      s.fake.rulesets.set(ruleset, {
        settings: { mic_speech_presence: mic },
        catalogVersion: 'm1-settings-v1',
        signalSettings: {},
      });
    }
    const context = await lobbyContext(s.env, await s.tokenFor(inv), s.rt);
    expect(context.uses).toEqual({ voice, microphone: uses });
  });
});

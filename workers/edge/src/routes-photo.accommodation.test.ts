// M3b B-9, B-10, D1-SEC-6 (specs/m3b-candidate-experience.md E12, AT-M3b-14): the declared flags at the edge after the
// declaration. No start photo is taken under "no camera", confirmed or still unanswered; a link that expired keeps the
// flags (W2-9); a revoked or blocked invitation lets them go. Through the real app and the real
// object on fakes. Synthetic data only.
import { OtpVerifyRes } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { sha256HexBytes } from './encoding.js';
import {
  createHarness,
  LINK,
  MapKv,
  NOTICE_ID,
  testJpeg,
  type Harness,
} from './edge.test-helpers.js';
import { LobbyCore } from './lobby-core.js';
import type { LobbyRecord } from './lobby-record.js';
import { INVITATION, ORG } from './token.test-helpers.js';

const NO_CAMERA = { applied: true, cameraOff: true, micMonitoringOff: false };
const context = {
  uses: { voice: false, microphone: false },
  extraTimeAutoMaxPct: 25,
  accommodationsDeclared: true,
  extraTime: null,
  support: { email: null, whatsapp: null },
};
type Api = Record<string, (input: unknown) => Promise<object>>;

/** A candidate past the one-time code who declared "no camera"; `answered`: whether api's answer came back. */
const declared = async (answered = true) => {
  const link = { state: 'otp_verified' };
  const h = await createHarness({
    inviteResolve: async () => ({
      invitationId: INVITATION,
      orgId: ORG,
      candidateId: INVITATION,
      state: link.state,
    }),
    accommodationDeclare: async () => {
      if (!answered) throw new Error('unavailable');
      return { extraTime: null, flags: NO_CAMERA };
    },
  });
  const token = await h.login();
  const res = await h.request('POST', '/v1/lobby/accommodations', {
    token,
    json: { declarationId: NOTICE_ID, kinds: ['no_camera'], extraTime: null },
  });
  expect(res.status).toBe(answered ? 200 : 503);
  return { h, link, token };
};

const upload = async (h: Harness, token: string) => {
  const jpeg = testJpeg(640, 480);
  return h.request('PUT', '/v1/lobby/photo', {
    token,
    body: jpeg,
    headers: { 'content-type': 'image/jpeg', 'x-photo-sha256': await sha256HexBytes(jpeg) },
  });
};
const record = (h: Harness) => h.otp.kvs.get(INVITATION)?.get<LobbyRecord>('lobby:record');
const linkRoutes = (code: string) =>
  [
    ['/v1/invite/resolve', { token: LINK() }],
    ['/v1/otp/request', { token: LINK() }],
    ['/v1/otp/request', { token: LINK(), purpose: 'manage' }],
    ['/v1/otp/request', { token: LINK(), purpose: 'status' }],
    ['/v1/otp/verify', { token: LINK(), code }],
  ] as const;

describe('the flags over the life of a link (D1-SEC-6)', () => {
  it('a link that was answered as expired and is live again: the flags are still answered and the photo refused', async () => {
    const { h, link } = await declared();
    h.clock.ms += 30_000;
    link.state = 'expired';
    for (const [path, json] of linkRoutes('000000')) await h.request('POST', path, { json });
    expect(record(h)?.flags).toEqual(NO_CAMERA);

    // Were it live again (a longer drive moves the end of a live invitation), the flags still count.
    link.state = 'otp_verified';
    h.clock.ms += 10 * 60_000;
    const api = h.env.API as unknown as Api;
    const mint = api.lobbyMint;
    api.lobbyMint = async (input) => ({ ...(await mint?.(input)), lobby: context });
    expect((await h.request('POST', '/v1/otp/request', { json: { token: LINK() } })).status).toBe(
      200,
    );
    const res = await h.request('POST', '/v1/otp/verify', {
      json: { token: LINK(), code: h.codes().at(-1) },
    });
    const body = OtpVerifyRes.parse(await res.json());
    expect(body.lobby?.flags).toEqual(NO_CAMERA);
    const photo = await upload(h, body.lobbyToken);
    expect([photo.status, await photo.json()]).toEqual([409, { error: 'conflict' }]);
    expect(h.evidence.objects.size).toBe(0);
  });

  it.each(['revoked', 'blocked_age'])(
    'a %s invitation lets them go, by any link route',
    async (s) => {
      for (const [path, json] of linkRoutes('000000')) {
        for (const answered of [true, false]) {
          const { h, link } = await declared(answered);
          link.state = s;
          await h.request('POST', path, { json });
          expect(record(h), path).toMatchObject({ flags: null, proposed: null });
        }
      }
    },
  );
});

describe('clearing the flags on a link that is over', () => {
  const over = async (state: string) => {
    const link = { state: 'sent' };
    const h = await createHarness({
      inviteResolve: async () => ({
        invitationId: INVITATION,
        orgId: ORG,
        candidateId: INVITATION,
        state: link.state,
      }),
    });
    await h.login();
    link.state = state;
    h.clock.ms += 30_000;
    return h;
  };

  it.each(['revoked', 'blocked_age'])(
    '%s: nothing declared, so no record is written',
    async (s) => {
      const h = await over(s);
      for (const [path, json] of linkRoutes('000000')) await h.request('POST', path, { json });
      expect(h.otp.calls.map((c) => c.method)).toContain('clearFlags');
      expect(record(h)).toBeUndefined();
    },
  );

  it('a record without flags is not written again; what is left of the flags always goes', async () => {
    const kv = new MapKv();
    const core = new LobbyCore(kv);
    const writes: string[] = [];
    const put = kv.put.bind(kv);
    kv.put = (key, value) => {
      writes.push(key);
      put(key, value);
    };
    await core.proposeDeclaration('declaration-1', NO_CAMERA);
    await core.proposeDeclaration('declaration-2', { ...NO_CAMERA, cameraOff: false });
    await core.clearFlags();
    expect(kv.get('lobby:proposed_earlier')).toBeUndefined();
    await core.proposeDeclaration('declaration-3', NO_CAMERA);
    await core.confirmDeclaration('declaration-3');
    await core.clearFlags();
    const cleared = { flags: null, proposed: null, declared: true };
    expect(await core.lobbyRecord()).toMatchObject(cleared);
    writes.length = 0;
    await core.clearFlags();
    expect(writes).toEqual([]);
    expect(await core.lobbyRecord()).toMatchObject(cleared);
  });

  it.each([
    ['revoked', [200, 410, 410, 200, 410]],
    ['blocked_age', [200, 403, 403, 403, 403]],
  ] as const)('%s: a failed clearing does not change the answer', async (s, expected) => {
    const answers = async (fails: boolean) => {
      const h = await over(s);
      const core = h.otp.cores.get(INVITATION);
      if (core === undefined) throw new Error('no object');
      if (fails) core.clearFlags = () => Promise.reject(new Error('object reset'));
      const seen = [];
      for (const [path, json] of linkRoutes('000000')) {
        const res = await h.request('POST', path, { json });
        seen.push([res.status, await res.json()]);
      }
      return seen;
    };
    const failed = await answers(true);
    expect(failed.map(([status]) => status)).toEqual(expected);
    expect(failed).toEqual(await answers(false));
  });
});

describe('PUT /v1/lobby/photo under "no camera" (B-9, E12)', () => {
  it.each([
    ['a confirmed', true],
    ['an unanswered', false],
  ])(
    'under %s declaration: 409 before the body is looked at; nothing stored, no slot, api not asked',
    async (_name, answered) => {
      const { h, token } = await declared(answered);
      const calls = h.calls.length;
      const asked = () => h.otp.calls.filter((c) => c.method === 'takePhotoSlot');
      const bad = await h.request('PUT', '/v1/lobby/photo', { token, body: new Uint8Array(3) });
      for (const res of [await upload(h, token), bad]) {
        expect([res.status, await res.json()]).toEqual([409, { error: 'conflict' }]);
      }
      expect(h.calls).toHaveLength(calls);
      expect(asked()).toEqual([]);
      expect(h.evidence.objects.size).toBe(0);
    },
  );

  it('a record that cannot be read is 503, and nothing is stored', async () => {
    const { h, token } = await declared();
    const core = h.otp.cores.get(INVITATION);
    if (core === undefined) throw new Error('no object');
    core.lobbyRecord = () => Promise.reject(new Error('object reset'));
    const res = await upload(h, token);
    expect([res.status, await res.json()]).toEqual([503, { error: 'unavailable' }]);
    expect(h.evidence.objects.size).toBe(0);
  });
});

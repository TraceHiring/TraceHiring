// POST /v1/session/start and the other session routes when something behind them fails (specs/d1-demo-slice.md §4.1 step 7,
// §4.2, SEC-1): R2 is away or says something else than it did, api answers with a token that is not this candidate's. Each
// time nothing starts that should not, and the lobby token stays good for another try. Found by the coverage list
// (M3A-REV-10). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { sha256HexBytes } from './encoding.js';
import { testJpeg } from './edge.test-helpers.js';
import { VOICE_CHUNK_LIMIT } from './http.js';
import {
  CONSENT,
  sessionHarness,
  suspendAlarm,
  type SessionRouteHarness,
} from './session.test-helpers.js';
import {
  INVITATION,
  lobbyClaims,
  makeKey,
  ORG,
  OTHER_INVITATION,
  SESSION,
  signToken,
} from './token.test-helpers.js';

const DECLINED = { skippedReason: 'declined' };
const PHOTO_KEY = `media/${ORG}/${SESSION}/start_photo.jpg`;
const start = (h: SessionRouteHarness, token: string, photo: object = DECLINED) =>
  h.request('POST', '/v1/session/start', { token, json: { rulesAcknowledged: true, photo } });
const upload = async (h: SessionRouteHarness, token: string): Promise<string> => {
  const body = testJpeg(640, 480);
  const sha256 = await sha256HexBytes(body);
  const headers = { 'content-type': 'image/jpeg', 'x-photo-sha256': sha256 };
  const res = await h.request('PUT', '/v1/lobby/photo', { token, body, headers });
  if (res.status !== 200) throw new Error(`photo upload ${res.status}`);
  return sha256;
};
const startedCalls = (h: SessionRouteHarness) =>
  h.calls.filter((c) => c.method === 'sessionStarted').length;
/** 503, no session, nothing told to api; the lobby token goes on working. */
const expectNothingStarted = async (h: SessionRouteHarness, res: Response, lobby: string) => {
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ error: 'unavailable' });
  expect(h.session.sessions.get(INVITATION)?.kv.map.size ?? 0).toBe(0);
  expect(startedCalls(h)).toBe(0);
  h.clock.ms += 10_000;
  expect((await h.request('GET', '/v1/lobby/notice', { token: lobby })).status).toBe(200);
};

describe('the start photo while R2 is away', () => {
  it('no bucket, or one that answers no read: nothing starts, and the next try does', async () => {
    const unbound = await sessionHarness();
    const lobby = await unbound.login();
    const sha256 = await upload(unbound, lobby);
    const env = unbound.env as { EVIDENCE?: unknown };
    const { EVIDENCE: bucket } = env;
    env.EVIDENCE = undefined;
    await expectNothingStarted(unbound, await start(unbound, lobby, { sha256 }), lobby);
    env.EVIDENCE = bucket;
    expect((await start(unbound, lobby, { sha256 })).status).toBe(200);

    const h = await sessionHarness();
    const token = await h.login();
    const photo = { sha256: await upload(h, token) };
    h.evidence.state.failGets = 1;
    await expectNothingStarted(h, await start(h, token, photo), token);
    expect((await start(h, token, photo)).status).toBe(200);
  });

  it('a resume whose photo is pinned: the read of the pinned one fails, or it is another photo', async () => {
    const h = await sessionHarness();
    const lobby = await h.login();
    const sha256 = await upload(h, lobby);
    expect((await start(h, lobby, { sha256 })).status).toBe(200);
    h.clock.ms += 31_000;
    const again = await h.login();
    const { bucket } = h.evidence;
    const head = bucket.head.bind(bucket);
    bucket.head = () => Promise.reject(new Error('r2 unavailable'));
    const away = await start(h, again, { sha256 });
    expect(away.status).toBe(503);
    bucket.head = head;
    const other = await start(h, again, { sha256: 'd'.repeat(64) });
    expect(other.status).toBe(400);
    expect(await other.json()).toEqual({ error: 'bad_request' });
    expect(startedCalls(h)).toBe(1);
    expect(h.evidence.objects.get(PHOTO_KEY)?.customMetadata).toMatchObject({ sha256 });
    expect((await start(h, again, { sha256 })).status).toBe(200);
  });

  it('the bucket goes away between the read and the pin: 503 before api is told, and a retry pins it', async () => {
    const h = await sessionHarness();
    const lobby = await h.login();
    const sha256 = await upload(h, lobby);
    const env = h.env as { EVIDENCE?: unknown };
    const { EVIDENCE: bucket } = env;
    // The working copy is read first; the session object starts next.
    const get = h.evidence.bucket.get.bind(h.evidence.bucket);
    h.evidence.bucket.get = async (key) => {
      const found = await get(key);
      env.EVIDENCE = undefined;
      return found;
    };
    expect((await start(h, lobby, { sha256 })).status).toBe(503);
    expect(startedCalls(h)).toBe(0);
    h.evidence.bucket.get = get;
    env.EVIDENCE = bucket;
    h.clock.ms += 10_000;
    expect((await start(h, lobby, { sha256 })).status).toBe(200);
    expect(startedCalls(h)).toBe(1);
    expect(h.evidence.objects.has(PHOTO_KEY)).toBe(true);
  });
});

describe('a grant whose token is not for this candidate’s session', () => {
  const NONCE = 'session-nonce-0001-abcdef';
  type Case = [string, (h: SessionRouteHarness) => Promise<object>];
  const signed = async (h: SessionRouteHarness, claims: object) => {
    const nowSec = Math.floor(h.clock.ms / 1000);
    const token = { ...lobbyClaims(nowSec), typ: 'session', nonce: NONCE, ...claims };
    return { sessionToken: await signToken(h.key, token) };
  };
  it.each<Case>([
    ['another invitation', (h) => signed(h, { invitation_id: OTHER_INVITATION })],
    ['another organisation', (h) => signed(h, { org_id: OTHER_INVITATION })],
    ['another candidate', (h) => signed(h, { candidate_id: CONSENT, sub: CONSENT })],
    ['another nonce', (h) => signed(h, { nonce: 'session-nonce-0009-abcdef' })],
    ['a lobby token', (h) => signed(h, { typ: 'lobby' })],
    [
      'a key the edge does not know',
      async (h) => ({
        sessionToken: await signToken(await makeKey('d1-2026-08'), {
          ...lobbyClaims(Math.floor(h.clock.ms / 1000)),
          ...{ typ: 'session', nonce: NONCE },
        }),
      }),
    ],
  ])('%s: 503, nothing starts, and the photo step stays open', async (_what, answer) => {
    const h = await sessionHarness();
    const lobby = await h.login();
    const api = h.env.API as unknown as Record<string, (i: unknown) => Promise<object>>;
    const { sessionGrant } = api;
    if (sessionGrant === undefined) throw new Error('no grant');
    api.sessionGrant = async (input) => ({ ...(await sessionGrant(input)), ...(await answer(h)) });
    await expectNothingStarted(h, await start(h, lobby), lobby);
    expect(h.otp.kvs.get(INVITATION)?.get('photo:closed')).toBeUndefined();
    api.sessionGrant = sessionGrant;
    expect((await start(h, lobby)).status).toBe(200);
  });
});

describe('the other session routes', () => {
  const KEY = 'K'.repeat(43);
  const bufferKey = (h: SessionRouteHarness, token: string) =>
    h.request('POST', '/v1/session/buffer-key', { token, json: { key: KEY } });

  it('buffer-key passes the object’s refusal on', async () => {
    const h = await sessionHarness();
    const { token, view } = await h.startSession();
    await h.request('POST', '/v1/session/submit', {
      token,
      json: { streamId: view.streamId, finalSeq: 0 },
    });
    const res = await bufferKey(h, token);
    expect(res.status).toBe(410);
    expect(await res.json()).toEqual({ error: 'closed' });
  });

  it('withdraw passes it on too: a test that is over is withdrawn from the status page', async () => {
    const h = await sessionHarness();
    const { token, view } = await h.startSession();
    const json = { streamId: view.streamId, finalSeq: 0 };
    expect((await h.request('POST', '/v1/session/submit', { token, json })).status).toBe(200);
    const confirm = { confirm: 'withdraw' };
    const res = await h.request('POST', '/v1/session/withdraw', { token, json: confirm });
    expect(res.status).toBe(410);
    expect(await res.json()).toEqual({ error: 'closed' });
  });

  it('a start on a suspended session that never set a key: the tail grant has none', async () => {
    for (const keyed of [false, true]) {
      const h = await sessionHarness();
      const { token } = await h.startSession();
      if (keyed) expect((await bufferKey(h, token)).status).toBe(200);
      h.clock.ms = suspendAlarm(h.clock.ms);
      const res = await start(h, await h.login());
      expect(res.status).toBe(200);
      const { tail } = (await res.json()) as { tail: Record<string, unknown> };
      expect(Object.keys(tail).sort()).toEqual([
        ...(keyed ? ['bufferKey'] : []),
        'expiresAt',
        'sessionToken',
      ]);
    }
  });

  it('a voice chunk that is longer than it says is 413: its bytes are counted, not its header', async () => {
    const h = await sessionHarness();
    const { token } = await h.startSession();
    const before = h.session.calls.length;
    const body = new Uint8Array(VOICE_CHUNK_LIMIT + 1);
    const headers = {
      ...{ 'content-type': 'audio/webm;codecs=opus', 'content-length': '10' },
      'x-chunk-sha256': await sha256HexBytes(body),
    };
    const res = await h.request('PUT', '/v1/session/voice/1/1/0', { token, body, headers });
    expect([res.status, await res.json()]).toEqual([413, { error: 'too_large' }]);
    expect(h.session.calls).toHaveLength(before);
  });

  it('a voice chunk without a type is 415, without its hash 400; the object is not asked', async () => {
    const h = await sessionHarness();
    const { token } = await h.startSession();
    const before = h.session.calls.length;
    const put = (headers: Record<string, string>) =>
      h.request('PUT', '/v1/session/voice/1/1/0', { token, body: new Uint8Array([1]), headers });
    const untyped = await put({ 'x-chunk-sha256': 'a'.repeat(64) });
    expect([untyped.status, await untyped.json()]).toEqual([415, { error: 'bad_media' }]);
    const unnamed = await put({ 'content-type': 'audio/webm;codecs=opus' });
    expect([unnamed.status, await unnamed.json()]).toEqual([400, { error: 'bad_request' }]);
    expect(h.session.calls).toHaveLength(before);
  });
});

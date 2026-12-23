/// <reference types="@cloudflare/vitest-pool-workers/types" />
// The session object's methods that no other test calls on the real class (the `edge-do` pool): each one reaches the core
// behind it with its own arguments, the object's R2 delete takes what a withdrawal leaves over, and no web request reaches
// either object. SessionCore's rules are covered on fakes. Found by the coverage list (M3A-REV-10). Synthetic data only.
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import { base64UrlEncode, sha256HexBytes, utf8 } from './encoding.js';
import { bound, otpStub, sessionStub } from './real.test-helpers.js';
import { manifest, Q1, vStart, WEBM } from './session-voice.test-helpers.js';
import { AUTH, LIBRARY_ORG, makePackageV3, mediaPath, startInput } from './session.test-helpers.js';
import { lobbyClaims, ORG } from './token.test-helpers.js';

const KEY = 'K'.repeat(43);
const ID = '12121212-3434-4565-8787-909090909090';

/** A running voice session on an object of its own. */
const running = async () => {
  const packages = env.PACKAGES;
  if (packages === undefined) throw new Error('the edge-do pool has no PACKAGES binding');
  const bytes = new TextEncoder().encode(JSON.stringify(makePackageV3()));
  const packageKey = `packages/${crypto.randomUUID()}.json`;
  await packages.put(packageKey, bytes);
  const sessionId = crypto.randomUUID();
  const stub = sessionStub();
  const out = await stub.start(startInput(await sha256HexBytes(bytes), { sessionId, packageKey }));
  if (!out.ok || out.kind !== 'live') throw new Error('start refused');
  return { stub, sessionId, streamId: out.view.streamId };
};
const metaOf = (stub: ReturnType<typeof sessionStub>) =>
  runInDurableObject(stub, (_o, state) => state.storage.kv.get<Record<string, unknown>>('meta'));

describe('SessionDO (real class)', () => {
  it('canStart asks for the window it is given, and stores nothing', async () => {
    const stub = sessionStub();
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    const open = { nb: at(-60_000), na: at(60_000) };
    const later = { nb: at(60_000), na: at(120_000) };
    expect(await stub.canStart({ sw: open, grantStartedAt: null })).toBe(true);
    expect(await stub.canStart({ sw: later, grantStartedAt: null })).toBe(false);
    expect(await stub.canStart({ sw: later, grantStartedAt: at(0) })).toBe(true);
    const keys = await runInDurableObject(stub, (_o, state) => [...state.storage.kv.list()]);
    expect(keys).toEqual([]);
  });

  it('keeps the first buffer key, and answers an image of a served question by its path', async () => {
    const { stub } = await running();
    expect(await stub.bufferKey(AUTH, KEY)).toEqual({ ok: true, key: KEY });
    expect(await stub.bufferKey(AUTH, 'L'.repeat(43))).toEqual({ ok: true, key: KEY });
    const item = await stub.item(AUTH, 1);
    if (!item.ok || !('v2' in item)) throw new Error('item refused');
    const hash = 'media' in item.v2 ? item.v2.media?.[0]?.hash : undefined;
    if (hash === undefined) throw new Error('no image');
    expect(await stub.media(AUTH, hash)).toEqual({
      ok: true,
      objectPath: mediaPath(LIBRARY_ORG, hash, 'png'),
      contentType: 'image/png',
    });
  });

  it('submit ends the test; a withdrawal after it is taken from the status page', async () => {
    const { stub, streamId } = await running();
    expect(await stub.withdrawAfterEnd()).toEqual({ ok: false, error: 'conflict' });
    const out = await stub.submit(AUTH, { streamId, finalSeq: 0 });
    expect(out).toMatchObject({ ok: true });
    expect(await metaOf(stub)).toMatchObject({ state: 'submitted' });
    expect(await stub.withdrawAfterEnd()).toMatchObject({ ok: true, duringTest: false });
    expect(await metaOf(stub)).toHaveProperty('withdrawnAfterEndAt');
    expect((await stub.withdrawal()).at).not.toBeNull();
  });

  it('withdraw ends the test, and the pieces of a recording go from R2', async () => {
    const { stub, sessionId, streamId } = await running();
    const item = await stub.item(AUTH, Q1);
    if (!item.ok || !('v2' in item)) throw new Error('item refused');
    await stub.events(AUTH, { streamId, events: [vStart(1, Q1, { n: item.v2.nonce })] });
    const body = new Uint8Array(500).fill(1);
    body.set([0x1a, 0x45, 0xdf, 0xa3]);
    const sha256 = await sha256HexBytes(body);
    const part = { position: Q1, attempt: 1, chunk: 0, mime: WEBM, sha256, body };
    expect(await stub.voiceChunk(AUTH, part)).toEqual({ ok: true, chunk: 0 });
    const left = async () =>
      (await bound('EVIDENCE').list({ prefix: `voice-parts/${ORG}/${sessionId}/` })).objects;
    expect(await left()).toHaveLength(1);

    expect(await stub.withdraw(AUTH)).toEqual({ ok: true });
    expect(await metaOf(stub)).toMatchObject({ state: 'withdrawn' });
    // The runtime may fire the alarm itself; whoever does it, the pieces go.
    for (let k = 0; k < 100 && (await left()).length > 0; k += 1) {
      await runDurableObjectAlarm(stub);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(await left()).toEqual([]);
  });

  it('a piece that R2 lost is seen as lost: the recording is corrupt, and a retake is offered', async () => {
    const { stub, sessionId, streamId } = await running();
    const item = await stub.item(AUTH, Q1);
    if (!item.ok || !('v2' in item)) throw new Error('item refused');
    const { nonce: n } = item.v2;
    await stub.events(AUTH, { streamId, events: [vStart(1, Q1, { n })] });
    const body = new Uint8Array(500).fill(1);
    body.set([0x1a, 0x45, 0xdf, 0xa3]);
    const sha256 = await sha256HexBytes(body);
    const part = { position: Q1, attempt: 1, chunk: 0, mime: WEBM, sha256, body };
    expect(await stub.voiceChunk(AUTH, part)).toEqual({ ok: true, chunk: 0 });
    const evidence = bound('EVIDENCE');
    const { objects } = await evidence.list({ prefix: `voice-parts/${ORG}/${sessionId}/` });
    expect(objects).toHaveLength(1);
    await evidence.delete(objects.map((o) => o.key));
    await stub.events(AUTH, { streamId, events: [await manifest(2, Q1, [body], { n })] });
    const attempt = () =>
      runInDurableObject(stub, (_o, state) =>
        state.storage.kv.get<{ state: string }>(`voice:${String(Q1).padStart(3, '0')}:1`),
      );
    for (let k = 0; k < 100 && (await attempt())?.state === 'recorded'; k += 1) {
      await runDurableObjectAlarm(stub);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(await attempt()).toMatchObject({
      state: 'incomplete',
      failure: 'corrupt',
      retakeGranted: true,
    });
  });

  it('answers no web request, nor does InviteOtpDO', async () => {
    for (const stub of [sessionStub(), otpStub()]) {
      const res = await stub.fetch('https://object.test/');
      expect(res.status).toBe(404);
      expect(await res.text()).toBe('');
    }
  });
});

describe('InviteOtpDO (real class)', () => {
  const FLAGS = { applied: true, cameraOff: true, micMonitoringOff: false };

  it('a declaration: proposed, dropped, proposed again, confirmed and let go', async () => {
    const stub = otpStub();
    const flagsOf = async () => {
      const { flags, proposed } = await stub.lobbyRecord();
      return { flags, proposed: proposed?.flags ?? null };
    };
    expect(await stub.proposeDeclaration(ID, FLAGS)).toBe(true);
    expect(await flagsOf()).toEqual({ flags: null, proposed: FLAGS });
    await stub.dropProposal(ID);
    expect(await flagsOf()).toEqual({ flags: null, proposed: null });
    await stub.proposeDeclaration(ID, FLAGS);
    expect(await stub.confirmDeclaration(ID)).toEqual(FLAGS);
    expect(await flagsOf()).toEqual({ flags: FLAGS, proposed: null });
    await stub.clearFlags();
    expect(await flagsOf()).toEqual({ flags: null, proposed: null });
  });

  it('releaseIssue takes back the code it names, and no other', async () => {
    const stub = otpStub();
    const first = await stub.issue();
    if (!first.ok) throw new Error('no code');
    await stub.releaseIssue(ID);
    expect(await stub.issue()).toMatchObject({ ok: false, error: 'resend_too_soon' });
    await stub.releaseIssue(first.challengeId);
    expect(await stub.verify(first.code)).toEqual({ ok: false, error: 'otp_wrong' });
    expect(await stub.issue()).toMatchObject({ ok: true });
  });

  it('clearLobbyNonce ends the login; a photo slot given back is free again; three network checks', async () => {
    const stub = otpStub();
    const code = await stub.issue();
    if (!code.ok) throw new Error('no code');
    const login = await stub.verify(code.code);
    if (!login.ok) throw new Error('no login');
    expect(await stub.lobbyGate(login.nonce, 'age')).toEqual({ ok: true });
    await stub.clearLobbyNonce();
    expect(await stub.lobbyGate(login.nonce, 'age')).toEqual({
      ok: false,
      error: 'token_invalid',
    });

    for (const n of [1, 2, 3]) expect(await stub.takePhotoSlot()).toEqual({ ok: true, n });
    await stub.releasePhotoSlot(2);
    expect(await stub.takePhotoSlot()).toEqual({ ok: true, n: 2 });

    for (let k = 0; k < 3; k += 1) expect(await stub.netcheck()).toEqual({ ok: true });
    expect(await stub.netcheck()).toMatchObject({ ok: false, error: 'rate_limited' });
  });
});

describe('the bindings of the objects', () => {
  /** Runs `step` with this object's own bindings changed. The runtime may share them with other objects: always undone. */
  const rebound = async (
    stub: ReturnType<typeof sessionStub> | ReturnType<typeof otpStub>,
    change: Record<string, unknown>,
    step: () => Promise<void>,
  ): Promise<void> => {
    const assign = (values: object) =>
      runInDurableObject(stub as ReturnType<typeof sessionStub>, (instance) => {
        const own = (instance as unknown as { env: Record<string, unknown> }).env;
        const before = Object.fromEntries(Object.keys(values).map((name) => [name, own[name]]));
        Object.assign(own, values);
        return before;
      });
    const before = await assign(change);
    try {
      await step();
    } finally {
      await assign(before);
    }
  };

  it.each([
    ['no queue', { MIRROR_QUEUE: undefined }],
    ['another transport than the queue', { MIRROR_TRANSPORT: 'service' }],
    ['no evidence bucket', { EVIDENCE: undefined }],
  ])(
    '%s: the receipt comes, and the last message waits for its next try',
    async (_what, change) => {
      const { stub, streamId } = await running();
      await rebound(stub, change, async () => {
        expect(await stub.submit(AUTH, { streamId, finalSeq: 0 })).toMatchObject({ ok: true });
        expect(await metaOf(stub)).toMatchObject({ mirror: { state: 'pending', attempts: 1 } });
      });
    },
  );

  it('no package bucket: unavailable, which says nothing about the package', async () => {
    const stub = sessionStub();
    await rebound(stub, { PACKAGES: undefined }, async () => {
      expect(await stub.start(startInput('0'.repeat(64)))).toEqual({
        ok: false,
        error: 'unavailable',
      });
    });
  });

  it('a withdrawal api did not take is told again by the alarm, with a token minted for it', async () => {
    const invitationId = crypto.randomUUID();
    const iat = Math.floor(Date.now() / 1000);
    const claims = { ...lobbyClaims(iat), invitation_id: invitationId };
    const part = (value: unknown) => base64UrlEncode(utf8(JSON.stringify(value)));
    const lobby = [part({ alg: 'ES256' }), part(claims), 'c2ln'].join('.');
    const minted = [part({ alg: 'ES256' }), part({ ...claims, typ: 'portal' }), 'c2ln'].join('.');
    const calls: [string, Record<string, unknown>][] = [];
    const api = {
      portalMint: async (input: Record<string, unknown>) => {
        calls.push(['portalMint', input]);
        return { portalToken: minted, expiresAt: new Date(Date.now() + 60_000).toISOString() };
      },
      consentWithdraw: async (input: Record<string, unknown>) => {
        calls.push(['consentWithdraw', input]);
        return { state: 'withdrawn' };
      },
    };
    const stub = otpStub();
    // First without a session object, then without api: each time the request stands.
    await rebound(stub, { SESSION: undefined }, async () => {
      expect(await stub.withdraw(lobby)).toEqual({ error: 'unavailable' });
    });
    expect(await stub.withdraw(lobby)).toEqual({ pending: true });
    expect((await stub.lobbyRecord()).withdrawal).toMatchObject({ state: 'pending', attempts: 2 });

    await rebound(stub, { API: api }, async () => {
      // The next try is due in 15 seconds.
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });
      try {
        await runDurableObjectAlarm(stub);
      } finally {
        vi.useRealTimers();
      }
    });
    expect(calls).toEqual([
      ['portalMint', expect.objectContaining({ invitationId, orgId: ORG, purpose: 'status' })],
      ['consentWithdraw', { token: minted, confirm: 'withdraw' }],
    ]);
    expect((await stub.lobbyRecord()).withdrawal).toMatchObject({ state: 'recorded' });
    const alarm = await runInDurableObject(stub, (_o, state) => state.storage.getAlarm());
    expect(alarm).toBeNull();
  });
});

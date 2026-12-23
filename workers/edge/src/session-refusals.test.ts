// Who a session object answers, how often, and what it never opens with (specs/d1-demo-slice.md §4.4, RT-3, RT-12; plan
// gate G12). Every method that takes a token refuses one that is not this session's, before it changes anything; every method
// keeps its own limit; a start that names another invitation's ids, or a package that is not what api said, stores nothing.
// Found by the coverage list (M3A-REV-10). Synthetic data only.
import { describe, expect, it } from 'vitest';
import type { MapKv } from './edge.test-helpers.js';
import { sha256HexBytes, utf8 } from './encoding.js';
import { K2, PACKAGE_V2_MAX_BYTES } from './session-core-v2.js';
import {
  SESSION_LIMITS,
  type SessionAuth,
  type SessionCore,
  type StartInput,
} from './session-core.js';
import {
  AUTH,
  coreHarness,
  fireDue,
  heartbeat,
  liveView,
  makePackageV2,
  mediaHash,
  paste,
  serveCore,
  startCore,
  startCoreV2,
  startInput,
  suspendAlarm,
  text,
  WRITTEN,
  type CoreHarness,
} from './session.test-helpers.js';
import { manifest, Q1, take, voicePage, vStart, WEBM } from './session-voice.test-helpers.js';

const KEY = 'K'.repeat(43);
const OTHER = '11111111-2222-4333-8444-555555555555';

/** Every method that takes a session token, called as its route does. */
const METHODS: Record<
  string,
  (core: SessionCore, auth: SessionAuth, stream: string) => Promise<{ ok: boolean }>
> = {
  attach: (core, auth) => core.attach(auth),
  item: (core, auth) => core.item(auth, WRITTEN),
  media: (core, auth) => core.media(auth, mediaHash(1)),
  events: (core, auth, streamId) => core.events(auth, { streamId, events: [heartbeat(1)] }),
  bufferKey: (core, auth) => core.bufferKey(auth, KEY),
  voiceChunk: async (core, auth) => {
    const body = new Uint8Array([1]);
    const sha256 = await sha256HexBytes(body);
    return core.voiceChunk(auth, { position: 1, attempt: 1, chunk: 0, mime: WEBM, sha256, body });
  },
  withdraw: (core, auth) => core.withdraw(auth),
  submit: (core, auth, streamId) => core.submit(auth, { streamId, finalSeq: 0 }),
};
const methods = Object.entries(METHODS);
const contents = (kv: MapKv) => new Map(structuredClone([...kv.map]));

describe('a token that is not this session’s (RT-3)', () => {
  it.each(methods)(
    '%s: another organisation’s, an unknown one, and changes nothing',
    async (_name, call) => {
      const h = await coreHarness();
      const { view } = await startCore(h);
      const before = contents(h.kv);
      // The nonce alone is right: the token was minted for another organisation.
      const elsewhere = { nonce: AUTH.nonce, orgId: OTHER };
      expect(await call(h.core, elsewhere, view.streamId)).toEqual({
        ok: false,
        error: 'token_invalid',
      });
      const older = { nonce: 'session-nonce-0000-abcdef', orgId: AUTH.orgId };
      expect(await call(h.core, older, view.streamId)).toEqual({ ok: false, error: 'superseded' });
      expect(contents(h.kv)).toEqual(before);
    },
  );

  it.each(methods)(
    '%s: where no session exists, token_invalid and nothing is stored',
    async (_name, call) => {
      const h = await coreHarness();
      expect(await call(h.core, AUTH, OTHER)).toEqual({ ok: false, error: 'token_invalid' });
      expect(h.kv.map.size).toBe(0);
      expect(h.alarm.at).toBeNull();
    },
  );
});

describe('each method’s own limit (§4.2)', () => {
  /** Uses a bucket up without the calls: the counter of its window is full. */
  const spend = (h: CoreHarness, bucket: keyof typeof SESSION_LIMITS) => {
    h.kv.put(`rate:${bucket}`, { start: h.clock.ms, n: SESSION_LIMITS[bucket].n });
  };
  const limited = { ok: false, error: 'rate_limited', retryAfterSeconds: 60 };

  it('items: the 61st read of a minute waits, and serves nothing', async () => {
    const h = await coreHarness();
    await startCore(h);
    await serveCore(
      h,
      Array.from({ length: SESSION_LIMITS.items.n }, () => WRITTEN),
    );
    expect(await h.core.item(AUTH, 1)).toEqual(limited);
    expect(h.kv.get('served')).toEqual({ [WRITTEN]: h.clock.ms });
    h.clock.ms += SESSION_LIMITS.items.windowMs;
    expect(await h.core.item(AUTH, 1)).toMatchObject({ ok: true });
  });

  it('media: counted on its own', async () => {
    const h = await coreHarness(makePackageV2());
    await startCoreV2(h);
    spend(h, 'media');
    expect(await h.core.media(AUTH, mediaHash(1))).toEqual(limited);
    expect(await h.core.item(AUTH, 1)).toMatchObject({ ok: true });
  });

  it('withdraw and submit: the session goes on', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    spend(h, 'withdraw');
    spend(h, 'submit');
    expect(await h.core.withdraw(AUTH)).toEqual(limited);
    expect(await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 0 })).toEqual(limited);
    expect(h.kv.get('meta')).toMatchObject({ state: 'in_progress' });
    h.clock.ms += SESSION_LIMITS.withdraw.windowMs;
    expect(await h.core.withdraw(AUTH)).toEqual({ ok: true });
  });

  it('events: a carry on a running session, a carry on a suspended one, and a late manifest count too', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await serveCore(h, [WRITTEN]);
    const old = view.streamId;
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach refused');
    const wait = { ok: false, error: 'rate_limited', retryAfterSeconds: 1 };
    const events = [text(1, WRITTEN, 0, 0, 'kept')];
    const carry = { streamId: attached.view.streamId, origin: { streamId: old }, events };
    spend(h, 'events');
    expect(await h.core.events(AUTH, carry)).toEqual(wait);

    h.clock.ms = suspendAlarm(h.clock.ms);
    await fireDue(h);
    expect(h.kv.get('meta')).toMatchObject({ state: 'suspended_awaiting_reschedule' });
    spend(h, 'events');
    const tail = { streamId: old, origin: { streamId: old }, events };
    expect(await h.core.events(AUTH, tail)).toEqual(wait);
    expect(h.kv.get(`ans:${WRITTEN}`)).toBeUndefined();
    h.clock.ms += SESSION_LIMITS.events.windowMs;
    expect(await h.core.events(AUTH, tail)).toMatchObject({ ok: true, ackSeq: 1 });

    const page = await voicePage();
    const chunks = take();
    await page.must(vStart(page.next(), Q1));
    await page.upload(Q1, chunks);
    expect(await page.submit()).toMatchObject({ ok: true });
    spend(page.h, 'events');
    const late = await manifest(page.next(), Q1, chunks);
    expect(await page.send(late)).toEqual(wait);
    page.h.clock.ms += SESSION_LIMITS.events.windowMs;
    expect(await page.send(late)).toMatchObject({ ok: true });
  });
});

describe('a batch the object cannot place', () => {
  it('names a stream this session never gave out: 400 on a running, a suspended and a settling session', async () => {
    const bad = { ok: false, error: 'bad_request' };
    const h = await coreHarness();
    await startCore(h);
    const events = [heartbeat(1)];
    expect(await h.core.events(AUTH, { streamId: OTHER, events })).toEqual(bad);
    h.clock.ms = suspendAlarm(h.clock.ms);
    await fireDue(h);
    const tail = { streamId: OTHER, origin: { streamId: OTHER }, events };
    expect(await h.core.events(AUTH, tail)).toEqual(bad);

    const page = await voicePage();
    await page.must(vStart(page.next(), Q1));
    await page.submit();
    expect(await page.h.core.events(AUTH, { streamId: OTHER, events })).toEqual(bad);
  });

  it('a fault of the object is no bad request: the call fails, and nothing of the batch is kept', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await serveCore(h, [WRITTEN]);
    h.kv.delete('pkg');
    const events = [text(1, WRITTEN, 0, 0, 'lost?')];
    // The page keeps its edits and sends them again: a 400 would tell it that they are bad.
    await expect(h.core.events(AUTH, { streamId: view.streamId, events })).rejects.toThrow(
      'session_package_missing',
    );
    expect(h.kv.get(`stream:${view.streamId}`)).toMatchObject({ hw: 0 });
    expect([...h.kv.list({ prefix: 'ev:' })]).toEqual([]);
  });

  it('an event with a field the contract does not know is refused with its whole batch (A-10)', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await serveCore(h, [WRITTEN]);
    // The route's schema refuses it first; nothing may ever be stored that the chain cannot attest.
    const odd = { ...paste(2, WRITTEN, 5), note: 'x' };
    const events = [text(1, WRITTEN, 0, 0, 'a'), odd];
    const out = await h.core.events(AUTH, { streamId: view.streamId, events });
    expect(out).toEqual({ ok: false, error: 'bad_request' });
    expect([...h.kv.list({ prefix: 'ev:' })]).toEqual([]);
    expect(h.kv.get(`ans:${WRITTEN}`)).toBeUndefined();
  });

  it('a submit on a stream that a reload replaced is superseded, and the test goes on', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await h.core.attach(AUTH);
    expect(await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 0 })).toEqual({
      ok: false,
      error: 'superseded',
    });
    expect(h.kv.get('meta')).toMatchObject({ state: 'in_progress', submittedAt: null });
  });
});

describe('what a start refuses', () => {
  const start = async (h: CoreHarness, over: Partial<StartInput> = {}) =>
    h.core.start(startInput(h.sha256, over));

  it.each(['sessionId', 'orgId', 'invitationId'] as const)(
    'another %s than the session the object holds: unavailable, and the login changes nothing',
    async (id) => {
      const h = await coreHarness();
      await startCore(h);
      const before = contents(h.kv);
      const out = await start(h, { [id]: OTHER, nonce: 'session-nonce-0002-abcdef' });
      expect(out).toEqual({ ok: false, error: 'unavailable' });
      expect(contents(h.kv)).toEqual(before);
    },
  );

  it.each(['null', '7', '"text"', '[]'])('a package that is only %s', async (body) => {
    const h = await coreHarness(body);
    expect(await start(h)).toEqual({ ok: false, error: 'unavailable', pkg: 'schema' });
    expect(h.kv.map.size).toBe(0);
  });

  it('a package longer than the bucket said it was', async () => {
    const h = await coreHarness();
    const get = h.packages.bucket.get.bind(h.packages.bucket);
    // Valid but for its length: the spaces after it are JSON too.
    const bytes = new Uint8Array(PACKAGE_V2_MAX_BYTES + 1).fill(0x20);
    bytes.set(utf8(JSON.stringify(makePackageV2())));
    h.packages.bucket.get = async (key) => {
      const found = await get(key);
      return found === null ? null : { ...found, arrayBuffer: async () => bytes.buffer };
    };
    const out = await start(h, { packageSha256: await sha256HexBytes(bytes) });
    expect(out).toEqual({ ok: false, error: 'unavailable', pkg: 'too_large' });
    expect(h.kv.map.size).toBe(0);
  });

  it('a session id that is not in lower case: no draw can be made from it (R5-52 b)', async () => {
    const h = await coreHarness(makePackageV2());
    const out = await start(h, { sessionId: 'ABCDEFAB-ABCD-4BCD-8BCD-ABCDEFABCDEF' });
    expect(out).toEqual({ ok: false, error: 'unavailable', pkg: 'schema' });
    expect(h.kv.map.size).toBe(0);
  });

  it('a session from before M3b, whose stored header has no language, is shown without one', async () => {
    const h = await coreHarness(makePackageV2());
    const { view } = await startCoreV2(h);
    expect(view.language).toBe('en');
    const header = h.kv.get<Record<string, unknown>>(K2.header) ?? {};
    delete header.language;
    h.kv.put(K2.header, header);
    expect(liveView(await h.core.attach(AUTH))).not.toHaveProperty('language');
  });

  it('an alarm of an object without a session does nothing', async () => {
    const h = await coreHarness();
    await h.core.alarm();
    expect(h.kv.map.size).toBe(0);
    expect(h.alarm.at).toBeNull();
    expect(h.evidence.objects.size).toBe(0);
  });
});

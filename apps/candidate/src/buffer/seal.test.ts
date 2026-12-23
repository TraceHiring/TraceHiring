// Sealing one event (A-12, AT-M3a-31): AES-GCM round trip, a random IV, the place bound in, nothing readable.
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { BufferKeyReq } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { encodeEvent, importKey, newRawKey, sealEvent, sealedSize, unsealEvent } from './seal';

const SESSION = '11111111-1111-4111-8111-111111111111';
const STREAM = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const EVENT: ClientEventV3 = {
  seq: 7,
  t: 1200,
  kind: 'answer.text',
  item: 2,
  p: 0,
  d: 0,
  i: 'synthetic words \u{1F600}',
  n: 'n'.repeat(22),
};

const keyOf = async (raw = newRawKey()): Promise<CryptoKey> => {
  const key = await importKey(raw);
  if (key === null) throw new Error('no key');
  return key;
};

describe('the key', () => {
  it('is 256 random bits, in the form the contract takes', () => {
    const raw = newRawKey();
    expect(BufferKeyReq.safeParse({ key: raw }).success).toBe(true);
    expect(newRawKey()).not.toBe(raw);
  });

  it('is imported non-extractable', async () => {
    const key = await keyOf();
    expect(key.extractable).toBe(false);
    expect(key.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
  });

  it('is null for text that is no key', async () => {
    for (const bad of ['', 'x', 'a'.repeat(42), 'a'.repeat(44), `${'a'.repeat(42)}!`])
      expect(await importKey(bad), bad).toBeNull();
  });
});

describe('a sealed event', () => {
  it('comes back equal, and only with its own key', async () => {
    const raw = newRawKey();
    const sealed = await sealEvent(await keyOf(raw), SESSION, STREAM, EVENT);
    expect(sealed.seq).toBe(7);
    expect(await unsealEvent(await keyOf(raw), SESSION, STREAM, sealed)).toEqual(EVENT);
    expect(await unsealEvent(await keyOf(), SESSION, STREAM, sealed)).toBeNull();
  });

  it('differs each time: a random 96-bit IV per record', async () => {
    const key = await keyOf();
    const a = await sealEvent(key, SESSION, STREAM, EVENT);
    const b = await sealEvent(key, SESSION, STREAM, EVENT);
    expect(a.iv.byteLength).toBe(12);
    expect(Buffer.from(a.iv)).not.toEqual(Buffer.from(b.iv));
    expect(Buffer.from(a.data)).not.toEqual(Buffer.from(b.data));
  });

  it('is bound to its session, stream and seq', async () => {
    const key = await keyOf();
    const sealed = await sealEvent(key, SESSION, STREAM, EVENT);
    expect(await unsealEvent(key, OTHER, STREAM, sealed)).toBeNull();
    expect(await unsealEvent(key, SESSION, OTHER, sealed)).toBeNull();
    expect(await unsealEvent(key, SESSION, STREAM, { ...sealed, seq: 8 })).toBeNull();
  });

  it('has the additional data `sessionId|streamId|seq` exactly', async () => {
    const key = await keyOf();
    const sealed = await sealEvent(key, SESSION, STREAM, EVENT);
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: sealed.iv,
        additionalData: new TextEncoder().encode(`${SESSION}|${STREAM}|7`),
      },
      key,
      sealed.data,
    );
    expect(JSON.parse(new TextDecoder().decode(plain))).toEqual(EVENT);
  });

  it('is refused when a byte changed', async () => {
    const key = await keyOf();
    const sealed = await sealEvent(key, SESSION, STREAM, EVENT);
    const data = new Uint8Array(sealed.data.slice(0));
    data[3] = (data[3] ?? 0) ^ 1;
    expect(await unsealEvent(key, SESSION, STREAM, { ...sealed, data: data.buffer })).toBeNull();
    const iv = sealed.iv.slice();
    iv[0] = (iv[0] ?? 0) ^ 1;
    expect(await unsealEvent(key, SESSION, STREAM, { ...sealed, iv })).toBeNull();
  });

  it('has the size known before it is sealed', async () => {
    const sealed = await sealEvent(await keyOf(), SESSION, STREAM, EVENT);
    expect(sealed.iv.byteLength + sealed.data.byteLength).toBe(sealedSize(encodeEvent(EVENT)));
  });
});

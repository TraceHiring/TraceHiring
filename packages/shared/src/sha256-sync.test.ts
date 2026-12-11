// The in-house synchronous SHA-256 (specs/m3a-session-authority.md A-10; AT-M3a-08; FIPS 180-4). Synthetic inputs only.
// Vectors: NIST CAVP SHA256ShortMsg, SHA256Monte (seed and checkpoint 0) and the FIPS 180-4 example messages.
import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sha256HexSync } from './sha256-sync.js';

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, 'hex'));
const node = (input: string | Uint8Array): string =>
  createHash('sha256').update(input).digest('hex');

describe('sha256HexSync: published vectors', () => {
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['d3', '28969cdfa74a12c82f3bad960b0b000aca2ac329deea5c2328ebc6f2ba9802c1'],
    ['11af', '5ca7133fa735326081558ac312c620eeca9970d1e70a4b95533d956f072d1f98'],
    ['b4190e', 'dff2e73091f6c05e528896c4c831b9448653dc2ff043528f6769437bc7b975c2'],
    ['74ba2521', 'b16aa56be3880d18cd41e68384cf1ec8c17680c45a02b1575dc1518923ae8b0e'],
  ])('CAVP short message 0x%s', (message, digest) => {
    expect(sha256HexSync(bytes(message))).toBe(digest);
  });
  it.each([
    ['one block', 'abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [
      'two blocks (the padding spills over)',
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    ],
    [
      'two blocks (896 bits)',
      'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu',
      'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1',
    ],
    [
      'a million letters',
      'a'.repeat(1_000_000),
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
    ],
  ])('FIPS 180-4 example: %s', (_label, message, digest) => {
    expect(sha256HexSync(message)).toBe(digest);
  });
  it('CAVP Monte Carlo, checkpoint 0 (1,000 chained hashes)', () => {
    const seed = '6d1e72ad03ddeb5de891e572e2396f8da015d899ef0e79503152d6010a3fe691';
    let last: [string, string, string] = [seed, seed, seed];
    for (let i = 0; i < 1000; i += 1) {
      last = [last[1], last[2], sha256HexSync(bytes(last.join('')))];
    }
    expect(last[2]).toBe('e93c330ae5447738c8aa85d71a6c80f2a58381d05872d26bdd39f1fcd4f2b788');
  });
});

describe('sha256HexSync against node:crypto and WebCrypto', () => {
  it('every length from 0 to 260 bytes (all padding cases)', () => {
    for (let n = 0; n <= 260; n += 1) {
      const input = Uint8Array.from({ length: n }, (_v, i) => (i * 7 + n) % 256);
      expect(sha256HexSync(input), `${n} bytes`).toBe(node(input));
    }
  });
  it('any bytes (property)', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 4096 }), (input) => {
        expect(sha256HexSync(input)).toBe(node(input));
      }),
    );
  });
  it('any text, as UTF-8 (property)', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 512 }), (input) => {
        expect(sha256HexSync(input)).toBe(node(input));
      }),
    );
  });
  it('agrees with crypto.subtle', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 512 }), async (input) => {
        const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(input));
        expect(sha256HexSync(input)).toBe(Buffer.from(digest).toString('hex'));
      }),
      { numRuns: 50 },
    );
  });
  it('reads a view at its own offset, changes nothing and keeps no state between calls', () => {
    const backing = Uint8Array.from({ length: 200 }, (_v, i) => i);
    const slice = backing.subarray(13, 150);
    const before = Uint8Array.from(backing);
    expect(sha256HexSync(slice)).toBe(node(Uint8Array.from(slice)));
    expect(backing).toEqual(before);
    expect(sha256HexSync('abc')).toBe(sha256HexSync('abc'));
  });
});

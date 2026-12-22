// AT-M2-20 (specs/m2-scheduling-invites.md M2-12, R2-4, R3-6, Q32): the invite link token is 32 random bytes as
// base64url (43 characters), generated in the consumer at send time; only its SHA-256 (64 lower-case hex) leaves the
// Worker. The link is `${origin}/i#<token>` (services/api/src/modules/invitations/routes.ts), and the token never sits in
// a query string.
import { describe, expect, it } from 'vitest';
import { LINK_TOKEN_BYTES, inviteUrl, newLinkToken, sha256Hex } from './link-token.js';

const ORIGIN = 'https://candidate.example.test';

describe('newLinkToken', () => {
  it('is 32 random bytes as 43 base64url characters, with its SHA-256 hex', async () => {
    const t = await newLinkToken();
    expect(LINK_TOKEN_BYTES).toBe(32);
    expect(t.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(t.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(t.hash).toBe(await sha256Hex(t.token));
    expect(t.hash).not.toContain(t.token);
  });

  it('draws from the random source: fixed bytes give a fixed token and hash', async () => {
    const fill = (a: Uint8Array) => {
      a.fill(0xfb);
      return a;
    };
    const a = await newLinkToken(fill);
    const b = await newLinkToken(fill);
    expect(a).toEqual(b);
    // 0xfb bytes encode with the base64url alphabet only (no + or /, no padding).
    expect(a.token).not.toMatch(/[+/=]/);
  });

  it('never repeats across many draws (256-bit values)', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) seen.add((await newLinkToken()).token);
    expect(seen.size).toBe(200);
  });

  it('refuses a random source that does not fill 32 bytes', async () => {
    await expect(newLinkToken(() => new Uint8Array(16))).rejects.toThrow('link_token_failed');
  });
});

describe('inviteUrl', () => {
  it('puts the token in the fragment of the candidate app origin', async () => {
    const { token } = await newLinkToken();
    expect(inviteUrl(ORIGIN, token)).toBe(`${ORIGIN}/i#${token}`);
  });

  it('refuses a token that is not 43 base64url characters', () => {
    expect(() => inviteUrl(ORIGIN, 'short')).toThrow('link_token_failed');
    expect(() => inviteUrl(ORIGIN, `${'a'.repeat(42)}=`)).toThrow('link_token_failed');
  });
});

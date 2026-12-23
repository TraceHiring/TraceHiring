// GET /health reports the key ids the api verifies and signs candidate tokens with (specs/m3a-session-authority.md
// SEC2-3, A-20), read by scripts/ops/candidate-key-probe.mjs. Only the ids of keys the api can really use: a missing,
// malformed or refused value is left out, never an error, and no key material is ever in the body or in a log.
import { HealthResponse } from '@trace/shared/contracts';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';

const KID = 'd1-2026-10';
const OLD_KID = 'd1-2026-09';

/** A key pair generated at run time: no key material in the repo. */
const makeKey = async (kid: string) => {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey;
  const pub = { kty: 'EC', crv: 'P-256', x: String(jwk.x), y: String(jwk.y), kid };
  return {
    publicJwk: { ...pub, alg: 'ES256', use: 'sig' },
    privateJwk: { ...pub, d: String(jwk.d) },
  };
};

const health = async (vars: Record<string, unknown>) => {
  const lines: string[] = [];
  const app = createApp({ reporter: { capture() {} }, sink: (line) => lines.push(line) });
  const env = { VERSION: 'abcdef1', ...vars } as unknown as Env;
  const response = await app.request('https://api.test/health', undefined, env);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(lines).toEqual([]);
  const text = await response.text();
  return { text, body: HealthResponse.parse(JSON.parse(text)) };
};

const kidsOf = async (publicJwks: unknown, privateJwk: unknown) => {
  const { body } = await health({
    CANDIDATE_TOKEN_PUBLIC_JWK: publicJwks,
    CANDIDATE_TOKEN_PRIVATE_JWK: privateJwk,
  });
  return [body.kids, body.signingKid];
};

describe('GET /health kids and signingKid (SEC2-3)', () => {
  it('lists the verify kids and the kid it signs with', async () => {
    const [key, old] = [await makeKey(KID), await makeKey(OLD_KID)];
    const list = JSON.stringify([key.publicJwk, old.publicJwk]);
    expect(await kidsOf(list, JSON.stringify(old.privateJwk))).toEqual([[KID, OLD_KID], OLD_KID]);
  });

  it('carries no key material', async () => {
    const key = await makeKey(KID);
    const { text } = await health({
      CANDIDATE_TOKEN_PUBLIC_JWK: JSON.stringify([key.publicJwk]),
      CANDIDATE_TOKEN_PRIVATE_JWK: JSON.stringify(key.privateJwk),
    });
    expect(text).toContain('"signingKid"');
    for (const part of [key.privateJwk.d, key.privateJwk.x, key.privateJwk.y]) {
      expect(text).not.toContain(part);
    }
  });

  it('leaves out each one that is missing, malformed or refused, on its own', async () => {
    const key = await makeKey(KID);
    const list = JSON.stringify([key.publicJwk]);
    const signer = JSON.stringify(key.privateJwk);
    for (const bad of [undefined, null, '', ' ', 'not json', '{}', '[]']) {
      expect(await kidsOf(bad, bad), String(bad)).toEqual([undefined, undefined]);
      expect(await kidsOf(list, bad), String(bad)).toEqual([[KID], undefined]);
      expect(await kidsOf(bad, signer), String(bad)).toEqual([undefined, KID]);
    }
    // a private member in the public list, and a public JWK set as the signing secret
    const leaked = JSON.stringify([{ ...key.publicJwk, d: key.privateJwk.d }]);
    expect(await kidsOf(leaked, JSON.stringify(key.publicJwk))).toEqual([undefined, undefined]);
  });
});

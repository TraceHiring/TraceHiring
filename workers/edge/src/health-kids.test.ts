// GET /health reports the key ids the edge verifies candidate tokens with (specs/m3a-session-authority.md SEC2-3,
// A-20), read by scripts/ops/candidate-key-probe.mjs. Only the ids of a list the verifier itself accepts: a missing,
// malformed or refused list is left out, never an error, and no key material is ever in the body.
import { HealthResponse } from '@trace/shared/contracts';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { KID, OLD_KID, makeKey, publicVar } from './token.test-helpers.js';

const health = async (keys: unknown): Promise<string> => {
  const app = createApp({ sink: () => {} });
  const env = { VERSION: 'abcdef1', CANDIDATE_TOKEN_PUBLIC_JWK: keys } as unknown as Env;
  const response = await app.request('https://edge.test/health', undefined, env);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return response.text();
};

describe('GET /health kids (SEC2-3)', () => {
  it('lists the kids of the verify keys, the signing key first', async () => {
    const list = publicVar(await makeKey(KID), await makeKey(OLD_KID));
    const body = HealthResponse.parse(JSON.parse(await health(list)));
    expect(body.kids).toEqual([KID, OLD_KID]);
    expect(body.signingKid).toBeUndefined();
  });

  it('carries no key material', async () => {
    const key = await makeKey();
    const text = await health(publicVar(key));
    expect(text).not.toContain(key.publicJwk['x']);
    expect(text).not.toContain(key.publicJwk['y']);
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual([
      'kids',
      'service',
      'status',
      'time',
      'version',
    ]);
  });

  it('leaves kids out when the list is missing, malformed or one the verifier refuses', async () => {
    const good = await makeKey();
    const refused: unknown[] = [
      undefined,
      null,
      '',
      ' ',
      'not json',
      '[]',
      '{}',
      JSON.stringify([{ kid: KID }]),
      JSON.stringify([{ ...good.publicJwk, d: 'x'.repeat(43) }]),
      JSON.stringify([{ ...good.publicJwk, kid: 'other' }]),
      publicVar(good, good),
    ];
    for (const list of refused) {
      const body = HealthResponse.parse(JSON.parse(await health(list)));
      expect(body.kids, String(list)).toBeUndefined();
    }
  });
});

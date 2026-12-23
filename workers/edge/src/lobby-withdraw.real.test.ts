/// <reference types="@cloudflare/vitest-pool-workers/types" />
// The real InviteOtpDO and SessionDO classes (the `edge-do` pool) around a withdrawal before the test
// (specs/m3b-candidate-experience.md §3.6, W0-14): the record, its alarm and the start's refusal live in the objects' own
// storage and survive an eviction. The pool binds no api, so every try fails as it does while api is down. Synthetic data only.
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { base64UrlEncode, utf8 } from './encoding.js';
import { otpStub, sessionStub } from './real.test-helpers.js';
import { startInput } from './session.test-helpers.js';
import { CANDIDATE, INVITATION, ORG } from './token.test-helpers.js';

const part = (value: unknown) => base64UrlEncode(utf8(JSON.stringify(value)));
const lobbyToken = () => {
  const iat = Math.floor(Date.now() / 1000);
  const ids = { sub: CANDIDATE, candidate_id: CANDIDATE, invitation_id: INVITATION, org_id: ORG };
  const claims = { ...ids, typ: 'lobby', nonce: 'lobby-nonce-0001-abcdef', iat, exp: iat + 1800 };
  return [part({ alg: 'ES256' }), part(claims), 'c2ln'].join('.');
};

describe('a withdrawal before the test, on the real objects', () => {
  it('stays pending with its alarm set while api is down, through an eviction, and stores no token', async () => {
    const name = crypto.randomUUID();
    const token = lobbyToken();
    const stub = otpStub(name);
    expect(await stub.withdraw(token)).toEqual({ pending: true });
    await evictDurableObject(stub);

    const again = otpStub(name);
    expect((await again.lobbyRecord()).withdrawal).toMatchObject({ state: 'pending', attempts: 1 });
    expect(await again.issue()).toEqual({ ok: false, error: 'withdrawn' });
    const at = await runInDurableObject(again, (_o, state) => state.storage.getAlarm());
    expect(at).toBeGreaterThan(Date.now() - 1000);
    // Fired early, it only sets itself again.
    expect(await runDurableObjectAlarm(again)).toBe(true);
    const stored = await runInDurableObject(again, async (_o, state) => ({
      all: JSON.stringify([...state.storage.kv.list()]),
      alarm: await state.storage.getAlarm(),
    }));
    expect(stored.alarm).toBe(at);
    expect(stored.all).not.toContain(token.split('.')[1]);
  });

  it('the mark in the session object refuses a start after an eviction', async () => {
    const name = crypto.randomUUID();
    const stub = sessionStub(name);
    expect(await stub.withdrawBeforeStart()).toEqual({ session: 'none' });
    await evictDurableObject(stub);
    const input = startInput('0'.repeat(64));
    expect(await sessionStub(name).start(input)).toEqual({ ok: false, error: 'withdrawn' });
    // Taken back, a start is refused for its package alone: this pool holds none.
    await sessionStub(name).takeBackWithdrawal();
    expect(await sessionStub(name).start(input)).not.toMatchObject({ error: 'withdrawn' });
  });
});

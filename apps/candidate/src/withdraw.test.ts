// What each answer to a withdrawal means (specs/m3b-candidate-experience.md B-27, §3.6).
import { describe, expect, it } from 'vitest';
import { ERROR_STATUS, type ApiFailure } from './api';
import { withdrawOutcome } from './withdraw';

const of = (code: ApiFailure['code'], over: Partial<ApiFailure> = {}) =>
  withdrawOutcome({
    ok: false,
    code,
    status: code === 'network' || code === 'unexpected' ? 0 : ERROR_STATUS[code],
    ...over,
  }).kind;

describe('the answer to a withdrawal', () => {
  it('503 keeps the request, and no answer may not have carried it: neither is a failure', () => {
    expect(of('unavailable')).toBe('kept');
    expect([of('network'), of('unexpected')]).toEqual(['offline', 'offline']);
  });

  it('409: withdrawn before is done, a running test is withdrawn from on its own page', () => {
    expect(of('withdrawn')).toBe('done');
    expect(of('conflict')).toBe('running');
  });

  it('a login or a test that is over leads to a new code', () => {
    for (const code of ['closed', 'suspended', 'superseded', 'token_expired'] as const)
      expect(of(code)).toBe('newCode');
  });

  it('a limit names its wait', () => {
    expect(
      withdrawOutcome({ ok: false, code: 'rate_limited', status: 429, retryAfterSeconds: 9 }),
    ).toEqual({ kind: 'wait', seconds: 9 });
    expect(of('bad_request')).toBe('again');
  });

  it('only one answer is "done", and it is not one that leaves a doubt', () => {
    const done = (Object.keys(ERROR_STATUS) as ApiFailure['code'][]).filter(
      (c) => of(c) === 'done',
    );
    expect(done).toEqual(['withdrawn']);
  });
});

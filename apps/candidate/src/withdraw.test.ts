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
  it('without a clear answer nobody knows: neither "kept" nor "it did not work", and it is asked again', () => {
    // A 503 comes from a request that stands at the edge, and also from one that never reached its object.
    for (const code of ['unavailable', 'network', 'unexpected'] as const)
      expect(of(code)).toBe('unconfirmed');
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

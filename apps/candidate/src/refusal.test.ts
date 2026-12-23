// What a refused lobby call means (docs/progress/m3b-wave3-preflight.md): every code of the contract has one answer.
import { describe, expect, it } from 'vitest';
import { ERROR_STATUS, type ApiFailure } from './api';
import { refusalOf } from './refusal';

const of = (code: ApiFailure['code'], over: Partial<ApiFailure> = {}) =>
  refusalOf({
    ok: false,
    code,
    status: code === 'network' || code === 'unexpected' ? 0 : ERROR_STATUS[code],
    ...over,
  });

describe('a refused call of a lobby step', () => {
  it('leads to the screen that is true now', () => {
    expect(of('not_eligible')).toEqual({ go: { type: 'blocked' } });
    expect(of('withdrawn')).toEqual({ go: { type: 'withdrawn', pending: false } });
    expect(of('link_expired')).toEqual({ go: { type: 'unavailable', why: 'expired' } });
    expect(of('link_revoked')).toEqual({ go: { type: 'unavailable', why: 'revoked' } });
    for (const code of ['closed', 'step_required', 'superseded', 'token_expired'] as const)
      expect(of(code)).toEqual({ go: { type: 'error', why: 'step' } });
  });

  it('or is a problem to solve on the step: nothing says that it did not work when that is not known', () => {
    for (const code of ['network', 'unavailable', 'unexpected'] as const)
      expect(of(code)).toEqual({ problem: { why: 'network' } });
    expect(of('conflict')).toEqual({ problem: { why: 'changed' } });
    expect(of('outside_start_window')).toEqual({ problem: { why: 'outsideWindow' } });
    expect(of('rate_limited', { retryAfterSeconds: 7 })).toEqual({
      problem: { why: 'wait', seconds: 7 },
    });
    expect(of('notice_unavailable')).toEqual({ problem: { why: 'notReady' } }); // E25
    expect(of('bad_request')).toEqual({ problem: { why: 'generic' } });
  });

  it('knows every code: none throws, each is one of the two', () => {
    for (const code of Object.keys(ERROR_STATUS) as ApiFailure['code'][])
      expect(Object.keys(of(code))).toHaveLength(1);
  });
});

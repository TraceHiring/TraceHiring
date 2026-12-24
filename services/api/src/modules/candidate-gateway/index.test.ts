// The gateway's public wrappers forward exactly what they were given (C2 re-review N-1; rule 9): the other gateway tests
// drive ./steps.js, so without this file a wrapper that hard-wires `adult` or alters the shown notice would pass them.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RUNTIME } from './db.js';
import { ageDeclare, consentRecord, noticeGet } from './index.js';
import * as steps from './steps.js';

vi.mock('./steps.js', () => ({
  ageDeclare: vi.fn(),
  noticeGet: vi.fn(),
  consentRecord: vi.fn(),
}));

const ENV = {};
const TOKEN = 'lobby-token';

describe('the public gateway entry', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it.each([false, true])('ageDeclare(%s) passes the answer on as given (rule 9)', async (adult) => {
    const out = { blocked: !adult };
    vi.mocked(steps.ageDeclare).mockResolvedValue(out);
    expect(await ageDeclare(ENV, TOKEN, adult)).toBe(out);
    expect(vi.mocked(steps.ageDeclare).mock.calls).toEqual([[ENV, TOKEN, adult, DEFAULT_RUNTIME]]);
    expect(vi.mocked(steps.ageDeclare).mock.calls[0]?.[3]).toBe(DEFAULT_RUNTIME);
  });

  it('noticeGet passes the token on and returns the notice', async () => {
    const out = {
      noticeVersionId: '5e000000-0000-4000-8000-000000000001',
      language: 'en' as const,
      bodyText: 'Notice',
      renderedSha256: 'a'.repeat(64),
    };
    vi.mocked(steps.noticeGet).mockResolvedValue(out);
    expect(await noticeGet(ENV, TOKEN)).toBe(out);
    expect(vi.mocked(steps.noticeGet).mock.calls).toEqual([
      [ENV, TOKEN, DEFAULT_RUNTIME, undefined],
    ]);
    expect(vi.mocked(steps.noticeGet).mock.calls[0]?.[2]).toBe(DEFAULT_RUNTIME);
    await noticeGet(ENV, TOKEN, 'hi');
    expect(vi.mocked(steps.noticeGet).mock.calls[1]).toEqual([ENV, TOKEN, DEFAULT_RUNTIME, 'hi']);
  });

  it('consentRecord passes on the notice id and hash the candidate was shown', async () => {
    const shown = {
      noticeVersionId: '5e000000-0000-4000-8000-000000000001',
      renderedSha256: 'b'.repeat(64),
    };
    vi.mocked(steps.consentRecord).mockResolvedValue({ ok: true });
    expect(await consentRecord(ENV, TOKEN, shown)).toEqual({ ok: true });
    expect(vi.mocked(steps.consentRecord).mock.calls).toEqual([
      [ENV, TOKEN, { ...shown }, DEFAULT_RUNTIME],
    ]);
    expect(vi.mocked(steps.consentRecord).mock.calls[0]?.[3]).toBe(DEFAULT_RUNTIME);
  });

  it('a failing step rejects the call', async () => {
    vi.mocked(steps.ageDeclare).mockRejectedValue(new Error('step_required'));
    await expect(ageDeclare(ENV, TOKEN, true)).rejects.toThrow('step_required');
  });
});

// AT-M3b-20, the api's half, and the status page's facts (specs/m3b-candidate-experience.md B-29, W0-20, W0-21, W0-27, W1-1):
// statusGet passes on what private.cand_status returned for the token's own invitation and puts the state into one plain
// word. No score, band, flag, person or outcome can fit the contract (rules 1, 2, 5). Synthetic data only.
import { PortalStatusRes } from '@trace/shared/contracts/m3b';
import { describe, expect, it } from 'vitest';
import {
  ORG,
  codeOf,
  gatewaySetup,
  type FakeInvitation,
  type FakeSessionRow,
} from '../candidate/candidate.test-helpers.js';
import { consentWithdraw, statusGet } from './steps.js';
import { SQL } from './sql.js';

const SUBMITTED_AT = '2026-10-17T07:30:00.000Z';
const DUE_AT = '2026-10-24T07:30:00.000Z';
const session = (state: string, patch: Partial<FakeSessionRow> = {}): FakeSessionRow => ({
  state,
  submittedAt: null,
  receiptRef: null,
  reportDueAt: null,
  startPhoto: false,
  voiceAnswers: [],
  ...patch,
});
const DONE = session('submitted', {
  submittedAt: SUBMITTED_AT,
  receiptRef: '8F2KA0ZB',
  reportDueAt: DUE_AT,
  startPhoto: true,
});

const setup = async () => {
  const s = await gatewaySetup(SQL);
  const status = async (inv: FakeInvitation) =>
    PortalStatusRes.parse(await statusGet(s.env, await s.tokenFor(inv, 'portal'), s.rt));
  return { ...s, status };
};

describe('statusGet', () => {
  it('shows a submitted test: reference, report date, contact and the inventory of stored media', async () => {
    const s = await setup();
    const inv = s.consented({ status: 'submitted', startedAt: '2026-10-17T07:00:00.000Z' });
    const voiceAnswers = [
      { number: 1, attempt: 1, durationMs: 41_000, complete: true },
      { number: 2, attempt: 1, durationMs: 5000, complete: false },
      { number: 2, attempt: 2, durationMs: 90_000, complete: true },
    ];
    s.fake.sessions.set(inv.id, { ...DONE, voiceAnswers });
    Object.assign(s.fake.policies.get(ORG) ?? {}, { supportEmail: 'help@example.test' });
    expect(await s.status(inv)).toEqual({
      title: 'Synthetic Test',
      progress: 'submitted',
      consentLanguage: 'en',
      submittedAt: SUBMITTED_AT,
      receiptRef: '8F2KA0ZB',
      reportDueAt: DUE_AT,
      extraTime: null,
      support: { email: 'help@example.test', whatsapp: null },
      withdrawal: null,
      media: { startPhoto: true, voiceAnswers },
    });
  });

  it('names the language the consent was given in (E22)', async () => {
    const s = await setup();
    const inv = s.consented();
    const [consent] = s.fake.consents.values();
    if (consent !== undefined) consent.language = 'hi';
    expect((await s.status(inv)).consentLanguage).toBe('hi');
  });

  it('lists what is stored of a test on hold too (AT-M3b-20)', async () => {
    const s = await setup();
    const inv = s.consented({ status: 'started', startedAt: '2026-10-17T07:00:00.000Z' });
    const voiceAnswers = [{ number: 1, attempt: 1, durationMs: 12_000, complete: false }];
    s.fake.sessions.set(
      inv.id,
      session('suspended_awaiting_reschedule', { startPhoto: true, voiceAnswers }),
    );
    expect(await s.status(inv)).toMatchObject({
      progress: 'on_hold',
      media: { startPhoto: true, voiceAnswers },
    });
  });

  it.each([
    ['otp_verified', null, false, 'not_started'],
    ['started', null, false, 'in_progress'],
    ['started', 'in_progress', false, 'in_progress'],
    ['otp_verified', 'in_progress', false, 'in_progress'],
    ['started', 'suspended_awaiting_reschedule', false, 'on_hold'],
    ['submitted', 'auto_submitted', false, 'submitted'],
    ['submitted', 'submitted', true, 'submitted'],
    ['expired', null, false, 'closed'],
    ['revoked', null, false, 'closed'],
    ['withdrawn', 'withdrawn', true, 'withdrawn'],
    ['withdrawn', null, true, 'withdrawn'],
    // After a withdrawal nobody will contact the candidate, and nothing is running.
    ['started', 'suspended_awaiting_reschedule', true, 'withdrawn'],
    ['started', 'in_progress', true, 'withdrawn'],
    ['revoked', null, true, 'withdrawn'],
    ['expired', null, true, 'withdrawn'],
  ] as const)(
    'invitation %s, session %s, withdrawal request %s: %s',
    async (status, state, withdrawn, progress) => {
      const s = await setup();
      const inv = s.consented({ status });
      if (state !== null) s.fake.sessions.set(inv.id, session(state));
      if (withdrawn) {
        s.fake.withdrawals.set(inv.id, {
          stage: 'lobby',
          status: 'recorded',
          requestedAt: SUBMITTED_AT,
          consent: true,
        });
      }
      const out = await s.status(inv);
      expect(out.progress).toBe(progress);
      expect(out.withdrawal).toEqual(
        withdrawn ? { status: 'recorded', requestedAt: SUBMITTED_AT } : null,
      );
    },
  );

  it('a link that ran out before the start is closed, though nothing wrote `expired` yet', async () => {
    const s = await setup();
    const inv = s.consented({ expiresAt: '2026-10-17T07:59:59.000Z' });
    expect((await s.status(inv)).progress).toBe('closed');
  });

  it('promises no report date after a withdrawal, nor for a test with a voice section (W1-1)', async () => {
    const s = await setup();
    const inv = s.consented({ status: 'submitted', startedAt: '2026-10-17T07:00:00.000Z' });
    s.fake.sessions.set(inv.id, DONE);
    expect((await s.status(inv)).reportDueAt).toBe(DUE_AT);
    await consentWithdraw(s.env, await s.tokenFor(inv, 'portal'), s.rt);
    expect(await s.status(inv)).toMatchObject({ reportDueAt: null, progress: 'submitted' });
    const spoken = s.consented({ status: 'submitted' });
    s.fake.sessions.set(spoken.id, DONE);
    s.fake.voiceVersions.add(spoken.testVersionId);
    expect((await s.status(spoken)).reportDueAt).toBeNull();
  });

  it('answers only a portal token, and nothing without a consent or for a blocked person', async () => {
    const s = await setup();
    const inv = s.consented();
    for (const typ of ['lobby', 'session'] as const) {
      expect(await codeOf(statusGet(s.env, await s.tokenFor(inv, typ), s.rt))).toBe(
        'token_invalid',
      );
    }
    expect(await codeOf(s.status(s.adult()))).toBe('step_required');
    expect(await codeOf(s.status(s.consented({ status: 'blocked_age' })))).toBe('not_eligible');
  });
});

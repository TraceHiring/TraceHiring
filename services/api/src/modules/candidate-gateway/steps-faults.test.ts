// The gateway's steps when the database refuses, loses a row or holds something the step does not know
// (specs/m3a-session-authority.md §6.2; m3b-candidate-experience.md B-3, B-11, B-29): a failure is passed on as one, a refusal gets its
// constant code, and nobody is shown a notice or told of a consent that is not there. Found by the coverage list
// (M3A-REV-10). Synthetic data only.
import { describe, expect, it } from 'vitest';
import {
  codeOf,
  gatewaySetup,
  NOTICE,
  ORG,
  RULESET,
  type FakeInvitation,
} from '../candidate/candidate.test-helpers.js';
import { SQL } from './sql.js';
import { ageDeclare, consentRecord, extraTimeStartNow, noticeGet, statusGet } from './steps.js';

const V2 = [
  ...['Notice of {{fiduciaryName}}', 'Intro.', '[[record]] A', '{{recordedSignals}}'],
  ...['{{notedSignals}}', '- answers', '[[never]] B', '- never', '[[access]] C'],
  ...['- {{grievanceContact}}', '[[rights]] D', '- rights', '[[full]] E', '- full'],
].join('\n');

/** What every settings catalog of a test version names (m1-settings-v1). */
const SETTINGS = {
  ...{ calibration_warmup: 'on', typing_provenance: 'on', burst_after_tab: 'on' },
  ...{ fullscreen_tab_focus: 'on', single_screen: 'off', camera_face_presence: 'on' },
  ...{ mic_speech_presence: 'off', explain_probe: 'off', question_copy: 'on' },
  ...{ paste_written: 'allowed_logged', integrity_review_scope: 'shortlist_only' },
  ...{ accommodations: 'on', id_verification: 'off' },
};

const setup = async (version = 1) => {
  const s = await gatewaySetup(SQL);
  if (version === 2) {
    s.fake.notices.set(NOTICE, { id: NOTICE, orgId: ORG, bodyTemplate: V2, version });
    Object.assign(s.fake.policies.get(ORG) ?? {}, { grievanceContact: 'grievance@example.test' });
  }
  const asked = (inv: FakeInvitation) => {
    s.fake.extraTime.set(inv.id, {
      ...{ choice: 'ask', requestedPct: 50, policyMaxPct: 25, status: 'pending' },
      ...{ grantedPct: null, decisionDueAt: null, rescheduleUsed: false },
    });
    return inv;
  };
  return { ...s, asked };
};

describe('an error that is no refusal of the database', () => {
  it('a connection that breaks has no SQLSTATE: passed on as it is, and nothing is stored', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({ status: 'otp_verified' });
    const error = new Error('socket closed');
    s.fake.gatewayFaults.push({ text: SQL.declareAge, error });
    await expect(ageDeclare(s.env, await s.tokenFor(inv), true, s.rt)).rejects.toBe(error);
    expect(inv.adultSelfDeclared).toBeNull();
  });
});

describe('the notice that is not there', () => {
  it('a version without its Hindi text: unavailable for Hindi, English as before', async () => {
    const s = await setup(2);
    const token = await s.tokenFor(s.adult());
    expect(await codeOf(noticeGet(s.env, token, s.rt, 'hi'))).toBe('unavailable');
    expect(await noticeGet(s.env, token, s.rt, 'en')).toMatchObject({ language: 'en' });
  });

  it('frozen settings without the catalog they are of: unavailable, never a shorter notice (W0-8)', async () => {
    const s = await setup(2);
    const token = await s.tokenFor(s.adult());
    for (const [catalogVersion, answer] of [
      ['m1-settings-v1', 'ok'],
      [null as unknown as string, 'unavailable'],
    ] as const) {
      s.fake.rulesets.set(RULESET, { settings: SETTINGS, catalogVersion, signalSettings: {} });
      expect(await codeOf(noticeGet(s.env, token, s.rt))).toBe(answer);
    }
  });
});

describe('a consent that is not there after it was written', () => {
  it('unavailable: the page is never told that a consent stands', async () => {
    const s = await setup();
    const inv = s.adult();
    const token = await s.tokenFor(inv);
    const shown = await noticeGet(s.env, token, s.rt);
    s.fake.gatewayRaces.push({
      text: SQL.consentGiven,
      run: () => {
        s.fake.consents.clear();
      },
    });
    expect(await codeOf(consentRecord(s.env, token, shown, s.rt))).toBe('unavailable');
  });
});

describe('extraTimeStartNow that the database refuses (B-11)', () => {
  const refusal = (message: string) => Object.assign(new Error(message), { code: '42501' });
  it.each([
    ['TRACE_GUARD: synthetic', {}, 'closed'],
    ['TRACE_GUARD: synthetic', { expiresAt: '2026-10-17T07:59:59.000Z' }, 'link_expired'],
    [
      'permission denied for table extra_time_requests',
      {},
      'permission denied for table extra_time_requests',
    ],
  ])('%s, %o: %s, and the request still waits', async (message, patch, answer) => {
    const s = await setup();
    const inv = s.asked(s.consented(patch));
    s.fake.gatewayFaults.push({ text: SQL.startNow, error: refusal(message) });
    const token = await s.tokenFor(inv);
    expect(await codeOf(extraTimeStartNow(s.env, token, s.rt))).toBe(answer);
    expect(s.fake.extraTime.get(inv.id)?.status).toBe('pending');
  });
});

describe('the status page of a test that was handed in', () => {
  it('says so before the session’s row can be read', async () => {
    const s = await setup();
    const inv = s.consented({ status: 'submitted', startedAt: '2026-10-17T07:00:00.000Z' });
    const token = await s.tokenFor(inv, 'portal');
    expect((await statusGet(s.env, token, s.rt)).progress).toBe('submitted');
  });
});

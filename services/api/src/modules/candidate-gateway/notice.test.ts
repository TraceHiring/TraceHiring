// AT-M3b-12, the gateway's half (specs/m3b-candidate-experience.md B-3, B-31, W0-3, W0-8; pre-flight §4 "after the consent
// insert"): the notice in the version the test pins and the language asked for, named for the employer and for what the test
// records; the consent recomputes it. Synthetic data only.
import { captureSignalsFor } from '@trace/shared';
import { CAPTURED_SIGNALS_V1, renderNoticeV2 } from '@trace/shared/notice-v2';
import { describe, expect, it } from 'vitest';
import {
  NOTICE,
  NOTICE_TEXT,
  ORG,
  RULESET,
  codeOf,
  gatewaySetup,
} from '../candidate/candidate.test-helpers.js';
import { sha256Hex } from '../candidate/encoding.js';
import { consentRecord, noticeGet } from './steps.js';
import { SQL } from './sql.js';

const NOTICE_HI = '55555555-5555-4555-8555-555555555556';
const template = (word: string) =>
  [
    `Synthetic notice (${word}) of {{fiduciaryName}}`,
    'Intro line.',
    '[[record]] A',
    '{{recordedSignals}}',
    '{{notedSignals}}',
    '- answers',
    '[[never]] B',
    '- never',
    '[[access]] C',
    '- {{grievanceContact}}',
    '[[rights]] D',
    '- rights',
    '[[full]] E',
    '- full',
  ].join('\n');
const EN = template('English');
const HI = template('हिन्दी');

/** A test pinned to v2, whose settings store every signal but the paste is allowed (stored, not used: W0-8). */
const setup = async (contact: string | null = 'grievance@example.test') => {
  const s = await gatewaySetup(SQL);
  s.fake.notices.set(NOTICE, {
    id: NOTICE,
    orgId: ORG,
    bodyTemplate: EN,
    version: 2,
    hi: { id: NOTICE_HI, bodyTemplate: HI },
  });
  const policy = s.fake.policies.get(ORG);
  if (policy === undefined) throw new Error('no policy');
  policy.grievanceContact = contact;
  const token = async (inv = s.adult()) => ({ inv, token: await s.tokenFor(inv) });
  return { ...s, policy, token };
};
const SETTINGS = {
  calibration_warmup: 'on',
  typing_provenance: 'on',
  burst_after_tab: 'on',
  fullscreen_tab_focus: 'off',
  single_screen: 'off',
  camera_face_presence: 'on',
  mic_speech_presence: 'off',
  explain_probe: 'off',
  question_copy: 'on',
  paste_written: 'allowed_logged',
  integrity_review_scope: 'shortlist_only',
  accommodations: 'on',
  id_verification: 'off',
} as const;

describe('noticeGet, version 2', () => {
  it.each([
    ['en', NOTICE, EN],
    ['hi', NOTICE_HI, HI],
  ] as const)('renders the pinned version in %s with the renderer', async (language, id, body) => {
    const s = await setup();
    const { token } = await s.token();
    const out = await noticeGet(s.env, token, s.rt, language);
    const bodyText = renderNoticeV2({
      language,
      template: body,
      fiduciaryName: 'Synthetic Employer',
      grievanceContact: 'grievance@example.test',
      captured: CAPTURED_SIGNALS_V1,
      signalSettings: {},
    });
    expect(out).toEqual({
      noticeVersionId: id,
      language,
      bodyText,
      renderedSha256: await sha256Hex(bodyText),
    });
    expect(bodyText).toContain('Synthetic Employer');
  });

  it('names what this test stores, by its frozen settings: a signal that is off has no line, a stored one always has', async () => {
    const s = await setup();
    s.fake.rulesets.set(RULESET, {
      settings: SETTINGS,
      catalogVersion: 'm1-settings-v1',
      signalSettings: { paste: { enabled: false }, drop: { enabled: false } },
    });
    const { token } = await s.token();
    const { bodyText } = await noticeGet(s.env, token, s.rt);
    expect(bodyText).toContain('- noted, but not used to check this test: when you paste');
    expect(bodyText).toContain('- when text is entered by a program');
    expect(bodyText).not.toContain('full screen');
    expect(bodyText).not.toContain('leave the test tab');
  });

  it('an unknown settings catalog is unavailable, never a shorter notice', async () => {
    const s = await setup();
    s.fake.rulesets.set(RULESET, {
      settings: SETTINGS,
      catalogVersion: 'unknown-v9',
      signalSettings: {},
    });
    const { token } = await s.token();
    expect(await codeOf(noticeGet(s.env, token, s.rt))).toBe('unavailable');
  });

  it('without a grievance contact there is no notice and no consent (E25)', async () => {
    const s = await setup(null);
    const { inv, token } = await s.token();
    expect(await codeOf(noticeGet(s.env, token, s.rt, 'hi'))).toBe('notice_unavailable');
    const shown = { noticeVersionId: NOTICE, renderedSha256: 'a'.repeat(64) };
    expect(await codeOf(consentRecord(s.env, token, shown, s.rt))).toBe('notice_unavailable');
    expect(inv.sessionId).toBeNull();
  });
});

describe('noticeGet, version 1', () => {
  it('stays as it is: the plain text, English whatever was asked for, no contact needed', async () => {
    const s = await gatewaySetup(SQL);
    const token = await s.tokenFor(s.adult());
    const en = await noticeGet(s.env, token, s.rt);
    expect(en).toMatchObject({ noticeVersionId: NOTICE, language: 'en', bodyText: NOTICE_TEXT });
    expect(await noticeGet(s.env, token, s.rt, 'hi')).toEqual(en);
    // The consent is recorded in the language that was shown.
    const shown = { noticeVersionId: NOTICE, renderedSha256: en.renderedSha256 };
    expect(await codeOf(consentRecord(s.env, token, { ...shown, language: 'hi' }, s.rt))).toBe(
      'bad_request',
    );
    expect(await consentRecord(s.env, token, shown, s.rt)).toEqual({ ok: true });
  });
});

describe('consentRecord, version 2', () => {
  it('stores the language, version and hash of the text that was shown', async () => {
    const s = await setup();
    const { inv, token } = await s.token();
    const { noticeVersionId, renderedSha256 } = await noticeGet(s.env, token, s.rt, 'hi');
    await consentRecord(s.env, token, { noticeVersionId, renderedSha256, language: 'hi' }, s.rt);
    const insert = s.fake.gatewayCalls.find((c) => c.text === SQL.insertConsent);
    expect(insert?.params.slice(5)).toEqual([NOTICE_HI, renderedSha256, 'hi']);
    expect(inv.sessionId).not.toBeNull();
  });

  it('refuses the hash or the id of the other language', async () => {
    const s = await setup();
    const { token } = await s.token();
    const en = await noticeGet(s.env, token, s.rt, 'en');
    const hi = await noticeGet(s.env, token, s.rt, 'hi');
    for (const shown of [
      { ...hi, language: 'en' as const },
      { ...en, language: 'hi' as const },
      { ...en, noticeVersionId: NOTICE_HI },
    ]) {
      expect(await codeOf(consentRecord(s.env, token, shown, s.rt))).toBe('bad_request');
    }
    // The right notice in the right language with another hash: a text that is no longer the current one.
    const older = { ...en, renderedSha256: hi.renderedSha256 };
    expect(await codeOf(consentRecord(s.env, token, older, s.rt))).toBe('conflict');
    expect(s.fake.consents.size).toBe(0);
  });

  it('a policy edit before the consent changes the text: a conflict, so the page reads the notice again', async () => {
    const s = await setup();
    const { token } = await s.token();
    const shown = await noticeGet(s.env, token, s.rt);
    s.policy.fiduciaryName = 'Renamed Employer';
    s.policy.version = 2;
    expect(await codeOf(consentRecord(s.env, token, shown, s.rt))).toBe('conflict');
    expect(s.fake.consents.size).toBe(0);
    const again = await noticeGet(s.env, token, s.rt);
    expect(await consentRecord(s.env, token, again, s.rt)).toEqual({ ok: true });
  });

  it('after later edits the text agreed to can be made again from the kept policy version (AT-M3b-38)', async () => {
    const s = await setup();
    const frozen = {
      settings: SETTINGS,
      catalogVersion: 'm1-settings-v1',
      signalSettings: { paste: { enabled: false } },
    };
    s.fake.rulesets.set(RULESET, frozen);
    // What org_policy_versions keeps of each version (rls_m3b_org_policies proves that it does, and that nobody edits it).
    const history = new Map<number, { fiduciaryName: string; grievanceContact: string }>();
    const keep = () => {
      const { version, fiduciaryName, grievanceContact } = s.policy;
      history.set(version, { fiduciaryName, grievanceContact: grievanceContact ?? '' });
    };
    keep();
    const agreedTo = s.policy.version;
    const { token } = await s.token();
    const shown = await noticeGet(s.env, token, s.rt, 'hi');
    await consentRecord(s.env, token, shown, s.rt);
    s.policy.version += 1;
    s.policy.fiduciaryName = 'Renamed Employer';
    s.policy.grievanceContact = 'privacy@example.test';
    keep();
    const [consent] = [...s.fake.consents.values()];
    const again = async (version: number) => {
      const fields = history.get(version);
      if (fields === undefined) throw new Error('no such version');
      return sha256Hex(
        renderNoticeV2({
          language: 'hi',
          template: HI,
          ...fields,
          captured: captureSignalsFor(frozen.settings, frozen.catalogVersion),
          signalSettings: frozen.signalSettings,
        }),
      );
    };
    expect(await again(agreedTo)).toBe(consent?.renderedSha256);
    expect(await again(s.policy.version)).not.toBe(consent?.renderedSha256);
  });

  it('an edit between the render and the insert rolls the consent back (SEC-8): no row names another version', async () => {
    const s = await setup();
    const { inv, token } = await s.token();
    const shown = await noticeGet(s.env, token, s.rt);
    s.fake.gatewayRaces.push({
      text: SQL.insertConsent,
      run: () => {
        s.policy.version = 2;
        s.policy.supportEmail = 'help@example.test';
      },
    });
    expect(await codeOf(consentRecord(s.env, token, shown, s.rt))).toBe('conflict');
    expect(s.fake.consents.size).toBe(0);
    expect(inv.sessionId).toBeNull();
    // Reading it again and agreeing works.
    const again = await noticeGet(s.env, token, s.rt);
    expect(await consentRecord(s.env, token, again, s.rt)).toEqual({ ok: true });
  });
});

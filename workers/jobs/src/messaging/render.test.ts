// AT-M2-31 (specs/m2-scheduling-invites.md §3.2 message_templates, §6.3, R5-32, R5-34): {{starts_at_ist}} and
// {{deadline_ist}} render in IST across a UTC date boundary; variables are text-escaped into a fixed HTML skeleton and a
// plain-text part; only the variables the migration CHECK allows render; reminders carry no link and an invite or a
// reschedule always does; {{equipment_note}} is a constant. Synthetic names only.
import { describe, expect, it } from 'vitest';
import {
  EQUIPMENT_NOTE,
  RENDER_FAILED,
  firstNameOf,
  formatIst,
  renderMessage,
  type RenderFacts,
  type RenderTemplate,
} from './render.js';

// The seed EN templates of supabase/migrations/20261027060000_m2_messaging.sql (subject and the lines that carry
// variables), so the renderer is tested against the variables the seed really uses.
const INVITE: RenderTemplate = {
  language: 'en',
  subjectTemplate: 'Your {{test_name}} test from {{org_name}}',
  bodyTemplate:
    'Hello {{candidate_first_name}},\n\n{{org_name}} has invited you to take the {{test_name}} test.\n\n' +
    'When: {{starts_at_ist}}\nLast time to finish: {{deadline_ist}}\nDuration: {{duration_minutes}} minutes\n' +
    'You need: {{equipment_note}}, and a steady internet connection.\n\n' +
    'Open your test here (this link replaces any earlier link for this test):\n{{invite_url}}',
};
const REMINDER: RenderTemplate = {
  language: 'en',
  subjectTemplate: 'Reminder: your {{test_name}} test from {{org_name}}',
  bodyTemplate:
    'Hello {{candidate_first_name}},\n\nWhen: {{starts_at_ist}}\nLast time to finish: {{deadline_ist}}\n' +
    'Use the link in your invitation email, or ask the recruiter to resend it.',
};

const ORIGIN = 'https://candidate.example.test';
const URL = `${ORIGIN}/i#${'A'.repeat(43)}`;

const facts = (patch: Partial<RenderFacts> = {}): RenderFacts => ({
  purpose: 'invite',
  fullName: 'Asha Synthetic Test',
  orgName: 'Synthetic Org',
  testName: 'Aptitude',
  driveMode: 'scheduled',
  startsAt: Date.parse('2026-11-02T20:00:00Z'),
  deadlineAt: Date.parse('2026-11-30T18:30:00Z'),
  durationSeconds: 1800,
  inviteUrl: URL,
  ...patch,
});

const failed = (fn: () => unknown): void => {
  expect(fn).toThrow(RENDER_FAILED);
};

describe('formatIst (AT-M2-31)', () => {
  it('shows the IST date when UTC is still on the previous day', () => {
    expect(formatIst(Date.parse('2026-11-02T20:00:00Z'))).toBe('Tue 3 Nov 2026, 1:30 am IST');
  });

  it('crosses a month and a midnight exactly at 18:30 UTC', () => {
    expect(formatIst(Date.parse('2026-11-30T18:29:00Z'))).toBe('Mon 30 Nov 2026, 11:59 pm IST');
    expect(formatIst(Date.parse('2026-11-30T18:30:00Z'))).toBe('Tue 1 Dec 2026, 12:00 am IST');
  });

  it('crosses a year boundary', () => {
    expect(formatIst(Date.parse('2026-12-31T18:45:00Z'))).toBe('Fri 1 Jan 2027, 12:15 am IST');
  });

  it('shows noon as 12 pm and keeps leading-zero minutes', () => {
    expect(formatIst(Date.parse('2026-11-03T06:35:00Z'))).toBe('Tue 3 Nov 2026, 12:05 pm IST');
  });

  it('refuses a time that is not a finite number', () => {
    failed(() => formatIst(Number.NaN));
  });
});

describe('renderMessage', () => {
  it('renders the invite with IST times, the duration, the constant equipment note and the link', () => {
    const r = renderMessage(INVITE, facts());
    expect(r.subject).toBe('Your Aptitude test from Synthetic Org');
    expect(r.bodyText).toContain('Hello Asha,');
    expect(r.bodyText).toContain('When: Tue 3 Nov 2026, 1:30 am IST');
    expect(r.bodyText).toContain('Last time to finish: Tue 1 Dec 2026, 12:00 am IST');
    expect(r.bodyText).toContain('Duration: 30 minutes');
    expect(r.bodyText).toContain(`You need: ${EQUIPMENT_NOTE}, and`);
    expect(EQUIPMENT_NOTE).toBe('a laptop or desktop computer with a webcam');
    expect(r.bodyText).toContain(URL);
    expect(r.bodyText).not.toMatch(/\{\{|\}\}/);
  });

  it('puts the link into a fixed HTML skeleton as an escaped anchor', () => {
    const r = renderMessage(INVITE, facts());
    expect(r.bodyHtml.startsWith('<!doctype html><html lang="en">')).toBe(true);
    expect(r.bodyHtml).toContain(`<a href="${URL}">${URL}</a>`);
    expect(r.bodyHtml).toContain('<p>Hello Asha,</p>');
    expect(r.bodyHtml).toContain('When: Tue 3 Nov 2026, 1:30 am IST<br>');
    expect(r.bodyHtml.endsWith('</body></html>')).toBe(true);
  });

  it('text-escapes every variable into the HTML part and keeps the text part plain', () => {
    const r = renderMessage(
      INVITE,
      facts({ fullName: '<b>Ravi&"Co\'</b> Synthetic', orgName: 'Org <script>x</script>' }),
    );
    expect(r.bodyHtml).not.toContain('<b>');
    expect(r.bodyHtml).not.toContain('<script>');
    expect(r.bodyHtml).toContain('&lt;b&gt;Ravi&amp;&quot;Co&#39;&lt;/b&gt;');
    expect(r.bodyHtml).toContain('Org &lt;script&gt;x&lt;/script&gt;');
    expect(r.bodyText).toContain('Hello <b>Ravi&"Co\'</b>,');
    expect(r.subject).toBe('Your Aptitude test from Org <script>x</script>');
  });

  it('turns control characters and line breaks inside a value into spaces (one-line subject)', () => {
    const r = renderMessage(INVITE, facts({ testName: 'Apt\r\nBcc: x\u0007y' }));
    expect(r.subject).toBe('Your Apt  Bcc: x y test from Synthetic Org');
    expect(r.subject).not.toMatch(/[\r\n]/);
  });

  it('renders a non-Latin name correctly (E22)', () => {
    const r = renderMessage(INVITE, facts({ fullName: 'अनन्या परीक्षण' }));
    expect(r.bodyText).toContain('Hello अनन्या,');
  });

  it('says "any time before" the deadline for an open-window drive', () => {
    const r = renderMessage(INVITE, facts({ driveMode: 'open_window', startsAt: null }));
    expect(r.bodyText).toContain('When: Any time before Tue 1 Dec 2026, 12:00 am IST');
  });

  it('renders a reminder without a link', () => {
    const r = renderMessage(REMINDER, facts({ purpose: 'reminder', inviteUrl: null }));
    expect(r.subject).toBe('Reminder: your Aptitude test from Synthetic Org');
    expect(r.bodyText).toContain('When: Tue 3 Nov 2026, 1:30 am IST');
    expect(r.bodyHtml).not.toContain('<a ');
  });

  it('rounds the duration up to whole minutes', () => {
    expect(renderMessage(INVITE, facts({ durationSeconds: 1801 })).bodyText).toContain(
      'Duration: 31 minutes',
    );
  });

  it('cuts a subject longer than 200 characters', () => {
    const r = renderMessage(INVITE, facts({ testName: 'T'.repeat(300) }));
    expect([...r.subject].length).toBeLessThanOrEqual(200);
    expect(r.subject.endsWith('…')).toBe(true);
  });

  it.each([
    ['an unknown variable', { ...INVITE, bodyTemplate: `${INVITE.bodyTemplate} {{phone}}` }],
    ['the otp variable', { ...INVITE, bodyTemplate: `${INVITE.bodyTemplate} {{otp}}` }],
    ['a stray opening brace pair', { ...INVITE, bodyTemplate: `${INVITE.bodyTemplate} {{` }],
    ['a stray closing brace pair', { ...INVITE, bodyTemplate: `${INVITE.bodyTemplate} }}` }],
    ['a link variable in the subject', { ...INVITE, subjectTemplate: 'Open {{invite_url}}' }],
    ['no subject for an email', { ...INVITE, subjectTemplate: null }],
    ['an invite without its link', { ...INVITE, bodyTemplate: 'Hello {{candidate_first_name}}' }],
  ])('refuses %s', (_label, template) => {
    failed(() => renderMessage(template, facts()));
  });

  it('refuses a reminder template that carries the link (reminders carry no link, R2-4)', () => {
    failed(() =>
      renderMessage(
        { ...REMINDER, bodyTemplate: `${REMINDER.bodyTemplate} {{invite_url}}` },
        facts({ purpose: 'reminder', inviteUrl: null }),
      ),
    );
  });

  it.each([
    ['an invite with no link', facts({ inviteUrl: null })],
    ['a scheduled drive with no slot time', facts({ startsAt: null })],
    ['an empty name', facts({ fullName: ' \u0007 ' })],
    ['a zero duration', facts({ durationSeconds: 0 })],
    ['a bad deadline', facts({ deadlineAt: Number.NaN })],
  ])('refuses %s', (_label, f) => {
    failed(() => renderMessage(INVITE, f));
  });

  it('never quotes a value in its error', () => {
    try {
      renderMessage(INVITE, facts({ inviteUrl: null, fullName: 'Zed Synthetic' }));
    } catch (e) {
      expect(String((e as Error).message)).toBe(RENDER_FAILED);
    }
  });
});

// M3b B-42 (specs/m3b-candidate-experience.md; pre-flight §4). The Hindi lines are the seed's of
// supabase/migrations/20261222120000_m3b_candidate.sql, a draft until a native reviewer approves them (F-M3b-6).
describe('times in the language of the template', () => {
  const HINDI_REMINDER: RenderTemplate = {
    language: 'hi',
    subjectTemplate: 'याद दिलाना: {{org_name}} की ओर से आपका {{test_name}} टेस्ट',
    bodyTemplate:
      'नमस्ते {{candidate_first_name}},\n\nकब: {{starts_at_ist}}\nपूरा करने का अंतिम समय: {{deadline_ist}}',
  };
  const reminder = (patch: Partial<RenderFacts> = {}) =>
    renderMessage(HINDI_REMINDER, facts({ purpose: 'reminder', inviteUrl: null, ...patch }));

  it('a Hindi email names the day and the month in Hindi, in both parts', () => {
    const { bodyText, bodyHtml } = reminder();
    for (const part of [bodyText, bodyHtml]) {
      expect(part).toContain('कब: मंगल, 3 नवंबर 2026, 1:30 am IST');
      expect(part).toContain('पूरा करने का अंतिम समय: मंगल, 1 दिसंबर 2026, 12:00 am IST');
      expect(part).not.toMatch(/Tue|Nov|Dec|Any time/);
    }
    expect(bodyHtml).toContain('<html lang="hi">');
  });

  it('an open-window drive too', () => {
    expect(reminder({ driveMode: 'open_window', startsAt: null }).bodyText).toContain(
      'कब: मंगल, 1 दिसंबर 2026, 12:00 am IST से पहले कभी भी',
    );
  });

  it('every month and weekday has a Hindi name', () => {
    const seen = new Set<string>();
    for (let m = 0; m < 12; m += 1) {
      const text = formatIst(Date.UTC(2026, m, 1 + m, 6), 'hi');
      expect(text).toMatch(
        /^[\p{Script=Devanagari}]+, \d{1,2} [\p{Script=Devanagari}]+ 2026, 11:30 am IST$/u,
      );
      seen.add(text.split(' ')[2] ?? '');
    }
    expect(seen.size).toBe(12);
  });

  it('English and any language without its own names stay as they were', () => {
    const at = Date.parse('2026-11-02T20:00:00Z');
    expect(formatIst(at, 'en')).toBe('Tue 3 Nov 2026, 1:30 am IST');
    expect(formatIst(at, 'ta')).toBe('Tue 3 Nov 2026, 1:30 am IST');
  });
});

describe('the extra_time message (M3b §3.5, B-11)', () => {
  const EXTRA_TIME: RenderTemplate = {
    language: 'en',
    subjectTemplate: 'News about your {{test_name}} test from {{org_name}}',
    bodyTemplate:
      'Hello {{candidate_first_name}},\n\nThere is news about the request you made for your {{test_name}} test ' +
      'from {{org_name}}.',
  };

  it('renders like a reminder: no link', () => {
    const r = renderMessage(EXTRA_TIME, facts({ purpose: 'extra_time', inviteUrl: null }));
    expect(r.subject).toBe('News about your Aptitude test from Synthetic Org');
    expect(r.bodyHtml).not.toContain('<a ');
  });

  it('refuses a link, in the facts or in the template', () => {
    failed(() => renderMessage(EXTRA_TIME, facts({ purpose: 'extra_time' })));
    failed(() =>
      renderMessage(
        { ...EXTRA_TIME, bodyTemplate: `${EXTRA_TIME.bodyTemplate} {{invite_url}}` },
        facts({ purpose: 'extra_time', inviteUrl: null }),
      ),
    );
  });
});

describe('firstNameOf', () => {
  it('takes the first word after trimming', () => {
    expect(firstNameOf('  Meera   Synthetic ')).toBe('Meera');
    expect(firstNameOf('Solo')).toBe('Solo');
  });
});

// Message rendering at send time (specs/m2-scheduling-invites.md §3.2 message_templates, §6.3, M2-14, R2-4, R5-32;
// AT-M2-31). Bodies are never stored: the consumer renders from the template and the facts it decrypted in memory,
// sends, and forgets. Rules:
// - Only the variables §3.2 allows (the migration CHECK's list) render; the subject takes the subset its CHECK allows.
//   `{{otp}}` never renders here (no OTP has an outbound_messages row), and any other `{{`/`}}` is refused.
// - An invite or a reschedule must carry `{{invite_url}}`; a reminder must not (reminders carry no link, R2-4).
// - Times render in IST (UTC+05:30, no DST) by arithmetic, so every runtime gives the same text.
// - Every value is made one line (control and line-separator characters become spaces) and is text-escaped into a
//   fixed HTML skeleton; the plain-text part carries the same text unescaped. The link is the only anchor.
// - Every failure is the one constant RENDER_FAILED (no value is ever quoted).

/** The constant error of the renderer (also outbound_messages.last_error_code 'render_failed'). */
export const RENDER_FAILED = 'render_failed';

/** {{equipment_note}} (R5-32; plan §3.2 step 1). Never the banned recruiter-guard word. */
export const EQUIPMENT_NOTE = 'a laptop or desktop computer with a webcam';

/** The subject's longest length (Messaging v2 MESSAGE_LIMITS.subject). */
export const SUBJECT_MAX = 200;

export type RenderPurpose = 'invite' | 'reminder' | 'reschedule';

export interface RenderTemplate {
  /** message_templates.language: the HTML `lang`. */
  language: string;
  /** Email subject template; null for a channel without one (an email without one is refused). */
  subjectTemplate: string | null;
  bodyTemplate: string;
}

export interface RenderFacts {
  purpose: RenderPurpose;
  /** The decrypted full name (memory only); its first word is {{candidate_first_name}}. */
  fullName: string;
  orgName: string;
  testName: string;
  driveMode: 'scheduled' | 'open_window';
  /** The slot start (epoch ms) of a scheduled drive; null for an open-window drive. */
  startsAt: number | null;
  /** drives.deadline_at (epoch ms). */
  deadlineAt: number;
  durationSeconds: number;
  /** `${origin}/i#<token>` for an invite or a reschedule; null for a reminder. */
  inviteUrl: string | null;
}

export interface Rendered {
  subject: string;
  bodyText: string;
  bodyHtml: string;
}

type Variable =
  | 'candidate_first_name'
  | 'org_name'
  | 'test_name'
  | 'starts_at_ist'
  | 'deadline_ist'
  | 'duration_minutes'
  | 'invite_url'
  | 'equipment_note';

const BODY_VARIABLES: readonly string[] = [
  'candidate_first_name',
  'org_name',
  'test_name',
  'starts_at_ist',
  'deadline_ist',
  'duration_minutes',
  'invite_url',
  'equipment_note',
];
const SUBJECT_VARIABLES: readonly string[] = [
  'candidate_first_name',
  'org_name',
  'test_name',
  'starts_at_ist',
  'deadline_ist',
  'duration_minutes',
];

const fail = (): never => {
  throw new Error(RENDER_FAILED);
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const IST_OFFSET_MS = 330 * 60_000;

/** `Tue 3 Nov 2026, 1:30 am IST` for an epoch-ms instant (minutes; seconds are dropped). */
export const formatIst = (epochMs: number): string => {
  if (typeof epochMs !== 'number' || !Number.isFinite(epochMs)) fail();
  const d = new Date(epochMs + IST_OFFSET_MS);
  const h = d.getUTCHours();
  const hour = h % 12 === 0 ? 12 : h % 12;
  const minutes = String(d.getUTCMinutes()).padStart(2, '0');
  const half = h < 12 ? 'am' : 'pm';
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hour}:${minutes} ${half} IST`;
};

/** One line: control, line-separator and paragraph-separator characters become spaces; then trimmed. */
export const oneLine = (value: string): string =>
  value.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').trim();

/** The first word of a (one-line) name. */
export const firstNameOf = (fullName: string): string => oneLine(fullName).split(/\s+/u)[0] ?? '';

export const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

type Token = { literal: string } | { variable: Variable };

const VARIABLE_RE = /\{\{([a-z_]+)\}\}/g;

/** Splits a template into literals and allowed variables; anything brace-like that is not one is refused. */
const tokenise = (template: string, allowed: readonly string[]): Token[] => {
  const out: Token[] = [];
  let last = 0;
  for (const m of template.matchAll(VARIABLE_RE)) {
    const name = m[1] ?? '';
    if (!allowed.includes(name)) fail();
    out.push({ literal: template.slice(last, m.index) });
    out.push({ variable: name as Variable });
    last = m.index + m[0].length;
  }
  out.push({ literal: template.slice(last) });
  for (const t of out) if ('literal' in t && /\{\{|\}\}/.test(t.literal)) fail();
  return out;
};

const valuesOf = (f: RenderFacts): Record<Variable, string> => {
  const firstName = firstNameOf(f.fullName);
  if (firstName === '') fail();
  if (!Number.isInteger(f.durationSeconds) || f.durationSeconds <= 0) fail();
  const deadline = formatIst(f.deadlineAt);
  let startsAt: string;
  if (f.driveMode === 'scheduled') {
    if (f.startsAt === null) fail();
    startsAt = formatIst(f.startsAt as number);
  } else {
    startsAt = `Any time before ${deadline}`;
  }
  const linked = f.purpose === 'invite' || f.purpose === 'reschedule';
  if (linked !== (f.inviteUrl !== null)) fail();
  return {
    candidate_first_name: firstName,
    org_name: oneLine(f.orgName),
    test_name: oneLine(f.testName),
    starts_at_ist: startsAt,
    deadline_ist: deadline,
    duration_minutes: String(Math.ceil(f.durationSeconds / 60)),
    invite_url: f.inviteUrl === null ? '' : oneLine(f.inviteUrl),
    equipment_note: EQUIPMENT_NOTE,
  };
};

/** The fixed HTML skeleton of every email; `inner` is escaped already. */
export const emailHtml = (lang: string, title: string, inner: string): string =>
  `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>` +
  '<body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a">' +
  `${inner}</body></html>`;

const cut = (s: string, max: number): string => {
  const chars = [...s];
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join('')}…`;
};

/** Renders the subject, the plain-text part and the HTML part, or throws RENDER_FAILED. */
export const renderMessage = (template: RenderTemplate, facts: RenderFacts): Rendered => {
  if (template.subjectTemplate === null) fail();
  const body = tokenise(template.bodyTemplate, BODY_VARIABLES);
  const subjectTokens = tokenise(template.subjectTemplate as string, SUBJECT_VARIABLES);
  const usesLink = body.some((t) => 'variable' in t && t.variable === 'invite_url');
  const linked = facts.purpose === 'invite' || facts.purpose === 'reschedule';
  if (usesLink !== linked) fail();
  const values = valuesOf(facts);

  const subject = cut(
    oneLine(subjectTokens.map((t) => ('literal' in t ? t.literal : values[t.variable])).join('')),
    SUBJECT_MAX,
  );
  if (subject === '') fail();
  const bodyText = body.map((t) => ('literal' in t ? t.literal : values[t.variable])).join('');
  const inner = body
    .map((t) => {
      if ('literal' in t) return escapeHtml(t.literal);
      const v = escapeHtml(values[t.variable]);
      return t.variable === 'invite_url' ? `<a href="${v}">${v}</a>` : v;
    })
    .join('')
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
  const lang = /^[a-z]{2}$/.test(template.language) ? template.language : 'en';
  return { subject, bodyText, bodyHtml: emailHtml(lang, subject, inner) };
};

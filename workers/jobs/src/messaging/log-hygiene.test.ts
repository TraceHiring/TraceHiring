// AT-M2-19 (specs/m2-scheduling-invites.md §6.3 "Nothing decrypted is logged; errors carry codes only", §9, R5-34;
// AT-M2-20 "no token in the queue message, logs or DB"): over every consumer path (sent, reminder, each failure, each
// database error, lost claims) the log lines and the error reports never carry the candidate's name, first name, email
// (or its local part), the link token, the subject or the body; the queue message is ids only; the database receives
// only the token's SHA-256. Synthetic values, assembled at run time.
import { KeyManagerError, MessagingSendError } from '@trace/vendors';
import type { SerializedError } from '@trace/shared/log';
import { MessagesQueueMessage } from '@trace/shared/contracts/m2';
import { describe, expect, it } from 'vitest';
import { createMessagesConsumer, type MessagingDeps } from './consumer.js';
import {
  CTX,
  ENV,
  INVITATION,
  SYNTH,
  batchOf,
  claim,
  depsOf,
  fakeMessage,
  plan,
  scriptedSender,
  world,
  type FakeWorld,
} from './fakes.test-helpers.js';
import { newLinkToken, type LinkToken } from './link-token.js';

interface Run {
  lines: string[];
  reports: SerializedError[];
  tokens: LinkToken[];
  bodies: string[];
}

const run = async (
  w: FakeWorld,
  purpose: 'invite' | 'reminder',
  patch: (w: FakeWorld) => Partial<MessagingDeps>,
  attempts = 1,
): Promise<Run> => {
  const tokens: LinkToken[] = [];
  const reports: SerializedError[] = [];
  const sender = scriptedSender();
  const deps = depsOf(w, {
    messaging: sender,
    newLinkToken: async () => {
      const t = await newLinkToken();
      tokens.push(t);
      return t;
    },
    reporter: { capture: (e) => reports.push(e) },
    release: 'dev',
    ...patch(w),
  });
  const m = plan(w, {
    purpose,
    idempotencyKey: purpose === 'invite' ? `${INVITATION}:invite:0` : `${INVITATION}:reminder:0:1`,
  });
  const body = claim(w, m);
  expect(MessagesQueueMessage.safeParse(body).success).toBe(true);
  expect(Object.keys(body).sort()).toEqual(['claimId', 'id', 'orgId']);
  await createMessagesConsumer(deps)(batchOf([fakeMessage(body, attempts)]), ENV, CTX);
  return {
    lines: deps.lines,
    reports,
    tokens,
    bodies: sender.attempts.flatMap((a) => [a.subject ?? '', a.bodyText, a.bodyHtml ?? '']),
  };
};

const dbError = (detail: string) =>
  Object.assign(new Error(`${detail} at row (${SYNTH.email})`), { code: '23514', detail });

const PATHS: [string, 'invite' | 'reminder', (w: FakeWorld) => Partial<MessagingDeps>][] = [
  ['an invite sent', 'invite', () => ({})],
  ['a reminder sent', 'reminder', () => ({})],
  [
    'a permanent send failure',
    'invite',
    () => ({ messaging: scriptedSender([new MessagingSendError('bad_recipient')]) }),
  ],
  [
    'a transient send failure',
    'invite',
    () => ({ messaging: scriptedSender([new MessagingSendError('provider_unavailable')]) }),
  ],
  [
    'a thrown non-messaging error',
    'invite',
    () => ({ messaging: scriptedSender([new Error(SYNTH.email)]) }),
  ],
  [
    'KMS unavailable',
    'invite',
    () => ({
      keys: {
        generateDataKey: () => Promise.reject(new KeyManagerError('kms_unavailable')),
        unwrap: () => Promise.reject(new KeyManagerError('kms_unavailable')),
      },
    }),
  ],
  ['no adapter', 'invite', () => ({ messaging: null })],
  ['no origin', 'invite', () => ({ candidateOrigin: null })],
  [
    'a database error on the read',
    'invite',
    (w) => {
      w.failNext.set('send_context', dbError(SYNTH.fullName));
      return {};
    },
  ],
  [
    'a database error on record_send after the send',
    'invite',
    (w) => {
      w.failNext.set('record_send', dbError(SYNTH.fullName));
      return {};
    },
  ],
  [
    'a database error on the rotation',
    'invite',
    (w) => {
      w.failNext.set('rotate', dbError(SYNTH.fullName));
      return {};
    },
  ],
];

describe('log hygiene (AT-M2-19)', () => {
  it.each(PATHS)(
    '%s: no name, email, token, subject or body in logs or reports',
    async (_label, purpose, patch) => {
      const w = await world();
      const r = await run(w, purpose, patch);
      const out = [...r.lines, JSON.stringify(r.reports)].join('\n');
      const forbidden = [
        SYNTH.fullName,
        SYNTH.firstName,
        'Synthetica',
        'Testcase',
        SYNTH.email,
        SYNTH.email.split('@')[0]!,
        ...r.tokens.map((t) => t.token),
        ...r.bodies.filter((b) => b.length > 0),
      ];
      for (const f of forbidden) expect(out).not.toContain(f);
      expect(out.toLowerCase()).not.toContain(SYNTH.firstName.toLowerCase());
      // Every report is the one constant error.
      for (const rep of r.reports) expect(JSON.stringify(rep)).toContain('messaging_job_error');
    },
  );

  it('the ids, codes and counts a log carries survive the shared redactor (no key it would blank)', async () => {
    const parse = (lines: string[]) =>
      lines.map((l) => JSON.parse(l) as { event: string; data?: Record<string, unknown> });
    const w = await world();
    const sent = parse((await run(w, 'invite', () => ({}))).lines);
    const ok = sent.find((l) => l.event === 'messaging.sent');
    expect(ok?.data).toMatchObject({ purpose: 'invite', attempt: 1 });
    expect(ok?.data?.outboundId).toMatch(/^[0-9a-f-]{36}$/);
    const w2 = await world();
    const failed = parse(
      (
        await run(w2, 'invite', () => ({
          messaging: scriptedSender([new MessagingSendError('bad_recipient')]),
        }))
      ).lines,
    );
    const f = failed.find((l) => l.event === 'messaging.send_failed');
    expect(f?.data).toMatchObject({ errorCode: 'bad_recipient', final: true, status: 'failed' });
    expect(f?.data?.outboundId).toMatch(/^[0-9a-f-]{36}$/);
    const w3 = await world();
    const unavailable = parse((await run(w3, 'invite', () => ({ messaging: null }))).lines);
    expect(unavailable.find((l) => l.event === 'messaging.unavailable')?.data).toMatchObject({
      cause: 'provider',
    });
    for (const l of [...sent, ...failed, ...unavailable]) {
      expect(JSON.stringify(l.data ?? {})).not.toContain('[REDACTED]');
    }
  });

  it('only the token’s SHA-256 reaches the database; the token is in the email only', async () => {
    const w = await world();
    const r = await run(w, 'invite', () => ({}));
    expect(r.tokens).toHaveLength(1);
    const t = r.tokens[0]!;
    const inv = w.invitations.get(INVITATION)!;
    expect(inv.linkTokenHash).toBe(t.hash);
    expect(JSON.stringify([...w.messages.values()])).not.toContain(t.token);
    expect(JSON.stringify(inv)).not.toContain(t.token);
    expect(r.bodies.join('\n')).toContain(t.token);
  });
});

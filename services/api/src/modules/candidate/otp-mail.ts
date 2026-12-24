// A drive row's OTP email (specs/m2-scheduling-invites.md §6.3 last sentence, R5-22, R5-47; build-notes "B1 first
// reviews" b). The recipient is the ciphertext private.invitation_recipient_ct returns; it is decrypted here, in this
// isolate's memory, with the org's contacts key (unwrapped by KeyManager), sent through Messaging v2 and dropped. The
// address, the code and the body are never stored, logged or returned; an OTP has no outbound_messages row, so over
// SES it carries the `org` tag only. Every failure is the constant `unavailable` (no plaintext fallback, E18).
import { decryptField } from '@trace/pii-crypto';
import type { KeyManager } from '@trace/vendors';
import type { MessagingFor } from '../messages/messaging-env.js';
import { fail } from './errors.js';
import type { RecipientCiphertext, StoredOrgKey } from './store.js';

export type OtpMailPurpose = 'lobby' | 'manage' | 'status';

export interface OtpMail {
  orgId: string;
  candidateLabel: string;
  purpose: OtpMailPurpose;
  code: string;
  /** The edge's challenge id; the send is idempotent on it. */
  idempotencyKey: string;
  recipient: RecipientCiphertext;
  /** The org's contacts key of the recipient's key version. */
  contactsKey: StoredOrgKey;
}

export interface OtpMailer {
  send(mail: OtpMail): Promise<void>;
}

/** The two copies (R5-22): the lobby sign-in code, and the code to change the test time. */
export const OTP_COPY: Readonly<
  Record<OtpMailPurpose, { subject: string; body: (c: string) => string }>
> = {
  lobby: {
    subject: 'Your Trace sign-in code',
    body: (code) =>
      `Your Trace sign-in code is ${code}. It expires in 10 minutes. If you did not ask for it, ignore this message.`,
  },
  manage: {
    subject: 'Your Trace code to change your test time',
    body: (code) =>
      `Your Trace code to change your test time is ${code}. It expires in 10 minutes. If you did not ask for it, ignore this message.`,
  },
  // M3b B-29.
  status: {
    subject: 'Your Trace code to see the status of your test',
    body: (code) =>
      `Your Trace code to see the status of your test is ${code}. It expires in 10 minutes. If you did not ask for it, ignore this message.`,
  },
};

export const createOtpMailer = (deps: {
  keyManager: () => KeyManager | null;
  messaging: MessagingFor;
}): OtpMailer => ({
  async send(mail) {
    const km = deps.keyManager() ?? fail('unavailable');
    const messaging = deps.messaging(mail.orgId, mail.candidateLabel) ?? fail('unavailable');
    let to: string;
    try {
      const key = await km.unwrap(
        mail.orgId,
        'contacts',
        mail.contactsKey.wrappedDek,
        mail.contactsKey.kmsKeyRef,
        mail.contactsKey.keyVersion,
      );
      to = await decryptField(key, { orgId: mail.orgId, field: 'email' }, mail.recipient.emailCt);
    } catch {
      return fail('unavailable');
    }
    const copy = OTP_COPY[mail.purpose];
    try {
      await messaging.send({
        orgId: mail.orgId,
        channel: 'email',
        purpose: 'otp',
        to,
        subject: copy.subject,
        bodyText: copy.body(mail.code),
        idempotencyKey: `otp:${mail.idempotencyKey}`,
      });
    } catch {
      return fail('unavailable');
    }
  },
});

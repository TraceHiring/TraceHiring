// DB-B3-5: the consumer's store and the consumer itself against a real CLAIMED outbound_messages row (spec m2 §6.3,
// R2-4, R3-6, R5-9; migration M2-c lead decision a). messaging-stages.db.test.ts only reaches unclaimed ids; this file
// builds one synthetic drive invitation with real DevKeyManager ciphertexts (withClaimedFixture, one transaction on the
// operator connection that is always rolled back: nothing is committed to the shared database), claims its messages on
// the operator path and then runs as trace_messaging_worker bound to the fixture org. What it proves on the real schema:
// the message_send_context row parses into SendContext (epoch-ms floats, the int casts, the enum casts, both key
// versions) and decrypts to the synthetic values; message_template returns the planned seed template; a rotation
// returns token_version + 1 and writes its audit row; record_send returns true and moves created → sent;
// record_send_failure returns 'queued' and then 'failed' on the 8th attempt; and handleMessage sends an invite whose
// emailed token is the stored hash. Synthetic data only; no value is printed.
import { decryptField } from '@trace/pii-crypto';
import { createLogger } from '@trace/shared/log';
import type { OutboundMessageV2, SendResultV2 } from '@trace/vendors';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleMessage } from '../src/messaging/consumer.js';
import { sha256Hex } from '../src/messaging/link-token.js';
import { createSendRateLimiter } from '../src/messaging/rate-limit.js';
import { sqlMessagingStore, type MessagingDb } from '../src/messaging/store.js';
import { openOperator, type Harness } from './harness.js';
import {
  FIXTURE_CANDIDATE,
  withClaimedFixture,
  type ClaimedFixture,
} from './messaging-fixtures.js';

let admin: Harness['admin'];

beforeAll(() => {
  admin = openOperator();
});

afterAll(async () => {
  await admin.end({ timeout: 2 });
});

/** One operator-path read inside the fixture transaction (the role is switched back after). */
const operatorRead = async <R extends object>(
  fx: ClaimedFixture,
  sql: string,
  params: (string | number)[],
): Promise<R[]> => {
  await fx.asOperator();
  const rows = await fx.tx.query<R>(sql, params);
  await fx.asWorker();
  return rows;
};

describe('the messaging store on a claimed row (DB-B3-5)', () => {
  it('message_send_context parses, decrypts to the synthetic values, and names the planned template', async () => {
    await withClaimedFixture(admin, async (fx) => {
      const claimId = await fx.claim(fx.inviteId);
      await fx.asWorker();
      const s = sqlMessagingStore(fx.tx, fx.org);
      const ctx = await s.sendContext(fx.inviteId, claimId);
      expect(ctx).not.toBeNull();
      expect(ctx).toMatchObject({
        messageId: fx.inviteId,
        invitationId: fx.invitation,
        purpose: 'invite',
        channel: 'email',
        language: 'en',
        attempts: 0,
        invitationStatus: 'created',
        driveMode: 'scheduled',
        driveStatus: 'scheduled',
        durationSeconds: 1800,
        testName: 'Synthetic Aptitude',
        nameKeyVersion: 1,
        contactKeyVersion: 1,
      });
      expect(Number.isFinite(ctx!.slotStartsAt)).toBe(true);
      expect(ctx!.deadlineAt).toBeGreaterThan(ctx!.slotStartsAt!);

      const [keys, template] = [
        await s.contactKeys([1]),
        await s.template('invite', 'email', 'en'),
      ];
      expect(keys).toHaveLength(1);
      expect(template?.id).toBe(ctx!.templateId);
      const dek = await fx.keyManager.unwrap(
        fx.org,
        'contacts',
        keys[0]!.wrappedDek,
        keys[0]!.kmsKeyRef,
        keys[0]!.keyVersion,
      );
      expect(await decryptField(dek, { orgId: fx.org, field: 'email' }, ctx!.emailCt)).toBe(
        FIXTURE_CANDIDATE.email,
      );
      expect(await decryptField(dek, { orgId: fx.org, field: 'full_name' }, ctx!.fullNameCt)).toBe(
        FIXTURE_CANDIDATE.fullName,
      );
      return null;
    });
  });

  it('rotate_link_for_send returns token_version + 1 with its audit row; record_send returns true (created → sent)', async () => {
    await withClaimedFixture(admin, async (fx) => {
      const claimId = await fx.claim(fx.inviteId);
      await fx.asWorker();
      const s = sqlMessagingStore(fx.tx, fx.org);
      const hash = await sha256Hex('jobs-dbtest-token');
      expect(await s.rotateLink(fx.inviteId, claimId, hash)).toBe(2);
      expect(await s.recordSend(fx.inviteId, claimId, 'loadsim', 'loadsim-dbtest-1')).toBe(true);
      // A second record under the same claim finds the row sent: false (compare-and-set).
      expect(await s.recordSend(fx.inviteId, claimId, 'loadsim', 'loadsim-dbtest-2')).toBe(false);

      const [inv] = await operatorRead<{ status: string; link_token_hash: string; v: number }>(
        fx,
        'select status::text as status, link_token_hash, token_version::int as v from public.invitations ' +
          'where org_id = $1 and id = $2',
        [fx.org, fx.invitation],
      );
      expect(inv).toEqual({ status: 'sent', link_token_hash: hash, v: 2 });
      const [audit] = await operatorRead<{ n: number }>(
        fx,
        "select count(*)::int as n from public.audit_log where org_id = $1 and action = 'invitation.link_rotated' " +
          'and object_id = $2',
        [fx.org, fx.invitation],
      );
      expect(audit?.n).toBe(1);
      const [msg] = await operatorRead<{ status: string; attempts: number; pmid: string }>(
        fx,
        'select status, attempts::int as attempts, provider_message_id as pmid from public.outbound_messages ' +
          'where org_id = $1 and id = $2',
        [fx.org, fx.inviteId],
      );
      expect(msg).toEqual({ status: 'sent', attempts: 1, pmid: 'loadsim-dbtest-1' });
      return null;
    });
  });

  it("record_send_failure returns 'queued', then 'failed' when the attempts reach 8", async () => {
    await withClaimedFixture(admin, async (fx) => {
      const reminder = fx.reminderIds[0]!;
      const claimId = await fx.claim(reminder, 6);
      await fx.asWorker();
      const s = sqlMessagingStore(fx.tx, fx.org);
      expect(await s.recordSendFailure(reminder, claimId, 'throttled', false, true)).toBe('queued');
      expect(await s.recordSendFailure(reminder, claimId, 'throttled', false, true)).toBe('failed');
      // The claim no longer holds a queued row: null.
      expect(await s.recordSendFailure(reminder, claimId, 'throttled', false, true)).toBeNull();
      const [msg] = await operatorRead<{ status: string; attempts: number; code: string }>(
        fx,
        'select status, attempts::int as attempts, last_error_code as code from public.outbound_messages ' +
          'where org_id = $1 and id = $2',
        [fx.org, reminder],
      );
      expect(msg).toEqual({ status: 'failed', attempts: 8, code: 'throttled' });
      return null;
    });
  });
});

describe('the messaging consumer on a claimed row (DB-B3-5)', () => {
  it('sends the invite once: the emailed token is the stored hash and the row is sent', async () => {
    await withClaimedFixture(admin, async (fx) => {
      const claimId = await fx.claim(fx.inviteId);
      await fx.asWorker();
      const sent: OutboundMessageV2[] = [];
      const db: MessagingDb = { run: (orgId, fn) => fn(sqlMessagingStore(fx.tx, orgId)) };
      const settlement = await handleMessage({ orgId: fx.org, id: fx.inviteId, claimId }, 1, {
        db,
        messaging: {
          sendRatePerSecond: () => 50,
          send: async (msg): Promise<SendResultV2> => {
            sent.push(msg);
            return {
              provider: 'loadsim',
              providerMessageId: 'loadsim-dbtest-c1',
              status: 'accepted',
            };
          },
        },
        keys: fx.keyManager,
        candidateOrigin: 'https://candidate.example.test',
        limiter: createSendRateLimiter(),
        sleep: async () => {},
        log: createLogger({ service: 'jobs', version: 'dev', sink: () => {} }),
      });
      expect(settlement).toEqual({ action: 'ack', outcome: 'sent' });
      expect(sent).toHaveLength(1);
      expect(sent[0]!.to).toBe(FIXTURE_CANDIDATE.email);
      const token = /\/i#([A-Za-z0-9_-]{43})/.exec(sent[0]!.bodyText)?.[1];
      expect(token).toBeDefined();
      const [inv] = await operatorRead<{ hash: string; status: string }>(
        fx,
        'select link_token_hash as hash, status::text as status from public.invitations ' +
          'where org_id = $1 and id = $2',
        [fx.org, fx.invitation],
      );
      expect(inv).toEqual({ hash: await sha256Hex(token!), status: 'sent' });
      return null;
    });
  });
  it('M2-REV-1: a drive cancelled after the claim: the context names it; the row fails invitation_closed, no send', async () => {
    await withClaimedFixture(admin, async (fx) => {
      const claimId = await fx.claim(fx.inviteId);
      await operatorRead(
        fx,
        "update public.drives set status = 'cancelled' where org_id = $1 returning id",
        [fx.org],
      );
      await fx.asWorker();
      const store = sqlMessagingStore(fx.tx, fx.org);
      expect(await store.sendContext(fx.inviteId, claimId)).toMatchObject({
        invitationStatus: 'created',
        driveStatus: 'cancelled',
      });
      const sent: OutboundMessageV2[] = [];
      const db: MessagingDb = { run: (orgId, fn) => fn(sqlMessagingStore(fx.tx, orgId)) };
      const settlement = await handleMessage({ orgId: fx.org, id: fx.inviteId, claimId }, 1, {
        db,
        messaging: {
          sendRatePerSecond: () => 50,
          send: async (msg): Promise<SendResultV2> => {
            sent.push(msg);
            return {
              provider: 'loadsim',
              providerMessageId: 'loadsim-dbtest-c2',
              status: 'accepted',
            };
          },
        },
        keys: fx.keyManager,
        candidateOrigin: 'https://candidate.example.test',
        limiter: createSendRateLimiter(),
        sleep: async () => {},
        log: createLogger({ service: 'jobs', version: 'dev', sink: () => {} }),
      });
      expect(settlement).toEqual({ action: 'ack', outcome: 'failed_invitation_closed' });
      expect(sent).toHaveLength(0);
      const [row] = await operatorRead<{ status: string; code: string; tv: number }>(
        fx,
        'select m.status, m.last_error_code as code, i.token_version as tv from public.outbound_messages as m ' +
          'join public.invitations as i on i.org_id = m.org_id and i.id = m.invitation_id ' +
          'where m.org_id = $1 and m.id = $2',
        [fx.org, fx.inviteId],
      );
      expect(row).toEqual({ status: 'failed', code: 'invitation_closed', tv: 1 });
      return null;
    });
  });
});

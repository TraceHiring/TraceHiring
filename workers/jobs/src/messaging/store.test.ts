// The messaging worker's SQL store (migration M2-c functions as built): constant SQL text, bound parameters with the
// job org first, rows of the expected shape only, and the rotate refusals told apart by the function's own guard texts.
import type { SqlParam, SqlTx } from '@trace/shared/jobs';
import { describe, expect, it } from 'vitest';
import {
  CONTACT_KEYS_SQL,
  MESSAGING_BAD_ROW,
  RECORD_EVENT_SQL,
  RECORD_FAILURE_SQL,
  RECORD_SEND_SQL,
  ROTATE_SQL,
  SEND_CONTEXT_SQL,
  TEMPLATE_SQL,
  rotateErrorKind,
  sqlMessagingStore,
} from './store.js';

const ORG = '6b1d2e3f-4a5b-4c6d-8e7f-901a2b3c4d01';
const MSG = '6b1d2e3f-4a5b-4c6d-8e7f-901a2b3c4d02';
const CLAIM = '6b1d2e3f-4a5b-4c6d-8e7f-901a2b3c4d03';
const INV = '6b1d2e3f-4a5b-4c6d-8e7f-901a2b3c4d04';
const TPL = '6b1d2e3f-4a5b-4c6d-8e7f-901a2b3c4d05';

const txOf = (rows: object[]) => {
  const calls: { text: string; params: readonly SqlParam[] }[] = [];
  const tx: SqlTx = {
    query: async <R extends object>(text: string, params: readonly SqlParam[] = []) => {
      calls.push({ text, params });
      return rows as R[];
    },
  };
  return { tx, calls };
};

const CONTEXT_ROW = {
  message_id: MSG,
  invitation_id: INV,
  purpose: 'invite',
  channel: 'email',
  template_id: TPL,
  language: 'en',
  idempotency_key: `${INV}:invite:0`,
  attempts: 0,
  invitation_status: 'created',
  drive_mode: 'scheduled',
  drive_status: 'scheduled',
  slot_starts_ms: 1_793_000_000_000,
  deadline_ms: 1_794_000_000_000,
  duration_seconds: 1800,
  test_name: 'Synthetic Aptitude',
  org_name: 'Synthetic Org',
  full_name_ct: 'v1.1.AAAA',
  name_key_version: 1,
  email_ct: 'v1.1.BBBB',
  contact_key_version: 1,
};

describe('sqlMessagingStore', () => {
  it('reads the send context under the claim, org first', async () => {
    const { tx, calls } = txOf([CONTEXT_ROW]);
    const c = await sqlMessagingStore(tx, ORG).sendContext(MSG, CLAIM);
    expect(calls).toEqual([{ text: SEND_CONTEXT_SQL, params: [ORG, MSG, CLAIM] }]);
    expect(c).toMatchObject({ messageId: MSG, purpose: 'invite', slotStartsAt: 1_793_000_000_000 });
  });

  it('M2-REV-1: reads the drive status with the context; a status outside the enum is a bad row', async () => {
    expect(SEND_CONTEXT_SQL).toContain('c.drive_status::text as drive_status');
    for (const status of ['draft', 'scheduled', 'closed', 'cancelled']) {
      const { tx } = txOf([{ ...CONTEXT_ROW, drive_status: status }]);
      expect(await sqlMessagingStore(tx, ORG).sendContext(MSG, CLAIM)).toMatchObject({
        driveStatus: status,
      });
    }
    for (const bad of [undefined, null, 'open', '']) {
      const t = txOf([{ ...CONTEXT_ROW, drive_status: bad }]);
      await expect(sqlMessagingStore(t.tx, ORG).sendContext(MSG, CLAIM)).rejects.toThrow(
        MESSAGING_BAD_ROW,
      );
    }
  });

  it('DB-B3-8: reads both stored key versions with the ciphertexts', async () => {
    expect(SEND_CONTEXT_SQL).toContain('c.name_key_version::int as name_key_version');
    expect(SEND_CONTEXT_SQL).toContain('c.contact_key_version::int as contact_key_version');
    const { tx } = txOf([{ ...CONTEXT_ROW, name_key_version: 3, contact_key_version: 2 }]);
    expect(await sqlMessagingStore(tx, ORG).sendContext(MSG, CLAIM)).toMatchObject({
      nameKeyVersion: 3,
      contactKeyVersion: 2,
    });
    for (const bad of [0, null, 1.5, '1']) {
      const t = txOf([{ ...CONTEXT_ROW, contact_key_version: bad }]);
      await expect(sqlMessagingStore(t.tx, ORG).sendContext(MSG, CLAIM)).rejects.toThrow(
        MESSAGING_BAD_ROW,
      );
    }
  });

  it('no row means the claim no longer holds', async () => {
    const { tx } = txOf([]);
    expect(await sqlMessagingStore(tx, ORG).sendContext(MSG, CLAIM)).toBeNull();
  });

  it('M3b: knows the purpose extra_time, which the database plans with a decision (§3.5)', async () => {
    const { tx } = txOf([
      { ...CONTEXT_ROW, purpose: 'extra_time', idempotency_key: `${INV}:extra_time:${TPL}` },
    ]);
    expect(await sqlMessagingStore(tx, ORG).sendContext(MSG, CLAIM)).toMatchObject({
      purpose: 'extra_time',
    });
  });

  it('refuses a context row of another shape', async () => {
    const { tx } = txOf([{ ...CONTEXT_ROW, purpose: 'otp' }]);
    await expect(sqlMessagingStore(tx, ORG).sendContext(MSG, CLAIM)).rejects.toThrow(
      MESSAGING_BAD_ROW,
    );
  });

  it('reads the template and the org’s contacts keys', async () => {
    const t = txOf([
      { id: TPL, version: 1, language: 'en', subject_template: 'S', body_template: 'B' },
    ]);
    expect(await sqlMessagingStore(t.tx, ORG).template('invite', 'email', 'hi')).toMatchObject({
      id: TPL,
    });
    expect(t.calls[0]).toEqual({ text: TEMPLATE_SQL, params: ['invite', 'email', 'hi'] });

    const k = txOf([{ key_version: 1, kms_key_ref: 'dev:1', wrapped_dek: 'AAAAAAAAAAAAAAAAAAAA' }]);
    expect(await sqlMessagingStore(k.tx, ORG).contactKeys([1])).toEqual([
      { keyVersion: 1, kmsKeyRef: 'dev:1', wrappedDek: 'AAAAAAAAAAAAAAAAAAAA' },
    ]);
    expect(k.calls[0]).toEqual({ text: CONTACT_KEYS_SQL, params: [ORG, 1, 1] });
  });

  it('rotates, records a send, a failure and an event through the M2-c functions', async () => {
    const r = txOf([{ token_version: 2 }]);
    expect(await sqlMessagingStore(r.tx, ORG).rotateLink(MSG, CLAIM, 'a'.repeat(64))).toBe(2);
    expect(r.calls[0]).toEqual({ text: ROTATE_SQL, params: [ORG, MSG, CLAIM, 'a'.repeat(64)] });

    const s = txOf([{ recorded: true }]);
    expect(await sqlMessagingStore(s.tx, ORG).recordSend(MSG, CLAIM, 'loadsim', 'loadsim-1')).toBe(
      true,
    );
    expect(s.calls[0]).toEqual({
      text: RECORD_SEND_SQL,
      params: [ORG, MSG, CLAIM, 'loadsim', 'loadsim-1'],
    });

    const f = txOf([{ status: null }]);
    expect(
      await sqlMessagingStore(f.tx, ORG).recordSendFailure(MSG, CLAIM, 'timeout', true, false),
    ).toBeNull();
    expect(f.calls[0]).toEqual({
      text: RECORD_FAILURE_SQL,
      params: [ORG, MSG, CLAIM, 'timeout', true, false],
    });

    const e = txOf([{ outcome: 'unmatched' }]);
    expect(
      await sqlMessagingStore(e.tx, ORG).recordEvent({
        provider: 'loadsim',
        providerEventId: 'ev-1',
        providerMessageId: 'pm-1',
        event: 'bounce',
        bounceKind: 'permanent',
        occurredAt: '2026-11-02T04:30:00.000Z',
        orgId: ORG,
      }),
    ).toBe('unmatched');
    expect(e.calls[0]).toEqual({
      text: RECORD_EVENT_SQL,
      params: ['loadsim', 'ev-1', 'pm-1', 'bounce', 'permanent', '2026-11-02T04:30:00.000Z', ORG],
    });
  });

  it('refuses a result of another shape', async () => {
    await expect(
      sqlMessagingStore(txOf([{ recorded: 't' }]).tx, ORG).recordSend(MSG, CLAIM, 'x1', 'y'),
    ).rejects.toThrow(MESSAGING_BAD_ROW);
    await expect(
      sqlMessagingStore(txOf([{ status: 'sent' }]).tx, ORG).recordSendFailure(
        MSG,
        CLAIM,
        'unknown',
        false,
        true,
      ),
    ).rejects.toThrow(MESSAGING_BAD_ROW);
    await expect(
      sqlMessagingStore(txOf([]).tx, ORG).rotateLink(MSG, CLAIM, 'a'.repeat(64)),
    ).rejects.toThrow(MESSAGING_BAD_ROW);
  });

  it('every SQL text calls a private function or reads org_keys only (no table write)', () => {
    for (const sql of [
      SEND_CONTEXT_SQL,
      TEMPLATE_SQL,
      ROTATE_SQL,
      RECORD_SEND_SQL,
      RECORD_FAILURE_SQL,
      RECORD_EVENT_SQL,
    ]) {
      expect(sql).toMatch(/private\.[a-z_]+\(/);
      expect(sql).not.toMatch(/\b(insert|update|delete)\b/i);
    }
    expect(CONTACT_KEYS_SQL).toMatch(/^select .* from public\.org_keys /);
  });
});

describe('rotateErrorKind', () => {
  const guard = (text: string, code = '42501') => Object.assign(new Error(text), { code });
  it('tells the two guard refusals apart and treats anything else as a database error', () => {
    expect(rotateErrorKind(guard('TRACE_GUARD: message not claimed'))).toBe('claim_lost');
    expect(rotateErrorKind(guard('TRACE_GUARD: invitation_closed'))).toBe('invitation_closed');
    expect(rotateErrorKind(guard('TRACE_GUARD: not the job org'))).toBe('other');
    expect(rotateErrorKind(guard('TRACE_GUARD: message not claimed', '22023'))).toBe('other');
    expect(rotateErrorKind(new Error('x'))).toBe('other');
    expect(rotateErrorKind(null)).toBe('other');
  });
});

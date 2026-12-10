// M2 FIX stream B (docs/reviews/M2.md M2-REV-4): the store's mark_send_started call is constant SQL with bound
// parameters, org first, and calls a private function only; a refusal for a lost claim reads as claim_lost.
import type { SqlParam, SqlTx } from '@trace/shared/jobs';
import { describe, expect, it } from 'vitest';
import {
  MARK_SEND_SQL,
  MESSAGING_BAD_ROW,
  RECORD_FAILURE_SQL,
  rotateErrorKind,
  sqlMessagingStore,
} from './store.js';

const ORG = '6b1d2e3f-4a5b-4c6d-8e7f-901a2b3c4e01';
const MSG = '6b1d2e3f-4a5b-4c6d-8e7f-901a2b3c4e02';
const CLAIM = '6b1d2e3f-4a5b-4c6d-8e7f-901a2b3c4e03';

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

describe('sqlMessagingStore.recordSendFailure (M2-REV-4 fix round 2)', () => {
  it.each([true, false])(
    'passes whether this delivery started the provider call (%s)',
    async (b) => {
      const { tx, calls } = txOf([{ status: b ? 'queued' : 'send_started' }]);
      expect(
        await sqlMessagingStore(tx, ORG).recordSendFailure(MSG, CLAIM, 'unknown', false, b),
      ).toBe(b ? 'queued' : 'send_started');
      expect(calls).toEqual([
        { text: RECORD_FAILURE_SQL, params: [ORG, MSG, CLAIM, 'unknown', false, b] },
      ]);
      expect(RECORD_FAILURE_SQL).toBe(
        'select private.record_send_failure($1::uuid, $2::uuid, $3::uuid, $4, $5::boolean, $6::boolean) as status',
      );
    },
  );
});

describe('sqlMessagingStore.markSendStarted (M2-REV-4)', () => {
  it('calls private.mark_send_started with the org, the message and the claim', async () => {
    const { tx, calls } = txOf([{ marked: '' }]);
    await sqlMessagingStore(tx, ORG).markSendStarted(MSG, CLAIM);
    expect(calls).toEqual([{ text: MARK_SEND_SQL, params: [ORG, MSG, CLAIM] }]);
    expect(MARK_SEND_SQL).toBe(
      'select private.mark_send_started($1::uuid, $2::uuid, $3::uuid)::text as marked',
    );
    expect(MARK_SEND_SQL).not.toMatch(/\b(insert|update|delete)\b/i);
  });

  it('refuses a result that is not one row', async () => {
    await expect(sqlMessagingStore(txOf([]).tx, ORG).markSendStarted(MSG, CLAIM)).rejects.toThrow(
      MESSAGING_BAD_ROW,
    );
  });

  it('its lost-claim refusal is claim_lost', () => {
    const err = Object.assign(new Error('TRACE_GUARD: message not claimed'), { code: '42501' });
    expect(rotateErrorKind(err)).toBe('claim_lost');
  });
});

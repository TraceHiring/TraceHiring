// AT-M3a-20 (gateway discipline), the trace_api half (specs/m3a-session-authority.md A-17, §15): trace_api keeps its D1
// grants on the age answer, the consent and the session id until M3b, so the database cannot yet refuse them; this pins
// that the api's production code no longer issues those writes. The lobby steps run on the candidate gateway
// (modules/candidate-gateway) as trace_candidate. Synthetic data only.
import { describe, expect, it } from 'vitest';
import type { ApiDb, SqlTx } from './api-db.js';
import candidateRpcText from './candidate-rpc.ts?raw';
import { fakeStore, gatewayDeps, ORG } from './candidate.test-helpers.js';
import serviceText from './service.ts?raw';
import { createCandidateService, DEFAULT_NONCE } from './service.js';
import storeText from './store.ts?raw';
import { createSqlCandidateStore, SQL } from './store.js';

/** The three writes that moved to the gateway, as SQL. */
const MOVED_SQL = [
  /insert\s+into\s+public\.consents/i,
  /\bset\s+adult_self_declared\b/i,
  /\bset\s+session_id\b/i,
  /,\s*session_id\s*=\s*\$/i,
  /,\s*adult_self_declared\s*=\s*\$/i,
];
/** Their D1 store and service names. */
const MOVED_NAMES = ['insertConsent', 'declareAdult', 'setSessionId'];

describe('the production store issues no consent insert, declareAdult or setSessionId (AT-M3a-20)', () => {
  it('no statement of the store writes the age answer, a consent or the session id', () => {
    for (const name of MOVED_NAMES) expect(Object.keys(SQL)).not.toContain(name);
    for (const [name, text] of Object.entries(SQL)) {
      for (const re of MOVED_SQL) expect(text, `SQL.${name}`).not.toMatch(re);
    }
  });

  it('the store a transaction gets has no such method', async () => {
    const seen: string[] = [];
    const tx: SqlTx = {
      query: async <R extends object>(text: string) => {
        seen.push(text);
        return [] as R[];
      },
    };
    const db: ApiDb = { withOrg: async (_org, fn) => fn(tx) };
    const keys = await createSqlCandidateStore(db).withOrg(ORG, async (s) => Object.keys(s));
    for (const name of MOVED_NAMES) expect(keys).not.toContain(name);
    expect(seen).toEqual([]);
  });

  it('the service has no lobby step of the gateway and no store call that writes them', () => {
    const fake = fakeStore();
    const service = createCandidateService({
      store: fake.store,
      signer: async () => Promise.reject(new Error('unused')),
      verifyKeys: async () => Promise.reject(new Error('unused')),
      outbox: { write: async () => Promise.reject(new Error('unused')) },
      ...gatewayDeps().deps,
      now: () => 0,
      newId: () => '',
      newNonce: DEFAULT_NONCE,
    });
    for (const step of ['ageDeclare', 'noticeGet', 'consentRecord']) {
      expect(Object.keys(service)).not.toContain(step);
    }
  });

  it('nothing in the store, the service or the RPC entrypoint source names or writes them', () => {
    const sources = {
      'store.ts': storeText,
      'service.ts': serviceText,
      'candidate-rpc.ts': candidateRpcText,
    };
    for (const [file, text] of Object.entries(sources)) {
      expect(text.length, file).toBeGreaterThan(1000);
      for (const name of MOVED_NAMES) expect(text, `${file}: ${name}`).not.toContain(name);
      for (const re of MOVED_SQL) expect(text, `${file}: ${String(re)}`).not.toMatch(re);
    }
  });
});

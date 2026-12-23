// Per-org contact keys (specs/m2-scheduling-invites.md M2-3, §3.2 org_keys, E18, R2-15, AT-M2-33; build-notes
// 2026-10-31 "Wave 1 lead part" a, b, "B1 first reviews" c). org_keys is read and written only as trace_api, bound to
// the org the api resolved (a verified path org or a verified candidate token); KeyManager (@trace/vendors) wraps and
// unwraps; @trace/pii-crypto takes the resulting CryptoKeys. Plaintext keys live in this isolate's memory only.
//
// First use (R2-15): generate version 1, `insert … on conflict do nothing`, re-select, and use the STORED wrapped key
// (another request may have won the race). Any KeyManager failure, or a stored key that cannot be read, is
// CryptoUnavailable: the caller answers 503 `crypto_unavailable` / `unavailable` with no plaintext fallback (E18).
import {
  createKeyManager,
  devKekFromBase64,
  type KeyManager,
  type KeyPurpose,
} from '@trace/vendors';
import type { ContactKeys } from '@trace/pii-crypto';
import type { SqlTx } from '../candidate/api-db.js';
import type { StoredOrgKey } from '../candidate/store.js';

/** The constant failure of every key path (E18). Never carries a key, a wrapped blob or a provider message. */
export class CryptoUnavailable extends Error {
  constructor() {
    super('crypto_unavailable');
    this.name = 'CryptoUnavailable';
  }
}

export interface OrgKeyReader {
  orgKey(purpose: KeyPurpose, keyVersion: number): Promise<StoredOrgKey | null>;
}

export interface OrgKeyStore extends OrgKeyReader {
  /** The newest key of the purpose that is not retired, or null. */
  latestOrgKey(purpose: KeyPurpose): Promise<StoredOrgKey | null>;
  /** `on conflict do nothing` (R2-15). */
  insertOrgKey(key: StoredOrgKey): Promise<void>;
}

export const ORG_KEY_SQL = {
  byVersion:
    'select purpose, key_version, kms_key_ref, wrapped_dek from public.org_keys where org_id = $1 and purpose = $2 and key_version = $3',
  latest:
    'select purpose, key_version, kms_key_ref, wrapped_dek from public.org_keys where org_id = $1 and purpose = $2 and retired_at is null order by key_version desc limit 1',
  insert:
    'insert into public.org_keys (org_id, purpose, key_version, kms_key_ref, wrapped_dek) values ($1, $2, $3, $4, $5) on conflict do nothing',
} as const;

interface RawKey {
  purpose: KeyPurpose;
  key_version: number;
  kms_key_ref: string;
  wrapped_dek: string;
}
const toKey = (r: RawKey | undefined): StoredOrgKey | null =>
  r === undefined
    ? null
    : {
        purpose: r.purpose,
        keyVersion: Number(r.key_version),
        kmsKeyRef: r.kms_key_ref,
        wrappedDek: r.wrapped_dek,
      };

/** org_keys over one trace_api transaction bound to `orgId` (RLS: `org_id = api_org_id()`; the SQL names it too). */
export const sqlOrgKeys = (tx: SqlTx, orgId: string): OrgKeyStore => ({
  async orgKey(purpose, keyVersion) {
    const [r] = await tx.query<RawKey>(ORG_KEY_SQL.byVersion, [orgId, purpose, keyVersion]);
    return toKey(r);
  },
  async latestOrgKey(purpose) {
    const [r] = await tx.query<RawKey>(ORG_KEY_SQL.latest, [orgId, purpose]);
    return toKey(r);
  },
  async insertOrgKey(k) {
    await tx.query(ORG_KEY_SQL.insert, [orgId, k.purpose, k.keyVersion, k.kmsKeyRef, k.wrappedDek]);
  },
});

const guarded = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch {
    throw new CryptoUnavailable();
  }
};

/** The key a stored row needs for decryption (a retired version still decrypts its own rows). */
export const readKey = async (
  km: KeyManager,
  orgId: string,
  keys: OrgKeyReader,
  purpose: KeyPurpose,
  keyVersion: number,
): Promise<CryptoKey> =>
  guarded(async () => {
    const stored = await keys.orgKey(purpose, keyVersion);
    if (stored === null) throw new CryptoUnavailable();
    return (await km.unwrap(
      orgId,
      purpose,
      stored.wrappedDek,
      stored.kmsKeyRef,
      stored.keyVersion,
    )) as CryptoKey;
  });

const currentKey = async (
  km: KeyManager,
  orgId: string,
  keys: OrgKeyStore,
  purpose: KeyPurpose,
): Promise<{ key: CryptoKey; keyVersion: number }> => {
  let stored = await keys.latestOrgKey(purpose);
  if (stored === null) {
    const fresh = await km.generateDataKey(orgId, purpose, { keyVersion: 1 });
    await keys.insertOrgKey({
      purpose,
      keyVersion: fresh.keyVersion,
      kmsKeyRef: fresh.kmsKeyRef,
      wrappedDek: fresh.wrapped,
    });
    stored = await keys.latestOrgKey(purpose);
    if (stored === null) throw new CryptoUnavailable();
    if (stored.wrappedDek === fresh.wrapped && stored.keyVersion === fresh.keyVersion) {
      return { key: fresh.plaintext as CryptoKey, keyVersion: stored.keyVersion };
    }
  }
  const key = (await km.unwrap(
    orgId,
    purpose,
    stored.wrappedDek,
    stored.kmsKeyRef,
    stored.keyVersion,
  )) as CryptoKey;
  return { key, keyVersion: stored.keyVersion };
};

/** The org's current contacts and bidx keys for encryption, created on first use (R2-15). */
export const writeKeys = async (
  km: KeyManager,
  orgId: string,
  keys: OrgKeyStore,
): Promise<ContactKeys> =>
  guarded(async () => {
    const contacts = await currentKey(km, orgId, keys, 'contacts');
    const bidx = await currentKey(km, orgId, keys, 'bidx');
    return { contactsKey: contacts.key, bidxKey: bidx.key, keyVersion: contacts.keyVersion };
  });

/** The org's current contacts key alone, created on first use: a declaration has no blind index (M3b B-10, D2-DB-4). */
export const writeContactsKey = (
  km: KeyManager,
  orgId: string,
  keys: OrgKeyStore,
): Promise<{ key: CryptoKey; keyVersion: number }> =>
  guarded(() => currentKey(km, orgId, keys, 'contacts'));

/** What keyManagerFromEnv reads (vars and secrets of services/api; build-notes "Wave 1 lead part" g). */
export interface KeyManagerEnv {
  TRACE_ENV?: string | undefined;
  KEY_MANAGER_PROVIDER?: string | undefined;
  KEY_MANAGER_DEV_KEK?: string | undefined;
  KMS_KEY_ARN?: string | undefined;
  AWS_WORKERS_ACCESS_KEY_ID?: string | undefined;
  AWS_WORKERS_SECRET_ACCESS_KEY?: string | undefined;
}

const set = (v: string | undefined): v is string => typeof v === 'string' && v !== '';

const buildKeyManager = (env: KeyManagerEnv, fetcher: typeof fetch): KeyManager | null => {
  try {
    const kek = devKekFromBase64(env.KEY_MANAGER_DEV_KEK);
    return createKeyManager({
      traceEnv: env.TRACE_ENV,
      provider: env.KEY_MANAGER_PROVIDER,
      ...(kek === null ? {} : { devKek: kek }),
      ...(set(env.KMS_KEY_ARN) &&
      set(env.AWS_WORKERS_ACCESS_KEY_ID) &&
      set(env.AWS_WORKERS_SECRET_ACCESS_KEY)
        ? {
            kms: {
              keyArn: env.KMS_KEY_ARN,
              accessKeyId: env.AWS_WORKERS_ACCESS_KEY_ID,
              secretAccessKey: env.AWS_WORKERS_SECRET_ACCESS_KEY,
              fetch: fetcher,
            },
          }
        : {}),
      cache: { now: () => Date.now() },
    });
  } catch {
    return null;
  }
};

const envValues = (env: KeyManagerEnv): readonly (string | undefined)[] => [
  env.TRACE_ENV,
  env.KEY_MANAGER_PROVIDER,
  env.KEY_MANAGER_DEV_KEK,
  env.KMS_KEY_ARN,
  env.AWS_WORKERS_ACCESS_KEY_ID,
  env.AWS_WORKERS_SECRET_ACCESS_KEY,
];

/** One manager per isolate (DB-B2-5), rebuilt only when an env value it reads changes. Memory only, never logged. */
let memo: { values: readonly (string | undefined)[]; km: KeyManager | null } | null = null;

/**
 * The KeyManager for this env (cached ≤ 300 s, §6.3), or null when it cannot be built: production refuses `dev`, and
 * `kms` without its ARN and F-2 credentials (staging today) fails closed (AT-M2-33). Without an explicit `fetcher` the
 * manager is memoised per isolate (DB-B2-5), so its unwrap cache lasts across requests and OTP sends instead of costing
 * one KMS Decrypt each; an explicit `fetcher` (tests) always builds a fresh one.
 */
export const keyManagerFromEnv = (
  env: KeyManagerEnv,
  fetcher?: typeof fetch,
): KeyManager | null => {
  if (fetcher !== undefined) return buildKeyManager(env, fetcher);
  const values = envValues(env);
  if (memo !== null && memo.values.every((v, i) => v === values[i])) return memo.km;
  const km = buildKeyManager(env, (input, init) => fetch(input, init));
  memo = { values, km };
  return km;
};

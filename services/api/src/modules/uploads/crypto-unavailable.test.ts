// AT-M2-33 (api half; specs/m2-scheduling-invites.md E18, M2-3, R2-15): KMS (or the key manager) down → the upload
// batch is 503 `crypto_unavailable`, nothing is stored and there is no plaintext fallback; a missing database binding is
// 503 before any write. The org-key path itself: first use generates version 1, inserts `on conflict do nothing`,
// re-selects and uses the STORED key; any KeyManager failure is CryptoUnavailable. Synthetic data only.
import { DevKeyManager, KeyManagerError, type KeyManager } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { CryptoUnavailable, readKey, writeKeys, type OrgKeyStore } from '../candidates/org-keys.js';
import type { StoredOrgKey } from '../candidate/store.js';
import { DRIVE, driveHarness, inviteRow, ORG } from '../drives/drives.test-helpers.js';

const rows = (upload: string) => ({
  uploadId: upload,
  rows: [inviteRow(1, { fullName: 'Neha Rao' })],
});

const memoryKeys = (): OrgKeyStore & { rows: StoredOrgKey[]; inserts: number } => {
  const store = {
    rows: [] as StoredOrgKey[],
    inserts: 0,
    orgKey: async (purpose: string, v: number) =>
      store.rows.find((k) => k.purpose === purpose && k.keyVersion === v) ?? null,
    latestOrgKey: async (purpose: string) =>
      store.rows
        .filter((k) => k.purpose === purpose)
        .sort((a, b) => b.keyVersion - a.keyVersion)[0] ?? null,
    insertOrgKey: async (k: StoredOrgKey) => {
      store.inserts += 1;
      if (!store.rows.some((r) => r.purpose === k.purpose && r.keyVersion === k.keyVersion))
        store.rows.push(k);
    },
  };
  return store;
};

const devKm = () => new DevKeyManager('dev', { kek: crypto.getRandomValues(new Uint8Array(32)) });

describe('upload batch with the key manager down (E18)', () => {
  it('is 503 crypto_unavailable and stores nothing (no plaintext fallback)', async () => {
    const h = await driveHarness({
      backend: { contactKeys: () => Promise.reject(new CryptoUnavailable()) },
    });
    h.seedDrive();
    const upload = await h.openUpload();
    const res = await h.call(
      'POST',
      `/v1/orgs/${ORG}/drives/${DRIVE}/uploads/${upload}/rows`,
      rows(upload),
    );
    expect(res.status).toBe(503);
    expect(res.json).toEqual({ error: { code: 'crypto_unavailable' } });
    expect(h.db.calls.some((c) => c.method === 'rpc')).toBe(false);
    expect(h.db.tables.invitations).toEqual([]);
    expect(h.db.tables.candidates).toEqual([]);
    expect(JSON.stringify(h.db.tables)).not.toContain('Neha');
  });

  it('without a database binding the batch is 503 unavailable before any write', async () => {
    const h = await driveHarness({ backend: null });
    h.seedDrive();
    const upload = await h.openUpload();
    const res = await h.call(
      'POST',
      `/v1/orgs/${ORG}/drives/${DRIVE}/uploads/${upload}/rows`,
      rows(upload),
    );
    expect(res.status).toBe(503);
    expect(h.db.calls.some((c) => c.method === 'rpc')).toBe(false);
  });
});

describe('org keys (R2-15, E18)', () => {
  it('first use creates version 1 of both keys and later calls reuse the stored ones', async () => {
    const km = devKm();
    const keys = memoryKeys();
    const a = await writeKeys(km, ORG, keys);
    expect(a.keyVersion).toBe(1);
    expect(keys.rows.map((k) => k.purpose).sort()).toEqual(['bidx', 'contacts']);
    await writeKeys(km, ORG, keys);
    expect(keys.inserts).toBe(2);
  });

  it('a lost first-use race encrypts with the stored key, not its own', async () => {
    const km = devKm();
    const keys = memoryKeys();
    const winner = await km.generateDataKey(ORG, 'contacts', { keyVersion: 1 });
    keys.rows.push({
      purpose: 'contacts',
      keyVersion: 1,
      kmsKeyRef: winner.kmsKeyRef,
      wrappedDek: winner.wrapped,
    });
    let generated = 0;
    const counting: KeyManager = {
      generateDataKey: async (...args) => {
        generated += 1;
        return km.generateDataKey(...args);
      },
      unwrap: (...args) => km.unwrap(...args),
    };
    const out = await writeKeys(counting, ORG, keys);
    expect(generated).toBe(1); // bidx only: contacts already existed
    const read = await readKey(km, ORG, keys, 'contacts', 1);
    const iv = new Uint8Array(12);
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      out.contactsKey as CryptoKey,
      new Uint8Array([1]),
    );
    await expect(crypto.subtle.decrypt({ name: 'AES-GCM', iv }, read, ct)).resolves.toBeDefined();
  });

  it('any key manager failure is CryptoUnavailable (never a plaintext path)', async () => {
    const down: KeyManager = {
      generateDataKey: () => Promise.reject(new KeyManagerError('kms_unavailable')),
      unwrap: () => Promise.reject(new KeyManagerError('kms_throttled')),
    };
    await expect(writeKeys(down, ORG, memoryKeys())).rejects.toBeInstanceOf(CryptoUnavailable);
    const keys = memoryKeys();
    keys.rows.push({
      purpose: 'contacts',
      keyVersion: 1,
      kmsKeyRef: 'dev:1',
      wrappedDek: 'A'.repeat(64),
    });
    await expect(readKey(down, ORG, keys, 'contacts', 1)).rejects.toBeInstanceOf(CryptoUnavailable);
    await expect(readKey(devKm(), ORG, memoryKeys(), 'contacts', 1)).rejects.toBeInstanceOf(
      CryptoUnavailable,
    );
  });
});

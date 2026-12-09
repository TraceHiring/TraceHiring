// The drive routes' trace_api half (specs/m2-scheduling-invites.md M2-3, R2-11, R4-5, R5-7, R5-44, E18). Every other
// drive read and write is made as the caller through PostgREST (RLS, guards and the audit actor apply). Three things
// need trace_api, each bound to the path org only after the caller's own membership there was confirmed:
// - the org's contact keys (org_keys; created on first use), to encrypt an upload batch before it reaches Postgres;
// - private.drive_invitations, the drive's invitation list (names ciphertext, hints, delivery status), which itself
//   checks the viewer (owner, admin or recruiter of the api org, workspace fence, the AAL/AMR rule) from the verified
//   Supabase token's sub, aal and amr only (R5-7);
// - decrypting the names of that list, in memory only, for owner, admin and recruiter (R2-11).
// KeyManager failures are CryptoUnavailable (503 crypto_unavailable, no plaintext fallback).
import { decryptField, type ContactKeys } from '@trace/pii-crypto';
import type { KeyManager } from '@trace/vendors';
import { openApiDb, type ApiDb } from '../candidate/api-db.js';
import {
  CryptoUnavailable,
  keyManagerFromEnv,
  readKey,
  sqlOrgKeys,
  writeKeys,
} from '../candidates/org-keys.js';

/** The verified caller facts private.drive_invitations takes (never anything from the request body). */
export interface Viewer {
  userId: string;
  aal: 'aal1' | 'aal2';
  amr: readonly string[];
}

/** One row of private.drive_invitations, times as UTC ISO strings with microseconds (exact keyset cursors). */
export interface DriveInvitationDbRow {
  invitationId: string;
  label: string;
  status: string;
  createdAt: string;
  slotStartsAt: string | null;
  fullNameCt: string | null;
  nameKeyVersion: number | null;
  emailHint: string | null;
  phoneHint: string | null;
  inviteStatus: string | null;
  reminderStatus: string | null;
  rescheduleStatus: string | null;
  /** The latest invite or reschedule message failed `timeout` (may have been delivered). */
  deliveryUncertain: boolean;
}

export interface DriveBackend {
  /** The org's current contacts and bidx keys (CryptoUnavailable on any key failure). */
  contactKeys(orgId: string): Promise<ContactKeys>;
  /** One page of private.drive_invitations after (createdAt, id), oldest first. */
  invitations(
    orgId: string,
    viewer: Viewer,
    driveId: string,
    after: { createdAt: string; id: string } | null,
    limit: number,
  ): Promise<DriveInvitationDbRow[]>;
  /** The names of the given ciphertexts, in order (CryptoUnavailable on any key or decrypt failure). */
  revealNames(
    orgId: string,
    names: readonly { fullNameCt: string; keyVersion: number }[],
  ): Promise<string[]>;
  close(): Promise<void>;
}

const us = (col: string) => `to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export const DRIVE_INVITATIONS_SQL = `select invitation_id, candidate_label, status::text as status, ${us('created_at')} as created_at, ${us('slot_starts_at')} as slot_starts_at, full_name_ct, name_key_version, email_hint, phone_hint, invite_status, reminder_status, reschedule_status, delivery_uncertain from private.drive_invitations($1::uuid, $2::text, $3::text[], $4::uuid, $5::text::timestamptz, $6::uuid, $7::int)`;

/** A text[] literal of the token's `amr` methods; anything not a plain method name is dropped (never user text). */
export const amrLiteral = (amr: readonly string[]): string =>
  `{${amr.filter((m) => /^[a-z_]{1,32}$/.test(m)).join(',')}}`;

interface RawRow {
  invitation_id: string;
  candidate_label: string;
  status: string;
  created_at: string;
  slot_starts_at: string | null;
  full_name_ct: string | null;
  name_key_version: number | null;
  email_hint: string | null;
  phone_hint: string | null;
  invite_status: string | null;
  reminder_status: string | null;
  reschedule_status: string | null;
  delivery_uncertain: boolean;
}

export const createDriveBackend = (
  db: ApiDb,
  km: KeyManager | null,
): Omit<DriveBackend, 'close'> => ({
  async contactKeys(orgId) {
    if (km === null) throw new CryptoUnavailable();
    return db.withOrg(orgId, (tx) => writeKeys(km, orgId, sqlOrgKeys(tx, orgId)));
  },
  async invitations(orgId, viewer, driveId, after, limit) {
    const rows = await db.withOrg(orgId, (tx) =>
      tx.query<RawRow>(DRIVE_INVITATIONS_SQL, [
        viewer.userId,
        viewer.aal,
        amrLiteral(viewer.amr),
        driveId,
        after?.createdAt ?? null,
        after?.id ?? null,
        limit,
      ]),
    );
    return rows.map((r) => ({
      invitationId: r.invitation_id,
      label: r.candidate_label,
      status: r.status,
      createdAt: r.created_at,
      slotStartsAt: r.slot_starts_at,
      fullNameCt: r.full_name_ct,
      nameKeyVersion: r.name_key_version === null ? null : Number(r.name_key_version),
      emailHint: r.email_hint,
      phoneHint: r.phone_hint,
      inviteStatus: r.invite_status,
      reminderStatus: r.reminder_status,
      rescheduleStatus: r.reschedule_status,
      deliveryUncertain: r.delivery_uncertain === true,
    }));
  },
  async revealNames(orgId, names) {
    if (names.length === 0) return [];
    if (km === null) throw new CryptoUnavailable();
    return db.withOrg(orgId, async (tx) => {
      const keys = sqlOrgKeys(tx, orgId);
      const byVersion = new Map<number, CryptoKey>();
      for (const v of new Set(names.map((n) => n.keyVersion))) {
        byVersion.set(v, await readKey(km, orgId, keys, 'contacts', v));
      }
      try {
        return await Promise.all(
          names.map((n) =>
            decryptField(
              byVersion.get(n.keyVersion) as CryptoKey,
              { orgId, field: 'full_name' },
              n.fullNameCt,
            ),
          ),
        );
      } catch {
        throw new CryptoUnavailable();
      }
    });
  },
});

/** The production backend: API_DB / API_DB_URL and the env's KeyManager; null without a database (503). */
export const driveBackendFromEnv = (env: Env): DriveBackend | null => {
  const handle = openApiDb(env);
  if (handle === null) return null;
  return { ...createDriveBackend(handle.db, keyManagerFromEnv(env)), close: () => handle.close() };
};

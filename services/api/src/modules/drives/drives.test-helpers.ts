// Test doubles for the M2 drive routes (drives, slots, uploads, drive invitations): the fake PostgREST of
// tests/rest.test-helpers.ts with hooks standing in for the M2-b defaults and guards that matter to the api (ids and
// times, the upload counters, the staff UPDATE policy on invitations, the live-grant refusal), a fake of
// public.ingest_invite_batch (email dedupe per drive, the phone rule with its confirmation, idempotency on
// (upload, rowNo), held rows replaced) and of public.reschedule_invitation, the guard's "Resend invite" counter rule
// (+1 from created|sent), plus a fake DriveBackend over the same
// tables (private.drive_invitations' keyset and its viewer rule, names decrypted with a real AES-GCM key). The real
// rules are pgTAP's (supabase/tests/rls_m2_*). Synthetic data only: names are invented, contacts `@example.test`.
import { decryptField, type ContactKeys } from '@trace/pii-crypto';
import type { SerializedError } from '@trace/shared/log';
import { createHttpApp } from '@trace/workers-http';
import { CryptoUnavailable } from '../candidates/org-keys.js';
import { createSlotsRoutes } from '../slots/routes.js';
import { RestError, type OrgCaller, type OrgDeps } from '../tests/org-context.js';
import { fakeDb, idMaker, type FakeDb, type Row } from '../tests/rest.test-helpers.js';
import { createUploadsRoutes } from '../uploads/routes.js';
import type { DriveBackend, DriveInvitationDbRow, Viewer } from './backend.js';
import { createDriveInvitationsRoutes } from './invitations.js';
import { createDrivesRoutes } from './routes.js';

export const ORG = 'a2000000-0000-4000-8000-000000000001';
export const ORG_B = 'a2000000-0000-4000-8000-000000000002';
export const WS = 'b2000000-0000-4000-8000-000000000001';
export const TEST = 'c2000000-0000-4000-8000-000000000001';
export const TV = 'd2000000-0000-4000-8000-000000000001';
export const DRIVE = 'e2000000-0000-4000-8000-000000000001';
export const USER = '02000000-0000-4000-8000-000000000001';
export const NOW = Date.parse('2026-10-17T08:00:00.000Z');

const pgInterval = (text: string): string => {
  const m = /^(\d+) minutes$/.exec(text);
  if (m === null) throw new Error('fake: interval');
  const total = Number(m[1]);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}:00`;
};

export type Persona = 'recruiter' | 'admin' | 'reviewer' | 'none';

export interface HarnessOptions {
  persona?: Persona;
  aal?: 'aal1' | 'aal2';
  backend?: Partial<DriveBackend> | null;
}

export const contactKeys = async (): Promise<ContactKeys> => ({
  contactsKey: (await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])) as CryptoKey,
  bidxKey: (await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])) as CryptoKey,
  keyVersion: 1,
});

export const driveHarness = async (opts: HarnessOptions = {}) => {
  const persona = opts.persona ?? 'recruiter';
  const keys = await contactKeys();
  const newId = idMaker('f2');
  let clock = NOW;
  const tick = () => {
    clock += 1;
    return new Date(clock).toISOString();
  };
  const roles = persona === 'none' ? [] : [persona === 'admin' ? 'admin' : persona];
  const db: FakeDb & { rest: import('../tests/org-context.js').Rest } = fakeDb(
    {
      memberships:
        persona === 'none'
          ? []
          : [{ id: newId(), org_id: ORG, user_id: USER, roles, status: 'active' }],
      tests: [
        {
          id: TEST,
          org_id: ORG,
          workspace_id: WS,
          name: 'Synthetic drive test',
          created_at: '2026-10-01T00:00:00.000Z',
          invitation_seq: 0,
        },
      ],
      test_versions: [
        {
          id: TV,
          org_id: ORG,
          test_id: TEST,
          version_no: 1,
          status: 'published',
          min_pool_ratio: 12.5,
        },
      ],
      drives: [],
      slots: [],
      invite_uploads: [],
      invite_upload_errors: [],
      invitations: [],
      candidates: [],
      candidate_contacts: [],
    },
    {
      drives: {
        insert: (row) => ({
          id: newId(),
          workspace_id: WS,
          lab_mode: false,
          expected_candidates: null,
          created_at: tick(),
          ...row,
          reminder_offsets: (row.reminder_offsets as string[]).map(pgInterval),
        }),
      },
      slots: {
        insert: (row) => ({
          id: newId(),
          booked: 0,
          start_window_minutes: 15,
          lobby_opens_minutes: 30,
          status: 'open',
          ...row,
        }),
      },
      invite_uploads: {
        insert: (row) => ({
          id: newId(),
          status: 'open',
          rows_invited: 0,
          rows_refused: 0,
          rows_held: 0,
          created_at: tick(),
          completed_at: null,
          ...row,
        }),
        update: (_old, row) => ({ ...row, completed_at: tick() }),
      },
      invitations: {
        updatable: (r) => ['created', 'sent', 'otp_verified'].includes(String(r.status)),
        update: (old, row) => {
          if (old.live_grant === true) {
            throw new RestError(403, '42501', 'live_grant');
          }
          // The guard's "Resend invite" rule (m2_drives.sql): the counter moves by exactly one, created|sent only.
          if (
            row.invite_resend_no !== old.invite_resend_no &&
            (Number(row.invite_resend_no) !== Number(old.invite_resend_no) + 1 ||
              !['created', 'sent'].includes(String(old.status)))
          ) {
            throw new RestError(403, '42501', 'invitation_state');
          }
          return row;
        },
      },
    },
  );
  let invNo = 0;
  /** public.ingest_invite_batch (INVOKER) as the api relies on it. */
  db.functions.ingest_invite_batch = (args, d) => {
    const upload = d.tables.invite_uploads?.find((u) => u.id === args.p_upload);
    if (upload === undefined) throw new RestError(403, '42501', 'other');
    if (upload.status !== 'open') throw new RestError(403, '42501', 'upload_closed');
    const out: Row[] = [];
    for (const r of args.p_rows as Row[]) {
      const rowNo = r.rowNo as number;
      const invited = d.tables.invitations?.find(
        (i) => i.upload_id === upload.id && i.upload_row_no === rowNo,
      );
      if (invited !== undefined) {
        out.push({ rowNo, invitationId: invited.id });
        continue;
      }
      const stored = d.tables.invite_upload_errors?.find(
        (e) => e.upload_id === upload.id && e.row_no === rowNo && e.held !== true,
      );
      if (stored !== undefined) {
        out.push({ rowNo, reason: stored.reason });
        continue;
      }
      d.tables.invite_upload_errors = (d.tables.invite_upload_errors ?? []).filter(
        (e) => !(e.upload_id === upload.id && e.row_no === rowNo && e.held === true),
      );
      let reason = r.reason as string | undefined;
      if (reason === undefined) {
        const live = (d.tables.invitations ?? []).filter(
          (i) => i.drive_id === upload.drive_id && i.status !== 'revoked',
        );
        if (live.some((i) => i.email_bidx === r.emailBidx)) reason = 'already_invited';
        else if (
          r.phoneBidx !== undefined &&
          live.some((i) => i.phone_bidx === r.phoneBidx && i.email_bidx !== r.emailBidx) &&
          r.confirmPhoneDuplicate !== true
        ) {
          reason = 'phone_shared';
        }
      }
      if (reason !== undefined) {
        d.tables.invite_upload_errors?.push({
          org_id: ORG,
          upload_id: upload.id,
          row_no: rowNo,
          reason,
          held: reason === 'phone_shared',
        });
        out.push({ rowNo, reason, held: reason === 'phone_shared' });
        continue;
      }
      invNo += 1;
      const candidateId = newId();
      d.tables.candidates?.push({
        id: candidateId,
        org_id: ORG,
        full_name_ct: r.fullNameCt,
        key_version: r.keyVersion,
      });
      d.tables.candidate_contacts?.push({
        org_id: ORG,
        candidate_id: candidateId,
        email_ct: r.emailCt,
        phone_ct: r.phoneCt ?? null,
        email_hint: r.emailHint,
        phone_hint: r.phoneHint ?? null,
      });
      const id = newId();
      d.tables.invitations?.push({
        id,
        org_id: ORG,
        drive_id: upload.drive_id,
        upload_id: upload.id,
        upload_row_no: rowNo,
        candidate_ref_id: candidateId,
        candidate_label: `Candidate ${invNo}`,
        status: 'created',
        created_at: new Date(NOW + 1000).toISOString(),
        email_bidx: r.emailBidx,
        phone_bidx: r.phoneBidx ?? null,
        slot_id: null,
        shared_contact_confirmed: r.confirmPhoneDuplicate === true,
        link_token_hash: r.linkTokenHash,
        invite_resend_no: 0,
      });
      out.push({ rowNo, invitationId: id });
    }
    return out;
  };
  db.functions.reschedule_invitation = (args, d) => {
    const inv = d.tables.invitations?.find((i) => i.id === args.p_invitation);
    const slot = d.tables.slots?.find((s) => s.id === args.p_to_slot);
    if (inv === undefined || !['created', 'sent'].includes(String(inv.status))) {
      throw new RestError(403, '42501', 'invitation_state');
    }
    if (slot === undefined || Number(slot.booked) >= Number(slot.capacity)) {
      throw new RestError(403, '42501', 'slot_full');
    }
    slot.booked = Number(slot.booked) + 1;
    inv.slot_id = slot.id;
    return inv.id;
  };

  const caller: OrgCaller = {
    userId: USER,
    aal: opts.aal ?? (persona === 'admin' || persona === 'reviewer' ? 'aal2' : 'aal1'),
    amr: opts.aal === 'aal2' ? ['password', 'totp'] : ['otp'],
    jwt: 'h.p.s',
  };
  const org: OrgDeps = { context: () => Promise.resolve({ caller, rest: db.rest }) };

  const viewers: Viewer[] = [];
  /** created_at as DRIVE_INVITATIONS_SQL prints it (to_char … 'US"Z"'): UTC, six fractional digits, `Z`. */
  const usZ = (v: unknown): string => {
    const m = /^(.*T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/.exec(String(v));
    return m === null ? String(v) : `${m[1] ?? ''}.${(m[2] ?? '').padEnd(6, '0')}Z`;
  };
  const closes = { n: 0 };
  /** private.drive_invitations over the fake tables: staff of the org only (R5-7), keyset on (created_at, id). */
  const invitationsFake: DriveBackend['invitations'] = async (
    orgId,
    viewer,
    driveId,
    after,
    limit,
  ) => {
    viewers.push(viewer);
    if (orgId !== ORG || persona === 'reviewer' || persona === 'none') return [];
    const slots = db.tables.slots ?? [];
    return (db.tables.invitations ?? [])
      .filter((i) => i.org_id === orgId && i.drive_id === driveId)
      .filter(
        (i) =>
          after === null ||
          usZ(i.created_at) > usZ(after.createdAt) ||
          (usZ(i.created_at) === usZ(after.createdAt) && String(i.id) > after.id),
      )
      .sort((a, b) =>
        usZ(a.created_at) === usZ(b.created_at)
          ? String(a.id) < String(b.id)
            ? -1
            : 1
          : usZ(a.created_at) < usZ(b.created_at)
            ? -1
            : 1,
      )
      .slice(0, limit)
      .map((i): DriveInvitationDbRow => {
        const cand = db.tables.candidates?.find((c) => c.id === i.candidate_ref_id);
        const contact = db.tables.candidate_contacts?.find(
          (c) => c.candidate_id === i.candidate_ref_id,
        );
        const slot = slots.find((s) => s.id === i.slot_id);
        return {
          invitationId: String(i.id),
          label: String(i.candidate_label),
          status: String(i.status),
          createdAt: usZ(i.created_at),
          slotStartsAt: slot === undefined ? null : String(slot.starts_at),
          fullNameCt: cand === undefined ? null : String(cand.full_name_ct),
          nameKeyVersion: cand === undefined ? null : Number(cand.key_version),
          emailHint: contact === undefined ? null : String(contact.email_hint),
          phoneHint:
            contact?.phone_hint === null || contact === undefined
              ? null
              : String(contact.phone_hint),
          inviteStatus: (i.invite_status as string | undefined) ?? 'planned',
          reminderStatus: (i.reminder_status as string | undefined) ?? null,
          rescheduleStatus: (i.reschedule_status as string | undefined) ?? null,
          deliveryUncertain: i.delivery_uncertain === true,
        };
      });
  };
  const backend: DriveBackend | null =
    opts.backend === null
      ? null
      : {
          contactKeys: async () => keys,
          invitations: invitationsFake,
          revealNames: async (orgId, names) => {
            try {
              return await Promise.all(
                names.map((n) =>
                  decryptField(keys.contactsKey, { orgId, field: 'full_name' }, n.fullNameCt),
                ),
              );
            } catch {
              throw new CryptoUnavailable();
            }
          },
          close: async () => {
            closes.n += 1;
          },
          ...opts.backend,
        };
  const backendOf = () => backend;

  // Behind the api's shared error handler with a captured log sink and error reporter, so a test can assert that no
  // synthetic name, address, phone or code reaches a log line or a report (AT-M2-19, B2-SR-4).
  const lines: string[] = [];
  const reports: SerializedError[] = [];
  const app = createHttpApp<{ Bindings: Env }>('api', {
    reporter: { capture: (err) => void reports.push(err) },
    sink: (line) => void lines.push(line),
  });
  app.route('/', createDrivesRoutes({ org }));
  app.route('/', createSlotsRoutes({ org }));
  app.route('/', createUploadsRoutes({ org, backend: backendOf }));
  app.route('/', createDriveInvitationsRoutes({ org, backend: backendOf }));

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(
      `http://api.test${path}`,
      {
        method,
        headers: { authorization: 'Bearer h.p.s', 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      { VERSION: 'dev' } as unknown as Env,
    );
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text === '' ? null : (JSON.parse(text) as unknown);
    } catch {
      json = null;
    }
    return { status: res.status, text, json };
  };

  /** A scheduled drive (status given) with `slots` open slots starting 1 h apart from T0 + 1 day. */
  const seedDrive = (status = 'scheduled', slotCount = 2, mode = 'scheduled'): string[] => {
    db.tables.drives?.push({
      id: DRIVE,
      org_id: ORG,
      workspace_id: WS,
      test_id: TEST,
      default_test_version_id: TV,
      name: 'Synthetic drive',
      mode,
      status,
      opens_at: '2026-10-17T00:00:00.000Z',
      deadline_at: '2026-12-31T00:00:00.000Z',
      reminder_offsets: ['24:00:00', '01:00:00'],
      self_reschedule_allowed: true,
      lab_mode: false,
      expected_candidates: null,
      created_at: '2026-10-16T00:00:00.000Z',
    });
    return Array.from({ length: slotCount }, (_, i) => {
      const id = newId();
      db.tables.slots?.push({
        id,
        org_id: ORG,
        drive_id: DRIVE,
        starts_at: new Date(NOW + 86_400_000 + i * 3_600_000).toISOString(),
        capacity: 10,
        booked: 0,
        start_window_minutes: 15,
        lobby_opens_minutes: 30,
        status: 'open',
      });
      return id;
    });
  };

  const openUpload = async (): Promise<string> => {
    const res = await call('POST', `/v1/orgs/${ORG}/drives/${DRIVE}/uploads`, {
      fileSha256: 'a'.repeat(64),
      rowsInFile: 3,
    });
    if (res.status !== 201) throw new Error(`upload ${res.status}`);
    return (res.json as { uploadId: string }).uploadId;
  };

  return { db, keys, caller, call, seedDrive, openUpload, viewers, closes, newId, lines, reports };
};

export type DriveHarness = Awaited<ReturnType<typeof driveHarness>>;

/** A synthetic upload row (an invented name and an `@example.test` address). */
export const inviteRow = (rowNo: number, patch: Record<string, unknown> = {}) => ({
  rowNo,
  fullName: `Asha Verma ${String.fromCharCode(64 + ((rowNo % 26) + 1))}`,
  email: `cand${rowNo}@example.test`,
  adult18: 'yes',
  ...patch,
});

/**
 * Synthetic PII built at run time (AT-M2-19, B2-SR-4): an invented name, an `@example.test` address, a phone shaped like
 * an Indian mobile and a 6-digit code. None may appear in a log line, an error report or a thrown message.
 */
export const plantedPii = (seed = 1) => {
  const letters = (n: number, k: number) =>
    Array.from({ length: n }, (_, i) =>
      String.fromCharCode(97 + ((seed * 11 + k * 7 + i * 5) % 26)),
    ).join('');
  const digits = (n: number, k: number) =>
    Array.from({ length: n }, (_, i) => String((seed * 3 + k * 5 + i * 7) % 10)).join('');
  const name = `Meera ${letters(1, 1).toUpperCase()}${letters(7, 2)}`;
  const email = `${letters(9, 3)}@example.test`;
  const phone = `98${digits(8, 4)}`;
  const code = digits(6, 5);
  return { name, email, phone, code, all: [name, email, phone, code] as const };
};

/** Fails when any planted value appears in any of the texts (log lines, reports, answers, thrown messages). */
export const expectNoPii = (planted: readonly string[], texts: readonly unknown[]) => {
  const all = texts.map((t) => (typeof t === 'string' ? t : JSON.stringify(t))).join(' | ');
  for (const value of planted) {
    if (all.includes(value))
      throw new Error(`planted value leaked (${String(planted.indexOf(value))})`);
  }
};

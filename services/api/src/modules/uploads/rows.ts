// One upload batch, row by row (specs/m2-scheduling-invites.md §6.2, M2-3, M2-4, M2-5, M2-6, R2-5, R2-12, R5-20, E1,
// E5, E20, E21, E22, E23; Q30; rule 9). The browser has parsed the CSV; the api re-validates every row and decides:
// zod shape → normalise (M2-4) → duplicates inside the batch by normalised email → `adult18 = no` is `minor` (nothing
// encrypted, nothing about the person stored) → encrypt name / email / phone with the org key, blind indexes, hints and
// a link-token hash of a random token that is discarded (R2-4: the link becomes usable when the invite is sent).
// A reason is a constant from §3.2, never the cell value (Q30). The database decides `already_invited`,
// `phone_shared` (held for a recruiter's confirmation, M2-5), `slot_full` and `bad_slot`.
//
// Order of the checks per row: `minor` first (rule 9: a minor's row is refused before anything else is looked at),
// then the adult value, unknown columns, name, contact, slot time and language. A date-of-birth or age column anywhere
// refuses the whole batch (M2-6, I-M2-9; lead answer B5 a): 400 before any row is read further.
import {
  normaliseEmail,
  normalisePhone,
  protectContact,
  type ContactKeys,
} from '@trace/pii-crypto';
import {
  IngestInviteDbRow,
  pgTimeInRange,
  type RowRefusalReason,
} from '@trace/shared/contracts/m2';
import { z } from 'zod';
import { randomBase64Url, sha256Hex } from '../candidate/encoding.js';

/** InviteRow's keys (contracts-m2.ts); any other key is an unknown column. */
const ROW_KEYS = new Set([
  'rowNo',
  'fullName',
  'email',
  'phone',
  'adult18',
  'slotStartsAt',
  'language',
]);
/** M2-6, I-M2-9: a date-of-birth or age column is refused for the whole file, never read. */
export const AGE_COLUMN = /dob|birth|(^|_)age(_|$)|age_?years|years_?old|^age/i;
/** §5: Unicode letters, marks, spaces and . ' - with a leading letter (so never a formula character, E23). */
const FULL_NAME = /^\p{L}[\p{L}\p{M} .'-]*$/u;
/** A slot time Postgres stores (M2-REV-12): any other is the row's `bad_slot`, never a whole-batch 400. */
const Iso = z.iso.datetime({ offset: true }).refine(pgTimeInRange);

/** A row the api accepted, before encryption (plaintext lives only in this request). */
export interface AcceptedRow {
  rowNo: number;
  fullName: string;
  email: string;
  phone: string | null;
  adult: true | null;
  slotStartsAt: string | null;
  language: 'en' | 'hi';
}

export type RowCheck =
  | { rowNo: number; reason: RowRefusalReason; local?: boolean }
  | { rowNo: number; row: AcceptedRow };

export class BadBatch extends Error {
  constructor() {
    super('bad_batch');
    this.name = 'BadBatch';
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const rowNoOf = (raw: unknown): number => {
  if (!isRecord(raw)) throw new BadBatch();
  const n = raw.rowNo;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 5000) throw new BadBatch();
  return n;
};

const blank = (v: unknown) =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/** One row's decision, without its in-batch duplicate check. */
const checkOne = (raw: Record<string, unknown>, rowNo: number): RowCheck => {
  const adult = raw.adult18;
  if (adult === 'no') return { rowNo, reason: 'minor' };
  if (adult !== undefined && adult !== null && adult !== 'yes') {
    return { rowNo, reason: 'bad_adult_value' };
  }
  if (Object.keys(raw).some((k) => !ROW_KEYS.has(k))) return { rowNo, reason: 'unknown_column' };

  const name = raw.fullName;
  if (typeof name !== 'string' || name.trim() === '') return { rowNo, reason: 'missing_name' };
  if (name.length > 200) return { rowNo, reason: 'name_too_long' };
  const fullName = name.normalize('NFC');
  if (!FULL_NAME.test(fullName)) return { rowNo, reason: 'missing_name' };

  const emailRaw = raw.email;
  const phoneRaw = raw.phone;
  if (blank(emailRaw))
    return { rowNo, reason: blank(phoneRaw) ? 'missing_contact' : 'missing_email' };
  if (typeof emailRaw !== 'string') return { rowNo, reason: 'invalid_email' };
  let email: string;
  try {
    email = normaliseEmail(emailRaw);
  } catch {
    return { rowNo, reason: 'invalid_email' };
  }
  let phone: string | null = null;
  if (!blank(phoneRaw)) {
    if (typeof phoneRaw !== 'string' || phoneRaw.length > 32)
      return { rowNo, reason: 'invalid_phone' };
    try {
      phone = normalisePhone(phoneRaw);
    } catch {
      return { rowNo, reason: 'invalid_phone' };
    }
  }
  const slot = raw.slotStartsAt;
  if (slot !== undefined && slot !== null && !Iso.safeParse(slot).success) {
    // `bad_slot` is a database reason (IngestInviteDbRow): an unreadable time is answered, not stored.
    return { rowNo, reason: 'bad_slot', local: true };
  }
  const language = raw.language;
  if (language !== undefined && language !== 'en' && language !== 'hi') {
    return { rowNo, reason: 'unknown_column' };
  }
  return {
    rowNo,
    row: {
      rowNo,
      fullName,
      email,
      phone,
      adult: adult === 'yes' ? true : null,
      slotStartsAt: typeof slot === 'string' ? slot : null,
      language: language === 'hi' ? 'hi' : 'en',
    },
  };
};

/**
 * Every row's decision, in request order. Throws BadBatch (400) for a row without a valid row number, a repeated row
 * number, or a date-of-birth / age column anywhere.
 */
export const checkRows = (rows: readonly unknown[]): RowCheck[] => {
  const seenRows = new Set<number>();
  for (const raw of rows) {
    const n = rowNoOf(raw);
    if (seenRows.has(n)) throw new BadBatch();
    seenRows.add(n);
    if (Object.keys(raw as Record<string, unknown>).some((k) => AGE_COLUMN.test(k))) {
      throw new BadBatch();
    }
  }
  const emails = new Set<string>();
  return rows.map((raw) => {
    const out = checkOne(raw as Record<string, unknown>, rowNoOf(raw));
    if (!('row' in out)) return out;
    if (emails.has(out.row.email)) return { rowNo: out.rowNo, reason: 'duplicate_email_in_file' };
    emails.add(out.row.email);
    return out;
  });
};

/** A fresh link-token hash (R2-4): the token itself is discarded here; the send rotates it. */
const discardedLinkHash = async (): Promise<string> => sha256Hex(randomBase64Url(32));

/**
 * The rows public.ingest_invite_batch takes (IngestInviteDbRow): refusals as reasons, accepted rows encrypted with the
 * org keys. Rows answered locally (`local`) are left out. Every row is checked against the shared contract.
 */
export const toDbRows = async (
  orgId: string,
  checks: readonly RowCheck[],
  keys: ContactKeys | null,
  confirmPhoneDuplicate: boolean,
): Promise<IngestInviteDbRow[]> => {
  const out: IngestInviteDbRow[] = [];
  for (const c of checks) {
    if (!('row' in c)) {
      if (c.local === true) continue;
      out.push(IngestInviteDbRow.parse({ rowNo: c.rowNo, reason: c.reason }));
      continue;
    }
    if (keys === null) throw new Error('keys_required');
    const p = await protectContact(keys, {
      orgId,
      fullName: c.row.fullName,
      email: c.row.email,
      phone: c.row.phone,
    });
    out.push(
      IngestInviteDbRow.parse({
        rowNo: c.rowNo,
        fullNameCt: p.fullNameCt,
        fingerprint: p.contactFingerprint,
        keyVersion: p.keyVersion,
        emailCt: p.emailCt,
        emailBidx: p.emailBidx,
        emailHint: p.emailHint,
        ...(p.phoneCt === null || p.phoneBidx === null || p.phoneHint === null
          ? {}
          : { phoneCt: p.phoneCt, phoneBidx: p.phoneBidx, phoneHint: p.phoneHint }),
        adult: c.row.adult,
        slotStartsAt: c.row.slotStartsAt,
        language: c.row.language,
        linkTokenHash: await discardedLinkHash(),
        confirmPhoneDuplicate,
      }),
    );
  }
  return out;
};

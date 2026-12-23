// Test doubles for the candidate path: an in-memory CandidateStore that applies the invitations and consents guard
// rules the database enforces (migration 2: forward-only status, set-once columns, age forces blocked_age, consent
// needs otp_verified and both adult answers, started needs a consent and the session id, expiry only without a
// session id, or for a drive row after its grant passed while no sessions row exists), and run-time ES256 keys. Synthetic data only.
//
// M2: drives and slots, private.invitation_window (scheduled [starts_at, +window], lobby `lobby_opens_minutes` early;
// open window [opens_at, drive end]), invitation_recipient_ct, org_keys, portal_slots and self_reschedule (its guard
// texts, the booking rules and an injectable 40P01), on a settable clock `fake.clock.now` (the database's now()).
//
// M3b: org policies, the notice in two languages, accommodations, extra-time requests, withdrawal requests and what
// cand_status reads, with the guard rules of 20261222120000_m3b_candidate.sql a gateway step depends on. The real rules are
// pgTAP's (rls_m3b_*).
import type { ExtraTimePct, ExtraTimeState } from '@trace/shared/contracts/m3b';
import { decryptField } from '@trace/pii-crypto';
import { createKeyManager } from '@trace/vendors';
import type { CandidateDeps } from './service.js';
import { GuardRefusal } from './store.js';
import {
  importSigningKey,
  parsePublicJwks,
  signCandidateToken,
  type SigningKey,
  type VerifyKeys,
} from './token.js';
import type {
  CandidateStore,
  ConsentRow,
  InvitationRow,
  InvitationStatus,
  InvitationWindow,
  NoticeRow,
  OrgStore,
  PortalSlotRow,
  RecipientCiphertext,
  ResolvedInvitation,
  StoredOrgKey,
  TestVersionRow,
} from './store.js';

export const ORG = '11111111-1111-4111-8111-111111111111';
export const ORG_B = '22222222-2222-4222-8222-222222222222';
export const TV = '33333333-3333-4333-8333-333333333333';
export const RULESET = '44444444-4444-4444-8444-444444444444';
export const NOTICE = '55555555-5555-4555-8555-555555555555';
export const NOTICE_TEXT =
  'Synthetic D1 candidate notice, version 1. Nothing is decided automatically.';
export const DRIVE = '99999999-9999-4999-8999-000000000001';

export interface FakeInvitation extends InvitationRow {
  linkHash: string;
  /** M2: the booked slot (scheduled drives). */
  slotId?: string | null;
  /** M2: private.self_reschedule's counter. */
  selfReschedulesUsed?: number;
}

export interface FakeDrive {
  id: string;
  orgId: string;
  mode: 'open_window' | 'scheduled';
  status: InvitationWindow['driveStatus'];
  opensAt: string;
  deadlineAt: string;
  selfRescheduleAllowed: boolean;
}

export interface FakeSlot {
  id: string;
  orgId: string;
  driveId: string;
  startsAt: string;
  startWindowMinutes: number;
  lobbyOpensMinutes: number;
  capacity: number;
  booked: number;
  status: 'open' | 'closed' | 'cancelled';
}

export interface FakeConsent extends ConsentRow {
  invitationId: string;
  orgId: string;
  /** What it was given to (absent in a bare fixture). */
  noticeVersionId?: string;
  renderedSha256?: string;
  language?: string;
}
export interface FakePolicy {
  version: number;
  fiduciaryName: string;
  grievanceContact: string | null;
  supportEmail: string | null;
  supportWhatsapp: string | null;
  autoMaxPct: number;
}
export interface FakeExtraTime extends ExtraTimeState {
  choice: 'auto' | 'ask' | 'start_now';
  policyMaxPct: number;
  rescheduleUsed: boolean;
}
export interface FakeWithdrawal {
  stage: 'lobby' | 'after_end';
  status: 'recorded' | 'processing' | 'done';
  requestedAt: string;
  /** The `withdrawn` consent row that follows the request (W0-24). */
  consent: boolean;
}
/** The candidate's sessions row and its stored media, as cand_status shows them. */
export interface FakeSessionRow {
  state: string;
  submittedAt: string | null;
  receiptRef: string | null;
  reportDueAt: string | null;
  startPhoto: boolean;
  voiceAnswers: { number: number; attempt: number; durationMs: number; complete: boolean }[];
}

type FakeParam = string | boolean | number;
type Rows<R> = R[] & { readonly count: number };
const NO_ROW: object[] = [];

const MIN = 60_000;
/** requested_at + 47 h 55 min (B-11). */
const DECISION_MS = (47 * 60 + 55) * MIN;
const iso = (ms: number) => new Date(ms).toISOString();

export const fakeStore = () => {
  const invitations = new Map<string, FakeInvitation>();
  const consents = new Map<string, FakeConsent>();
  const testVersions = new Map<string, TestVersionRow & { orgId: string }>();
  /** `version` absent: 1. `hi`: the Hindi row of the same version. */
  const notices = new Map<
    string,
    NoticeRow & { orgId: string; version?: number; hi?: NoticeRow | undefined }
  >();
  const policies = new Map<string, FakePolicy>();
  /** The frozen settings of a ruleset (absent: a D1 test, both null). */
  const rulesets = new Map<
    string,
    { settings: Record<string, string>; catalogVersion: string; signalSettings: object }
  >();
  /** Test versions with a voice section. */
  const voiceVersions = new Set<string>();
  const accommodations = new Map<
    string,
    { declarationId: string; payloadCt: string; keyVersion: number }
  >();
  const extraTime = new Map<string, FakeExtraTime>();
  const withdrawals = new Map<string, FakeWithdrawal>();
  const sessions = new Map<string, FakeSessionRow>();
  /** tests.name per test version id (the invite page title, read as trace_api; fix round 1 #8). */
  const titles = new Map<string, { orgId: string; name: string }>();
  const drives = new Map<string, FakeDrive>();
  const slots = new Map<string, FakeSlot>();
  const recipients = new Map<string, RecipientCiphertext>();
  const orgKeys = new Map<string, StoredOrgKey & { orgId: string }>();
  /** The database clock (now()) for the M2 functions, epoch ms. */
  const clock = { now: Date.parse('2026-10-17T08:00:00.000Z') };
  /** Errors the next self_reschedule calls throw first (e.g. a 40P01), consumed in order. */
  const rescheduleFaults: unknown[] = [];
  /** Invitations whose sessions row exists (the mirror wrote it); trace_api cannot read it, the guard can (R4-4). */
  const sessionRows = new Set<string>();
  /** The org bound for each transaction, in order (null = the token-hash lookup). */
  const orgsSeen: (string | null)[] = [];
  const writes: string[] = [];

  const guardError = () => new Error('TRACE_GUARD: refused');

  const driveEnd = (d: FakeDrive): number => {
    const ends = [...slots.values()]
      .filter((s) => s.driveId === d.id && s.status !== 'cancelled')
      .map((s) => Date.parse(s.startsAt) + s.startWindowMinutes * MIN);
    return Math.max(Date.parse(d.deadlineAt), ...ends);
  };

  const windowOf = (inv: FakeInvitation): InvitationWindow | null => {
    if (inv.driveId === null) return null;
    const d = drives.get(inv.driveId);
    if (d === undefined) return null;
    const end = driveEnd(d);
    const base = {
      mode: d.mode,
      driveEnd: iso(end),
      driveStatus: d.status,
      deadlineAt: d.deadlineAt,
      selfRescheduleAllowed: d.selfRescheduleAllowed,
      selfReschedulesUsed: inv.selfReschedulesUsed ?? 0,
    };
    if (d.mode === 'open_window') {
      return { ...base, nb: d.opensAt, na: iso(end), lobbyOpensAt: d.opensAt };
    }
    const s = inv.slotId === undefined || inv.slotId === null ? undefined : slots.get(inv.slotId);
    if (s === undefined) return null;
    const starts = Date.parse(s.startsAt);
    return {
      ...base,
      nb: s.startsAt,
      na: iso(starts + s.startWindowMinutes * MIN),
      lobbyOpensAt: iso(starts - s.lobbyOpensMinutes * MIN),
    };
  };

  const orgStore = (orgId: string): OrgStore => {
    const own = (id: string) => {
      const inv = invitations.get(id);
      return inv !== undefined && inv.orgId === orgId ? inv : undefined;
    };
    return {
      async lockedInvitation(id) {
        writes.push('lock_invitation');
        return this.invitation(id);
      },
      async invitation(id) {
        const inv = own(id);
        if (inv === undefined) return null;
        const row: InvitationRow = {
          id: inv.id,
          orgId: inv.orgId,
          status: inv.status,
          candidateId: inv.candidateId,
          sessionId: inv.sessionId,
          startedAt: inv.startedAt,
          testVersionId: inv.testVersionId,
          candidateLabel: inv.candidateLabel,
          contactEmail: inv.contactEmail,
          adultConfirmedByInviter: inv.adultConfirmedByInviter,
          adultSelfDeclared: inv.adultSelfDeclared,
          expiresAt: inv.expiresAt,
          driveId: inv.driveId,
          sessionGrantExp: inv.sessionGrantExp,
        };
        return row;
      },
      async testVersion(id) {
        const tv = testVersions.get(id);
        if (tv === undefined || tv.orgId !== orgId) return null;
        return {
          id: tv.id,
          status: tv.status,
          totalTimeSeconds: tv.totalTimeSeconds,
          rulesetVersionId: tv.rulesetVersionId,
          noticeVersionId: tv.noticeVersionId,
          contentSha256: tv.contentSha256,
        };
      },
      async testTitle(testVersionId) {
        const t = titles.get(testVersionId);
        return t === undefined || t.orgId !== orgId ? null : t.name;
      },
      async notice(id) {
        const n = notices.get(id);
        return n === undefined || n.orgId !== orgId
          ? null
          : { id: n.id, bodyTemplate: n.bodyTemplate };
      },
      async consent(invitationId) {
        const c = [...consents.values()].find(
          (x) => x.invitationId === invitationId && x.orgId === orgId,
        );
        return c === undefined ? null : { id: c.id };
      },
      async withdrawn(invitationId) {
        return own(invitationId) !== undefined && withdrawals.get(invitationId)?.consent === true;
      },
      async moveStatus(id, from, to) {
        writes.push(`status:${to}`);
        const inv = own(id);
        if (inv === undefined || !from.includes(inv.status)) return false;
        inv.status = to;
        return true;
      },
      async markStarted(id, sessionId, startedAt) {
        writes.push('started');
        const inv = own(id);
        if (inv === undefined || inv.sessionId !== sessionId || inv.status !== 'otp_verified')
          return null;
        if (![...consents.values()].some((c) => c.invitationId === id)) throw guardError();
        if (inv.adultSelfDeclared !== true) throw guardError();
        inv.status = 'started';
        inv.startedAt = new Date(startedAt).toISOString();
        return inv.startedAt;
      },
      async markExpired(id) {
        writes.push('expired');
        const inv = own(id);
        if (inv === undefined) return false;
        // SQL.markExpired's filter (R3-3, R4-4, R5-48): no session id, or a drive row whose grant passed (now()).
        const grantPassed =
          inv.driveId !== null &&
          inv.sessionGrantExp !== null &&
          Date.parse(inv.sessionGrantExp) < clock.now;
        if (inv.sessionId !== null && !grantPassed) return false;
        if (!['created', 'sent', 'otp_verified'].includes(inv.status)) return false;
        // The guard refuses a drive row whose sessions row exists (42501); the store maps it to "not expired".
        if (inv.sessionId !== null && sessionRows.has(id)) return false;
        inv.status = 'expired';
        // The booking trigger (R2-16) releases the seat of a row that leaves the live statuses.
        const seat =
          inv.slotId === undefined || inv.slotId === null ? undefined : slots.get(inv.slotId);
        if (seat !== undefined) seat.booked -= 1;
        return true;
      },
      async moveGrantExp(id, exp) {
        writes.push('move_grant_exp');
        const inv = own(id);
        if (inv === undefined || inv.driveId === null || inv.sessionId === null) return false;
        if (inv.status !== 'otp_verified' && inv.status !== 'started') return false;
        if (inv.sessionGrantExp !== null && Date.parse(inv.sessionGrantExp) >= Date.parse(exp))
          return false;
        // B-14: the cap of invitations_guard, now() + 18,300 s.
        if (Date.parse(exp) > clock.now + 18_300_000) throw guardError();
        inv.sessionGrantExp = exp;
        return true;
      },
      async window(id) {
        const inv = own(id);
        return inv === undefined ? null : windowOf(inv);
      },
      async recipient(id) {
        const inv = own(id);
        if (inv === undefined || inv.driveId === null) return null;
        return recipients.get(id) ?? null;
      },
      async orgKey(purpose, keyVersion) {
        const k = orgKeys.get(`${orgId}:${purpose}:${keyVersion}`);
        if (k === undefined) return null;
        return {
          purpose: k.purpose,
          keyVersion: k.keyVersion,
          kmsKeyRef: k.kmsKeyRef,
          wrappedDek: k.wrappedDek,
        };
      },
      async portalSlots(id): Promise<PortalSlotRow[]> {
        const inv = own(id);
        if (inv === undefined || inv.driveId === null) return [];
        return [...slots.values()]
          .filter(
            (s) =>
              s.orgId === orgId &&
              s.driveId === inv.driveId &&
              s.status === 'open' &&
              Date.parse(s.startsAt) > clock.now &&
              s.id !== inv.slotId,
          )
          .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
          .slice(0, 500)
          .map((s) => ({ slotId: s.id, startsAt: s.startsAt, available: s.booked < s.capacity }));
      },
      async selfReschedule(id, toSlotId) {
        writes.push('self_reschedule');
        const fault = rescheduleFaults.shift();
        if (fault !== undefined) throw fault;
        const inv = own(id);
        const from = inv?.slotId === undefined || inv.slotId === null ? undefined : inv.slotId;
        if (
          inv === undefined ||
          inv.driveId === null ||
          from === undefined ||
          !['created', 'sent', 'otp_verified'].includes(inv.status)
        ) {
          throw new GuardRefusal('invitation not found');
        }
        const d = drives.get(inv.driveId);
        if (d === undefined || !d.selfRescheduleAllowed) {
          throw new GuardRefusal('self-reschedule is off for this drive');
        }
        if ((inv.selfReschedulesUsed ?? 0) >= 1) throw new GuardRefusal('reschedule_used');
        const cur = slots.get(from);
        if (cur === undefined) throw new GuardRefusal('invitation not found');
        const starts = Date.parse(cur.startsAt);
        if (!(
          clock.now <= starts - 2 * 3600_000 || clock.now > starts + cur.startWindowMinutes * MIN
        )) {
          throw new GuardRefusal('too_late_to_reschedule');
        }
        const to = slots.get(toSlotId);
        if (
          to === undefined ||
          to.id === from ||
          to.driveId !== inv.driveId ||
          to.orgId !== orgId
        ) {
          throw new GuardRefusal('slot not in drive');
        }
        if (to.status !== 'open' || Date.parse(to.startsAt) <= clock.now) {
          throw new GuardRefusal('slot not open');
        }
        if (to.booked >= to.capacity) throw new GuardRefusal('slot full');
        cur.booked -= 1;
        to.booked += 1;
        inv.slotId = to.id;
        inv.selfReschedulesUsed = 1;
      },
      async latestOrgKey(purpose) {
        const own = [...orgKeys.values()].filter((k) => k.orgId === orgId && k.purpose === purpose);
        const k = own.sort((a, b) => b.keyVersion - a.keyVersion)[0];
        if (k === undefined) return null;
        return {
          purpose: k.purpose,
          keyVersion: k.keyVersion,
          kmsKeyRef: k.kmsKeyRef,
          wrappedDek: k.wrappedDek,
        };
      },
      async insertOrgKey(key) {
        const id = `${orgId}:${key.purpose}:${String(key.keyVersion)}`;
        if (!orgKeys.has(id)) orgKeys.set(id, { orgId, ...key });
      },
      async extraTime(invitationId) {
        const x = own(invitationId) === undefined ? undefined : extraTime.get(invitationId);
        return x === undefined
          ? null
          : {
              choice: x.choice,
              status: x.status,
              requestedPct: x.requestedPct,
              grantedPct: x.grantedPct,
              moved: x.rescheduleUsed,
            };
      },
      async support() {
        const p = policies.get(orgId);
        return p === undefined ? null : { email: p.supportEmail, whatsapp: p.supportWhatsapp };
      },
      // private.reschedule_for_extra_time: its own guard texts, the booking rules, the grant for the new slot (DB2-6).
      async extraTimeReschedule(id, toSlotId) {
        writes.push('extra_time_reschedule');
        const fault = rescheduleFaults.shift();
        if (fault !== undefined) throw fault;
        const inv = own(id);
        const x = extraTime.get(id);
        if (inv === undefined || x === undefined || x.choice !== 'ask' || x.status === 'pending') {
          throw new GuardRefusal('no decided extra-time request');
        }
        if (x.rescheduleUsed) throw new GuardRefusal('reschedule_used');
        const cur = slots.get(inv.slotId ?? '');
        if (cur === undefined || inv.status !== 'otp_verified' || inv.startedAt !== null) {
          throw new GuardRefusal('invitation not found');
        }
        const to = slots.get(toSlotId);
        if (to === undefined || to.id === cur.id || to.driveId !== inv.driveId) {
          throw new GuardRefusal('slot not in drive');
        }
        if (to.booked >= to.capacity) throw new GuardRefusal('slot full');
        x.rescheduleUsed = true;
        cur.booked -= 1;
        to.booked += 1;
        inv.slotId = to.id;
        const end = Date.parse(to.startsAt) + to.startWindowMinutes * MIN;
        if (inv.sessionId !== null) {
          inv.sessionGrantExp = iso(Math.min(clock.now + 5_460_000, end + 60_000));
        }
      },
    };
  };

  /** A snapshot of the rows a transaction can change; the returned function restores it in place. */
  const savepoint = () => {
    const savedInvitations = [...invitations].map(([k, v]) => [k, structuredClone(v)] as const);
    const savedConsents = [...consents].map(([k, v]) => [k, structuredClone(v)] as const);
    const savedSlots = [...slots].map(([k, v]) => [k, structuredClone(v)] as const);
    const savedDeclared = [...accommodations].map(([k, v]) => [k, structuredClone(v)] as const);
    const savedExtra = [...extraTime].map(([k, v]) => [k, structuredClone(v)] as const);
    const savedWithdrawals = [...withdrawals].map(([k, v]) => [k, structuredClone(v)] as const);
    // Restored in place, so a test's reference to a row sees the rolled-back values.
    const restore = <V extends object>(map: Map<string, V>, saved: (readonly [string, V])[]) => {
      const keep = new Map(saved);
      for (const k of [...map.keys()]) if (!keep.has(k)) map.delete(k);
      for (const [k, v] of keep) {
        const cur = map.get(k);
        if (cur === undefined) {
          map.set(k, v);
          continue;
        }
        for (const key of Object.keys(cur)) {
          if (!(key in v)) delete (cur as Record<string, unknown>)[key];
        }
        Object.assign(cur, v);
      }
    };
    return () => {
      restore(invitations, savedInvitations);
      restore(consents, savedConsents);
      restore(slots, savedSlots);
      restore(accommodations, savedDeclared);
      restore(extraTime, savedExtra);
      restore(withdrawals, savedWithdrawals);
    };
  };

  const store: CandidateStore = {
    async resolveByHash(hash): Promise<ResolvedInvitation | null> {
      orgsSeen.push(null);
      const inv = [...invitations.values()].find((i) => i.linkHash === hash);
      if (inv === undefined) return null;
      return {
        orgId: inv.orgId,
        id: inv.id,
        status: inv.status,
        candidateId: inv.candidateId,
        sessionId: inv.sessionId,
        testVersionId: inv.testVersionId,
        expiresAt: inv.expiresAt,
        driveId: inv.driveId,
      };
    },
    async withOrg(orgId, fn) {
      orgsSeen.push(orgId);
      // Transactional like postgres.js `sql.begin`: a throw rolls back every row change made inside (DB review r3
      // m-1). The `writes` log keeps the attempts.
      const rollback = savepoint();
      try {
        return await fn(orgStore(orgId));
      } catch (err) {
        rollback();
        throw err;
      }
    },
  };

  // ---- M3a: the candidate gateway's database as trace_candidate (migration M3a-b, §4.3, §4.4) ----------------------
  // The policies (own invitation by the claims GUC; writes only with `typ = lobby`), the column-bounded guard arms
  // (the age answer once, in otp_verified, minor -> blocked_age; a lobby token outliving its link or window is refused
  // in one message), the consents guard (own invitation, replay no-op before the expiry check, otp_verified, both adult
  // answers, the pinned notice and ruleset) and consent_mints_session (session id + the drive grant in the same
  // statement). The real rules are pgTAP's (rls_m3a_gateway); this double lets the gateway run on the same rows.
  const pgFail = (code: string, message: string) => Object.assign(new Error(message), { code });
  const OUTSIDE = 'TRACE_GUARD: the invitation is outside the claims';
  const CONSENT_OUTSIDE = 'TRACE_GUARD: consent is outside the claims';
  /** The guard's default grant of a row without a window (now() + 16,200 s, R5-41). */
  const D1_GRANT_MS = 16_200_000;
  let mintedSessions = 0;
  let mintedConsents = 0;

  /** private.consent_grant_exp: a drive row's min(now + 5,460 s, na + 60 s); null for a D1 row (A-18, R5-66 a). */
  const grantExpOf = (inv: FakeInvitation): number | null => {
    if (inv.driveId === null) return null;
    const w = windowOf(inv);
    if (w === null) throw pgFail('42501', 'TRACE_GUARD: the invitation has no start window');
    return Math.min(clock.now + 5_460_000, Date.parse(w.na) + 60_000);
  };

  /** DB-S-4: a lobby token may outlive its link or its drive grant; both end the candidate's writes. */
  const deadForCandidate = (inv: FakeInvitation): boolean => {
    if (clock.now >= Date.parse(inv.expiresAt)) return true;
    const grant = grantExpOf(inv);
    return grant !== null && grant <= clock.now;
  };

  /**
   * invitations_guard, trace_candidate arm (a): the age answer. A minor answer moves the row to blocked_age, and the
   * booking trigger (invitations_book, R2-16) releases a drive row's seat in the same statement. NOT modelled:
   * plan_messages cancelling the row's planned outbound messages (this double has no outbound messages); no test may
   * rely on that cancellation here (the database's own behaviour is pgTAP's to test).
   */
  const gatewayDeclare = (inv: FakeInvitation, adult: boolean): InvitationStatus => {
    writes.push('adult');
    if (deadForCandidate(inv)) throw pgFail('42501', OUTSIDE);
    if (inv.status !== 'otp_verified' || inv.adultConfirmedByInviter === false) {
      throw pgFail('42501', 'TRACE_GUARD: the invitation is not ready for this answer');
    }
    inv.adultSelfDeclared = adult;
    if (!adult) {
      inv.status = 'blocked_age';
      const seat =
        inv.slotId === undefined || inv.slotId === null ? undefined : slots.get(inv.slotId);
      if (seat !== undefined) seat.booked -= 1;
    }
    return inv.status;
  };

  /** consents_guard (trace_candidate, after the claims checks) and consent_mints_session; false for a replay. */
  const gatewayConsent = (
    inv: FakeInvitation,
    row: {
      id: string;
      testVersionId: string;
      rulesetVersionId: string;
      noticeVersionId: string;
      renderedSha256: string;
      language: string;
    },
  ): boolean => {
    writes.push('consent');
    if ([...consents.values()].some((c) => c.invitationId === inv.id)) return false;
    if (deadForCandidate(inv)) throw pgFail('42501', CONSENT_OUTSIDE);
    if (inv.status !== 'otp_verified') {
      throw pgFail('42501', 'TRACE_GUARD: consent needs an otp_verified invitation');
    }
    if (inv.adultConfirmedByInviter === false || inv.adultSelfDeclared !== true) {
      throw pgFail('42501', 'TRACE_GUARD: consent needs both adult answers');
    }
    const tv = testVersions.get(inv.testVersionId);
    // Either language of the pinned version, and the consent in that language (DB-3).
    const pinned = tv?.noticeVersionId == null ? undefined : notices.get(tv.noticeVersionId);
    const shownIn =
      row.noticeVersionId === pinned?.id
        ? 'en'
        : row.noticeVersionId === pinned?.hi?.id
          ? 'hi'
          : null;
    if (tv === undefined || shownIn === null) {
      throw pgFail('42501', 'TRACE_GUARD: consent uses the pinned notice of the test version');
    }
    if (row.language !== shownIn) {
      throw pgFail('23514', 'TRACE_GUARD: the consent is in the language of its notice');
    }
    if (row.rulesetVersionId !== tv.rulesetVersionId || row.testVersionId !== tv.id) {
      throw pgFail('23503', 'insert or update on table "consents" violates foreign key constraint');
    }
    consents.set(row.id, {
      id: row.id,
      invitationId: inv.id,
      orgId: inv.orgId,
      noticeVersionId: row.noticeVersionId,
      renderedSha256: row.renderedSha256,
      language: row.language,
    });
    if (inv.sessionId === null) {
      const grant = grantExpOf(inv);
      mintedSessions += 1;
      inv.sessionId = `cccccccc-cccc-4ccc-8ccc-${String(mintedSessions).padStart(12, '0')}`;
      inv.sessionGrantExp = iso(grant ?? clock.now + D1_GRANT_MS);
      writes.push('session_id');
      if (grant !== null) writes.push('session_grant_exp');
    }
    return true;
  };

  /**
   * The lobby steps as the gateway commits them (age `adult`, then the consent and the minted session id), for tests of
   * the trace_api steps that follow; the gateway itself is tested in modules/candidate-gateway.
   */
  const lobbyAsGateway = (
    invitationId: string,
    adult = true,
    renderedSha256 = 'd'.repeat(64),
  ): void => {
    const inv = invitations.get(invitationId);
    if (inv === undefined) throw new Error('fake: no such invitation');
    const rollback = savepoint();
    try {
      if (inv.adultSelfDeclared === null) gatewayDeclare(inv, adult);
      if (!adult) return;
      const tv = testVersions.get(inv.testVersionId);
      if (tv?.rulesetVersionId == null || tv.noticeVersionId === null) {
        throw new Error('fake: no pinned notice');
      }
      mintedConsents += 1;
      gatewayConsent(inv, {
        id: `dddddddd-dddd-4ddd-8ddd-${String(mintedConsents).padStart(12, '0')}`,
        testVersionId: tv.id,
        rulesetVersionId: tv.rulesetVersionId,
        noticeVersionId: tv.noticeVersionId,
        renderedSha256,
        language: 'en',
      });
    } catch (err) {
      rollback();
      throw err;
    }
  };

  const consentOf = (id: string) => [...consents.values()].find((c) => c.invitationId === id);
  const consented = (id: string) => consentOf(id) !== undefined;

  /** private.cand_lobby_open: consent given, link and window open, the test not started. */
  const lobbyOpenForCandidate = (inv: FakeInvitation): void => {
    if (deadForCandidate(inv)) throw pgFail('42501', OUTSIDE);
    if (
      inv.status !== 'otp_verified' ||
      inv.startedAt !== null ||
      !consented(inv.id) ||
      sessions.has(inv.id)
    ) {
      throw pgFail('42501', 'TRACE_GUARD: the invitation is not ready for this answer');
    }
  };

  /** extra_time_requests_guard, INSERT: the policy's amount decides the status; a wrong `choice` meets a CHECK. */
  const requestExtraTime = (
    inv: FakeInvitation,
    pct: ExtraTimePct,
    choice: FakeExtraTime['choice'],
  ): void => {
    lobbyOpenForCandidate(inv);
    const max = policies.get(inv.orgId)?.autoMaxPct ?? 25;
    if ((choice === 'auto') !== pct <= max) throw pgFail('23514', 'extra_time_choice');
    if (extraTime.has(inv.id)) throw pgFail('23505', 'duplicate key value');
    const ask = choice === 'ask';
    extraTime.set(inv.id, {
      choice,
      requestedPct: pct,
      policyMaxPct: max,
      status: ask ? 'pending' : 'auto_approved',
      grantedPct: ask ? null : choice === 'auto' ? pct : max,
      decisionDueAt: ask ? iso(clock.now + DECISION_MS) : null,
      rescheduleUsed: false,
    });
  };

  /** withdrawal_requests_guard and its effect, as trace_candidate: false for a repeated request. */
  const requestWithdrawal = (inv: FakeInvitation, typ: string | null): boolean => {
    if (withdrawals.has(inv.id)) return false;
    if (!consented(inv.id)) {
      throw pgFail('23514', 'TRACE_GUARD: a withdrawal needs a granted consent');
    }
    const never = inv.startedAt === null && !sessions.has(inv.id);
    const stage =
      never && ['otp_verified', 'expired', 'revoked'].includes(inv.status)
        ? 'lobby'
        : typ === 'portal' && !never
          ? 'after_end'
          : null;
    if (stage === null) throw pgFail('42501', 'TRACE_GUARD: no withdrawal at this stage');
    writes.push('withdrawal');
    withdrawals.set(inv.id, {
      stage,
      status: 'recorded',
      requestedAt: iso(clock.now),
      consent: false,
    });
    if (stage === 'lobby' && inv.status === 'otp_verified') inv.status = 'withdrawn';
    return true;
  };

  const extraTimeColumns = (id: string) => {
    const x = extraTime.get(id);
    return {
      extra_time_status: x?.status ?? null,
      extra_time_requested_pct: x?.requestedPct ?? null,
      extra_time_granted_pct: x?.grantedPct ?? null,
      extra_time_decision_due_at: x?.decisionDueAt ?? null,
    };
  };

  /** One statement the gateway double received. */
  interface GatewayCall {
    text: string;
    params: readonly FakeParam[];
  }
  const gatewayCalls: GatewayCall[] = [];
  /** An error the next statement with this text throws instead of running (a connection cut, a 42501), once each. */
  const gatewayFaults: { text: string; error: unknown }[] = [];
  /**
   * A change another request commits just before the next statement with this text runs (a race), once each. It is
   * committed: a rollback of this transaction keeps it (use it before this transaction's own first write).
   */
  const gatewayRaces: { text: string; run: () => void }[] = [];
  const gatewayHandles = { opened: 0, began: 0, closed: 0 };

  const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  /** The cand_* readers: null for a missing, malformed or non-uuid claim, or an unknown typ (§4.3, E23). */
  const readClaims = (text: string | null) => {
    let raw: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(text ?? '') as unknown;
      if (parsed !== null && typeof parsed === 'object') raw = parsed as Record<string, unknown>;
    } catch {
      // malformed: every reader is null
    }
    const id = (k: string) => {
      const v = raw[k];
      return typeof v === 'string' && LOWER_UUID.test(v) ? v : null;
    };
    const typ = raw.typ;
    return {
      org: id('org_id'),
      inv: id('invitation_id'),
      cand: id('candidate_id'),
      typ: typ === 'lobby' || typ === 'session' || typ === 'portal' ? typ : null,
    };
  };

  /**
   * The gateway login's connection on these rows, matching each statement by identity with the gateway's frozen SQL
   * record (passed in: modules/candidate may not import the gateway's files). `open` has the shape of the gateway's
   * runtime opener.
   */
  const gatewayDb = (
    sql: Readonly<
      Record<
        | 'setRole'
        | 'setClaims'
        | 'invitation'
        | 'lobby'
        | 'declareAge'
        | 'insertConsent'
        | 'consentGiven'
        | 'declareAccommodation'
        | 'requestExtraTime'
        | 'startNow'
        | 'requestWithdrawal'
        | 'withdrawConsent'
        | 'status',
        string
      >
    >,
  ) => ({
    open: () => {
      gatewayHandles.opened += 1;
      return {
        begin: async <T>(
          fn: (tx: {
            query<R extends object>(text: string, params?: readonly FakeParam[]): Promise<Rows<R>>;
          }) => Promise<T>,
        ): Promise<T> => {
          gatewayHandles.began += 1;
          let role: string | null = null;
          let claimsText: string | null = null;
          let rollback = savepoint();
          const run = (text: string, params: readonly FakeParam[]): object[] => {
            gatewayCalls.push({ text, params });
            const at = gatewayFaults.findIndex((f) => f.text === text);
            if (at >= 0) {
              const [fault] = gatewayFaults.splice(at, 1);
              throw fault?.error;
            }
            const race = gatewayRaces.findIndex((r) => r.text === text);
            if (race >= 0) {
              gatewayRaces.splice(race, 1)[0]?.run();
              rollback = savepoint();
            }
            if (text === sql.setRole) {
              role = 'trace_candidate';
              return [];
            }
            if (role !== 'trace_candidate') throw pgFail('42501', 'permission denied');
            if (text === sql.setClaims) {
              claimsText = typeof params[0] === 'string' ? params[0] : null;
              return [{ set_config: claimsText }];
            }
            const c = readClaims(claimsText);
            const own = (inv: FakeInvitation) =>
              inv.orgId === c.org && inv.id === c.inv && inv.candidateId === c.cand;
            const visible = (inv: FakeInvitation | undefined): inv is FakeInvitation =>
              inv !== undefined && own(inv) && c.typ !== null;
            if (text === sql.invitation) {
              const inv = invitations.get(String(params[1]));
              if (!visible(inv) || inv.orgId !== params[0]) return [];
              return [
                {
                  id: inv.id,
                  org_id: inv.orgId,
                  candidate_id: inv.candidateId,
                  status: inv.status,
                  adult_confirmed_by_inviter: inv.adultConfirmedByInviter,
                  adult_self_declared: inv.adultSelfDeclared,
                  session_id: inv.sessionId,
                  test_version_id: inv.testVersionId,
                  expires_at: inv.expiresAt,
                  drive_id: inv.driveId,
                },
              ];
            }
            if (text === sql.lobby) {
              const inv = c.inv === null ? undefined : invitations.get(c.inv);
              if (!visible(inv) || c.typ !== 'lobby') return [];
              const tv = testVersions.get(inv.testVersionId);
              if (tv === undefined || tv.orgId !== inv.orgId || tv.noticeVersionId === null)
                return [];
              const notice = notices.get(tv.noticeVersionId);
              if (notice === undefined || notice.orgId !== tv.orgId) return [];
              const consent = [...consents.values()].find((x) => x.invitationId === inv.id);
              const policy = policies.get(inv.orgId);
              if (policy === undefined) return [];
              const ruleset = rulesets.get(tv.rulesetVersionId ?? '');
              return [
                {
                  test_version_id: tv.id,
                  ruleset_version_id: tv.rulesetVersionId,
                  notice_version_id: notice.id,
                  notice_body_template: notice.bodyTemplate,
                  consent_id: consent?.id ?? null,
                  notice_version: notice.version ?? 1,
                  notice_hi_id: notice.hi?.id ?? null,
                  notice_hi_body_template: notice.hi?.bodyTemplate ?? null,
                  org_policies_version: policy.version,
                  fiduciary_legal_name: policy.fiduciaryName,
                  grievance_contact: policy.grievanceContact,
                  support_email: policy.supportEmail,
                  support_whatsapp: policy.supportWhatsapp,
                  signal_settings: ruleset?.signalSettings ?? {},
                  // Migration 20261223100000: a request keeps the maximum it was made under.
                  extra_time_auto_max_pct: extraTime.get(inv.id)?.policyMaxPct ?? policy.autoMaxPct,
                  accommodations_declared: accommodations.has(inv.id),
                  ...extraTimeColumns(inv.id),
                  settings: ruleset?.settings ?? null,
                  settings_catalog_version: ruleset?.catalogVersion ?? null,
                  has_voice_section: voiceVersions.has(tv.id),
                },
              ];
            }
            if (text === sql.status) {
              const inv = c.inv === null ? undefined : invitations.get(c.inv);
              if (!visible(inv) || c.typ !== 'portal') return [];
              if (inv.status === 'blocked_age' || !consented(inv.id)) return [];
              const policy = policies.get(inv.orgId);
              const session = sessions.get(inv.id);
              const w = withdrawals.get(inv.id);
              return [
                {
                  test_title: titles.get(inv.testVersionId)?.name ?? '',
                  invitation_status: inv.status,
                  consent_language: consentOf(inv.id)?.language ?? 'en',
                  session_state: session?.state ?? null,
                  submitted_at: session?.submittedAt ?? null,
                  receipt_ref: session?.receiptRef ?? null,
                  report_release_due_at:
                    w === undefined && !voiceVersions.has(inv.testVersionId)
                      ? (session?.reportDueAt ?? null)
                      : null,
                  ...extraTimeColumns(inv.id),
                  withdrawal_status: w?.status ?? null,
                  withdrawal_requested_at: w?.requestedAt ?? null,
                  start_photo_stored: session?.startPhoto ?? false,
                  voice_answers: session?.voiceAnswers ?? [],
                  support_email: policy?.supportEmail ?? null,
                  support_whatsapp: policy?.supportWhatsapp ?? null,
                },
              ];
            }
            if (text === sql.declareAge) {
              const inv = invitations.get(String(params[1]));
              // The UPDATE policy (USING): the own row under a lobby token; the statement's own filter.
              if (!visible(inv) || c.typ !== 'lobby' || inv.orgId !== params[0]) return [];
              if (inv.adultSelfDeclared !== null) return [];
              if (typeof params[2] !== 'boolean') throw pgFail('22P02', 'invalid input syntax');
              return [{ status: gatewayDeclare(inv, params[2]) }];
            }
            if (text === sql.insertConsent) {
              const [id, org, invId, tvId, rs, nv, sha, language] = params.map(String);
              // consents_guard is a BEFORE ROW trigger, so it runs before the INSERT policy's WITH CHECK: a row
              // outside the claims meets the guard's message, never the policy's. A row the guard lets through
              // passes the same check in the policy, and a replay returns null (no row), so the policy never fires.
              if (org !== c.org || invId !== c.inv || c.typ !== 'lobby') {
                throw pgFail('42501', CONSENT_OUTSIDE);
              }
              const inv = invitations.get(invId ?? '');
              if (inv === undefined || inv.orgId !== org || inv.candidateId !== c.cand) {
                throw pgFail('42501', CONSENT_OUTSIDE);
              }
              gatewayConsent(inv, {
                id: id ?? '',
                testVersionId: tvId ?? '',
                rulesetVersionId: rs ?? '',
                noticeVersionId: nv ?? '',
                renderedSha256: sha ?? '',
                language: language ?? '',
              });
              return [];
            }
            if (text === sql.consentGiven) {
              const inv = invitations.get(String(params[1]));
              const given = visible(inv) && inv.orgId === params[0] ? consentOf(inv.id) : undefined;
              return given === undefined
                ? []
                : [
                    {
                      notice_version_id: given.noticeVersionId ?? null,
                      rendered_sha256: given.renderedSha256 ?? null,
                    },
                  ];
            }
            // The M3b writes: each names the invitation, and its guard refuses any other than the claims'.
            const written = (org: unknown, id: unknown, typs: readonly string[]) => {
              const inv = invitations.get(String(id));
              if (!visible(inv) || inv.orgId !== org || !typs.includes(c.typ ?? '')) {
                throw pgFail('42501', OUTSIDE);
              }
              return inv;
            };
            if (text === sql.declareAccommodation) {
              const inv = written(params[1], params[2], ['lobby']);
              const declarationId = String(params[5]);
              if (accommodations.get(inv.id)?.declarationId === declarationId) return NO_ROW;
              lobbyOpenForCandidate(inv);
              if (
                accommodations.has(inv.id) ||
                [...accommodations.values()].some((a) => a.declarationId === declarationId)
              ) {
                throw pgFail('23505', 'duplicate key value');
              }
              writes.push('accommodation');
              accommodations.set(inv.id, {
                declarationId,
                payloadCt: String(params[3]),
                keyVersion: Number(params[4]),
              });
              return [];
            }
            if (text === sql.requestExtraTime) {
              const inv = written(params[1], params[2], ['lobby']);
              requestExtraTime(
                inv,
                params[3] as ExtraTimePct,
                params[4] as FakeExtraTime['choice'],
              );
              return [];
            }
            if (text === sql.startNow) {
              const x = extraTime.get(String(params[1]));
              if (x === undefined || x.status !== 'pending') return [];
              lobbyOpenForCandidate(written(params[0], params[1], ['lobby']));
              Object.assign(x, {
                choice: 'start_now',
                status: 'auto_approved',
                grantedPct: x.policyMaxPct,
              });
              return [];
            }
            if (text === sql.requestWithdrawal) {
              requestWithdrawal(written(params[1], params[2], ['lobby', 'portal']), c.typ);
              return [];
            }
            if (text === sql.withdrawConsent) {
              const inv = written(params[1], params[2], ['lobby', 'portal']);
              const w = withdrawals.get(inv.id);
              if (w === undefined) {
                throw pgFail('42501', 'TRACE_GUARD: the withdrawal is requested first');
              }
              if (!w.consent) writes.push('consent_withdrawn');
              w.consent = true;
              return [];
            }
            throw new Error('fake gateway: unknown statement');
          };
          try {
            return await fn({
              query: async <R extends object>(text: string, params: readonly FakeParam[] = []) => {
                const rows = run(text, params);
                // A write without RETURNING counts its row; NO_ROW is one that the guard turned into a no-op.
                const count = rows === NO_ROW ? 0 : Math.max(rows.length, 1);
                return Object.assign([...rows] as R[], { count });
              },
            });
          } catch (err) {
            rollback();
            throw err;
          }
        },
        close: async () => {
          gatewayHandles.closed += 1;
        },
      };
    },
  });

  testVersions.set(TV, {
    id: TV,
    orgId: ORG,
    status: 'published',
    totalTimeSeconds: 1800,
    rulesetVersionId: RULESET,
    noticeVersionId: NOTICE,
    contentSha256: 'b'.repeat(64),
  });
  notices.set(NOTICE, { id: NOTICE, orgId: ORG, bodyTemplate: NOTICE_TEXT });
  for (const org of [ORG, ORG_B]) {
    policies.set(org, {
      version: 1,
      fiduciaryName: 'Synthetic Employer',
      grievanceContact: null,
      supportEmail: null,
      supportWhatsapp: null,
      autoMaxPct: 25,
    });
  }
  titles.set(TV, { orgId: ORG, name: 'Synthetic Test' });

  let n = 0;
  const addInvitation = (patch: Partial<FakeInvitation> = {}): FakeInvitation => {
    n += 1;
    const id = `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`;
    const inv: FakeInvitation = {
      id,
      orgId: ORG,
      status: 'sent' as InvitationStatus,
      candidateId: `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`,
      sessionId: null,
      startedAt: null,
      testVersionId: TV,
      candidateLabel: `Candidate ${n}`,
      contactEmail: `cand${n}@example.test`,
      adultConfirmedByInviter: true,
      adultSelfDeclared: null,
      expiresAt: '2030-01-01T00:00:00.000Z',
      driveId: null,
      sessionGrantExp: null,
      linkHash: 'f'.repeat(64),
      ...patch,
    };
    invitations.set(id, inv);
    return inv;
  };

  let slotNo = 0;
  /** A scheduled-mode drive (or an open window) of ORG with defaults the tests override. */
  const addDrive = (patch: Partial<FakeDrive> = {}): FakeDrive => {
    const d: FakeDrive = {
      id: DRIVE,
      orgId: ORG,
      mode: 'scheduled',
      status: 'scheduled',
      opensAt: '2026-10-01T00:00:00.000Z',
      deadlineAt: '2026-12-31T00:00:00.000Z',
      selfRescheduleAllowed: true,
      ...patch,
    };
    drives.set(d.id, d);
    return d;
  };
  const addSlot = (patch: Partial<FakeSlot> & { startsAt: string }): FakeSlot => {
    slotNo += 1;
    const s: FakeSlot = {
      id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(slotNo).padStart(12, '0')}`,
      orgId: ORG,
      driveId: DRIVE,
      startWindowMinutes: 15,
      lobbyOpensMinutes: 30,
      capacity: 10,
      booked: 0,
      status: 'open',
      ...patch,
    };
    slots.set(s.id, s);
    return s;
  };
  /** A drive invitation (no contact email, a recipient ciphertext and the org's contacts key v1). */
  const addDriveInvitation = (
    slot: FakeSlot | null,
    patch: Partial<FakeInvitation> = {},
  ): FakeInvitation => {
    const inv = addInvitation({
      contactEmail: null,
      driveId: slot?.driveId ?? DRIVE,
      slotId: slot?.id ?? null,
      selfReschedulesUsed: 0,
      ...patch,
    });
    if (slot !== null) slot.booked += 1;
    recipients.set(inv.id, { emailCt: `v1.1.${'c'.repeat(40)}`, keyVersion: 1 });
    orgKeys.set(`${inv.orgId}:contacts:1`, {
      orgId: inv.orgId,
      purpose: 'contacts',
      keyVersion: 1,
      kmsKeyRef: 'dev:1',
      wrappedDek: 'd'.repeat(64),
    });
    return inv;
  };

  return {
    store,
    invitations,
    consents,
    testVersions,
    notices,
    policies,
    rulesets,
    voiceVersions,
    accommodations,
    extraTime,
    withdrawals,
    sessions,
    titles,
    drives,
    slots,
    recipients,
    orgKeys,
    clock,
    rescheduleFaults,
    sessionRows,
    orgsSeen,
    writes,
    addInvitation,
    addDrive,
    addSlot,
    addDriveInvitation,
    lobbyAsGateway,
    gatewayDb,
    gatewayCalls,
    gatewayFaults,
    gatewayRaces,
    gatewayHandles,
  };
};

export const LOBBY_CONTEXT = {
  uses: { voice: false, microphone: false },
  extraTimeAutoMaxPct: 25,
  accommodationsDeclared: false,
  extraTime: null,
  support: { email: null, whatsapp: null },
} as const;

type GatewayDeps = Pick<CandidateDeps, 'gateway' | 'keyManager'>;
/** The candidate gateway as the service sees it (its own tests run the real one), and a dev KeyManager. */
export const gatewayDeps = () => {
  const lobbyTokens: string[] = [];
  const declared: Parameters<GatewayDeps['gateway']['accommodationDeclare']>[0][] = [];
  const km = createKeyManager({
    traceEnv: 'dev',
    provider: 'dev',
    devKek: crypto.getRandomValues(new Uint8Array(32)),
    cache: { now: () => Date.now() },
  });
  const deps: GatewayDeps = {
    keyManager: () => km,
    gateway: {
      lobbyContext: async (token) => {
        lobbyTokens.push(token);
        return LOBBY_CONTEXT;
      },
      accommodationDeclare: async (input) => {
        declared.push(input);
        return { extraTime: null, replayed: false };
      },
    },
  };
  return { deps, km, lobbyTokens, declared };
};

export interface TestKeys {
  signer: SigningKey;
  keys: VerifyKeys;
  privateText: string;
  publicText: string;
}

export const makeTestKeys = async (kid = 'd1-2026-10'): Promise<TestKeys> => {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const priv = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey;
  const privateText = JSON.stringify({
    kty: priv.kty,
    crv: priv.crv,
    x: priv.x,
    y: priv.y,
    d: priv.d,
    kid,
  });
  const publicText = JSON.stringify([
    { kty: 'EC', crv: 'P-256', x: priv.x, y: priv.y, kid, alg: 'ES256', use: 'sig' },
  ]);
  return {
    signer: await importSigningKey(privateText),
    keys: await parsePublicJwks(publicText),
    privateText,
    publicText,
  };
};

type GatewaySql = Parameters<ReturnType<typeof fakeStore>['gatewayDb']>[0];
/**
 * The gateway's steps on the database double: their env and runtime, tokens of any type, and invitations at a given step.
 * The SQL record is passed in (this module may not import the gateway's files).
 */
export const gatewaySetup = async (sql: GatewaySql) => {
  const fake = fakeStore();
  const keys = await makeTestKeys();
  let id = 0;
  return {
    fake,
    keys,
    env: { CANDIDATE_TOKEN_PUBLIC_JWK: keys.publicText },
    rt: {
      open: fake.gatewayDb(sql).open,
      now: () => fake.clock.now,
      newId: () => {
        id += 1;
        return `eeeeeeee-eeee-4eee-8eee-${String(id).padStart(12, '0')}`;
      },
    },
    /** An adult past the one-time code; `consented` also gives the consent, as the gateway commits it. */
    adult: (patch: Partial<FakeInvitation> = {}) =>
      fake.addInvitation({ status: 'otp_verified', adultSelfDeclared: true, ...patch }),
    consented: (patch: Partial<FakeInvitation> = {}) => {
      const inv = fake.addInvitation({ status: 'otp_verified' });
      fake.lobbyAsGateway(inv.id);
      return Object.assign(inv, patch);
    },
    tokenFor: (
      inv: FakeInvitation,
      typ: 'lobby' | 'session' | 'portal' = 'lobby',
      patch: Record<string, unknown> = {},
    ) => {
      const iat = Math.floor(fake.clock.now / 1000);
      return signCandidateToken(keys.signer, {
        sub: inv.candidateId,
        candidate_id: inv.candidateId,
        invitation_id: inv.id,
        org_id: inv.orgId,
        typ,
        nonce: 'lobby-nonce-0123456789',
        iat,
        exp: iat + 1800,
        ...patch,
      });
    },
    /** How often a statement of the record ran. */
    ran: (text: string) => fake.gatewayCalls.filter((c) => c.text === text).length,
  };
};

/** The constant code a call fails with, or 'ok'. */
export const codeOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'ok';
  } catch (err) {
    return err instanceof Error ? err.message : 'non-error';
  }
};

/** What a stored declaration says, read with the org's contacts key as that invitation's (B-10). */
export const openDeclaration = (
  key: Parameters<typeof decryptField>[0],
  invitationId: string,
  payloadCt: string,
): Promise<string> =>
  decryptField(key, { orgId: ORG, field: `accommodations:${invitationId}` }, payloadCt);

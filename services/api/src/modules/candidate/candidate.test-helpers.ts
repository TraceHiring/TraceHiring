// Test doubles for the candidate path: an in-memory CandidateStore that applies the invitations and consents guard
// rules the database enforces (migration 2: forward-only status, set-once columns, age forces blocked_age, consent
// needs otp_verified and both adult answers, started needs a consent and the session id, expiry only without a
// session id, or for a drive row after its grant passed while no sessions row exists), and run-time ES256 keys. Synthetic data only.
//
// M2: drives and slots, private.invitation_window (scheduled [starts_at, +window], lobby `lobby_opens_minutes` early;
// open window [opens_at, drive end]), invitation_recipient_ct, org_keys, portal_slots and self_reschedule (its guard
// texts, the booking rules and an injectable 40P01), on a settable clock `fake.clock.now` (the database's now()).
import { GuardRefusal } from './store.js';
import { importSigningKey, parsePublicJwks, type SigningKey, type VerifyKeys } from './token.js';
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

const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

export const fakeStore = () => {
  const invitations = new Map<string, FakeInvitation>();
  const consents = new Map<string, ConsentRow & { invitationId: string; orgId: string }>();
  const testVersions = new Map<string, TestVersionRow & { orgId: string }>();
  const notices = new Map<string, NoticeRow & { orgId: string }>();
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
        if (Date.parse(exp) > clock.now + 16_200_000) throw guardError();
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
    };
  };

  /** A snapshot of the rows a transaction can change; the returned function restores it in place. */
  const savepoint = () => {
    const savedInvitations = [...invitations].map(([k, v]) => [k, structuredClone(v)] as const);
    const savedConsents = [...consents].map(([k, v]) => [k, structuredClone(v)] as const);
    const savedSlots = [...slots].map(([k, v]) => [k, structuredClone(v)] as const);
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
    row: { id: string; testVersionId: string; rulesetVersionId: string; noticeVersionId: string },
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
    if (tv === undefined || row.noticeVersionId !== tv.noticeVersionId) {
      throw pgFail('42501', 'TRACE_GUARD: consent uses the pinned notice of the test version');
    }
    if (row.rulesetVersionId !== tv.rulesetVersionId || row.testVersionId !== tv.id) {
      throw pgFail('23503', 'insert or update on table "consents" violates foreign key constraint');
    }
    consents.set(row.id, { id: row.id, invitationId: inv.id, orgId: inv.orgId });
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
  const lobbyAsGateway = (invitationId: string, adult = true): void => {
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
      });
    } catch (err) {
      rollback();
      throw err;
    }
  };

  /** One statement the gateway double received. */
  interface GatewayCall {
    text: string;
    params: readonly (string | boolean)[];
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
        'setRole' | 'setClaims' | 'invitation' | 'lobby' | 'declareAge' | 'insertConsent',
        string
      >
    >,
  ) => ({
    open: () => {
      gatewayHandles.opened += 1;
      return {
        begin: async <T>(
          fn: (tx: {
            query<R extends object>(
              text: string,
              params?: readonly (string | boolean)[],
            ): Promise<R[]>;
          }) => Promise<T>,
        ): Promise<T> => {
          gatewayHandles.began += 1;
          let role: string | null = null;
          let claimsText: string | null = null;
          let rollback = savepoint();
          const run = (text: string, params: readonly (string | boolean)[]): object[] => {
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
              return [
                {
                  test_version_id: tv.id,
                  ruleset_version_id: tv.rulesetVersionId,
                  notice_version_id: notice.id,
                  notice_body_template: notice.bodyTemplate,
                  consent_id: consent?.id ?? null,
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
              const [id, org, invId, tvId, rs, nv] = params.map(String);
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
              });
              return [];
            }
            throw new Error('fake gateway: unknown statement');
          };
          try {
            return await fn({
              query: async <R extends object>(
                text: string,
                params: readonly (string | boolean)[] = [],
              ) => run(text, params) as R[],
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

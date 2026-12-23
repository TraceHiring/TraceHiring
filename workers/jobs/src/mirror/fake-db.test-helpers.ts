// In-memory stand-in for the mirror stage's SQL (test only), with what migration d1_invites_sessions enforces for
// trace_worker: the job-org binding, unique keys with ON CONFLICT DO NOTHING, the sessions guard (no session for a
// dead invitation), the session_items guard (the item belongs to the session's version; section copied), the media
// key shape, `submitted` only once a sessions row exists (L-35), and the M1-i layout reads (org-bound). M3a (migration
// m3a_sessions): the conditional sessions insert (ON CONFLICT (id) only) and update, the sessions guard's forward-only
// rules, `submitted` only with a submitted session, and session_disconnects (guard copies, CHECKs, PK conflicts
// skipped). Guard refusals carry SQLSTATE 42501 as the database's do. The real SQL is proven in db-test/.
import type { SqlParam, SqlTx } from '@trace/shared/jobs';
import { SQL } from './writes.js';

export type Row = Record<string, unknown>;
export interface FakeDb {
  tables: Record<string, Row[]>;
  jobOrg: string | null;
  seq: number;
}
export type Handler = (db: FakeDb, p: readonly SqlParam[]) => Row[];

export const newDb = (): FakeDb => ({ tables: {}, jobOrg: null, seq: 0 });

export const fakeId = (db: FakeDb): string => {
  db.seq += 1;
  return `4c7e1a9d-3b5f-4e2a-8d61-9b3f5c${db.seq.toString(16).padStart(6, '0')}`;
};

export const table = (db: FakeDb, name: string): Row[] => (db.tables[name] ??= []);

const visible = (db: FakeDb, name: string, org: unknown): Row[] => {
  if (db.jobOrg === null || org !== db.jobOrg) return [];
  return table(db, name).filter((r) => r['org_id'] === org);
};

/** An error as the database raises it: a message and a SQLSTATE (the pipeline tells it from a lost connection). */
const pgError = (code: string, message: string): Error =>
  Object.assign(new Error(`${code} ${message}`), { code });

const guard = (reason: string): never => {
  throw Object.assign(new Error(`TRACE_GUARD: ${reason}`), { code: '42501' });
};

const FINAL = ['submitted', 'auto_submitted'];
const SUSPENDED = 'suspended_awaiting_reschedule';
const COUNTERS = [
  'credited_seconds',
  'credited_resumes',
  'stream_count',
  'outage_count',
  'outage_seconds_total',
  'chain_length',
  'last_event_seq',
  'relogin_count',
  'outages_near_threshold',
  'paused_edit_refusals',
  'nonce_mismatches',
  'clock_regressions',
] as const;

/** sessions_guard (M3a) on UPDATE: forward-only seq, deadline and counters; final terminal; suspended stays. */
const sessionUpdateGuard = (old: Row, next: Row): void => {
  if (FINAL.includes(String(old['state']))) guard('a submitted session is terminal');
  if (old['state'] === 'suspended_awaiting_reschedule' && next['state'] !== old['state'])
    guard('a suspended session stays suspended');
  if (Number(next['mirror_seq']) <= Number(old['mirror_seq']))
    guard('mirror_seq moves forward only');
  if (String(next['server_deadline_at']) < String(old['server_deadline_at']))
    guard('the deadline never moves back');
  for (const c of COUNTERS) {
    if (Number(next[c]) < Number(old[c])) guard('a counter never goes down');
  }
  if (old['suspended_at'] != null && next['suspended_at'] !== old['suspended_at'])
    guard('suspended_at is set once');
  if (
    next['chain_head'] !== old['chain_head'] &&
    Number(next['chain_length']) <= Number(old['chain_length'])
  )
    guard('the chain head changes only when the chain grows');
};

/** The sessions CHECKs of migration m3a_sessions that tie the state to its times. */
const sessionChecks = (r: Row): void => {
  const final = FINAL.includes(String(r['state']));
  const fail = (): never => {
    throw Object.assign(new Error('sessions check'), { code: '23514' });
  };
  if ((r['submitted_at'] != null) !== final || (r['submit_kind'] != null) !== final) fail();
  if ((r['suspended_at'] != null) !== (r['state'] === 'suspended_awaiting_reschedule')) fail();
};

const insertUnique = (
  db: FakeDb,
  name: string,
  row: Row,
  keys: readonly (readonly string[])[],
): void => {
  if (db.jobOrg === null || row['org_id'] !== db.jobOrg) throw pgError('42501', 'rls');
  const rows = table(db, name);
  if (!keys.some((k) => rows.some((r) => k.every((c) => r[c] === row[c])))) rows.push(row);
};

const AUTHORITY_COLUMNS = [
  'connectivity_policy',
  'credited_seconds',
  'credited_resumes',
  'stream_count',
  'outage_count',
  'outage_seconds_total',
  'chain_head',
  'chain_length',
  'last_event_seq',
  'suspended_at',
  'relogin_count',
  'outages_near_threshold',
  'paused_edit_refusals',
  'nonce_mismatches',
  'clock_regressions',
] as const;

const authorityOf = (values: readonly SqlParam[]): Row =>
  Object.fromEntries(AUTHORITY_COLUMNS.map((c, i) => [c, values[i] ?? null]));

// UPDATE_SESSION's parameters: $1 org, $2 id, $3 state, $4 submit_kind, $5 submitted_at, $6 mirror_seq, $7 deadline,
// then every authority column but connectivity_policy, in AUTHORITY_COLUMNS order.
const updateSession = (
  db: FakeDb,
  p: readonly SqlParam[],
  mayLeave: (state: string, next: string) => boolean,
): Row[] => {
  const [org, id, state, kind, submittedAt, seq, deadline, ...rest] = p;
  const out: Row[] = [];
  for (const r of visible(db, 'sessions', org)) {
    if (
      r['id'] !== id ||
      !(Number(r['mirror_seq']) < Number(seq)) ||
      !mayLeave(String(r['state']), String(state))
    )
      continue;
    const next: Row = {
      ...r,
      state,
      submit_kind: kind,
      submitted_at: submittedAt,
      mirror_seq: seq,
      server_deadline_at: deadline,
      ...Object.fromEntries(AUTHORITY_COLUMNS.slice(1).map((c, i) => [c, rest[i] ?? null])),
    };
    sessionUpdateGuard(r, next);
    sessionChecks(next);
    Object.assign(r, next);
    out.push({ id });
  }
  return out;
};

export const mirrorHandlers: Record<string, Handler> = {
  [SQL.lockInvitation]: (db, [org, id]) =>
    visible(db, 'invitations', org)
      .filter((r) => r['id'] === id)
      .map((r) => ({
        status: r['status'],
        session_id: r['session_id'] ?? null,
        adult_confirmed_by_inviter: r['adult_confirmed_by_inviter'] ?? null,
        adult_self_declared: r['adult_self_declared'] ?? null,
      })),
  [SQL.keyExists]: (db, [org, key]) =>
    visible(db, 'idempotency_keys', org)
      .filter((r) => r['scope'] === 'session_mirror' && r['key'] === key)
      .map(() => ({ one: 1 })),
  [SQL.consent]: (db, [org, id, inv, rs]) =>
    visible(db, 'consents', org)
      .filter((r) => r['id'] === id && r['invitation_id'] === inv && r['ruleset_version_id'] === rs)
      .map(() => ({ one: 1 })),
  // Migration M1-i: trace_worker reads the layout columns of the job org's sections and item versions only.
  [SQL.layoutSections]: (db, [org, tv]) =>
    visible(db, 'sections', org)
      .filter((r) => r['test_version_id'] === tv)
      .sort((a, b) => Number(a['position']) - Number(b['position']))
      .map((r) => ({ id: r['id'], draw_count: r['draw_count'] ?? null })),
  [SQL.layoutItems]: (db, [org, tv]) =>
    visible(db, 'item_versions', org)
      .filter((r) => r['test_version_id'] === tv && r['section_id'] != null)
      .map((r) => ({ id: r['id'], section_id: r['section_id'] })),
  [SQL.insertSession]: (db, p) => {
    const [
      id,
      org,
      tv,
      rs,
      inv,
      consent,
      state,
      kind,
      startedAt,
      deadlineAt,
      submittedAt,
      seq,
      receipt,
    ] = p;
    const invitation = table(db, 'invitations').find((r) => r['org_id'] === org && r['id'] === inv);
    if (invitation === undefined) guard('invitation not found');
    if (['blocked_age', 'expired', 'revoked'].includes(String(invitation?.['status'])))
      guard('dead invitation');
    if (db.jobOrg === null || org !== db.jobOrg) throw pgError('42501', 'rls');
    const row: Row = {
      id,
      org_id: org,
      test_version_id: tv,
      ruleset_version_id: rs,
      invitation_id: inv,
      consent_id: consent,
      state,
      submit_kind: kind,
      started_at: startedAt,
      server_deadline_at: deadlineAt,
      submitted_at: submittedAt,
      mirror_seq: seq,
      receipt_ref: receipt,
      ...authorityOf(p.slice(13)),
    };
    sessionChecks(row);
    const rows = table(db, 'sessions');
    // ON CONFLICT (id) DO NOTHING: only an id conflict is skipped; another unique key raises.
    if (rows.some((r) => r['id'] === id)) return [];
    if (
      rows.some(
        (r) => r['org_id'] === org && (r['invitation_id'] === inv || r['receipt_ref'] === receipt),
      )
    ) {
      throw Object.assign(new Error('duplicate key'), { code: '23505' });
    }
    rows.push(row);
    return [{ id }];
  },
  [SQL.updateSessionProgress]: (db, p) =>
    updateSession(
      db,
      p,
      (state, next) => !FINAL.includes(state) && (state !== SUSPENDED || next === SUSPENDED),
    ),
  [SQL.updateSessionFinal]: (db, p) => updateSession(db, p, (state) => state === 'in_progress'),
  [SQL.session]: (db, [org, id]) =>
    visible(db, 'sessions', org)
      .filter((r) => r['id'] === id)
      .map((r) => ({
        id: r['id'],
        invitation_id: r['invitation_id'],
        mirror_seq: r['mirror_seq'],
        state: r['state'],
        test_version_id: r['test_version_id'],
        ruleset_version_id: r['ruleset_version_id'],
        consent_id: r['consent_id'],
        started_ms: Date.parse(String(r['started_at'])),
        receipt_ref: r['receipt_ref'],
        connectivity_policy: r['connectivity_policy'],
      })),
  // session_disconnects (migration m3a_sessions): the guard copies workspace and test from the session (none: 23503),
  // the CHECKs (ended after started, seconds the floor, no credit for a suspension), PK conflicts skipped.
  [SQL.insertDisconnects]: (db, [org, s, rows]) => {
    const session = visible(db, 'sessions', org).find((r) => r['id'] === s);
    if (session === undefined)
      throw Object.assign(new Error('session not found'), { code: '23503' });
    for (const x of JSON.parse(String(rows)) as Row[]) {
      const ms = Date.parse(String(x['ended_at'])) - Date.parse(String(x['started_at']));
      if (!(ms > 0)) throw Object.assign(new Error('check'), { code: '23514' });
      if (x['credited'] === true && x['ended_by'] !== 'contact')
        throw Object.assign(new Error('check'), { code: '23514' });
      insertUnique(
        db,
        'session_disconnects',
        {
          org_id: org,
          session_id: s,
          seq: x['seq'],
          workspace_id: session['workspace_id'] ?? null,
          test_id: session['test_id'] ?? null,
          started_at: x['started_at'],
          ended_at: x['ended_at'],
          seconds: Math.floor(ms / 1000),
          credited: x['credited'],
          ended_by: x['ended_by'],
          label: 'connectivity',
        },
        [['org_id', 'session_id', 'seq']],
      );
    }
    return [];
  },
  [SQL.insertItems]: (db, [org, s, rows]) => {
    const session = table(db, 'sessions').find((r) => r['id'] === s);
    for (const x of JSON.parse(String(rows)) as Row[]) {
      const item = table(db, 'item_versions').find((r) => r['id'] === x['item_version_id']);
      if (item === undefined) throw pgError('23503', 'item version');
      if (item['test_version_id'] !== session?.['test_version_id'])
        guard('item of another version');
      insertUnique(
        db,
        'session_items',
        { id: fakeId(db), org_id: org, session_id: s, section_id: item['section_id'], ...x },
        [
          ['org_id', 'session_id', 'item_version_id'],
          ['org_id', 'session_id', 'section_id', 'position'],
        ],
      );
    }
    return [];
  },
  // session_items guard v2 (migration m1_tests, R5-39 a, R5-43, DB-M1-4) for a package v2 session: the section is
  // named and the item is in its published snapshot; an inline row is stored served; a pool row sits at a draw
  // position 1..draw_count and the section holds at most draw_count rows; a parameterised item comes as a variant.
  [SQL.insertItemsV2]: (db, [org, s, rows]) => {
    const session = table(db, 'sessions').find((r) => r['id'] === s);
    if (session === undefined) throw pgError('23503', 'session');
    const version = table(db, 'test_versions').find((r) => r['id'] === session['test_version_id']);
    for (const x of JSON.parse(String(rows)) as Row[]) {
      const item = table(db, 'item_versions').find((r) => r['id'] === x['item_version_id']);
      if (item === undefined) throw pgError('23503', 'item version');
      if (Number(version?.['package_version'] ?? 1) !== 2) {
        if (x['served_at'] === null) guard('a version 1 item is stored when served');
        if (x['item_variant_id'] !== null || x['option_order'] !== null) guard('version 1 extras');
        if (item['test_version_id'] !== session['test_version_id'])
          guard('item of another version');
      } else {
        if (x['section_id'] == null) guard('a version 2 item names its section');
        const inSnapshot = table(db, 'section_pool_snapshot').some(
          (sp) =>
            sp['test_version_id'] === session['test_version_id'] &&
            sp['section_id'] === x['section_id'] &&
            sp['item_version_id'] === x['item_version_id'],
        );
        if (!inSnapshot) guard('the item is not in the published snapshot of its section');
        const section = table(db, 'sections').find((r) => r['id'] === x['section_id']);
        const draw = section?.['draw_count'] ?? null;
        if (draw === null && x['served_at'] === null) guard('an inline item is stored when served');
        if (draw !== null) {
          if (Number(x['position']) > Number(draw)) guard('outside the draw');
          const held = table(db, 'session_items').filter(
            (r) => r['session_id'] === s && r['section_id'] === x['section_id'],
          ).length;
          if (held >= Number(draw)) guard('the draw is full');
        }
        if ((x['item_variant_id'] !== null) !== (item['is_parameterised'] === true))
          guard('a parameterised item is served as one of its variants');
        if (
          x['item_variant_id'] !== null &&
          !table(db, 'item_variants').some(
            (v) =>
              v['id'] === x['item_variant_id'] && v['item_version_id'] === x['item_version_id'],
          )
        ) {
          throw pgError('23503', 'variant');
        }
      }
      insertUnique(db, 'session_items', { id: fakeId(db), org_id: org, session_id: s, ...x }, [
        ['org_id', 'session_id', 'item_version_id'],
        ['org_id', 'session_id', 'section_id', 'position'],
      ]);
    }
    return [];
  },
  [SQL.itemsV2]: (db, [org, s]) =>
    visible(db, 'session_items', org)
      .filter((r) => r['session_id'] === s)
      .map((r) => ({
        id: r['id'],
        item_version_id: r['item_version_id'],
        section_id: r['section_id'],
        position: r['position'],
        served: r['served_at'] != null,
      })),
  [SQL.items]: (db, [org, s]) =>
    visible(db, 'session_items', org)
      .filter((r) => r['session_id'] === s)
      .map((r) => ({
        id: r['id'],
        item_version_id: r['item_version_id'],
        position: r['position'],
      })),
  [SQL.insertResponses]: (db, [org, s, submittedAt, rows]) => {
    for (const x of JSON.parse(String(rows)) as Row[]) {
      // responses guard v2 (R5-43): an item that was not served has no response.
      const item = table(db, 'session_items').find((r) => r['id'] === x['session_item_id']);
      if (item === undefined) throw pgError('23503', 'session item');
      if (item['served_at'] == null) guard('an item that was not served has no response');
      // As Postgres: the jsonb cast refuses \u0000 (22P05) and a lone surrogate escape (22P02), quoting the input.
      const text = typeof x['final_text'] === 'string' ? x['final_text'] : '';
      if (text.includes('\u0000')) {
        throw Object.assign(new Error('unsupported Unicode escape sequence: ' + text), {
          code: '22P05',
        });
      }
      if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text)) {
        throw Object.assign(new Error('invalid input syntax for type json: ' + text), {
          code: '22P02',
        });
      }
      insertUnique(
        db,
        'responses',
        { id: fakeId(db), org_id: org, session_id: s, submitted_at: submittedAt, ...x },
        [['session_item_id']],
      );
    }
    return [];
  },
  [SQL.insertMedia]: (db, [org, s, key, sha, bytes]) => {
    if (key !== `media/${String(org)}/${String(s)}/start_photo.jpg`) guard('media key');
    insertUnique(
      db,
      'media_objects',
      {
        id: fakeId(db),
        org_id: org,
        session_id: s,
        kind: 'start_photo',
        r2_key: key,
        sha256: sha,
        bytes,
        mime: 'image/jpeg',
        blurred_on_device: true,
      },
      [['org_id', 'session_id', 'kind'], ['r2_key']],
    );
    return [];
  },
  [SQL.insertReport]: (db, [org, s]) => {
    insertUnique(
      db,
      'reports',
      {
        id: fakeId(db),
        org_id: org,
        session_id: s,
        quality_card_id: null,
        integrity_card_id: null,
      },
      [['org_id', 'session_id']],
    );
    return [];
  },
  [SQL.submitInvitation]: (db, [org, id]) => {
    for (const r of visible(db, 'invitations', org)) {
      if (r['id'] !== id || r['status'] === 'submitted') continue;
      // M3a invitations_guard: `submitted` needs a submitted session (a progress row is not enough).
      if (
        !table(db, 'sessions').some(
          (s) => s['invitation_id'] === id && FINAL.includes(String(s['state'])),
        )
      )
        guard('submitted needs a submitted session');
      r['status'] = 'submitted';
    }
    return [];
  },
  [SQL.insertKey]: (db, [org, key, ref]) => {
    insertUnique(
      db,
      'idempotency_keys',
      { org_id: org, scope: 'session_mirror', key, result_ref: ref },
      [['org_id', 'scope', 'key']],
    );
    return [];
  },
};

export const fakeTx = (db: FakeDb, handlers: Record<string, Handler>, log?: string[]): SqlTx => ({
  query: <R extends object>(text: string, params: readonly SqlParam[] = []): Promise<R[]> => {
    const h = handlers[text];
    if (h === undefined) return Promise.reject(new Error('fake: unknown statement'));
    log?.push(text);
    try {
      return Promise.resolve(h(db, params) as R[]);
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error('fake'));
    }
  },
});

/** Runs `fn` directly on the shared tables (two such runs interleave like two concurrent connections). */
export const shared = <T>(
  db: FakeDb,
  org: string | null,
  handlers: Record<string, Handler>,
  fn: (tx: SqlTx) => Promise<T>,
): Promise<T> => {
  db.jobOrg = org;
  return fn(fakeTx(db, handlers));
};

/** One transaction: a copy of the tables replaces the originals only if `fn` resolves. */
export const inTx = async <T>(
  db: FakeDb,
  org: string | null,
  handlers: Record<string, Handler>,
  fn: (tx: SqlTx) => Promise<T>,
): Promise<T> => {
  const work: FakeDb = { tables: structuredClone(db.tables), jobOrg: org, seq: db.seq };
  const out = await fn(fakeTx(work, handlers));
  db.tables = work.tables;
  db.seq = work.seq;
  return out;
};

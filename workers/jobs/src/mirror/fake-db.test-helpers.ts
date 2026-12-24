// In-memory stand-in for the mirror stage's SQL (test only), with what migration d1_invites_sessions enforces for
// trace_worker: the job-org binding, unique keys with ON CONFLICT DO NOTHING, the sessions guard (no session for a
// dead invitation), the session_items guard (the item belongs to the session's version; section copied), the media
// key shape, `submitted` only once a sessions row exists (L-35), and the M1-i layout reads (org-bound). M3a (migration
// m3a_sessions): the conditional sessions insert (ON CONFLICT (id) only) and update, the sessions guard's forward-only
// rules, `submitted` only with a submitted session, and session_disconnects (guard copies, CHECKs, PK conflicts
// skipped). M3b (migrations m3b_runtime, m3b_candidate): the extra-time cap, the set-once device columns, a withdrawn session
// and who may still store an ended one, retakes, voice media under the key of their item row, diary entries, nudges, and a
// withdrawal whose stage follows the session row. Guard refusals carry SQLSTATE 42501 as the database's do. The real SQL is proven in db-test/.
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

/** The bank item of a version. One that names none is a question of its own. */
const questionOf = (db: FakeDb, version: unknown): unknown =>
  table(db, 'item_versions').find((r) => r['id'] === version)?.['item_id'] ?? version;

const FINAL = ['submitted', 'auto_submitted'];
const ENDED = [...FINAL, 'suspended_awaiting_reschedule', 'withdrawn'];
const CLOSED = ['expired', 'revoked', 'withdrawn'];
/** sessions_closed_need_request, the deferred constraint trigger of m3b_late_withdrawal. */
const commitChecks = (db: FakeDb): void => {
  for (const s of table(db, 'sessions')) {
    const i = table(db, 'invitations').find((r) => r['id'] === s['invitation_id']);
    if (
      ['expired', 'revoked'].includes(String(i?.['status'])) &&
      requestOf(db, s['org_id'], s['invitation_id']) === undefined
    )
      guard('no session for a closed invitation without a withdrawal');
  }
};
const M3B_COLUMNS = [
  'accommodation_applied',
  'device_policy',
  'device_tier',
  'input_method',
  'monitoring_level',
] as const;

/** private.withdrawal_stage_of: the stage a session row proves, or null. */
const stageOf = (state: unknown): string | null =>
  state === 'withdrawn' ? 'in_test' : ENDED.includes(String(state)) ? 'after_end' : null;
const requestOf = (db: FakeDb, org: unknown, invitation: unknown): Row | undefined =>
  table(db, 'withdrawal_requests').find(
    (r) => r['org_id'] === org && r['invitation_id'] === invitation,
  );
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
  if (old['state'] === 'withdrawn') guard('a withdrawn session is terminal');
  for (const c of M3B_COLUMNS) {
    if (old[c] != null && old[c] !== false && next[c] !== old[c]) guard(`${c} is set once`);
  }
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
  if ((r['withdrawn_at'] != null) !== (r['state'] === 'withdrawn')) fail();
  if (r['withdrawn_at'] != null && String(r['withdrawn_at']) < String(r['started_at'])) fail();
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
// then every authority column but connectivity_policy, in AUTHORITY_COLUMNS order; $22 to $26 the M3B_COLUMNS, $27 withdrawn_at,
// $28 probe_answered.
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
      ...Object.fromEntries(
        M3B_COLUMNS.map((c, i) => {
          const value = rest[AUTHORITY_COLUMNS.length - 1 + i] ?? null;
          return [c, c === 'accommodation_applied' ? r[c] === true || value : (r[c] ?? value)];
        }),
      ),
      withdrawn_at: p[26] ?? null,
      probe_answered: p[27] ?? r['probe_answered'] ?? null,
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
    const status = String(invitation?.['status']);
    const withdrew = ENDED.includes(String(state)) && requestOf(db, org, inv) !== undefined;
    // m3b_late_withdrawal: an ended session of an expired or revoked invitation is checked at the commit (commitChecks).
    const late = ['expired', 'revoked'].includes(status) && ENDED.includes(String(state));
    if (
      status === 'blocked_age' ||
      (CLOSED.includes(status) && state !== 'withdrawn' && !withdrew && !late)
    )
      guard('dead invitation');
    const extra = Number(p[28] ?? 0);
    if (extra > 0) {
      const total = table(db, 'test_versions').find((r) => r['id'] === tv)?.['total_time_seconds'];
      const granted = table(db, 'extra_time_requests').find((r) => r['invitation_id'] === inv);
      if (extra > (Number(total) * Number(granted?.['granted_pct'] ?? 0)) / 100)
        guard('the extra time is past the grant');
    }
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
      extra_time_seconds: extra,
      ...Object.fromEntries(M3B_COLUMNS.map((c, i) => [c, p[29 + i] ?? null])),
      withdrawn_at: p[34] ?? null,
      probe_answered: p[35] ?? null,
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
    // sessions_correct_withdrawal: a request made before the session was known here gets the stage the row proves.
    const request = requestOf(db, org, inv);
    if (request?.['stage'] === 'lobby' && stageOf(state) !== null) {
      request['stage'] = stageOf(state);
    }
    return [{ id }];
  },
  [SQL.updateSessionProgress]: (db, p) =>
    updateSession(
      db,
      p,
      (state, next) =>
        !FINAL.includes(state) &&
        state !== 'withdrawn' &&
        (state !== SUSPENDED || next === SUSPENDED),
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
        extra_time_seconds: r['extra_time_seconds'] ?? 0,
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
      if (Number(version?.['package_version'] ?? 1) === 1) {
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
            (r) =>
              r['session_id'] === s &&
              r['section_id'] === x['section_id'] &&
              (r['attempt'] ?? 1) === 1,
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
      insertUnique(
        db,
        'session_items',
        { id: fakeId(db), org_id: org, session_id: s, attempt: 1, retake_of: null, ...x },
        [
          ['org_id', 'session_id', 'item_version_id'],
          ['org_id', 'session_id', 'section_id', 'position', 'attempt'],
        ],
      );
    }
    return [];
  },
  // session_items_guard and session_items_retake_guard (m3b_runtime §6): a retake joins its stored original.
  [SQL.insertRetakes]: (db, [org, s, rows]) => {
    for (const { retake_of_item, ...x } of JSON.parse(String(rows)) as Row[]) {
      const items = visible(db, 'session_items', org).filter((r) => r['session_id'] === s);
      const original = items.find((r) => r['item_version_id'] === retake_of_item);
      if (original === undefined) continue;
      const format = table(db, 'item_versions').find((r) => r['id'] === retake_of_item)?.['format'];
      if (format !== 'voice') guard('only a voice answer is retaken');
      if (
        original['attempt'] !== 1 ||
        original['section_id'] !== x['section_id'] ||
        original['position'] !== x['position']
      )
        guard('a retake takes the section and position of its first attempt');
      if (original['served_at'] == null || String(x['served_at']) < String(original['served_at']))
        guard('a retake is served after its first attempt');
      const before = table(db, 'session_items').length;
      insertUnique(
        db,
        'session_items',
        {
          ...{ id: fakeId(db), org_id: org, session_id: s, attempt: 2 },
          ...{ retake_of: original['id'], ...x },
        },
        [
          ['org_id', 'session_id', 'item_version_id'],
          ['org_id', 'session_id', 'section_id', 'position', 'attempt'],
          ['retake_of'],
        ],
      );
      // The guard runs after an insert: a repeated row, which ON CONFLICT skips, is not checked again.
      const added = table(db, 'session_items').length > before;
      const question = questionOf(db, x['item_version_id']);
      if (added && items.some((r) => questionOf(db, r['item_version_id']) === question))
        guard('a retake asks a new question');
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
        attempt: r['attempt'] ?? 1,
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
  [SQL.storedPictures]: (db, [org, s, keys]) =>
    visible(db, 'media_objects', org)
      .filter((r) => r['session_id'] === s)
      .filter((r) => (JSON.parse(String(keys)) as string[]).includes(String(r['r2_key'])))
      .map((r) => ({ r2_key: r['r2_key'] })),
  [SQL.insertMedia]: (db, [org, s, key, sha, bytes]) => {
    if (key !== `media/${String(org)}/${String(s)}/start_photo.jpg`) guard('media key');
    if (!/^[0-9a-f]{64}$/.test(String(sha)) || !(Number(bytes) >= 1 && Number(bytes) <= 1_500_000))
      throw pgError('23514', 'media_objects check');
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
  // media_objects_guard (m3b_runtime §3): the key of a recording is built from its served voice item row.
  [SQL.insertVoice]: (db, [org, s, rows]) => {
    for (const x of JSON.parse(String(rows)) as Row[]) {
      const item = visible(db, 'session_items', org).find(
        (r) => r['id'] === x['session_item_id'] && r['session_id'] === s,
      );
      const format = table(db, 'item_versions').find((r) => r['id'] === item?.['item_version_id']);
      if (item?.['served_at'] == null || format?.['format'] !== 'voice')
        throw pgError('23503', 'served voice item');
      const place = [item['section_id'], item['position'], item['attempt'] ?? 1].map(String);
      const key = `media/${String(org)}/${String(s)}/voice/${place.join('-')}.webm`;
      if (x['r2_key'] !== key) guard('the media key does not match its org, session and kind');
      if (Number(x['bytes']) < 1) throw pgError('23514', 'bytes');
      insertUnique(
        db,
        'media_objects',
        {
          ...{ id: fakeId(db), org_id: org, session_id: s, kind: 'voice_answer_audio' },
          ...{ blurred_on_device: null, ...x },
        },
        [['session_item_id'], ['r2_key']],
      );
    }
    return [];
  },
  [SQL.voiceDiffers]: (db, [org, s, rows]) => {
    const stored = visible(db, 'media_objects', org).filter((r) => r['session_id'] === s);
    const differs = (JSON.parse(String(rows)) as Row[]).filter((x) => {
      const m = stored.find((r) => r['session_item_id'] === x['session_item_id']);
      return m !== undefined && (m['sha256'] !== x['sha256'] || m['bytes'] !== x['bytes']);
    });
    return [{ n: differs.length }];
  },
  [SQL.insertDiary]: (db, [org, s, rows]) => {
    for (const x of JSON.parse(String(rows)) as Row[]) {
      insertUnique(db, 'diary_entries', { org_id: org, session_id: s, ...x }, [
        ['org_id', 'session_id', 'seq'],
      ]);
    }
    return [];
  },
  [SQL.insertNudges]: (db, [org, s, rows]) => {
    for (const x of JSON.parse(String(rows)) as Row[]) {
      if (x['corrected_at'] != null && String(x['corrected_at']) < String(x['shown_at']))
        throw pgError('23514', 'nudges check');
      insertUnique(db, 'nudges', { org_id: org, session_id: s, ...x }, [
        ['org_id', 'session_id', 'nudge_no'],
      ]);
    }
    return [];
  },
  [SQL.withdrawalRequested]: (db, [org, inv]) =>
    visible(db, 'withdrawal_requests', org)
      .filter((r) => r['invitation_id'] === inv)
      .map(() => ({ one: 1 })),
  // withdrawal_requests_guard as the mirror meets it: the stage is the session row's; a repeated request is a no-op.
  [SQL.insertWithdrawal]: (db, [org, inv, at]) => {
    if (requestOf(db, org, inv) !== undefined) return [];
    const session = visible(db, 'sessions', org).find((r) => r['invitation_id'] === inv);
    const stage = stageOf(session?.['state']);
    if (stage === null) guard('no withdrawal at this stage');
    insertUnique(
      db,
      'withdrawal_requests',
      { org_id: org, invitation_id: inv, stage, requested_at: at ?? 'now' },
      [['org_id', 'invitation_id']],
    );
    return [];
  },
  [SQL.insertWithdrawnConsent]: (db, [org, inv]) => {
    const consents = visible(db, 'consents', org).filter((r) => r['invitation_id'] === inv);
    if (consents.some((r) => r['event'] === 'withdrawn')) return [];
    if (requestOf(db, org, inv) === undefined) guard('the withdrawal is requested first');
    insertUnique(
      db,
      'consents',
      { org_id: org, invitation_id: inv, event: 'withdrawn', id: fakeId(db) },
      [['org_id', 'invitation_id', 'event']],
    );
    return [];
  },
  [SQL.withdrawInvitation]: (db, [org, id]) => {
    for (const r of visible(db, 'invitations', org)) {
      if (r['id'] !== id || !['otp_verified', 'started'].includes(String(r['status']))) continue;
      const session = table(db, 'sessions').find((s) => s['invitation_id'] === id);
      if (session?.['state'] !== 'withdrawn') guard('the mirror may only set submitted');
      r['status'] = 'withdrawn';
    }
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
      if (['expired', 'revoked', 'withdrawn', 'blocked_age'].includes(String(r['status'])))
        guard('the invitation is in a terminal state');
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
  commitChecks(work);
  db.tables = work.tables;
  db.seq = work.seq;
  return out;
};

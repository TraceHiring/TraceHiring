// A published package-3 test with a voice section on the real schema, and the sessions of world-v3 with its real ids
// (specs/m3b-candidate-experience.md §3.4). The version is written on the operator path as rls_m3b_items_voice does: an inline
// MCQ section (2 items) and a voice section drawing 2 of 4 pool items. The messages are the unit tests' own, so what the fake
// database accepts is what the real one is asked. Synthetic data only.
import { randomBytes } from 'node:crypto';
import type {
  SessionMirrorMessageV2,
  SessionProgressMessage,
  SessionWithdrawnMessage,
} from '@trace/shared/contracts/candidate';
import { MemoryEvidence } from '../src/integrity/world.test-helpers.js';
import { sha256Hex } from '../src/mirror/evidence.js';
import {
  START,
  V3,
  progressV3,
  sessionWorldV3,
  withdrawnV3,
} from '../src/mirror/world-v3.test-helpers.js';
import { startAsCandidate } from './candidate.js';
import { newId, type Harness } from './harness.js';

const hex = (n: number): string => randomBytes(n).toString('hex');
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const receipt = (): string => Array.from(randomBytes(8), (b) => CROCKFORD[b % 32]).join('');

type Name = keyof typeof V3;
export interface VoiceTest {
  org: string;
  workspace: string;
  test: string;
  notice: string;
  /** The real id of each name of world-v3, but for the ones a session makes of its own. */
  ids: Partial<Record<Name, string>>;
}

const LIVE_DIGEST =
  "select encode(sha256(convert_to(coalesce(string_agg(x.l, E'\\n' order by x.l collate \"C\"), ''), 'UTF8')), 'hex') as d " +
  "from (select s.id::text || ':' || i.id::text as l from public.sections as s " +
  'join public.pool_items as pi on pi.org_id = s.org_id and pi.pool_id = s.pool_id ' +
  "join public.item_versions as i on i.org_id = pi.org_id and i.id = pi.item_version_id and i.status = 'approved' " +
  "where s.test_version_id = $1 union all select s.id::text || ':' || i.id::text from public.sections as s " +
  'join public.item_versions as i on i.org_id = s.org_id and i.section_id = s.id ' +
  'where s.test_version_id = $1 and s.pool_id is null) as x';

export const seedVoiceTest = async (h: Harness, org: string): Promise<VoiceTest> => {
  const q = (text: string, params: readonly (string | number | null)[]) =>
    h.admin.unsafe<Record<string, unknown>[]>(text, params as string[]);
  const [workspace, test, tv, pool, sM, sV] = Array.from({ length: 6 }, newId) as [
    ...[string, string, string],
    ...[string, string, string],
  ];
  await q(
    "insert into public.orgs (id, kind, name, slug) values ($1, 'customer', 'Jobs DB test voice', $2)",
    [org, `jobs-dbtest-${hex(6)}`],
  );
  // Notice version 2 needs it (M3b B-31).
  await q(
    "update public.org_policies set grievance_contact = 'grievance@example.test' where org_id = $1",
    [org],
  );
  await q(
    "insert into public.workspaces (id, org_id, name, kind, is_default) values ($1, $2, 'Default', 'default', true)",
    [workspace, org],
  );
  await q(
    "insert into public.tests (id, org_id, workspace_id, name) values ($1, $2, $3, 'Synthetic voice test')",
    [test, org, workspace],
  );
  const approver = newId();
  const voiceItem = async (n: number): Promise<string> => {
    const [item, version] = [newId(), newId()];
    await q(
      "insert into public.items (id, org_id, workspace_id, format, skill_key) values ($1, $2, $3, 'voice', 'spoken_english')",
      [item, org, workspace],
    );
    await q(
      'insert into public.item_versions (id, org_id, item_id, format, stem, skill_key, difficulty, prep_seconds, ' +
        "max_answer_seconds, content_sha256) values ($1, $2, $3, 'voice', $4, 'spoken_english', 0.50, 30, 90, $5)",
      [version, org, item, `[synthetic] Voice prompt ${n}`, hex(32)],
    );
    await q("update public.item_versions set status = 'in_review' where id = $1", [version]);
    await q("update public.item_versions set status = 'approved', approved_by = $2 where id = $1", [
      version,
      approver,
    ]);
    return version;
  };
  const voice = [await voiceItem(1), await voiceItem(2), await voiceItem(3), await voiceItem(4)];
  await q(
    "insert into public.pools (id, org_id, workspace_id, name, format) values ($1, $2, $3, 'Voice pool', 'voice')",
    [pool, org, workspace],
  );
  for (const v of voice) {
    await q(
      'insert into public.pool_items (org_id, pool_id, item_version_id) values ($1, $2, $3)',
      [org, pool, v],
    );
  }
  await q(
    'insert into public.test_versions (id, org_id, test_id, version_no, total_time_seconds, quality_cutoff) ' +
      'values ($1, $2, $3, 1, 3600, 40)',
    [tv, org, test],
  );
  const section =
    'insert into public.sections (id, org_id, test_version_id, position, name, format, weight, pool_id, draw_count, ' +
    'navigation) values ($1, $2, $3, $4::int, $5, $6::public.section_format, 50, $7, $8::int, $9)';
  await q(section, [sM, org, tv, 1, 'Choices', 'mcq', null, null, 'free']);
  await q(section, [sV, org, tv, 2, 'Speaking', 'voice', pool, 2, 'forward_only']);
  const mcq = async (position: number, key: string): Promise<string> => {
    const id = newId();
    const options = ['a', 'b', 'c'].map((o) => ({ id: o, text: o.toUpperCase() }));
    await q(
      'insert into public.item_versions (id, org_id, section_id, format, position, stem, options, content_sha256) ' +
        "values ($1, $2, $3, 'mcq', $4::int, $5, $6::text::jsonb, $7)",
      [id, org, sM, position, `[synthetic] Choice ${position}`, JSON.stringify(options), hex(32)],
    );
    await q(
      "insert into public.item_answer_keys (org_id, item_version_id, format, key) values ($1, $2, 'mcq', $3::text::jsonb)",
      [org, id, JSON.stringify({ option_id: key })],
    );
    return id;
  };
  const [m1, m2] = [await mcq(1, 'b'), await mcq(2, 'c')];
  await q(
    "update public.ruleset_versions as r set preset_key = 'standard', settings = (select p.preset_values " +
      "from public.integrity_presets as p where p.preset_key = 'standard' and p.version = 1) " +
      'where r.id = (select v.ruleset_version_id from public.test_versions as v where v.id = $1)',
    [tv],
  );
  const [digest] = await q(LIVE_DIGEST, [tv]);
  await q(
    "update public.test_versions set status = 'published', content_sha256 = $2, snapshot_digest = $3 where id = $1",
    [tv, hex(32), String(digest?.['d'])],
  );
  const [pins] = await q(
    'select ruleset_version_id::text as ruleset, notice_version_id::text as notice, package_version::int as pkg ' +
      'from public.test_versions where id = $1',
    [tv],
  );
  if (pins?.['pkg'] !== 3) throw new Error('db-test: a voice section must publish package 3');
  return {
    ...{ org, workspace, test, notice: String(pins['notice']) },
    ids: {
      ...{ org, testVersion: tv, ruleset: String(pins['ruleset']), sM, sV, m1, m2 },
      ...{ v1: voice[0]!, v2: voice[1]!, v3: voice[2]!, v4: voice[3]! },
    },
  };
};

export interface VoiceSession {
  invitation: string;
  session: string;
  evidence: MemoryEvidence;
  message: SessionMirrorMessageV2;
  progress(
    kind: SessionProgressMessage['kind'],
    patch?: Partial<SessionProgressMessage>,
  ): SessionProgressMessage;
  withdrawn(patch?: Partial<SessionWithdrawnMessage>): SessionWithdrawnMessage;
  /** A synthetic value of world-v3 (a patch, an expected row) with this session's real ids. */
  real<T>(value: T): T;
}

/** One invitation brought to `started` (or `otp_verified`) by the real roles, with the messages of world-v3 for it. */
export const startVoiceSession = async (
  h: Harness,
  t: VoiceTest,
  o: {
    stopAt?: 'otp_verified';
    extraTimePct?: number;
    /** The member who approves more than the automatic amount. */
    approver?: string;
    patch?: Partial<SessionMirrorMessageV2>;
  } = {},
): Promise<VoiceSession> => {
  const [invitation, consent] = [newId(), newId()];
  const { testVersion, ruleset } = t.ids;
  if (testVersion === undefined || ruleset === undefined) throw new Error('db-test: no version');
  await h.admin.unsafe(
    'insert into public.invitations (id, org_id, workspace_id, test_id, test_version_id, candidate_label, ' +
      'contact_email, link_token_hash, adult_confirmed_by_inviter, status, expires_at) values ($1, $2, $3, $4, $5, ' +
      "'Candidate 0', $6, $7, true, 'created', '2030-01-01 00:00:00+00')",
    [invitation, t.org, t.workspace, t.test, testVersion, `c-${hex(5)}@example.test`, hex(32)],
  );
  const session = await startAsCandidate(h, {
    ...{ org: t.org, invitation, consent, testVersion, ruleset, notice: t.notice },
    ...{ renderedSha256: hex(32), startedAt: o.stopAt === undefined ? START : null },
    ...(o.extraTimePct === undefined ? {} : { extraTimePct: o.extraTimePct }),
    ...(o.approver === undefined ? {} : { approver: o.approver }),
  });
  const ids: Partial<Record<Name, string>> = {
    ...t.ids,
    ...{ session, invitation, consent, stream: newId() },
  };
  const real = <T>(value: T): T => {
    let text = JSON.stringify(value);
    for (const [name, id] of Object.entries(ids)) text = text.replaceAll(V3[name as Name], id);
    return JSON.parse(text) as T;
  };
  const w = await sessionWorldV3(o.patch === undefined ? {} : { patch: o.patch });
  w.message.receiptRef = receipt();
  const evidence = new MemoryEvidence();
  const sha: Record<string, string> = {};
  for (const [key, object] of w.evidence.objects) {
    const body = new TextDecoder().decode(object.bytes).replaceAll(V3.session, session);
    evidence.put(real(key), body);
    sha[real(key)] = await sha256Hex(body);
  }
  const message = real(w.message);
  message.evidence.finalSha256 = sha[message.evidence.finalKey] ?? '';
  message.evidence.eventsSha256 = sha[message.evidence.eventsKey] ?? '';
  return {
    ...{ invitation, session, evidence, message, real },
    progress: (kind, patch) => real(progressV3(w, kind, patch)),
    withdrawn: (patch) => real(withdrawnV3(w, patch)),
  };
};

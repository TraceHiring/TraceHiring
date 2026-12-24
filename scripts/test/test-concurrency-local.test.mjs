import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  LEVELS,
  WORKER_USER,
  cancelSql,
  cancelVerdict,
  demoteSql,
  draftInsertSql,
  draftSetupSql,
  draftVerdict,
  draftWorkerSetupSql,
  draftsSql,
  importBatchSql,
  importCountsSql,
  importSetupSql,
  ownersSql,
  pasteDraftSaveSql,
  pasteRulesSql,
  pasteSettingsSql,
  pasteSetupSql,
  pasteVerdict,
  setupSql,
  M2_SCENARIOS,
  bookSql,
  claimBookSql,
  claimHoldSql,
  claimProbeSql,
  claimStateSql,
  claimVerdict,
  dupSetupSql,
  dupStateSql,
  dupVerdict,
  ingestRowJson,
  ingestSql,
  raceMoveSql,
  holdSlotsSql,
  releaseHoldSql,
  movesWaitingSql,
  RACE_ROUNDS,
  swapSetupSql,
  swapStateSql,
  swapVerdict,
  seatSetupSql,
  seatVerdict,
  seatsSql,
  M3A_SCENARIOS,
  consentHoldSql,
  consentInsertSql,
  consentReadySql,
  consentSetupSql,
  consentStateSql,
  consentVerdict,
  consentsWaitingSql,
  upFrontVerdict,
  verdict,
  waitingSql,
  DECISIONS,
  M3B_SCENARIOS,
  M4_SCENARIOS,
  M5_SCENARIOS,
  RACE_HELPERS,
  SCORING_WRITES,
  cardStateSql,
  finishCardSql,
  waitingCardSql,
  WITHDRAWAL_PAIRS,
  agedSql,
  asCandidateSql,
  asJobSql,
  askSql,
  decisionStateSql,
  decisionVerdict,
  finalMirrorSql,
  leasesOverSql,
  main,
  pairVerdict,
  reminderRunSql,
  remindersSetupSql,
  remindersStateSql,
  remindersVerdict,
  scoredSql,
  scoringSql,
  servedItemSql,
  sessionInsertSql,
  startMirrorSql,
  startedSql,
  targetOf,
  withdrawSql,
  withdrawalStateSql,
} from '../test-concurrency-local.mjs';

describe('test-concurrency-local (M0B-DB-5)', () => {
  it('runs both isolation levels, READ COMMITTED first', () => {
    expect(LEVELS).toEqual(['read committed', 'repeatable read']);
  });

  it('builds SQL only from validated ids and a fixed isolation level', () => {
    const orgId = randomUUID();
    const userId = randomUUID();
    const sql = demoteSql({ isolation: 'repeatable read', orgId, userId, marker: 'A_UPDATED' });
    expect(sql).toContain('begin isolation level repeatable read;');
    expect(sql).toContain(`user_id = '${userId}'`);
    expect(sql).toContain('\\echo A_UPDATED');
    expect(() => demoteSql({ isolation: 'serializable', orgId, userId, marker: 'x' })).toThrow();
    expect(() =>
      demoteSql({ isolation: 'read committed', orgId: "x' or true --", userId, marker: 'x' }),
    ).toThrow();
    expect(() => ownersSql("'; drop table x; --")).toThrow();
    expect(waitingSql("'; drop table x; --")).not.toContain('drop');
  });

  it('creates synthetic users with example.test addresses and refuses a bad suffix', () => {
    const sql = setupSql({ ownerA: randomUUID(), ownerB: randomUUID(), suffix: '0a1b2c3d' });
    expect(sql).toMatch(/p-conc-a-0a1b2c3d@example\.test/);
    expect(sql).toContain("'{org_owner,admin}'");
    expect(() => setupSql({ ownerA: randomUUID(), ownerB: randomUUID(), suffix: "x'" })).toThrow();
  });

  it('outside READ COMMITTED, passes only when the change is refused and both owners stay', () => {
    expect(upFrontVerdict({ refused: true, owners: 2 })).toBeNull();
    expect(upFrontVerdict({ refused: false, owners: 1 })).toMatch(/was not refused/);
    expect(upFrontVerdict({ refused: true, owners: 1 })).toMatch(/1 active owners, not 2/);
  });

  it('passes only when the first commits, the second is refused and one owner is left', () => {
    expect(verdict({ firstErrored: false, secondErrored: true, owners: 1 })).toBeNull();
    expect(verdict({ firstErrored: false, secondErrored: false, owners: 0 })).toBe(
      'the second demotion was not refused',
    );
    expect(verdict({ firstErrored: true, secondErrored: true, owners: 2 })).toBe(
      'the first demotion failed',
    );
    expect(verdict({ firstErrored: false, secondErrored: true, owners: 0 })).toMatch(
      /0 active owners/,
    );
  });
});

describe('test-concurrency-local: a draft save during a settings write (M1 R5-71, M1-p review)', () => {
  it('builds SQL only from validated ids and markers', () => {
    const owner = randomUUID();
    const versionId = randomUUID();
    const rulesetId = randomUUID();
    const setup = pasteSetupSql({ owner, suffix: '0a1b2c3d' });
    expect(setup).toMatch(/p-conc-paste-0a1b2c3d@example\.test/);
    expect(setup).toContain("preset_key = 'standard'");
    expect(() => pasteSetupSql({ owner, suffix: "x'" })).toThrow();
    const settings = pasteSettingsSql({ owner, rulesetId, marker: 'A_SETTINGS' });
    expect(settings).toContain('begin isolation level read committed;');
    expect(settings).toContain(`'${rulesetId}'`);
    expect(settings).toContain("p.preset_key = 'strict'");
    expect(settings).toContain('\\echo A_SETTINGS');
    expect(() => pasteSettingsSql({ owner, rulesetId: "x' or true", marker: 'x' })).toThrow();
    const save = pasteDraftSaveSql({ owner, versionId, marker: 'B_SAVED' });
    expect(save).toContain('public.save_test_draft');
    expect(save).toContain(`'${versionId}'`);
    expect(() => pasteDraftSaveSql({ owner, versionId, marker: "x'" })).toThrow();
    expect(() => pasteRulesSql("'; drop table x; --")).toThrow();
  });

  it('passes only when the save waited, both committed and the written section follows the new setting', () => {
    const ok = { waited: true, settingsErrored: false, saveErrored: false, rules: 'blocked' };
    expect(pasteVerdict(ok)).toBeNull();
    expect(pasteVerdict({ ...ok, waited: false })).toMatch(/did not wait/);
    expect(pasteVerdict({ ...ok, settingsErrored: true })).toMatch(/settings write failed/);
    expect(pasteVerdict({ ...ok, saveErrored: true })).toMatch(/save failed/);
    expect(pasteVerdict({ ...ok, rules: 'allowed_logged' })).toMatch(/stale/);
  });
});

describe('test-concurrency-local: import cancel during a batch (M1 DB review H1)', () => {
  it('builds SQL only from validated ids, row numbers and markers', () => {
    const owner = randomUUID();
    const jobId = randomUUID();
    const setup = importSetupSql({ owner, suffix: '0a1b2c3d' });
    expect(setup).toMatch(/p-conc-imp-0a1b2c3d@example\.test/);
    expect(setup).toContain('public.import_item_batch');
    expect(() => importSetupSql({ owner, suffix: "x'" })).toThrow();
    const batch = importBatchSql({ owner, jobId, rowNo: 3, marker: 'A_BATCHED' });
    expect(batch).toContain('begin isolation level read committed;');
    expect(batch).toContain(`'${jobId}'`);
    expect(batch).toContain('"rowNo": 3');
    expect(batch).toContain('\\echo A_BATCHED');
    expect(() => importBatchSql({ owner, jobId, rowNo: '3; drop', marker: 'x' })).toThrow();
    expect(() => importBatchSql({ owner, jobId, rowNo: 3, marker: "x'" })).toThrow();
    expect(cancelSql({ owner, jobId, marker: 'B_CANCELLED' })).toContain(
      "set status = 'cancelled'",
    );
    expect(() => cancelSql({ owner: "x' or true --", jobId, marker: 'x' })).toThrow();
    expect(() => importCountsSql("'; drop table x; --")).toThrow();
  });

  it('passes only when the cancel waited, both committed and the counts match the stored rows', () => {
    const ok = { waited: true, batchErrored: false, cancelErrored: false, counts: 'cancelled|2|2' };
    expect(cancelVerdict(ok)).toBeNull();
    expect(cancelVerdict({ ...ok, waited: false })).toMatch(/did not wait/);
    expect(cancelVerdict({ ...ok, batchErrored: true })).toMatch(/batch failed/);
    expect(cancelVerdict({ ...ok, cancelErrored: true })).toMatch(/cancel failed/);
    expect(cancelVerdict({ ...ok, counts: 'cancelled|1|2' })).toMatch(
      /1 error rows .* 2 are stored/,
    );
    expect(cancelVerdict({ ...ok, counts: 'validating|0|2' })).toMatch(/not cancelled/);
  });
});

describe('test-concurrency-local: two deliveries of a count-1 drafting job (M1 DB review M1)', () => {
  it('builds SQL only from validated ids and markers', () => {
    const owner = randomUUID();
    const setup = draftSetupSql({ owner, suffix: '0a1b2c3d' });
    expect(setup).toMatch(/p-conc-draft-0a1b2c3d@example\.test/);
    expect(setup).toMatch(/'mcq', 'verbal', 0\.50, 1,/);
    expect(setup).not.toContain('trace_authoring_worker');
    expect(() => draftSetupSql({ owner, suffix: 'zz' })).toThrow();
    const worker = draftWorkerSetupSql({
      orgId: randomUUID(),
      wsId: randomUUID(),
      jobId: randomUUID(),
    });
    expect(worker).toContain("set_config('role', 'trace_authoring_worker', true)");
    expect(worker).toContain("set status = 'running'");
    expect(() =>
      draftWorkerSetupSql({ orgId: 'x', wsId: randomUUID(), jobId: randomUUID() }),
    ).toThrow();
    expect(WORKER_USER).toBe('supabase_admin');
    const ids = { orgId: randomUUID(), jobId: randomUUID(), itemId: randomUUID() };
    const insert = draftInsertSql({ ...ids, shaChar: 'c', marker: 'A_DRAFTED' });
    expect(insert).toContain('begin isolation level read committed;');
    expect(insert).toContain("set_config('role', 'trace_authoring_worker', true)");
    expect(insert).toContain(`'${ids.itemId}'`);
    expect(insert).toContain("repeat('c', 64)");
    expect(() => draftInsertSql({ ...ids, shaChar: "c'", marker: 'x' })).toThrow();
    expect(() => draftInsertSql({ ...ids, itemId: 'nope', shaChar: 'c', marker: 'x' })).toThrow();
    expect(() => draftsSql("'; drop table x; --")).toThrow();
  });

  it('passes only when the second delivery waited, was refused, one draft is stored and the job still runs', () => {
    const ok = { waited: true, firstErrored: false, secondErrored: true, state: 'running|1' };
    expect(draftVerdict(ok)).toBeNull();
    expect(draftVerdict({ ...ok, waited: false })).toMatch(/did not wait/);
    expect(draftVerdict({ ...ok, firstErrored: true })).toMatch(/first delivery failed/);
    expect(draftVerdict({ ...ok, secondErrored: false, state: 'running|2' })).toMatch(
      /was not refused/,
    );
    expect(draftVerdict({ ...ok, state: 'running|2' })).toMatch(/2 drafts, not 1/);
    // Database review L3: the refusal text is shared with "job not running"; a job that ended is a failure.
    expect(draftVerdict({ ...ok, state: 'completed|1' })).toBe('the job is completed, not running');
    expect(draftsSql(randomUUID())).toContain('from public.ai_draft_jobs as j');
  });
});

describe('test-concurrency-local: two bookings on the last seat (M2 AT-M2-08, I-M2-3)', () => {
  it('runs after the M1 scenarios', () => {
    expect(M2_SCENARIOS.map((s) => s.name)).toEqual([
      'last seat of a slot',
      'two messaging claims at once',
      'phone duplicate across two uploads',
      'opposite reschedules at once',
    ]);
  });

  it('builds the setup from a validated owner and suffix: a published 10x pool version, a one-seat slot', () => {
    const owner = randomUUID();
    const setup = seatSetupSql({ owner, suffix: '0a1b2c3d' });
    expect(setup).toMatch(/p-conc-seat-0a1b2c3d@example\.test/);
    expect(setup).toContain('generate_series(1, 10)');
    expect(setup).toContain("'scheduled'");
    expect(setup).toMatch(
      /capacity\) values \(:'org_id', :'drive_id', now\(\) \+ interval '2 days', 1\)/,
    );
    for (const k of ['ORG', 'SLOT', 'CANDA', 'CANDB']) expect(setup).toContain(`'${k} ' ||`);
    expect(setup).not.toMatch(/@(?!example\.test)/);
    expect(() => seatSetupSql({ owner, suffix: 'zz' })).toThrow();
    expect(() => seatSetupSql({ owner: 'x', suffix: '0a1b2c3d' })).toThrow();
  });

  it('books as the org owner under READ COMMITTED, from validated ids and a marker', () => {
    const ids = {
      owner: randomUUID(),
      orgId: randomUUID(),
      driveId: randomUUID(),
      slotId: randomUUID(),
      candidateId: randomUUID(),
    };
    const sql = bookSql({ ...ids, marker: 'A_BOOKED' });
    expect(sql).toContain('begin isolation level read committed;');
    expect(sql).toContain("set_config('role', 'authenticated', true)");
    expect(sql).toContain(`'${ids.slotId}'`);
    expect(sql).toContain(`'${ids.candidateId}'`);
    expect(sql).toContain('\\echo A_BOOKED');
    expect(() => bookSql({ ...ids, slotId: 'nope', marker: 'A_BOOKED' })).toThrow();
    expect(() => bookSql({ ...ids, marker: 'a;b' })).toThrow();
    expect(seatsSql(ids.slotId)).toContain('from public.slots as s');
    expect(() => seatsSql("'; drop table x; --")).toThrow();
  });

  it('passes only when the second booking waited, was refused as full, and the slot holds one booking', () => {
    const ok = { waited: true, firstErrored: false, secondRefusedFull: true, seats: '1|1' };
    expect(seatVerdict(ok)).toBeNull();
    expect(seatVerdict({ ...ok, waited: false })).toMatch(/did not wait/);
    expect(seatVerdict({ ...ok, firstErrored: true })).toMatch(/first booking failed/);
    expect(seatVerdict({ ...ok, secondRefusedFull: false, seats: '2|2' })).toMatch(
      /not refused as full/,
    );
    expect(seatVerdict({ ...ok, seats: '1|2' })).toMatch(/booked 1, invitations 2/);
  });
});

// DC-M2-4 (specs/m2-scheduling-invites.md §8, R5-9; ADR-031 amendment 1): the cron claim is FOR UPDATE SKIP LOCKED
// in one transaction with unprepared statements, so a second claim during a first never waits and never takes a row
// the first holds.
describe('test-concurrency-local: two messaging claims at once (M2 DC-M2-4)', () => {
  const ids = () => ({
    owner: randomUUID(),
    orgId: randomUUID(),
    driveId: randomUUID(),
    slotId: randomUUID(),
    candidateId: randomUUID(),
  });

  it('commits one booking, so the planner leaves the org one due invite message', () => {
    const sql = claimBookSql(ids());
    expect(sql).toContain('begin isolation level read committed;');
    expect(sql.trimEnd().endsWith('commit;')).toBe(true);
    expect(() => claimBookSql({ ...ids(), slotId: 'nope' })).toThrow();
  });

  it('claims as the messaging worker in one transaction, the first held open after its marker', () => {
    const { orgId } = ids();
    const hold = claimHoldSql({ orgId, marker: 'A_CLAIMED' });
    expect(hold).toContain('begin isolation level read committed;');
    expect(hold).toContain('set local role trace_messaging_worker;');
    expect(hold).toContain('private.claim_due_messages(now(), 1000)');
    expect(hold).toContain(`'${orgId}'`);
    expect(hold).toContain('\\echo A_CLAIMED');
    expect(hold).not.toMatch(/^\s*(commit|rollback|end)\s*;/im);
    const probe = claimProbeSql({ orgId });
    expect(probe).toContain("set statement_timeout = '5s';");
    expect(probe).toContain('set local role trace_messaging_worker;');
    expect(probe.trimEnd().endsWith('commit;')).toBe(true);
    expect(() => claimHoldSql({ orgId, marker: 'a;b' })).toThrow();
    expect(() => claimProbeSql({ orgId: "'; drop table x; --" })).toThrow();
    expect(claimStateSql(orgId)).toContain('from public.outbound_messages as m');
    expect(() => claimStateSql('x')).toThrow();
  });

  it('passes only when the first took every due row, the second took none without waiting, each row has its claim', () => {
    const ok = { dueBefore: '1', held: '1', probe: '0', probeErrored: false, state: '0|1|1' };
    expect(claimVerdict(ok)).toBeNull();
    expect(claimVerdict({ ...ok, dueBefore: '0' })).toMatch(/no due message/);
    expect(claimVerdict({ ...ok, probeErrored: true })).toMatch(/waited or failed/);
    expect(claimVerdict({ ...ok, held: '0' })).toMatch(/first claim took 0 of 1/);
    expect(claimVerdict({ ...ok, probe: '1' })).toMatch(/second claim took 1/);
    expect(claimVerdict({ ...ok, state: '0|1|0' })).toMatch(/claim ids 0/);
  });
});

// R2-22, AT-M2-03 (M2-REV-8): a phone duplicate across two concurrent uploads. The first ingest holds the drive+phone
// tests-row lock (invitation_seq, before the phone advisory lock) until it commits; the second waits, then is held as phone_shared, so exactly one row is invited.
describe('test-concurrency-local: a phone duplicate across two uploads (M2 R2-22)', () => {
  const owner = randomUUID();
  const suffix = '0a1b2c3d';

  it('builds synthetic pre-encrypted rows that share a phone and differ in email', () => {
    const a = JSON.parse(ingestRowJson({ suffix, person: 'p1', phone: 'ph1' }));
    const b = JSON.parse(ingestRowJson({ suffix, person: 'p2', phone: 'ph1' }));
    expect(a.phoneBidx).toBe(b.phoneBidx);
    expect(a.emailBidx).not.toBe(b.emailBidx);
    expect(a.linkTokenHash).not.toBe(b.linkTokenHash);
    for (const h of [a.emailBidx, a.phoneBidx, a.fingerprint, a.linkTokenHash])
      expect(h).toMatch(/^[0-9a-f]{64}$/);
    for (const c of [a.fullNameCt, a.emailCt, a.phoneCt])
      expect(c).toMatch(/^v1\.1\.[A-Za-z0-9_-]+$/);
    expect(a.emailHint).toMatch(/^[a-z0-9]•••@[a-z0-9.-]+$/);
    expect(a.phoneHint).toMatch(/^••••[0-9]{4}$/);
    expect(a.confirmPhoneDuplicate).toBe(false);
    expect(JSON.stringify(a)).not.toMatch(/@(?!example\.test)/);
    expect(() => ingestRowJson({ suffix, person: "p1'", phone: 'ph1' })).toThrow();
    expect(() => ingestRowJson({ suffix: 'zz', person: 'p1', phone: 'ph1' })).toThrow();
    expect(() => ingestRowJson({ suffix, person: 'p1', phone: 'ph1', rowNo: 0 })).toThrow();
  });

  it('sets up room for both rows and two open uploads on the seat drive', () => {
    const setup = dupSetupSql({ owner, suffix });
    expect(setup).toContain("update public.slots set capacity = 5 where id = :'slot_id';");
    expect(setup.match(/insert into public\.invite_uploads/g)).toHaveLength(2);
    for (const k of ['ORG', 'DRIVE', 'UPA', 'UPB']) expect(setup).toContain(`'${k} ' ||`);
    expect(() => dupSetupSql({ owner: 'x', suffix })).toThrow();
  });

  it('ingests as the org owner in one transaction under READ COMMITTED, left open after the marker', () => {
    const uploadId = randomUUID();
    const rowJson = ingestRowJson({ suffix, person: 'p1', phone: 'ph1' });
    const sql = ingestSql({ owner, uploadId, rowJson, tag: 'A', marker: 'A_INGESTED' });
    expect(sql).toContain('begin isolation level read committed;');
    expect(sql).toContain("set_config('role', 'authenticated', true)");
    expect(sql).toContain(`public.ingest_invite_batch('${uploadId}', '[${rowJson}]'::jsonb)`);
    expect(sql).toContain("'RESA '");
    expect(sql).toContain('\\echo A_INGESTED');
    expect(sql).not.toMatch(/^\s*(commit|rollback|end)\s*;/im);
    expect(() => ingestSql({ owner, uploadId, rowJson, tag: 'C', marker: 'A_INGESTED' })).toThrow();
    expect(() =>
      ingestSql({ owner, uploadId, rowJson: "x'", tag: 'A', marker: 'A_INGESTED' }),
    ).toThrow();
    expect(() =>
      ingestSql({ owner, uploadId: 'nope', rowJson, tag: 'A', marker: 'A_INGESTED' }),
    ).toThrow();
    expect(() => ingestSql({ owner, uploadId, rowJson, tag: 'A', marker: 'a;b' })).toThrow();
    expect(dupStateSql(uploadId)).toContain('from public.invite_upload_errors as e');
    expect(() => dupStateSql('x')).toThrow();
  });

  it('passes only when the second waited, neither failed, one row was invited and the other held, one of each stored', () => {
    const ok = {
      waited: true,
      firstErrored: false,
      secondErrored: false,
      first: 'invited|false',
      second: 'phone_shared|true',
      state: '1|1',
    };
    expect(dupVerdict(ok)).toBeNull();
    expect(dupVerdict({ ...ok, firstErrored: true })).toMatch(/first upload failed/);
    expect(dupVerdict({ ...ok, waited: false })).toMatch(/did not wait/);
    expect(dupVerdict({ ...ok, secondErrored: true })).toMatch(/second upload failed/);
    expect(dupVerdict({ ...ok, first: 'none' })).toMatch(/first upload row was none/);
    expect(dupVerdict({ ...ok, second: 'invited|false', state: '2|0' })).toMatch(
      /not held as phone_shared/,
    );
    expect(dupVerdict({ ...ok, state: '2|1' })).toMatch(/2 live phone invitations and 1 held/);
    expect(dupVerdict({ ...ok, state: '1|0' })).toMatch(/1 live phone invitations and 0 held/);
  });
});

// R2-22 (M2-REV-8): opposite reschedules A->B and B->A, both blocked behind a holder's FOR NO KEY UPDATE on both slots,
// then released together, repeated. The slots lock in id order (invitations_book) but the FK check key-shares the target
// first: on the old guard the release deadlocks every round; any deadlock fails the scenario.
describe('test-concurrency-local: opposite reschedules at once (M2 R2-22)', () => {
  const ids = () => ({ owner: randomUUID(), invitationId: randomUUID(), toSlotId: randomUUID() });

  it('sets up two slots of two seats with one invitation on each', () => {
    const setup = swapSetupSql({ owner: randomUUID(), suffix: '0a1b2c3d' });
    expect(setup).toContain("update public.slots set capacity = 2 where id = :'slot_id';");
    expect(setup).toMatch(/values \(:'org_id', :'drive_id', now\(\) \+ interval '3 days', 2\)/);
    expect(setup.match(/insert into public\.invitations/g)).toHaveLength(2);
    for (const k of ['ORG', 'SLOT1', 'SLOT2', 'INVA', 'INVB'])
      expect(setup).toContain(`'${k} ' ||`);
    expect(() => swapSetupSql({ owner: 'x', suffix: '0a1b2c3d' })).toThrow();
  });

  it('holds both slots FOR NO KEY UPDATE in one open transaction, and releases by committing it', () => {
    const slots = { slot1: randomUUID(), slot2: randomUUID() };
    const hold = holdSlotsSql({ ...slots, marker: 'C_HELD' });
    expect(hold).toMatch(/^begin;$/m);
    expect(hold).toContain(`id in ('${slots.slot1}', '${slots.slot2}')`);
    expect(hold).toContain('order by id for no key update;');
    expect(hold).not.toMatch(/advisory/);
    expect(hold.indexOf('for no key update')).toBeLessThan(hold.indexOf('\\echo C_HELD'));
    expect(hold).not.toMatch(/^commit;$/m);
    expect(releaseHoldSql()).toBe('commit;');
    expect(() => holdSlotsSql({ ...slots, slot1: 'x', marker: 'C_HELD' })).toThrow();
    expect(() => holdSlotsSql({ ...slots, marker: 'a;b' })).toThrow();
  });

  it('starts each move as a plain owner transaction with no barrier of its own, then commits it', () => {
    const a = ids();
    const sql = raceMoveSql({ ...a, marker: 'A_DONE' });
    expect(sql).toContain('begin isolation level read committed;');
    expect(sql).not.toMatch(/advisory/);
    expect(sql).toContain("set_config('role', 'authenticated', true)");
    expect(sql).toContain(`public.reschedule_invitation('${a.invitationId}', '${a.toSlotId}')`);
    expect(sql).toMatch(/^commit;$/m);
    expect(sql).toContain('\\echo A_DONE');
    expect(() => raceMoveSql({ ...a, toSlotId: 'nope', marker: 'A_DONE' })).toThrow();
    expect(() => raceMoveSql({ ...a, marker: 'a;b' })).toThrow();
  });

  it('counts a move as waiting when it is blocked on a row lock inside reschedule_invitation', () => {
    const q = movesWaitingSql();
    expect(q).toContain("wait_event_type = 'Lock'");
    expect(q).toContain("wait_event in ('transactionid', 'tuple')");
    expect(q).toContain("query like 'select public.reschedule_invitation(%'");
    expect(q).not.toMatch(/advisory/);
  });

  it('reads the final state', () => {
    expect(RACE_ROUNDS % 2).toBe(1);
    const all = {
      slot1: randomUUID(),
      slot2: randomUUID(),
      invA: randomUUID(),
      invB: randomUUID(),
    };
    expect(swapStateSql(all)).toContain('from public.reschedule_events');
    expect(() => swapStateSql({ ...all, slot1: 'x' })).toThrow();
  });

  it('passes only when every round ran without a deadlock or error and the slots end swapped with the seats unchanged', () => {
    const n = RACE_ROUNDS;
    const ok = { rounds: n, deadlocks: 0, errored: false, state: `1|1|1|1|${2 * n}` };
    expect(swapVerdict(ok)).toBeNull();
    expect(swapVerdict({ ...ok, rounds: 3, deadlocks: 1 })).toMatch(/1 deadlock\(s\) in 3 round/);
    expect(swapVerdict({ ...ok, errored: true })).toMatch(/a reschedule failed/);
    expect(swapVerdict({ ...ok, rounds: n - 1 })).toMatch(/only 4 of 5 rounds/);
    expect(swapVerdict({ ...ok, state: `1|1|0|1|${2 * n}` })).toMatch(/not where 5 swaps leave/);
    expect(swapVerdict({ ...ok, state: `2|0|1|1|${2 * n}` })).toMatch(/hold 2 and 0 seats/);
    expect(swapVerdict({ ...ok, state: '1|1|1|1|2' })).toMatch(/2 reschedule events/);
  });
});

// A double click on "I agree": the first insert holds the invitation's row lock and waits on a third session (its foreign
// key check needs the version row), the second waits on the first, then the third lets go. With FOR SHARE in
// consents_guard both hold the invitation and the minting trigger of the first deadlocks with the second.
describe('test-concurrency-local: two consents at once (M3a A-18, DB-10)', () => {
  const ids = () => ({
    orgId: randomUUID(),
    invitationId: randomUUID(),
    candidateId: randomUUID(),
    versionId: randomUUID(),
    rulesetId: randomUUID(),
    noticeId: randomUUID(),
  });

  it('runs after the M2 scenarios', () => {
    expect(M3A_SCENARIOS.map((s) => s.name)).toEqual(['two consents at once']);
  });

  it('sets up one invitation of the seat drive, past the one-time code with an adult answer', () => {
    const setup = consentSetupSql({ owner: randomUUID(), suffix: '0a1b2c3d' });
    expect(setup.match(/insert into public\.invitations/g)).toHaveLength(1);
    for (const k of ['ORG', 'INV', 'CAND', 'VER', 'RS', 'NV'])
      expect(setup).toContain(`'${k} ' ||`);
    expect(() => consentSetupSql({ owner: 'x', suffix: '0a1b2c3d' })).toThrow();
    const a = ids();
    const ready = consentReadySql(a);
    expect(ready).toContain('set local role trace_api;');
    // The api records the code; only the candidate, under its own lobby claims, answers the age question (M3b B-30).
    const [api, candidate] = ready.split('set local role trace_candidate;');
    expect(api).toContain("set status = 'otp_verified'");
    expect(api).not.toContain('adult_self_declared');
    expect(candidate).toContain(`"candidate_id": "${a.candidateId}", "typ": "lobby"`);
    expect(candidate).toContain('set adult_self_declared = true');
    expect(() => consentReadySql({ ...a, candidateId: 'x' })).toThrow();
    expect(() => consentReadySql({ ...a, orgId: 'x' })).toThrow();
  });

  it('consents as trace_candidate under a lobby token, as the gateway does, then commits', () => {
    const a = ids();
    const sql = consentInsertSql({ ...a, marker: 'A_DONE' });
    expect(sql).toContain('begin isolation level read committed;');
    expect(sql).toContain('set local role trace_candidate;');
    expect(sql).toContain(
      `'{"sub": "${a.candidateId}", "org_id": "${a.orgId}", "invitation_id": "${a.invitationId}", "candidate_id": "${a.candidateId}", "typ": "lobby"}'`,
    );
    expect(sql).toContain('on conflict (org_id, invitation_id, event) do nothing;');
    expect(sql.indexOf('commit;')).toBeLessThan(sql.indexOf('\\echo A_DONE'));
    for (const k of Object.keys(a))
      expect(() => consentInsertSql({ ...a, [k]: "x'", marker: 'A_DONE' })).toThrow();
    expect(() => consentInsertSql({ ...a, marker: 'a;b' })).toThrow();
  });

  it('holds the version row the first insert needs, and counts only consents blocked on a lock', () => {
    const a = ids();
    const hold = consentHoldSql({ versionId: a.versionId, marker: 'C_HELD' });
    expect(hold).toMatch(/from public\.test_versions where id = '[0-9a-f-]{36}' for update;/);
    expect(hold).not.toMatch(/^commit;$/m);
    expect(() => consentHoldSql({ versionId: 'x', marker: 'C_HELD' })).toThrow();
    expect(consentsWaitingSql(a.invitationId)).toContain("wait_event_type = 'Lock'");
    expect(consentsWaitingSql(a.invitationId)).toContain(
      `query like 'insert into public.consents %${a.invitationId}%'`,
    );
    expect(() => consentsWaitingSql('x')).toThrow();
    expect(() => consentStateSql('x')).toThrow();
  });

  it('passes only when the second waited, neither failed, and one consent, session id and audit row exist', () => {
    const ok = { waited: true, deadlocks: 0, errored: false, state: '1|1|1' };
    expect(consentVerdict(ok)).toBeNull();
    expect(consentVerdict({ ...ok, waited: false })).toMatch(/did not wait/);
    expect(consentVerdict({ ...ok, deadlocks: 1, errored: true })).toMatch(/deadlock/);
    expect(consentVerdict({ ...ok, errored: true })).toMatch(/a consent failed/);
    for (const state of ['0|0|0', '2|1|1', '1|0|1', '1|1|2', ''])
      expect(consentVerdict({ ...ok, state })).toMatch(/not one of each/);
  });
});

describe('test-concurrency-local: the server (M3b W0-7)', () => {
  const scratch = { TRACE_RACE_DB: 'm3b_cand/work' };

  it('is the local stack unless a scratch server is named with the flag', () => {
    expect(targetOf({}, [])).toEqual({ container: 'supabase_db_trace', database: 'postgres' });
    expect(targetOf({ CI: 'true' }, [])).toEqual(targetOf({}, []));
    expect(targetOf(scratch, ['--scratch'])).toEqual({ container: 'm3b_cand', database: 'work' });
  });

  it('refuses CI, a variable without the flag, the flag alone and any other server', () => {
    expect(() => targetOf({ ...scratch, CI: 'true' }, ['--scratch'])).toThrow(/refused in CI/);
    expect(() => targetOf(scratch, [])).toThrow(/unset it, or pass --scratch/);
    expect(() => targetOf({}, ['--scratch'])).toThrow(/needs TRACE_RACE_DB/);
    for (const v of [
      'supabase_db_trace/postgres',
      'm3b_cand',
      'm3b_cand/work;x',
      'm3b_/work',
      '-H/x',
    ])
      expect(() => targetOf({ TRACE_RACE_DB: v }, ['--scratch'])).toThrow(/needs TRACE_RACE_DB/);
  });

  it('stops before the first scenario when the server is refused', async () => {
    let text = '';
    const out = { write: (t) => (text += t) };
    expect(await main({ out, env: scratch, argv: [] })).toBe(1);
    expect(text).toBe(
      'test-concurrency-local: TRACE_RACE_DB is set: unset it, or pass --scratch\n',
    );
  });
});

describe('test-concurrency-local: M3b (AT-M3b-39)', () => {
  const ids = () => ({
    owner: randomUUID(),
    orgId: randomUUID(),
    invitationId: randomUUID(),
    candidateId: randomUUID(),
    versionId: randomUUID(),
    rulesetId: randomUUID(),
    sessionId: randomUUID(),
    itemId: randomUUID(),
  });

  it('runs every pair that can meet, in both orders', () => {
    expect(M3B_SCENARIOS.map((s) => s.name)).toEqual([
      'extra time: approval, then job',
      'extra time: job, then approval',
      'extra time: approval, then start now',
      'extra time: start now, then approval',
      'extra time: job, then start now',
      'extra time: start now, then job',
      'lobby withdrawal, then session row',
      'session row, then lobby withdrawal',
      'lobby withdrawal, then session grant',
      'extra-time request, then session grant',
      'portal withdrawal, then final mirror',
      'final mirror, then portal withdrawal',
      'portal withdrawal with the start lost, then final mirror',
      'withdrawal, then grader run',
      'withdrawal, then score',
      'withdrawal, then the end of a waiting card',
      'two reminder runs at once',
    ]);
  });

  it('acts as the real callers, and refuses any other token type, role or id', () => {
    const a = ids();
    expect(asCandidateSql({ ...a, typ: 'portal' })).toContain(
      `'{"sub": "${a.candidateId}", "org_id": "${a.orgId}", "invitation_id": "${a.invitationId}", "candidate_id": "${a.candidateId}", "typ": "portal"}'`,
    );
    expect(() => asCandidateSql({ ...a, typ: 'session' })).toThrow();
    expect(() => asCandidateSql({ ...a, orgId: "x'", typ: 'lobby' })).toThrow();
    expect(asJobSql({ role: 'trace_worker', orgId: a.orgId })).toContain(
      'set local role trace_worker;',
    );
    expect(() => asJobSql({ role: 'postgres', orgId: a.orgId })).toThrow();
    expect(() => asJobSql({ role: 'trace_worker', orgId: 'x' })).toThrow();
  });

  it('asks as the candidate, and ages a request with the guard off for that statement only', () => {
    const a = ids();
    expect(askSql(a)).toMatch(/set local role trace_candidate;[\s\S]*50, 'ask'\);\ncommit;$/);
    const aged = agedSql({ ...a, hours: 48 });
    expect(aged.indexOf('disable trigger')).toBeLessThan(aged.indexOf("interval '48 hours'"));
    expect(aged.indexOf("interval '48 hours'")).toBeLessThan(aged.indexOf('enable always trigger'));
    expect(aged.trimEnd().endsWith('commit;')).toBe(true);
    for (const hours of [0, 73, 1.5, '1; drop']) expect(() => agedSql({ ...a, hours })).toThrow();
    expect(() => agedSql({ invitationId: 'x', hours: 1 })).toThrow();
  });

  it('decides in the three ways, each open after its marker, the job under a timeout', () => {
    const a = ids();
    const of = (k) => DECISIONS[k].sql({ ...a, marker: 'A_DECIDED' });
    expect(of('approval')).toContain("set_config('role', 'authenticated', true)");
    expect(of('approval')).toContain("set status = 'approved'");
    expect(of('job')).toContain('set local role trace_worker;');
    expect(of('job')).toContain("set local statement_timeout = '5s';");
    expect(of('job')).toContain('private.extra_time_sla(500)');
    expect(of('start now')).toContain("set choice = 'start_now'");
    for (const k of Object.keys(DECISIONS)) {
      expect(of(k)).toContain("select 'ROWS ' || count(*)");
      expect(of(k)).not.toMatch(/^commit;$/m);
      expect(of(k).endsWith('\\echo A_DECIDED')).toBe(true);
      expect(() => DECISIONS[k].sql({ ...a, marker: 'a;b' })).toThrow();
      expect(() =>
        DECISIONS[k].sql({ ...a, orgId: 'x', invitationId: 'x', marker: 'A' }),
      ).toThrow();
    }
    expect(() => decisionStateSql('x')).toThrow();
  });

  it("passes a pair only when one decided, the other changed nothing and the row is that one's", () => {
    const ok = {
      first: 'approval',
      second: 'start now',
      waited: true,
      deadlocks: 0,
      errored: false,
      firstRows: '1',
      secondRows: '0',
      state: DECISIONS.approval.state,
    };
    expect(decisionVerdict(ok)).toBeNull();
    expect(decisionVerdict({ ...ok, second: 'job', waited: false })).toBeNull();
    expect(decisionVerdict({ ...ok, second: 'job' })).toMatch(/the job waited/);
    expect(decisionVerdict({ ...ok, waited: false })).toMatch(/did not wait/);
    expect(decisionVerdict({ ...ok, deadlocks: 1, errored: true })).toMatch(/deadlocked/);
    expect(decisionVerdict({ ...ok, errored: true })).toMatch(/a decision failed/);
    expect(decisionVerdict({ ...ok, firstRows: '0' })).toMatch(/first decision changed nothing/);
    expect(decisionVerdict({ ...ok, secondRows: '1' })).toMatch(/won too/);
    expect(decisionVerdict({ ...ok, state: 'approved|50|sla|false|1|1' })).toMatch(
      /without a member/,
    );
    expect(decisionVerdict({ ...ok, state: DECISIONS.job.state })).toMatch(/ended as expired/);
    expect(decisionVerdict({ ...ok, state: 'approved|50|member|true|2|1' })).toMatch(/ended as/);
    expect(decisionVerdict({ ...ok, first: 'job', state: DECISIONS.job.state })).toBeNull();
  });

  it('writes the withdrawal as the gateway does: the request first, then the consent', () => {
    const a = ids();
    const sql = withdrawSql({ ...a, typ: 'portal', marker: 'A_WROTE' });
    expect(sql.indexOf('public.withdrawal_requests')).toBeGreaterThan(0);
    expect(sql.indexOf('public.withdrawal_requests')).toBeLessThan(
      sql.indexOf('public.consents (org_id, invitation_id, event)'),
    );
    expect(sql).not.toMatch(/^commit;$/m);
    expect(() => withdrawSql({ ...a, typ: 'session', marker: 'A_WROTE' })).toThrow();
  });

  it('mirrors the session row first, found by the invitation id while it waits', () => {
    const a = ids();
    expect(sessionInsertSql({ ...a, state: 'in_progress' })).toContain("'in_progress', null, null");
    expect(() => sessionInsertSql({ ...a, state: 'graded' })).toThrow();
    expect(() => sessionInsertSql({ ...a, sessionId: 'x', state: 'submitted' })).toThrow();
    // pg_stat_activity keeps the first 1,024 bytes of a query.
    expect(sessionInsertSql({ ...a, state: 'submitted' }).indexOf(a.invitationId)).toBeLessThan(
      1000,
    );
    expect(startMirrorSql({ ...a, marker: 'A_WROTE' })).toContain('set local role trace_worker;');
    const final = finalMirrorSql({ ...a, submits: true, marker: 'A_WROTE' });
    expect(final.indexOf('public.sessions')).toBeLessThan(final.indexOf('withdrawal_requests'));
    expect(final).toContain("set status = 'submitted'");
    expect(finalMirrorSql({ ...a, submits: false, marker: 'A_WROTE' })).not.toContain(
      "set status = 'submitted'",
    );
    expect(startedSql(a)).toContain('set local role trace_api;');
    expect(() => withdrawalStateSql('x')).toThrow();
  });

  it('expects one request, one consent and one session of an after-end pair in either order', () => {
    const a = ids();
    for (const p of Object.values(WITHDRAWAL_PAIRS)) {
      expect(p.first({ ...a, marker: 'A_WROTE' })).toContain('\\echo A_WROTE');
      expect(p.second({ ...a, marker: 'B_WROTE' })).toContain('\\echo B_WROTE');
    }
    expect(WITHDRAWAL_PAIRS['portal withdrawal, then final mirror'].expected).toBe(
      WITHDRAWAL_PAIRS['final mirror, then portal withdrawal'].expected,
    );
  });

  it('passes an ordered pair only with the wait, the expected refusal and the expected rows', () => {
    const ok = {
      waited: true,
      firstErr: '',
      secondErr: 'ERROR:  TRACE_GUARD: no',
      refusal: 'no',
      state: 's',
      expected: 's',
    };
    expect(pairVerdict(ok)).toBeNull();
    expect(pairVerdict({ ...ok, refusal: null, secondErr: '' })).toBeNull();
    expect(pairVerdict({ ...ok, waited: false })).toMatch(/did not wait/);
    expect(pairVerdict({ ...ok, firstErr: 'ERROR' })).toMatch(/first transaction failed/);
    expect(pairVerdict({ ...ok, refusal: null })).toMatch(/second transaction failed/);
    expect(pairVerdict({ ...ok, secondErr: '' })).toMatch(/not refused as expected/);
    expect(pairVerdict({ ...ok, secondErr: 'ERROR:  deadlock detected' })).toMatch(/deadlocked/);
    expect(pairVerdict({ ...ok, state: 't' })).toMatch(/ended as t/);
  });

  it('scores as the quality worker: the control rolls back, the raced write stays open', () => {
    const a = ids();
    expect(servedItemSql(a)).toContain("select 'ITEM ' ||");
    for (const write of Object.keys(SCORING_WRITES)) {
      const control = scoringSql({ ...a, write, control: true });
      expect(control).toContain('set local role trace_quality_worker;');
      expect(control.endsWith('rollback;')).toBe(true);
      const raced = scoringSql({ ...a, write, control: false, marker: 'B_WROTE' });
      expect(raced).not.toMatch(/^(commit|rollback);$/m);
      expect(SCORING_WRITES[write].sql(a).indexOf(a.sessionId)).toBeLessThan(1000);
    }
    expect(() => scoringSql({ ...a, write: 'band', control: true })).toThrow();
    // The card that waits, and its end (M3B-REV-7).
    expect(finishCardSql({ ...a, control: true })).toMatch(
      /set local role trace_integrity_worker;[^]*rollback;$/,
    );
    expect(finishCardSql({ ...a, control: false, marker: 'B_WROTE' })).toMatch(/B_WROTE$/);
    expect(waitingCardSql(a).match(/^commit;$/gm)).toHaveLength(2);
    for (const make of [waitingCardSql, finishCardSql])
      expect(() => make({ ...a, sessionId: "x' or true" })).toThrow();
    expect(() => cardStateSql('x')).toThrow();
    expect(() => scoredSql('x')).toThrow();
  });

  it('runs two reminder rounds over three people, each under a timeout', () => {
    const a = { ...ids(), admin: randomUUID(), recruiter: randomUUID(), suffix: '0a1b2c3d' };
    expect(remindersSetupSql(a).match(/private\.add_member/g)).toHaveLength(2);
    expect(remindersSetupSql(a)).toContain('set email_confirmed_at = now()');
    expect(remindersSetupSql(a).match(/@(?!example\.test)/g)).toBeNull();
    expect(() => remindersSetupSql({ ...a, suffix: 'x' })).toThrow();
    const run = reminderRunSql({ ...a, marker: 'A_RAN' });
    expect(run).toContain("set local statement_timeout = '5s';");
    expect(run).toContain('private.extra_time_reminders(500)');
    expect(leasesOverSql(a.orgId)).toContain('sent_at is null');
    expect(() => leasesOverSql('x')).toThrow();
    expect(() => remindersStateSql('x')).toThrow();
    const ok = {
      round: 1,
      first: '3',
      during: '0',
      after: '0',
      errored: false,
      state: '3|3|3|1|1',
    };
    expect(remindersVerdict(ok)).toBeNull();
    expect(remindersVerdict({ ...ok, round: 2, state: '3|3|3|2|2' })).toBeNull();
    expect(remindersVerdict({ ...ok, errored: true })).toMatch(/waited or failed/);
    expect(remindersVerdict({ ...ok, first: '2' })).toMatch(/took 2 of 3/);
    expect(remindersVerdict({ ...ok, during: '1' })).toMatch(/took 1 and then 0/);
    expect(remindersVerdict({ ...ok, after: '3' })).toMatch(/took 0 and then 3/);
    expect(remindersVerdict({ ...ok, state: '3|3|3|1|2' })).toMatch(/the outbox reads/);
  });
});

// The M4 bridge (specs/m4-capture-integrity.md §12.2): each milestone keeps its races in a file of its own.
describe('the race files of M4 and M5', () => {
  it('each scenario has a name of its own, a run and the words of its success', () => {
    const all = [
      ...M2_SCENARIOS,
      ...M3A_SCENARIOS,
      ...M3B_SCENARIOS,
      ...M4_SCENARIOS,
      ...M5_SCENARIOS,
    ];
    expect(new Set(all.map((s) => s.name)).size).toBe(all.length);
    for (const s of [...M4_SCENARIOS, ...M5_SCENARIOS]) {
      expect([typeof s.name, typeof s.run, typeof s.ok], s.name).toEqual([
        'string',
        'function',
        'string',
      ]);
    }
  });

  it('get their helpers handed in, all of them there', () => {
    expect(Object.isFrozen(RACE_HELPERS)).toBe(true);
    for (const [name, helper] of Object.entries(RACE_HELPERS)) expect(helper, name).toBeDefined();
  });
});

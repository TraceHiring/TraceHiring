// What the candidate gateway's login really sends (specs/m3a-session-authority.md A-16): as modules/candidate/api-db-wire.test.ts,
// for the other opener. The steps read `count` to tell a stored declaration from a repeated one, so what the driver makes
// of the server's answer matters. Found by the coverage list (M3A-REV-10). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { pgBackend, type Answer, type Statement } from '../candidate/pg-backend.test-helpers.js';
import { openCandidateDb, type CandidateDbEnv } from './db.js';

const ENV = {
  API_CANDIDATE_DB: { connectionString: 'postgres://synthetic@db.invalid/work' },
} as unknown as CandidateDbEnv;
const WRITE = 'insert into public.synthetic (id) values ($1) on conflict do nothing';
const VALUE = "x'); drop table synthetic; --";
const ROWS = { rows: [{ name: 'one', note: null }] };

const open = (answer: (s: Statement) => Answer | undefined) => {
  const server = pgBackend(answer);
  const gateway = openCandidateDb(ENV, server.connect);
  if (gateway === null) throw new Error('no handle');
  return { server, gateway };
};

describe('openCandidateDb on the wire', () => {
  it('counts what a statement wrote: 0 says that a guard or a conflict made it nothing', async () => {
    for (const wrote of [0, 1]) {
      const { server, gateway } = open((s) => (s.text === WRITE ? { wrote } : undefined));
      expect(await gateway.begin(async (tx) => (await tx.query(WRITE, [VALUE])).count)).toBe(wrote);
      expect(server.texts()).toEqual(['begin', WRITE, 'commit']);
      expect(server.statements[1]?.params).toEqual([VALUE]);
      await gateway.close();
      expect(server.closed()).toBeGreaterThan(0);
    }
  });

  it('answers the rows; a statement without values needs none; a throw is rolled back', async () => {
    const { server, gateway } = open((s) => (s.text === 'select 2' ? ROWS : undefined));
    const work = gateway.begin(async (tx) => {
      expect([...(await tx.query('select 2'))]).toEqual(ROWS.rows);
      throw new Error('synthetic failure');
    });
    await expect(work).rejects.toThrow('synthetic failure');
    expect(server.texts()).toEqual(['begin', 'select 2', 'rollback']);
    await gateway.close();
  });
});

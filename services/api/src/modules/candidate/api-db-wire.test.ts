// What the api's database login really sends (ADR-031): postgres.js itself, over the
// injected socket, against a server of a few lines (pg-backend.test-helpers.ts). One transaction per unit of work, the role
// first, every value beside its statement and never in it, a rollback when the work fails, a savepoint that saves the rest
// of it. The other tests replace the driver; the
// gateway's login has its own (candidate-gateway/db-wire.test.ts). Found by the coverage list (M3A-REV-10). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { openApiDb, SET_CONTEXT_SQL, SET_ROLE_SQL } from './api-db.js';
import { ORG } from './candidate.test-helpers.js';
import { pgBackend, type Answer, type Statement } from './pg-backend.test-helpers.js';

const DB = { connectionString: 'postgres://synthetic@db.invalid/work' };
const READ = 'select name, note from public.synthetic where id = $1';
const WRITE = 'insert into public.synthetic (id) values ($1) on conflict do nothing';
const VALUE = "x'); drop table synthetic; --";
const ROWS = { rows: [{ name: 'one', note: null }] };

const open = (answer: (s: Statement) => Answer | undefined = () => undefined) => {
  const server = pgBackend(answer);
  const api = openApiDb({ API_DB: DB }, server.connect);
  if (api === null) throw new Error('no handle');
  return { server, api };
};

describe('openApiDb on the wire', () => {
  it('one transaction: the role, the org beside its statement, the work, the commit', async () => {
    const { server, api } = open((s) => (s.text === READ ? ROWS : undefined));
    const rows = await api.db.withOrg(ORG, (tx) => tx.query(READ, [VALUE]));
    expect([...rows]).toEqual([{ name: 'one', note: null }]);
    expect(server.texts()).toEqual(['begin', SET_ROLE_SQL, SET_CONTEXT_SQL, READ, 'commit']);
    expect(server.statements[2]?.params).toEqual([ORG, expect.stringMatching(/^[0-9a-f-]{36}$/)]);
    expect(server.statements[3]?.params).toEqual([VALUE]);
    await api.close();
    expect(server.closed()).toBeGreaterThan(0);
  });

  it('a statement without values needs none', async () => {
    const { server, api } = open();
    await api.db.withOrg(null, (tx) => tx.query('select 1'));
    expect(server.statements[3]).toEqual({ text: 'select 1', params: [] });
    await api.close();
  });

  it('work that throws is rolled back and never committed, and its error is the answer', async () => {
    const { server, api } = open();
    const work = api.db.withOrg(ORG, async (tx) => {
      await tx.query(WRITE, ['a']);
      throw new Error('synthetic failure');
    });
    await expect(work).rejects.toThrow('synthetic failure');
    expect(server.texts().slice(-2)).toEqual([WRITE, 'rollback']);
    await api.close();
  });

  it('a refusal inside a savepoint undoes that part; the rest is committed (M2-REV-10)', async () => {
    const refusal = { code: '42501', message: 'TRACE_GUARD: synthetic' };
    const { server, api } = open((s) => (s.text === WRITE ? refusal : undefined));
    const seen = await api.db.withOrg(ORG, async (tx) => {
      if (tx.savepoint === undefined) throw new Error('no savepoint');
      const code = await tx
        .savepoint((sp) => sp.query(WRITE, ['a']))
        .catch((err: { code?: string }) => err.code);
      await tx.query(READ, ['b']);
      return code;
    });
    expect(seen).toBe('42501');
    const [save, write, undo, read, commit] = server.texts().slice(3);
    expect([write, read, commit]).toEqual([WRITE, READ, 'commit']);
    expect(save).toMatch(/^savepoint "\w+"$/);
    expect(undo).toBe(`rollback to ${String(save).slice('savepoint '.length)}`);
    await api.close();
  });
});

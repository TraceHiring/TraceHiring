// Rule 1 (two results, never blended) for the three report modules (spec §6.2 L-19, AT-D3). The ESLint wall
// (packages/config/test/rule1-separation.test.ts, lead-owned) runs on virtual files; this case checks the real ones:
//   - modules/reports (neutral) imports neither card module and reads no integrity table (here);
//   - report-quality and report-integrity import neither each other, nor any neutral module, nor a shared card type
//     (report-quality/rule1-separation.test.ts and report-integrity/rule1-separation.test.ts);
//   - for one cohort in every card state, no payload of the five report endpoints holds both a quality and an
//     integrity value, and no key matches overall|combined|total|trust|honesty|composite at any depth (here).
// This test file is neutral code: it may load both card routers to look at their payloads (a router wires both).
import { describe, expect, it } from 'vitest';
import { createReportIntegrityRoutes } from '../report-integrity/routes.js';
import { createReportQualityRoutes } from '../report-quality/routes.js';
import {
  baseTables,
  callerOf,
  candidateRows,
  ENV,
  fakeRest,
  keysDeep,
  merge,
  ORG,
  reportId,
  invitationId,
  TEST,
  TV,
  uuidOf,
  type Tables,
} from './reports.test-helpers.js';
import { createReportsRoutes } from './routes.js';

declare global {
  interface ImportMeta {
    glob(
      pattern: string,
      options: { query: '?raw'; import: 'default'; eager: true },
    ): Record<string, string>;
  }
}

// The trace/static-module-paths lint rule keeps a glob inside its own folder, so each card module checks its own
// files in its own rule1-separation.test.ts; this one checks the neutral module.
const neutral = import.meta.glob('./*.ts', { query: '?raw', import: 'default', eager: true });

const isTest = (path: string) => /\.test(-helpers)?\.ts$/.test(path);
const production = Object.fromEntries(Object.entries(neutral).filter(([path]) => !isTest(path)));

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;
const specifiers = (source: string) => [...source.matchAll(SPECIFIER)].map((m) => m[1] ?? '');

describe('rule 1: modules/reports stays neutral (static, real files)', () => {
  it('found the module sources', () => {
    expect(Object.keys(production).sort()).toEqual([
      './read.ts',
      './report-meta.ts',
      './results.ts',
      './routes.inventory.ts',
      './routes.ts',
      './rows.ts',
    ]);
  });

  it('imports neither card module nor the band engine', () => {
    for (const [path, src] of Object.entries(production)) {
      for (const spec of specifiers(src)) {
        expect(spec, path).not.toMatch(/report-quality|report-integrity|band-engine/);
      }
    }
  });

  it('reads no integrity table and no internal schema', () => {
    for (const src of Object.values(production)) {
      expect(src).not.toMatch(/['"`]integrity_(cards|timeline_entries)['"`]/);
      expect(src).not.toMatch(/['"`](integrity|quality)\./);
    }
  });
});

describe('rule 1: no payload blends the two results (AT-D3)', () => {
  const QUALITY_VALUE = new Set([
    'score',
    'sections',
    'belowCutoff',
    'scoreHundredths',
    'graderModelId',
  ]);
  const INTEGRITY_VALUE = new Set([
    'band',
    'evidenceStrength',
    'coveragePct',
    'photoMissing',
    'reasons',
    'flags',
    'timeline',
    'signalsByFamily',
    'ruleTableVersion',
    'engineVersion',
  ]);
  const FORBIDDEN_KEY = /overall|combined|total|trust|honesty|composite/i;

  // One cohort covering every card state (full table rows, so both cards can be `ready`).
  const cohort = (): Tables =>
    merge(
      baseTables(),
      candidateRows({ n: 1, score: 72, integrity: 'reviewed' }),
      candidateRows({ n: 2, score: 15, integrity: 'not_reviewed_below_cutoff' }),
      candidateRows({ n: 3, score: null, integrity: 'awaiting_quality' }),
      candidateRows({ n: 4, score: 55 }),
    );

  const payloads = async () => {
    const tables = cohort();
    const { rest } = fakeRest(tables);
    const deps = { context: () => Promise.resolve({ caller: callerOf('aal2'), rest }) };
    const source = {
      select: (_r: Request, _e: Env, table: string, query: Readonly<Record<string, string>>) =>
        rest.select(table, query),
    };
    const reports = createReportsRoutes(deps);
    const qualityApp = createReportQualityRoutes(source);
    const integrityApp = createReportIntegrityRoutes(source);
    const fetchJson = async (path: string): Promise<unknown> => {
      const app = path.endsWith('/quality')
        ? qualityApp
        : path.endsWith('/integrity')
          ? integrityApp
          : reports;
      const res = await app.request(`http://api.test${path}`, {}, ENV);
      expect(res.status, path).toBe(200);
      return res.json();
    };
    const out: [string, unknown][] = [
      ['results', await fetchJson(`/v1/orgs/${ORG}/tests/${TEST}/results`)],
      ['queue', await fetchJson(`/v1/orgs/${ORG}/review/reports`)],
    ];
    for (const n of [1, 2, 3, 4]) {
      const base = `/v1/orgs/${ORG}/reports/${reportId(n)}`;
      out.push([`meta ${String(n)}`, await fetchJson(base)]);
      out.push([`quality ${String(n)}`, await fetchJson(`${base}/quality`)]);
      out.push([`integrity ${String(n)}`, await fetchJson(`${base}/integrity`)]);
    }
    return out;
  };

  // M3b W1-1, W1-12: the two neutral states come with no score, no integrity word and no integrity read.
  it('a withdrawn result and one that is not scored blend nothing either', async () => {
    const tables = merge(baseTables(), candidateRows({ n: 3, score: null }), {
      sections: [{ id: uuidOf('8', 1), org_id: ORG, test_version_id: TV, format: 'voice' }],
      withdrawal_requests: [
        { org_id: ORG, invitation_id: invitationId(3), requested_at: '2026-10-18T09:30:00+00:00' },
      ],
    });
    const { rest, seen } = fakeRest(tables);
    const deps = { context: () => Promise.resolve({ caller: callerOf('aal2'), rest }) };
    const source = {
      select: (_r: Request, _e: Env, table: string, query: Readonly<Record<string, string>>) =>
        rest.select(table, query),
    };
    const paths = [
      `/v1/orgs/${ORG}/tests/${TEST}/results`,
      `/v1/orgs/${ORG}/review/reports`,
      `/v1/orgs/${ORG}/reports/${reportId(3)}`,
    ];
    const bodies: unknown[] = [];
    for (const path of paths) {
      const res = await createReportsRoutes(deps).request(`http://api.test${path}`, {}, ENV);
      expect(res.status, path).toBe(200);
      bodies.push(await res.json());
    }
    const card = await createReportQualityRoutes(source).request(
      `http://api.test/v1/orgs/${ORG}/reports/${reportId(3)}/quality`,
      {},
      ENV,
    );
    expect(card.status).toBe(200);
    bodies.push(await card.json());
    expect(seen.filter((s) => s.table.startsWith('integrity'))).toEqual([]);
    for (const body of bodies) {
      const keys = keysDeep(body);
      expect(keys.filter((k) => INTEGRITY_VALUE.has(k) || FORBIDDEN_KEY.test(k))).toEqual([]);
      expect(keys.filter((k) => QUALITY_VALUE.has(k))).toEqual([]);
      expect(JSON.stringify(body)).not.toMatch(/integrity_|band|flag|signal|strong_concern/i);
    }
    // The integrity card of the same result: its own read, no quality value and no integrity row.
    const integrity = await createReportIntegrityRoutes(source).request(
      `http://api.test/v1/orgs/${ORG}/reports/${reportId(3)}/integrity`,
      {},
      ENV,
    );
    expect(await integrity.json()).toEqual({ state: 'not_ready', reason: 'voice_answers' });
    expect(seen.filter((s) => s.table.startsWith('integrity'))).toEqual([]);
    // The lists say "withheld" (W2-10); the card route is not changed by a withdrawal.
    expect(JSON.stringify(bodies.slice(0, 2)).match(/"state":"withheld"/g)).toHaveLength(2);
    expect(bodies[3]).toEqual({ state: 'not_scored', reason: 'voice_answers' });
  });

  it('every payload holds quality values or integrity values, never both, and no blended key', async () => {
    const all = await payloads();
    expect(all).toHaveLength(14);
    for (const [name, body] of all) {
      const keys = keysDeep(body);
      const q = keys.filter((k) => QUALITY_VALUE.has(k));
      const i = keys.filter((k) => INTEGRITY_VALUE.has(k));
      expect(q.length === 0 || i.length === 0, name).toBe(true);
      expect(
        keys.filter((k) => FORBIDDEN_KEY.test(k)),
        name,
      ).toEqual([]);
      if (name.startsWith('meta')) expect([...q, ...i], name).toEqual([]);
      if (name.startsWith('integrity')) expect(q, name).toEqual([]);
      if (name.startsWith('quality') || name === 'results' || name === 'queue') {
        expect(i, name).toEqual([]);
      }
    }
    const states = Object.fromEntries(
      all
        .filter(([n]) => n.startsWith('integrity'))
        .map(([n, b]) => [n, (b as { state: string }).state]),
    );
    expect(states).toEqual({
      'integrity 1': 'ready',
      'integrity 2': 'not_used_below_cutoff',
      'integrity 3': 'pending',
      'integrity 4': 'pending',
    });
  });
});

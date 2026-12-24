// AT-D17 (ADR-021, L-19) and AT-D14 (rule 6), integrity card: the per-card state matrix over what the caller can see.
// `awaiting_quality`, a card not yet attached, a missing card and a missing quality card are all `pending`; below the
// cutoff is `not_used_below_cutoff` and no integrity row is even read; only a `reviewed` card attached to the report,
// with `meets_cutoff = true`, is `ready`. A report the caller cannot see is 404. A test with spoken answers and no quality
// card is `not_ready` (M3b W2-11).
import { describe, expect, it } from 'vitest';
import {
  ENV,
  entryRow,
  fakeIntegritySource,
  integrityCardRow,
  ORG,
  ORG_B,
  qualityRow,
  REPORT,
  reportRow,
  sectionRow,
  sessionRow,
  type Tables,
} from './integrity.test-helpers.js';
import { createReportIntegrityRoutes } from './routes.js';

const URL = `http://api.test/v1/orgs/${ORG}/reports/${REPORT}/integrity`;

const stateOf = async (tables: Tables) => {
  const fake = fakeIntegritySource(tables);
  const res = await createReportIntegrityRoutes(fake.source).request(URL, {}, ENV);
  const body = (await res.json()) as { state?: string; error?: { code: string } };
  return { status: res.status, body, tables: fake.seen.map((s) => s.table) };
};

const INTEGRITY_TABLES = ['integrity_cards', 'integrity_timeline_entries'];

describe('integrity card readiness (AT-D17)', () => {
  it.each<[string, Tables, string]>([
    [
      'no quality card yet, nothing attached',
      { reports: [reportRow({ quality_card_id: null, integrity_card_id: null })] },
      'pending',
    ],
    [
      'awaiting_quality card, not attached',
      {
        reports: [reportRow({ quality_card_id: null, integrity_card_id: null })],
        integrity_cards: [integrityCardRow({ review_state: 'awaiting_quality' })],
      },
      'pending',
    ],
    [
      'quality card at the cutoff, integrity card not yet attached',
      {
        reports: [reportRow({ integrity_card_id: null })],
        quality_cards: [qualityRow(true)],
      },
      'pending',
    ],
    [
      'pointer set but the card is awaiting_quality (RLS hides it)',
      {
        reports: [reportRow()],
        quality_cards: [qualityRow(true)],
        integrity_cards: [integrityCardRow({ review_state: 'awaiting_quality' })],
      },
      'pending',
    ],
    [
      'pointer set but the card is missing',
      { reports: [reportRow()], quality_cards: [qualityRow(true)] },
      'pending',
    ],
    [
      'a reviewed card attached but no quality card visible',
      { reports: [reportRow()], integrity_cards: [integrityCardRow()] },
      'pending',
    ],
    [
      'reviewed card attached, meets_cutoff = true',
      {
        reports: [reportRow()],
        quality_cards: [qualityRow(true)],
        integrity_cards: [integrityCardRow()],
        integrity_timeline_entries: [entryRow()],
      },
      'ready',
    ],
  ])('%s -> %s', async (_name, tables, expected) => {
    const { status, body } = await stateOf(tables);
    expect(status).toBe(200);
    expect(body.state).toBe(expected);
    if (expected !== 'ready') expect(Object.keys(body)).toEqual(['state']);
  });

  it.each<[string, Tables]>([
    [
      'below the cutoff, card not_reviewed_below_cutoff and not attached',
      {
        reports: [reportRow({ integrity_card_id: null })],
        quality_cards: [qualityRow(false)],
        integrity_cards: [integrityCardRow({ review_state: 'not_reviewed_below_cutoff' })],
      },
    ],
    [
      'below the cutoff even if a reviewed card were attached (impossible by the guard)',
      {
        reports: [reportRow()],
        quality_cards: [qualityRow(false)],
        integrity_cards: [integrityCardRow()],
        integrity_timeline_entries: [entryRow()],
      },
    ],
  ])('%s -> not_used_below_cutoff, and no integrity row is read', async (_name, tables) => {
    const { status, body, tables: read } = await stateOf(tables);
    expect(status).toBe(200);
    expect(body).toStrictEqual({ state: 'not_used_below_cutoff' });
    expect(read.filter((t) => INTEGRITY_TABLES.includes(t))).toEqual([]);
  });

  // M3b W2-11 (rule 6): nothing scores speech before M5, so such a test has no quality card to wait for.
  const noCard = [reportRow({ quality_card_id: null, integrity_card_id: null })];
  const notReady = { state: 'not_ready', reason: 'voice_answers' };
  const pending = { state: 'pending' };
  const voice = sectionRow('voice');

  it.each<[string, Tables, object]>([
    [
      'no quality card and a voice section',
      {
        reports: noCard,
        sessions: [sessionRow()],
        sections: [sectionRow('mcq'), voice],
        integrity_cards: [integrityCardRow({ review_state: 'awaiting_quality' })],
      },
      notReady,
    ],
    [
      'no quality card, a voice section and a reviewed card attached (impossible by the guard)',
      {
        reports: [reportRow()],
        sessions: [sessionRow()],
        sections: [voice],
        integrity_cards: [integrityCardRow()],
      },
      notReady,
    ],
    [
      'no quality card and no voice section',
      { reports: noCard, sessions: [sessionRow()], sections: [sectionRow('written')] },
      pending,
    ],
    [
      'the voice section of another version',
      {
        reports: noCard,
        sessions: [sessionRow()],
        sections: [sectionRow('voice', { test_version_id: ORG })],
      },
      pending,
    ],
    [
      'the voice section of another org',
      {
        reports: noCard,
        sessions: [sessionRow()],
        sections: [sectionRow('voice', { org_id: ORG_B })],
      },
      pending,
    ],
    ['a session the caller cannot see', { reports: noCard, sections: [voice] }, pending],
    [
      'a quality card at the cutoff, integrity not attached, and a voice section',
      {
        reports: [reportRow({ integrity_card_id: null })],
        quality_cards: [qualityRow(true)],
        sessions: [sessionRow()],
        sections: [voice],
      },
      pending,
    ],
    [
      'a quality card below the cutoff and a voice section',
      {
        reports: noCard,
        quality_cards: [qualityRow(false)],
        sessions: [sessionRow()],
        sections: [voice],
      },
      { state: 'not_used_below_cutoff' },
    ],
  ])('spoken answers: %s', async (_name, tables, expected) => {
    const { status, body, tables: read } = await stateOf(tables);
    expect(status).toBe(200);
    expect(body).toStrictEqual(expected);
    if (expected !== pending) expect(read.filter((t) => INTEGRITY_TABLES.includes(t))).toEqual([]);
  });

  it('a pending card reads no timeline entry', async () => {
    const { tables } = await stateOf({ reports: [reportRow()], quality_cards: [qualityRow(true)] });
    expect(tables).not.toContain('integrity_timeline_entries');
  });

  it('a report the caller cannot see is 404 not_found', async () => {
    const { status, body } = await stateOf({ quality_cards: [qualityRow(true)] });
    expect(status).toBe(404);
    expect(body).toStrictEqual({ error: { code: 'not_found' } });
  });
});

// Every flag comes with evidence: a reviewer never sees a cut timeline as a complete `ready` card (spec review R3
// reports, finding 4). At the read cap the card is served; one entry past it fails closed.
describe('integrity timeline read cap', () => {
  const readyWith = (n: number): Tables => ({
    reports: [reportRow()],
    quality_cards: [qualityRow(true)],
    integrity_cards: [integrityCardRow()],
    integrity_timeline_entries: Array.from({ length: n }, (_, i) =>
      entryRow({ position: i + 1, offset_ms: 1000 + i }),
    ),
  });

  it('serves the card with exactly 500 entries', async () => {
    const { status, body } = await stateOf(readyWith(500));
    expect(status).toBe(200);
    expect(body.state).toBe('ready');
  });

  it('answers 503 unavailable with 501 entries instead of a cut card', async () => {
    const { status, body } = await stateOf(readyWith(501));
    expect(status).toBe(503);
    expect(body).toStrictEqual({ error: { code: 'unavailable' } });
  });
});

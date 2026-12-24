// What the M3b specs share (specs/m3b-candidate-experience.md §14): the accessibility scan of B-33, and a published test with
// spoken answers.
import AxeBuilder from '@axe-core/playwright';
import type { APIRequestContext, Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { env, jsonOf } from './http.js';
import { addPoolItems, bankKey, seedBank, type M1Api } from './m1-api.js';
import {
  DEFAULT_CUTOFF,
  MCQ_OPTIONS,
  WRITTEN_ANCHORS,
  type PublishedTest,
  type RecruiterCtx,
  type TestShape,
} from './recruiter.js';
import { restClient } from './recruiter-ui.js';

/** WCAG 2.2 A and AA as axe tags them. `target-size` (2.5.8) is the one 2.2 rule and is off unless asked for. */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** The scan needs a page at rest: a colour halfway through a transition fails for no reason. */
const atRest = (page: Page) => page.emulateMedia({ reducedMotion: 'reduce' });

/**
 * One line for each thing axe finds wrong on the screen shown now: `<screen>: <rule> (<impact>) <element>`. A contrast it
 * could not work out counts too: "incomplete" is not "clean". Element selectors only, never their text.
 */
export const axeFindings = async (page: Page, screen: string): Promise<string[]> => {
  await atRest(page);
  // From the top of the page: the bar with the times lies over what scrolls under it, and then nobody can tell the contrast there.
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  const { violations, incomplete } = await new AxeBuilder({ page })
    .withTags(TAGS)
    .options({ rules: { 'target-size': { enabled: true } } })
    .analyze();
  const unsure = incomplete.filter((r) => r.id === 'color-contrast');
  return [
    ...violations.map((r) => ({ r, what: r.impact ?? 'unknown' })),
    ...unsure.map((r) => ({ r, what: 'could not be decided' })),
  ].flatMap(({ r, what }) =>
    r.nodes.map((n) => `${screen}: ${r.id} (${what}) ${n.target.flat().join(' ')}`),
  );
};

// ---- a test with spoken answers (package v3, B-15) -----------------------------------------------------------------

export interface SpokenShape extends TestShape {
  /** Voice questions the test asks. The pool holds two more, so a retake finds another one (B-18). */
  voice: number;
  prepSeconds: number;
  maxAnswerSeconds: number;
  /** The integrity preset with its values, as `PUT …/tests/:id/integrity` takes them. */
  settings: { presetKey: 'strict' | 'standard' | 'open_book'; values: Record<string, string> };
}

const VOICE_SKILL = 'spoken_english';

/**
 * For `M3aRun.open(…, publish)`: choice questions, then a written one, then the spoken ones, each in a section of its own.
 * A shape without choice or written questions leaves that section out.
 */
export const publishSpoken =
  (shape: SpokenShape) =>
  async (request: APIRequestContext, ctx: RecruiterCtx, name: string): Promise<PublishedTest> => {
    const api: M1Api = {
      request,
      ...{ api: ctx.api, orgId: ctx.orgId, jwt: async () => ctx.jwt },
      supabaseUrl: env('E2E_SUPABASE_URL'),
      publishableKey: env('E2E_SUPABASE_PUBLISHABLE_KEY'),
    };
    const url = (path: string) => `${ctx.api}/v1/orgs/${ctx.orgId}${path}`;
    const headers = { Authorization: `Bearer ${ctx.jwt}` };
    const tag = randomBytes(4).toString('hex');
    const { prepSeconds, maxAnswerSeconds, durationMinutes } = shape;
    const count = shape.voice + 2;
    const rest = restClient(request, api.supabaseUrl, api.publishableKey);
    const bank = await seedBank(api, rest, tag, [
      { skill: VOICE_SKILL, format: 'voice', count, times: { prepSeconds, maxAnswerSeconds } },
    ]);
    const pool = await jsonOf<{ id: string }>(
      await request.post(url('/pools'), {
        headers,
        data: { name: `E2E spoken ${tag}`, format: 'voice', skillKey: VOICE_SKILL },
      }),
      201,
      'creating the voice pool',
    );
    await addPoolItems(api, pool.id, bank.get(bankKey('voice', VOICE_SKILL)) ?? []);
    const created = await jsonOf<{ test: { id: string }; version: { id: string } }>(
      await request.post(url('/tests'), { headers, data: { name, durationMinutes } }),
      201,
      'creating the test',
    );
    const { id } = created.test;
    const common = { shuffleItems: false, shuffleOptions: false };
    const many = <T>(n: number, item: (k: number) => T) =>
      Array.from({ length: n }, (_, k) => item(k + 1));
    const sections = [
      {
        ...common,
        ...{ mode: 'inline', format: 'mcq', name: 'Reasoning', weight: 40, navigation: 'free' },
        items: many(shape.mcq, (n) => ({
          format: 'mcq',
          prompt: `Synthetic question ${n}: which option is marked correct?`,
          options: MCQ_OPTIONS.map((text, i) => ({ id: ['a', 'b', 'c'][i], text })),
          correctOptionId: 'a',
        })),
      },
      {
        ...common,
        ...{ mode: 'inline', format: 'written', name: 'Writing', weight: 30 },
        ...{ navigation: 'forward_only', pasteRule: 'blocked' },
        items: many(shape.written, (n) => ({
          format: 'written',
          prompt: `Synthetic task ${n}: explain how a background job avoids doing work twice.`,
          rubric: {
            criteria: [
              {
                ...{ id: 'c1', label: 'Names the delivery ideas', maxPoints: 10, minHits: 2 },
                anchors: [...WRITTEN_ANCHORS],
              },
            ],
          },
        })),
      },
    ].filter((s) => s.items.length > 0);
    // The weights of a test make 100, also of one that leaves a section out.
    const weight = 100 - sections.reduce((sum, s) => sum + s.weight, 0);
    await jsonOf<unknown>(
      await request.put(url(`/tests/${id}/draft`), {
        headers,
        data: {
          ...{ name, durationMinutes, qualityCutoff: DEFAULT_CUTOFF },
          sections: [
            ...sections,
            {
              ...common,
              ...{ mode: 'pool', format: 'voice', name: 'Speaking', weight, items: [] },
              ...{ navigation: 'forward_only', poolId: pool.id, drawCount: shape.voice },
            },
          ],
        },
      }),
      200,
      'saving the draft with a voice section',
    );
    await jsonOf<unknown>(
      await request.put(url(`/tests/${id}/integrity`), { headers, data: shape.settings }),
      200,
      'saving the integrity settings',
    );
    await jsonOf<unknown>(
      await request.post(url(`/tests/${id}/publish`), {
        headers,
        data: { testVersionId: created.version.id },
      }),
      200,
      'publishing the test with a voice section',
    );
    return { testId: id, versionId: created.version.id, name };
  };

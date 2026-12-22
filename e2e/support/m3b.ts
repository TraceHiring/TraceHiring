// What the M3b specs share (specs/m3b-candidate-experience.md §14): the accessibility scan of B-33.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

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

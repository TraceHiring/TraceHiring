// What the two M3a chaos specs share on top of support/m3a.ts (specs/m3a-session-authority.md §14, AT-M3a-01 and
// AT-M3a-13): waiting until the edge took what was typed, comparing final.json, and the record of a run. A failure
// prints booleans, never an answer.
import type { TestInfo } from '@playwright/test';
import type { CandidateUi } from './candidate-ui.js';
import { poll } from './http.js';
import type { FinalAnswer } from './m3a.js';

/** What the edge took of a written item that is only ever typed at its end. For waiting, never a proof. */
const ackedText = (ui: CandidateUi, item: number): string => {
  const parts = new Map<string, string>();
  for (const b of ui.net.batches) {
    for (const e of b.events) {
      if (e.kind !== 'answer.text' || e.item !== item || b.refusedSeqs.includes(e.seq)) continue;
      parts.set(`${b.originId ?? b.streamId}:${e.seq}`, e.i ?? '');
    }
  }
  return [...parts.values()].join('');
};

export const waitTextAcked = (ui: CandidateUi, item: number, text: string): Promise<true> =>
  poll(`item ${item} acknowledged as typed`, { timeoutMs: 30_000, everyMs: 100 }, async () =>
    ackedText(ui, item) === text ? true : undefined,
  );

export const waitChoiceAcked = (ui: CandidateUi, item: number, option: string): Promise<true> =>
  poll(`the choice of item ${item} acknowledged`, { timeoutMs: 30_000, everyMs: 100 }, async () =>
    ui.net.batches.some((b) =>
      b.events.some(
        (e) =>
          e.kind === 'answer.choice' &&
          e.item === item &&
          e.option === option &&
          !b.refusedSeqs.includes(e.seq),
      ),
    )
      ? true
      : undefined,
  );

/** The caret to the end of the written answer, as a person does who goes on with it. */
export const caretToEnd = (ui: CandidateUi): Promise<void> =>
  ui.page.getByLabel('Your answer').press('Control+End');

/** Per position whether final.json holds exactly this answer. */
export const finalMatches = (
  final: ReadonlyMap<number, FinalAnswer>,
  expected: Readonly<Record<number, { text: string } | { choice: string }>>,
): Record<string, boolean> =>
  Object.fromEntries(
    Object.entries(expected).map(([position, want]) => {
      const got = final.get(Number(position));
      return [
        position,
        'text' in want
          ? got?.kind === 'text' && got.text === want.text
          : got?.kind === 'choice' && got.choice === want.choice,
      ];
    }),
  );

/** One line of JSON in the log and beside the test: ids and numbers only. */
export const recordFacts = async (
  testInfo: TestInfo,
  name: string,
  facts: Readonly<Record<string, number | string | boolean>>,
): Promise<void> => {
  const line = JSON.stringify({ spec: name, ...facts });
  process.stdout.write(`${line}\n`);
  await testInfo.attach(`${name}.json`, { body: line, contentType: 'application/json' });
};

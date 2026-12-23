// What the M3a specs about devices and the deadline share (AT-M3a-02, 14, 15, 18), on top of support/m3a.ts: the answer
// edits the edge acknowledged and applied, rebuilt from what the pages sent, and the written answer on the screen.
// Answers are compared as booleans: no failure here prints one.
import { expect } from '@playwright/test';
import type { CandidateUi, StartAnswer } from './candidate-ui.js';
import { poll } from './http.js';
import { typeAnswer } from './m3a.js';

/** An event as the page sent it (the network watcher types only a part of it), under the stream that numbered it. */
export interface AppliedEvent {
  streamId: string;
  seq: number;
  t: number;
  kind: string;
  item?: number;
  option?: string | null;
  p?: number;
  d?: number;
  i?: string;
  len?: number;
  n?: string;
}

/** One `answer.text` edit on a text (D1 §4.4). */
export const applyEdit = (text: string, { p = 0, d = 0, i = '' }: AppliedEvent): string =>
  text.slice(0, p) + i + text.slice(p + d);

/** What the edge acknowledged and did not refuse, over one candidate's pages in order, each event once. */
export const appliedEvents = (uis: readonly CandidateUi[]): AppliedEvent[] => {
  const seen = new Set<string>();
  const out: AppliedEvent[] = [];
  for (const batch of uis.flatMap((ui) => ui.net.batches)) {
    const streamId = batch.originId ?? batch.streamId;
    for (const event of batch.events as unknown as Omit<AppliedEvent, 'streamId'>[]) {
      const key = `${streamId}:${event.seq}`;
      if (seen.has(key) || batch.refusedSeqs.includes(event.seq)) continue;
      seen.add(key);
      out.push({ ...event, streamId });
    }
  }
  return out;
};

/** The acknowledged edits of a written item. */
export const appliedEdits = (uis: readonly CandidateUi[], item: number): AppliedEvent[] =>
  appliedEvents(uis).filter((e) => e.kind === 'answer.text' && e.item === item);

const waitAcked = (what: string, probe: () => boolean) =>
  poll(`${what} acknowledged`, { timeoutMs: 30_000, everyMs: 200 }, () =>
    Promise.resolve(probe() ? true : undefined),
  );

/** Waits until the acknowledged edits of a written item make exactly `text`. */
export const waitTextAcked = (uis: readonly CandidateUi[], item: number, text: string) =>
  waitAcked(
    'the written answer',
    () => appliedEdits(uis, item).reduce((before, e) => applyEdit(before, e), '') === text,
  );

/** Waits until the last acknowledged choice of an item is `option` (its id). */
export const waitChoiceAcked = (ui: CandidateUi, item: number, option: string) =>
  waitAcked(
    'the choice',
    () =>
      appliedEvents([ui])
        .filter((e) => e.kind === 'answer.choice' && e.item === item)
        .at(-1)?.option === option,
  );

/** What a new login on a running session was answered, before the page carried anything. */
export const waitStart = async (ui: CandidateUi) => {
  const start = await poll('the session start answer', { timeoutMs: 30_000, everyMs: 200 }, () =>
    Promise.resolve(ui.net.state.start ?? undefined),
  );
  return start as StartAnswer & {
    view: {
      answers: { position: number; text?: string; choice?: string }[];
      connectivity: { creditedSeconds: number; creditedResumes: number };
    };
  };
};

/** Types at the end of the answer: a page that just opened may have its caret at the start. */
export const addToAnswer = async (ui: CandidateUi, text: string): Promise<string> => {
  await ui.page.getByLabel('Your answer').press('Control+End');
  return typeAnswer(ui, text);
};

/** The editor takes input and shows exactly `text`. */
export const expectAnswerShown = async (ui: CandidateUi, text: string): Promise<void> => {
  const box = ui.page.getByLabel('Your answer');
  await expect(box).toBeEditable({ timeout: 30_000 });
  await expect.poll(async () => (await box.inputValue()) === text).toBe(true);
};

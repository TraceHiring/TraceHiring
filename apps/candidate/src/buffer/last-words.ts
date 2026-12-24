// What an error in the test screen left in the memory of the page, sent before the page is loaded anew (SEC-N-2). Only for a browser
// that keeps nothing on the device: otherwise recovery finds it there after the load.
import type { CandidateApi } from '../api';
import { sleepMs } from '../attach';
import { batchOf, CARRY } from './recover';
import { isEdit } from './seal';
import type { StreamTail } from './types';

/** The stopped stream: what the edge does not have of it, and what it is told that the edge has. */
export interface LastStream {
  readonly streamId: string;
  tail(): StreamTail;
  delivered(seq: number): void;
}

/** A link that was opened has to lead on: after this long the rest counts as lost. */
export const LAST_WORDS_MS = 5_000;

/** Sends it on its own stream, which nothing has replaced yet. Answers how many answer edits the edge refused, and how many are left. */
export const sendLastWords = async (
  api: Pick<CandidateApi, 'events'>,
  sessionToken: string,
  stream: LastStream,
): Promise<{ refused: number; left(): number }> => {
  const { streamId } = stream;
  const left = () => stream.tail().events;
  let refused = 0;
  /**
   * Not the start of a recording, nor what comes after it: its answer may say that the start was not taken, and the page that could
   * tell the recordings so is about to go (rule 8).
   */
  const next = () => {
    const events = left();
    const at = events.findIndex((e) => e.kind === 'voice.start');
    return batchOf({ streamId }, at < 0 ? events : events.slice(0, at));
  };
  const send = async () => {
    for (let batch = next(); batch.length > 0; batch = next()) {
      const before = left().length;
      const res = await api.events(sessionToken, { streamId, events: batch });
      if (!res.ok || res.value.ackStreamId !== streamId) return;
      const listed = new Set(res.value.refusedSeqs);
      refused += batch.filter((e) => listed.has(e.seq) && isEdit(e)).length;
      stream.delivered(res.value.ackSeq);
      if (left().length >= before) return;
      if (left().length > 0) await sleepMs(CARRY.minGapMs);
    }
  };
  await Promise.race([send(), sleepMs(LAST_WORDS_MS)]);
  return { refused, left: () => left().filter(isEdit).length };
};

// Builders of the note events (scratchpad, diary, help, nudges) and a page that sends them on the bare core.
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { objectText } from './edge.test-helpers.js';
import { evidenceKeys } from './session-core.js';
import { VoicePage } from './session-voice.test-helpers.js';
import { coreHarness, makePackage, startCore, type CoreHarness } from './session.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';

const event = (seq: number, t: number, body: object) => ({ seq, t, ...body }) as ClientEventV3;
export const pad = (seq: number, p: number, d: number, i: string, t = seq * 100) =>
  event(seq, t, { kind: 'scratch.text', p, d, i });
export const diary = (seq: number, entry = 'someone_entered', t = seq * 100) =>
  event(seq, t, { kind: 'diary.entry', entry });
export const help = (seq: number, what: 'open' | 'close', t = seq * 100) =>
  event(seq, t, { kind: `help.${what}` });
export const shown = (seq: number, nudgeNo: number, t = seq * 100) =>
  event(seq, t, { kind: 'nudge.shown', nudgeNo, key: 'fullscreen_exit' });
export const corrected = (seq: number, nudgeNo: number, t = seq * 100) =>
  event(seq, t, { kind: 'nudge.corrected', nudgeNo });

/** A page of a running D1 session (or of `pkg`). */
export const notePage = async (pkg: unknown = makePackage()): Promise<VoicePage> => {
  const h = await coreHarness(pkg);
  const { view } = await startCore(h);
  return new VoicePage(h, view.streamId);
};
const files = evidenceKeys(ORG, SESSION);
export const evidenceLines = (h: CoreHarness): Record<string, unknown>[] =>
  objectText(h.evidence, files.events)
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => JSON.parse(l) as Record<string, unknown>);
export const chainLines = (h: CoreHarness): string[] =>
  objectText(h.evidence, files.chain).trimEnd().split('\n');
/** The bodies stored in the object. */
export const storedKinds = (h: CoreHarness): string[] =>
  [...h.kv.list<{ body: { kind: string } }>({ prefix: 'ev:' })].map(([, e]) => e.body.kind);

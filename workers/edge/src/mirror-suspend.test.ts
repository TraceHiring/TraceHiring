// What a suspended session's messages carry (specs/m3b-candidate-experience.md §3.4, SR2-3, W0-20, W1-9; AT-M3b-20, AT-M3b-41):
// its extra time, accommodation and device like every message, and, because no final one may ever come, its served rows with
// the draws that place them, its recordings and its start photo. Synthetic data only.
import { servedRowsOf, SessionProgressMessage } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import {
  coreHarness,
  extras,
  fireDue,
  makePackage,
  makePackageV2,
  makePackageV3,
  serveCore,
  startInput,
  suspendAlarm,
} from './session.test-helpers.js';

const photo = { key: 'media/o/s/start_photo.jpg', sha256: 'a'.repeat(64), bytes: 1234 };
const suspended = async (pkg: unknown, withPhoto: boolean) => {
  const h = await coreHarness(pkg);
  const pinned = extras({ grantedPct: 25, extraTimeSeconds: 300 });
  const input = { extras: pinned, ...(withPhoto ? { photo, photoSkippedReason: null } : {}) };
  const out = await h.core.start(startInput(h.sha256, input));
  if (!out.ok) throw new Error(out.error);
  await fireDue(h);
  await serveCore(h, [1, 2]);
  h.clock.ms = suspendAlarm(h.clock.ms) + 1;
  await fireDue(h);
  h.clock.ms = h.alarm.at ?? h.clock.ms;
  await fireDue(h);
  return h.progress.map((m) => SessionProgressMessage.parse(m));
};

describe('the messages of a suspended session', () => {
  it.each([
    ['v2', makePackageV2()],
    ['v3', makePackageV3()],
  ])('%s: rows, draws, recordings and photo on suspend and tail, on no other', async (_v, pkg) => {
    const messages = await suspended(pkg, true);
    expect(messages.map((m) => m.kind)).toEqual(['start', 'suspend', 'tail']);
    const [start, ...over] = messages;
    for (const field of ['served', 'draws', 'poolSectionIds', 'voice', 'photo']) {
      expect(start).not.toHaveProperty(field);
    }
    for (const message of over) {
      const rows = servedRowsOf(message);
      expect(rows?.served.map((r) => r.position)).toEqual([1, 2]);
      expect(rows?.served.every((r) => r.nonceSha256?.length === 64)).toBe(true);
      expect(message).toMatchObject({
        voice: [],
        photo: { ...photo, mime: 'image/jpeg', blurredOnDevice: true },
      });
    }
    for (const message of messages) {
      expect(message).toMatchObject({ extraTimeSeconds: 300, accommodationApplied: false });
      expect(message.device?.policyId).toBe('dev-v1');
    }
  });

  it('v1: no rows without a section, but the photo, or that there is none', async () => {
    const messages = await suspended(makePackage(), false);
    const last = messages.at(-1);
    expect(last).toMatchObject({ kind: 'tail', photo: null });
    expect(last).not.toHaveProperty('served');
    expect(last === undefined ? undefined : servedRowsOf(last)).toBeNull();
  });
});

// AT-M3b-14 and W0-19, edge half (specs/m3b-candidate-experience.md B-8 to B-10; security review H2, M3, C1): the three flags are
// pinned before the first event and stay the candidate's own; every message says that an accommodation applied. Nobody who
// reads the messages, the evidence files or the logs can tell which one: a session with `no_camera` and `no_voice` leaves
// byte for byte what one with another accommodation leaves. Through the real routes and objects. Synthetic data only.
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { edgeAccommodationFlags, type AccommodationKind } from '@trace/shared/contracts/m3b';
import { describe, expect, it } from 'vitest';
import { objectText, serveNonce } from './edge.test-helpers.js';
import { Q1, vStart } from './session-voice.test-helpers.js';
import {
  AUTH,
  coreHarness,
  extras,
  fireDue,
  liveView,
  makePackageV3,
  postEvents,
  sessionHarness,
  startCoreV3,
  startInput,
  suspendAlarm,
} from './session.test-helpers.js';
import { INVITATION } from './token.test-helpers.js';

const ALL_OFF: AccommodationKind[] = ['no_camera', 'no_voice'];
/** Every word that would name one, in the contract's spelling and in the code's. */
const NAMES =
  /no_camera|no_voice|assistive|screen_reader|cameraOff|micMonitoringOff|mic_unavailable|"accommodation"|declaration/;

type End = 'submit' | 'withdraw' | 'suspend';
/** One session from the declaration to its end; what it left outside the objects. */
const run = async (kinds: AccommodationKind[], end: End) => {
  const h = await sessionHarness({
    pkg: makePackageV3(),
    overrides: {
      accommodationDeclare: async () => ({
        extraTime: null,
        // The object's own flags are answered, never these.
        flags: { applied: false, cameraOff: false, micMonitoringOff: false },
      }),
    },
  });
  const lobby = await h.login();
  const declared = await h.request('POST', '/v1/lobby/accommodations', {
    token: lobby,
    json: { declarationId: INVITATION, kinds, extraTime: null },
  });
  expect(declared.status).toBe(200);
  // The page of a no-camera candidate says `declined`; one that names the device reason is corrected.
  const photo = { skippedReason: kinds.includes('no_camera') ? 'no_camera' : 'declined' };
  const started = await h.request('POST', '/v1/session/start', {
    token: lobby,
    json: { rulesAcknowledged: true, photo },
  });
  expect(started.status).toBe(200);
  const { sessionToken: token, view } = (await started.json()) as {
    sessionToken: string;
    view: { streamId: string; accommodationFlags: unknown };
  };
  const session = h.session.sessions.get(INVITATION);
  if (session === undefined) throw new Error('no session');
  await fireDue({ clock: h.clock, core: session.core, alarm: session.alarm });
  await h.request('GET', `/v1/session/items/${Q1}`, { token });
  const skip = {
    ...{ seq: 1, t: 100, kind: 'voice.skip', item: Q1, n: serveNonce(Q1) },
    reason: kinds.includes('no_voice') ? 'accommodation' : 'mic_unavailable',
  } as ClientEventV3;
  // A start after it is refused: the file says nothing of that either.
  await postEvents(h, token, view.streamId, [skip, vStart(2, Q1)]);
  if (end === 'submit') {
    await h.request('POST', '/v1/session/submit', {
      token,
      json: { streamId: view.streamId, finalSeq: 2 },
    });
  } else if (end === 'withdraw') {
    await h.request('POST', '/v1/session/withdraw', { token, json: { confirm: 'withdraw' } });
  } else {
    h.clock.ms = suspendAlarm(h.clock.ms) + 1;
  }
  await fireDue({ clock: h.clock, core: session.core, alarm: session.alarm });
  const files = [...h.evidence.objects.keys()]
    .sort()
    .map((key) => `${key}\n${objectText(h.evidence, key)}`);
  const messages = h.queue.sent.map((m) => JSON.stringify(m));
  return { h, view, files, messages, outside: [...files, ...messages, ...h.lines].join('\n') };
};

describe('which accommodation (W0-19)', () => {
  it.each<End>(['submit', 'withdraw', 'suspend'])(
    'cannot be told from what a session leaves: %s',
    async (end) => {
      const off = await run(ALL_OFF, end);
      const other = await run(['screen_reader'], end);
      expect(off.view.accommodationFlags).toEqual({
        applied: true,
        cameraOff: true,
        micMonitoringOff: true,
      });
      expect(off.messages.length).toBeGreaterThan(1);
      expect(off.files.length).toBeGreaterThan(2);
      expect(off.outside).toContain('voice.skip');
      expect(off.outside).not.toMatch(NAMES);
      expect(off.files).toEqual(other.files);
      expect(off.messages).toEqual(other.messages);
      expect(off.h.lines).toEqual(other.h.lines);
      for (const message of off.messages) {
        expect(JSON.parse(message)).toMatchObject({ accommodationApplied: true });
      }
    },
  );

  it('that none applied is said too', async () => {
    const none = await run([], 'submit');
    for (const message of none.messages) {
      expect(JSON.parse(message)).toMatchObject({ accommodationApplied: false });
    }
  });
});

describe('the pinned flags (B-10)', () => {
  const flags = { applied: true, cameraOff: true, micMonitoringOff: false };

  it('are there before the first event, survive a reload, and no later login changes them', async () => {
    const h = await coreHarness(makePackageV3());
    const { view } = await startCoreV3(h, { extras: extras({ flags }) });
    expect(view.accommodationFlags).toEqual(flags);
    expect(h.kv.get<{ gseqHw: number; extras: unknown }>('meta')).toMatchObject({
      gseqHw: 0,
      extras: { flags },
    });
    expect(liveView(await h.core.attach(AUTH)).accommodationFlags).toEqual(flags);
    const again = await h.core.start(startInput(h.sha256));
    if (!again.ok || again.kind !== 'live') throw new Error('refused');
    expect(again.view.accommodationFlags).toEqual(flags);
  });

  it('keep any photo out of the session, whatever the start says (B-9)', async () => {
    const h = await coreHarness(makePackageV3());
    const photo = { key: 'media/x/start_photo.jpg', sha256: 'a'.repeat(64), bytes: 10 };
    const input = { photo, photoSkippedReason: null, extras: extras({ flags }) };
    expect(await h.core.start(startInput(h.sha256, input))).toMatchObject({ photoSha256: null });
    expect(h.kv.get('meta')).toMatchObject({ photo: null, photoSkippedReason: 'declined' });
  });
});

// M4 A4-13: the edge keeps one flag more than a page may know. The view's schema is strict, so a fourth key would not be a leak only:
// the page of exactly these candidates could not load the test (W0-SEC-12).
it('that a candidate types with a help is in no view, after the start and after a reload', async () => {
  const h = await coreHarness(makePackageV3());
  const flags = edgeAccommodationFlags(['screen_reader']);
  expect(flags.inputAssist).toBe(true);
  const { view } = await startCoreV3(h, { extras: extras({ flags }) });
  const again = liveView(await h.core.attach(AUTH));
  for (const seen of [view, again]) {
    expect(seen.accommodationFlags).toEqual({
      ...{ applied: true, cameraOff: false, micMonitoringOff: false },
    });
    expect(JSON.stringify(seen)).not.toContain('inputAssist');
  }
});

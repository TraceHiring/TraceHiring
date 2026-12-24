// AT-M3b-30, edge half (specs/m3b-candidate-experience.md B-15, W0-9): a package v3 is stored, drawn and served as a v2 one
// plus its voice items, which carry their two times and the attempt; v1 and v2 packages answer the shapes they had. A
// voice item is no text or choice question. Synthetic data only.
import {
  ServedItemV2,
  ServedItemV3,
  SessionAttachResV2,
  SessionStartResM3b,
  SessionViewV3,
} from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { serveNonce } from './edge.test-helpers.js';
import {
  AUTH,
  coreHarness,
  heartbeat,
  liveView,
  makePackageV2,
  makePackageV3,
  sessionHarness,
  startCoreV3,
  startInput,
  text,
  VOICE,
  VOICE_POSITIONS,
  VOICE_SECONDS,
} from './session.test-helpers.js';

const [SPOKEN] = VOICE_POSITIONS;

describe('package v3 sessions (B-15)', () => {
  it('starts with the v3 view: the voice section, its positions and no attempt yet', async () => {
    const h = await coreHarness(makePackageV3());
    const { view } = await startCoreV3(h);
    expect(view.v).toBe(3);
    expect(view.sections.map((s) => s.format)).toEqual(['mcq', 'voice', 'mcq']);
    expect(view.items.filter((i) => i.kind === 'voice').map((i) => i.position)).toEqual([
      ...VOICE_POSITIONS,
    ]);
    expect(view.voice).toEqual([]);
    expect(view.language).toBe('en'); // for the `lang` of its questions (B-41)
    expect(SessionViewV3.parse(liveView(await h.core.attach(AUTH))).v).toBe(3);
  });

  it('serves a voice item with its two times, its attempt and a nonce, and nothing that names the item', async () => {
    const h = await coreHarness(makePackageV3());
    await startCoreV3(h);
    const out = await h.core.item(AUTH, SPOKEN);
    if (!out.ok || !('v2' in out)) throw new Error('item refused');
    expect(ServedItemV3.parse(out.v2)).toEqual({
      position: SPOKEN,
      kind: 'voice',
      sectionId: VOICE,
      prompt: expect.stringContaining('[synthetic] spoken question'),
      prepSeconds: 30,
      maxAnswerSeconds: VOICE_SECONDS,
      attempt: 1,
      servedAt: new Date(h.clock.ms).toISOString(),
      nonce: serveNonce(SPOKEN),
    });
  });

  it('refuses typed text at a voice position whole, and keeps what came before', async () => {
    const h = await coreHarness(makePackageV3());
    const { view } = await startCoreV3(h);
    await h.core.item(AUTH, SPOKEN);
    const typed = { streamId: view.streamId, events: [heartbeat(1), text(2, SPOKEN, 0, 0, 'x')] };
    expect(await h.core.events(AUTH, typed)).toEqual({ ok: false, error: 'bad_request' });
    expect(
      await h.core.events(AUTH, { streamId: view.streamId, events: [heartbeat(1)] }),
    ).toMatchObject({ ok: true, ackSeq: 1 });
  });

  it('answers the v3 shapes through the routes, and a v2 package keeps its own', async () => {
    const h = await sessionHarness({ pkg: makePackageV3() });
    const { token, res } = await h.startSession();
    const started = SessionStartResM3b.parse(await res.json());
    expect('view' in started && 'v' in started.view && started.view.v).toBe(3);
    const attached = await h.request('POST', '/v1/session/attach', { token, json: {} });
    const { view } = (await attached.json()) as { view: unknown };
    expect(SessionViewV3.parse(view).state).toBe('in_progress');
    const item = await h.request('GET', `/v1/session/items/${SPOKEN}`, { token });
    expect(ServedItemV3.parse(await item.json()).kind).toBe('voice');

    const old = await sessionHarness({ pkg: makePackageV2() });
    const session = await old.startSession();
    const again = await old.request('POST', '/v1/session/attach', {
      token: session.token,
      json: {},
    });
    expect(SessionAttachResV2.parse(await again.json()).view.v).toBe(2);
    const first = await old.request('GET', '/v1/session/items/1', { token: session.token });
    expect(ServedItemV2.parse(await first.json()).kind).toBe('mcq');
  });

  it('refuses a v3 package whose voice section has no spare question, or a v2 one that holds a voice item', async () => {
    const h = await coreHarness(makePackageV3({ voiceItems: 2 }));
    expect(await h.core.start(startInput(h.sha256))).toMatchObject({ pkg: 'schema' });
    const old = await coreHarness({ ...makePackageV3(), v: 2 });
    expect(await old.core.start(startInput(old.sha256))).toMatchObject({ pkg: 'schema' });
  });
});

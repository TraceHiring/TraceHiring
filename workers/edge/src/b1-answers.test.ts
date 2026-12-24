// What a candidate of a test from before M4 (bundle b1) is answered, byte for byte (docs/progress/m4-prep/preflight.md section 5, A4-45).
// Recorded on 2026-12-24, before any stream of M4 touched the edge. This test stays in `pnpm verify` for good: M8 relies on it. The
// recording is never written again to make it pass. A new field goes out for bundle b2 only; an app that is one deploy behind refuses
// an answer with a key it does not know. Tokens are masked, their signatures are random. Synthetic data only.
import type { LobbyContext } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import recorded from './b1-answers.recorded.json' with { type: 'json' };
import { LINK } from './edge.test-helpers.js';
import {
  choice,
  makePackage,
  makePackageV2,
  makePackageV3,
  postEvents,
  sessionHarness,
} from './session.test-helpers.js';

const LOBBY: Omit<LobbyContext, 'flags'> = {
  ...{ uses: { voice: false, microphone: false }, extraTimeAutoMaxPct: 25 },
  ...{ accommodationsDeclared: false, extraTime: null },
  support: { email: 'help@example.test', whatsapp: null },
};
const JWS = /[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;

const journey = async (pkg: unknown): Promise<Record<string, string>> => {
  const said: Record<string, string> = {};
  const h = await sessionHarness({
    pkg,
    overrides: {
      accommodationDeclare: () =>
        Promise.resolve({ extraTime: null, flags: null, extraTimeAutoMaxPct: 25 }),
    },
  });
  // The fake api's own login answer, with the context that api sends since M3b.
  const api = (h.env as unknown as { API: Record<string, (i: unknown) => Promise<object>> }).API;
  const mint = api['lobbyMint']!;
  api['lobbyMint'] = Object.assign(
    async (input: unknown) => ({ ...(await mint(input)), lobby: LOBBY }),
    mint,
  );
  const hear = async (name: string, res: Response): Promise<unknown> => {
    const text = await res.text();
    said[name] = `${res.status} ${text.replace(JWS, '<token>')}`;
    return JSON.parse(text);
  };
  await hear('resolve', await h.request('POST', '/v1/invite/resolve', { json: { token: LINK() } }));
  await hear('otp', await h.request('POST', '/v1/otp/request', { json: { token: LINK() } }));
  const code = h.codes().at(-1) ?? '';
  const login = (await hear(
    'login',
    await h.request('POST', '/v1/otp/verify', { json: { token: LINK(), code } }),
  )) as { lobbyToken: string };
  const lobby = login.lobbyToken;
  await hear(
    'declaration',
    await h.request('POST', '/v1/lobby/accommodations', {
      token: lobby,
      json: {
        ...{ declarationId: '12121212-1212-4212-8212-121212121212', extraTime: null },
        kinds: ['assistive_input', 'no_camera'],
      },
    }),
  );
  const started = (await hear(
    'start',
    await h.request('POST', '/v1/session/start', {
      token: lobby,
      json: { rulesAcknowledged: true, photo: { skippedReason: 'declined' } },
    }),
  )) as { sessionToken: string; view: { streamId: string } };
  const token = started.sessionToken;
  await hear('item', await h.request('GET', '/v1/session/items/1', { token }));
  await hear('events', await postEvents(h, token, started.view.streamId, [choice(1, 1, null)]));
  const attached = (await hear(
    'attach',
    await h.request('POST', '/v1/session/attach', { token, json: {} }),
  )) as { view: { streamId: string } };
  await hear(
    'submit',
    await h.request('POST', '/v1/session/submit', {
      token,
      json: { streamId: attached.view.streamId, finalSeq: 0 },
    }),
  );
  return said;
};

const PACKAGES = { v1: makePackage, v2: makePackageV2, v3: makePackageV3 } as const;

describe('the answers of a test of bundle b1', () => {
  it.each(['v1', 'v2', 'v3'] as const)('package %s: the same bytes as before M4', async (v) => {
    expect(await journey(PACKAGES[v]())).toEqual(recorded[v]);
  });

  it('the recording is a whole journey, and says nothing of what M4 adds', () => {
    for (const answers of Object.values(recorded)) {
      expect(Object.keys(answers)).toEqual([
        ...['resolve', 'otp', 'login', 'declaration', 'start', 'item', 'events', 'attach'],
        'submit',
      ]);
      for (const text of Object.values(answers)) expect(text).toMatch(/^200 \{/);
      expect(JSON.stringify(answers)).not.toMatch(
        /usesCamera|warmup|tagScope|labMode|inputAssist|mediaRequests|monitoring|strictPause|probe|followUp/,
      );
    }
  });
});

// AT-D32, edge half (specs/d1-demo-slice.md §9, L-23; CLAUDE.md "no PII in logs"): no link token, OTP code, lobby
// token, photo hash, event payload, label or contact reaches an edge log line. Two kinds of check:
//  - static, on the real production sources: nothing calls `console` directly, only route-support.ts builds a logger,
//    and every log call names a literal event from LOG_EVENTS with fields from LOG_FIELDS only, so a new log line is a
//    reviewed change to this file;
//  - dynamic: synthetic PII, link tokens, codes and tokens are planted in the request (body, query string, headers,
//    Bearer) and in the failures (the thrown error's message from api, the OTP object and the mirror queue, and the
//    test package's bytes), every logging path is driven (rpc unavailable, otp lock, an invalid package at session
//    start, final and progress mirrors that fail for 24 h, the shared 500 path), and none of the planted values
//    appears in a line. AT-M3a-28 adds the serve nonce, the buffer key and the session token's claims.
// Synthetic values are built at run time (no literal PII-shaped fixture sits in the repo).
import { describe, expect, it } from 'vitest';
import { sha256HexBytes, utf8 } from './encoding.js';
import {
  createHarness,
  NOTICE_ID,
  NOTICE_SHA,
  serveNonce,
  testJpeg,
  type Harness,
} from './edge.test-helpers.js';
import type { EdgeMethod } from './rpc.js';
import {
  installPackage,
  makePackage,
  makePackageV3,
  PACKAGE_KEY,
  postEvents,
  serveHttp,
  sessionHarness,
  WRITTEN,
} from './session.test-helpers.js';
import { Q1, vStart } from './session-voice.test-helpers.js';
import { INVITATION } from './token.test-helpers.js';

declare global {
  interface ImportMeta {
    glob(
      patterns: string[],
      options: { query: '?raw'; import: 'default'; eager: true },
    ): Record<string, string>;
  }
}

/** Every event a production log call may use (first argument of `debug|info|warn|error`). */
const LOG_EVENTS = [
  'candidate_rpc.unavailable',
  'otp.locked',
  'session.package_invalid',
  'session.mirror_failed',
  'session.voice_lost',
  'withdrawal.unrecorded',
  'edge.rate_limited',
  'edge.rate_limiter_error',
];
/** Every field a production log call may pass: ids, cause constants, route labels and counts only. */
const LOG_FIELDS = ['method', 'invitationId', 'sessionId', 'pkg', 'failures', 'route'];
/** The shared error path of @trace/workers-http (its message is dropped by serialize-error). */
const SHARED_EVENTS = ['request.failed'];

const allSources = import.meta.glob(['./**/*.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
});
const production = Object.entries(allSources).filter(
  ([path]) => !/\.test(?:-helpers)?\.ts$/.test(path) && !path.endsWith('.d.ts'),
);

const LOG_CALL = /\.\s*(?:debug|info|warn|error)\s*\(\s*([^,)]*)(?:,\s*\{([^}]*)\})?/g;

/** The events and field names of every log call in a source. */
const logCalls = (text: string) =>
  [...text.matchAll(LOG_CALL)].map((m) => ({
    event: (m[1] ?? '').trim(),
    fields: (m[2] ?? '')
      .split(',')
      .map((f) => f.split(':')[0]?.trim() ?? '')
      .filter((f) => f !== ''),
  }));

// ---- synthetic values ---------------------------------------------------------------------------------------------
const letters = (n: number, seed: number) =>
  Array.from({ length: n }, (_, i) => String.fromCharCode(97 + ((seed * 7 + i * 5) % 26))).join('');
const digits = (n: number, seed: number) =>
  Array.from({ length: n }, (_, i) => String((seed * 3 + i * 7) % 10)).join('');
const SECRETS = {
  email: `${letters(7, 1)}.${letters(5, 2)}@${letters(6, 3)}.example`,
  mobile: `9${digits(9, 4)}`,
  label: `Candidate ${letters(6, 5)}`,
  link: `${letters(20, 6)}_${letters(22, 7)}`,
  jwt: ['eyJ' + letters(18, 8), 'eyJ' + letters(22, 9), letters(30, 10)].join('.'),
  sessionToken: ['eyJ' + letters(16, 11), 'eyJ' + letters(20, 12), letters(28, 13)].join('.'),
  wrongCode: digits(6, 14),
  answer: `answer text ${letters(12, 15)}`,
};

/** Synthetic client addresses (documentation ranges, RFC 5737 / RFC 3849): never a signal, never logged (rule 7). */
const ADDRESSES = ['203.0.113.77', '198.51.100.42', '2001:db8::5e'];
const query = () => `?t=${SECRETS.link}&e=${encodeURIComponent(SECRETS.email)}&s=${SECRETS.jwt}`;
const noisyHeaders = () => ({ 'x-contact': SECRETS.email, 'x-mobile': SECRETS.mobile });
const boom = () => new Error(`failed for ${Object.values(SECRETS).join(' ')}`);

/** Every CandidateRpc method failing with a message full of planted values. */
const failing = (methods: EdgeMethod[]) =>
  Object.fromEntries(methods.map((m) => [m, () => Promise.reject(boom())]));

const events = (lines: readonly string[]) =>
  lines.map((l) => (JSON.parse(l) as { event: string }).event);

const expectClean = (lines: readonly string[], extra: readonly string[] = []) => {
  const all = lines.join('\n');
  for (const value of [...Object.values(SECRETS), ...extra]) {
    expect(value.length).toBeGreaterThanOrEqual(6);
    expect(all).not.toContain(value);
  }
};

/** The lobby token and its three parts: none may appear in a line. */
const tokenParts = (token: string) => [token, ...token.split('.')];

describe('edge log lines carry no payload, token or code (AT-D32, edge half)', () => {
  it('finds a bad log call in a synthetic source, so the static scan can fail', () => {
    expect(logCalls("log.warn('otp.locked', { invitationId: id });")).toEqual([
      { event: "'otp.locked'", fields: ['invitationId'] },
    ]);
    expect(logCalls('logger.error(`x ${code}`, { code });')).toEqual([
      { event: '`x ${code}`', fields: ['code'] },
    ]);
  });

  it('production sources never call console, build a logger only in route-support, and log listed events only', () => {
    expect(production.map(([p]) => p)).toEqual(
      expect.arrayContaining(['./route-support.ts', './routes-invite.ts']),
    );
    const seen: string[] = [];
    for (const [path, text] of production) {
      expect({ path, console: /\bconsole\s*\./.test(text) }).toEqual({ path, console: false });
      if (path !== './route-support.ts') {
        expect({ path, logger: /\bcreateLogger\s*\(/.test(text) }).toEqual({ path, logger: false });
      }
      for (const call of logCalls(text)) {
        const event = /^'([a-z0-9_.]+)'$/.exec(call.event)?.[1];
        expect({ path, event }).toEqual({ path, event: expect.stringMatching(/./) });
        expect(LOG_EVENTS).toContain(event);
        for (const field of call.fields) expect(LOG_FIELDS).toContain(field);
        seen.push(String(event));
      }
    }
    // Every listed event is still used, so the list cannot grow stale and hide a removed check.
    expect([...new Set(seen)].sort()).toEqual([...LOG_EVENTS].sort());
  });

  it('link and OTP routes: api failures log the method only, never the link, contact or message', async () => {
    const h = await createHarness(failing(['inviteResolve']));
    for (const path of ['/v1/invite/resolve', '/v1/otp/request', '/v1/otp/verify']) {
      const res = await h.request('POST', path + query(), {
        json: { token: SECRETS.link, code: SECRETS.wrongCode },
        headers: noisyHeaders(),
      });
      // resolve and request take only `token`, so the extra `code` is a strict-parse 400 there; verify reaches api.
      expect([400, 503]).toContain(res.status);
    }
    for (const path of ['/v1/invite/resolve', '/v1/otp/request']) {
      const res = await h.request('POST', path + query(), {
        json: { token: SECRETS.link },
        headers: noisyHeaders(),
      });
      expect(res.status).toBe(503);
    }
    expect(events(h.lines)).toEqual(Array(3).fill('candidate_rpc.unavailable'));
    expectClean(h.lines);
  });

  it.each(['deny', 'reject'] as const)(
    'link-route limiter (%s) logs the route label only, never the link, an address or a header',
    async (mode) => {
      const h = await createHarness();
      h.limiter.state.mode = mode;
      const headers = {
        ...noisyHeaders(),
        'cf-connecting-ip': ADDRESSES[0] ?? '',
        'x-forwarded-for': ADDRESSES.slice(1).join(', '),
        'user-agent': `agent ${SECRETS.label}`,
      };
      const json = [
        { token: SECRETS.link },
        { token: SECRETS.link },
        { token: SECRETS.link, code: SECRETS.wrongCode },
      ];
      const paths = ['/v1/invite/resolve', '/v1/otp/request', '/v1/otp/verify'];
      for (const [i, path] of paths.entries()) {
        const res = await h.request('POST', path + query(), { json: json[i], headers });
        expect(res.status).toBe(mode === 'deny' ? 429 : 503);
      }
      const event = mode === 'deny' ? 'edge.rate_limited' : 'edge.rate_limiter_error';
      expect(events(h.lines)).toEqual([event, event, event]);
      for (const line of h.lines) {
        const data = (JSON.parse(line) as { data: Record<string, unknown> }).data;
        expect(Object.keys(data)).toEqual(['route']);
        expect(['resolve', 'otp_request', 'otp_verify']).toContain(data.route);
      }
      expectClean(h.lines, [...ADDRESSES, 'cf-connecting-ip', 'x-forwarded-for', 'user-agent']);
      // Nothing about the request reached the limiter's key either.
      expect(h.limiter.keys()).toEqual(['link:resolve', 'link:otp_request', 'link:otp_verify']);
    },
  );

  it('a failed send logs the method only, never the issued code', async () => {
    const h = await createHarness(failing(['messagingSend']));
    const res = await h.request('POST', '/v1/otp/request' + query(), {
      json: { token: SECRETS.link },
      headers: noisyHeaders(),
    });
    expect(res.status).toBe(503);
    expect(h.codes()).toHaveLength(1);
    expect(events(h.lines)).toEqual(['candidate_rpc.unavailable']);
    expectClean(h.lines, h.codes());
  });

  it('the OTP lock logs the invitation id only, never the wrong codes or the issued code', async () => {
    const h = await createHarness();
    expect(
      (await h.request('POST', '/v1/otp/request', { json: { token: SECRETS.link } })).status,
    ).toBe(200);
    const issued = h.codes()[0] ?? '';
    const wrong = String((Number(issued) + 1) % 1_000_000).padStart(6, '0');
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await h.request('POST', '/v1/otp/verify' + query(), {
        json: { token: SECRETS.link, code: wrong },
        headers: noisyHeaders(),
      });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 429]);
    expect(events(h.lines)).toEqual(['otp.locked']);
    expectClean(h.lines, [issued, wrong]);
  });

  it('lobby routes: api failures log the method only, never the lobby token, body or hash', async () => {
    const h = await createHarness(
      failing(['ageDeclare', 'noticeGet', 'consentRecord', 'photoPermit']),
    );
    const token = await h.login();
    const loginCodes = h.codes();
    // A valid JPEG (the bytes are checked before photoPermit, SEC-1) with the planted values in its scan data.
    const jpeg = testJpeg(640, 480);
    const photo = new Uint8Array([
      ...jpeg.slice(0, -2),
      ...utf8(`${SECRETS.answer} ${SECRETS.label}`),
      ...jpeg.slice(-2),
    ]);
    const photoSha = await sha256HexBytes(photo);
    const sends: [string, string, Parameters<Harness['request']>[2]][] = [
      ['POST', '/v1/lobby/age', { token, json: { adult: true }, headers: noisyHeaders() }],
      ['GET', '/v1/lobby/notice', { token, headers: noisyHeaders() }],
      [
        'POST',
        '/v1/lobby/consent',
        {
          token,
          json: { noticeVersionId: NOTICE_ID, renderedSha256: NOTICE_SHA, accepted: true },
          headers: noisyHeaders(),
        },
      ],
      [
        'PUT',
        '/v1/lobby/photo',
        {
          token,
          body: photo,
          headers: { ...noisyHeaders(), 'content-type': 'image/jpeg', 'x-photo-sha256': photoSha },
        },
      ],
    ];
    for (const [method, path, init] of sends) {
      expect((await h.request(method, path + query(), init)).status).toBe(503);
    }
    expect(events(h.lines)).toEqual(Array(4).fill('candidate_rpc.unavailable'));
    expectClean(h.lines, [...tokenParts(token), ...loginCodes, photoSha]);
  });

  // M3b (AT-M3b-28, W0-19): the declaration, the switch and the withdrawal.
  it('the M3b lobby routes log the method only, never a kind, a flag or a token', async () => {
    const h = await createHarness(
      failing(['accommodationDeclare', 'extraTimeStartNow', 'consentWithdraw', 'portalMint']),
    );
    const token = await h.login();
    const kinds = ['no_camera', 'no_voice'];
    const json = { declarationId: NOTICE_ID, kinds, extraTime: null };
    const headers = noisyHeaders();
    const sends: [string, unknown, number][] = [
      ['/v1/lobby/accommodations', json, 503],
      ['/v1/lobby/accommodations', { ...json, reason: SECRETS.answer }, 400],
      ['/v1/lobby/extra-time/start-now', {}, 503],
      ['/v1/lobby/withdraw', { confirm: 'withdraw' }, 200],
    ];
    for (const [path, body, status] of sends) {
      const res = await h.request('POST', path + query(), { token, json: body, headers });
      expect(res.status, path).toBe(status);
      expect(await res.text(), path).not.toMatch(/no_camera|no_voice/);
    }
    for (let n = 0; n < 5; n += 1) await h.otp.fireAlarm(INVITATION);
    // The retries of a withdrawal log nothing while api is down.
    expect(events(h.lines)).toEqual(Array(2).fill('candidate_rpc.unavailable'));
    expectClean(h.lines, [...tokenParts(token), 'no_camera', 'no_voice', 'cameraOff', 'micMonit']);
  });

  it('a voice route that fails logs nothing of the recording, and notes reach no line', async () => {
    const h = await sessionHarness({ pkg: makePackageV3() });
    const { token, view } = await h.startSession();
    await h.request('GET', `/v1/session/items/${Q1}`, { token });
    const pad = { seq: 2, t: 200, kind: 'scratch.text', p: 0, d: 0, i: SECRETS.answer };
    await postEvents(h, token, view.streamId, [vStart(1, Q1), pad as ReturnType<typeof vStart>]);
    const body = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...utf8(SECRETS.label)]);
    const sha = await sha256HexBytes(body);
    h.evidence.bucket.put = () => Promise.reject(boom());
    const put = await h.request('PUT', `/v1/session/voice/${Q1}/1/0` + query(), {
      token,
      body,
      headers: {
        ...noisyHeaders(),
        'content-type': 'audio/webm;codecs=opus',
        'x-chunk-sha256': sha,
      },
    });
    expect(put.status).toBe(503);
    await h.request('POST', '/v1/session/submit', {
      token,
      json: { streamId: view.streamId, finalSeq: 2 },
    });
    const session = h.session.sessions.get(INVITATION);
    if (session === undefined) throw new Error('no session');
    for (let guard = 0; session.alarm.at !== null && guard < 1000; guard += 1) {
      h.clock.ms = Math.max(h.clock.ms, session.alarm.at);
      await session.core.alarm();
    }
    expect(events(h.lines)).toEqual(['session.mirror_failed']);
    expectClean(h.lines, [...tokenParts(token), sha, serveNonce(Q1), 'voice-parts', 'scratch']);
  });

  // M2 (AT-M2-19, R5-19, R5-24): the purpose and portal paths log the method only, never a code, token or slot.
  it('a manage OTP whose send fails logs the method only, never the code or the link', async () => {
    const h = await createHarness(failing(['messagingSend']));
    const res = await h.request('POST', '/v1/otp/request' + query(), {
      json: { token: SECRETS.link, purpose: 'manage' },
      headers: noisyHeaders(),
    });
    expect(res.status).toBe(503);
    expect(h.calls.find((c) => c.method === 'messagingSend')?.input.purpose).toBe('manage');
    expect(events(h.lines)).toEqual(['candidate_rpc.unavailable']);
    expect(JSON.parse(h.lines[0] ?? '{}')).toMatchObject({ data: { method: 'messagingSend' } });
    expectClean(h.lines, h.codes());
  });

  it('a manage verify whose portal mint fails logs the method only, never the code or nonce', async () => {
    const h = await createHarness(failing(['portalMint']));
    const sent = await h.request('POST', '/v1/otp/request', {
      json: { token: SECRETS.link, purpose: 'manage' },
    });
    expect(sent.status).toBe(200);
    const code = h.codes()[0] ?? '';
    const res = await h.request('POST', '/v1/otp/verify' + query(), {
      json: { token: SECRETS.link, code },
      headers: noisyHeaders(),
    });
    expect(res.status).toBe(503);
    const nonce = String(h.calls.find((c) => c.method === 'portalMint')?.input.nonce);
    expect(events(h.lines)).toEqual(['candidate_rpc.unavailable']);
    expect(JSON.parse(h.lines[0] ?? '{}')).toMatchObject({ data: { method: 'portalMint' } });
    expectClean(h.lines, [code, nonce]);
  });

  it('portal routes: api failures log the method only, never the portal token, slot id or body', async () => {
    const h = await createHarness(failing(['portalSlots', 'portalReschedule']));
    const portal = await h.loginPortal();
    const loginCodes = h.codes();
    const slotId = '9a9a9a9a-9a9a-49a9-89a9-9a9a9a9a9a9a';
    const slots = await h.request('GET', '/v1/portal/slots' + query(), {
      token: portal,
      headers: noisyHeaders(),
    });
    const moved = await h.request('POST', '/v1/portal/reschedule' + query(), {
      token: portal,
      json: { toSlotId: slotId },
      headers: noisyHeaders(),
    });
    expect([slots.status, moved.status]).toEqual([503, 503]);
    expect(events(h.lines)).toEqual(['candidate_rpc.unavailable', 'candidate_rpc.unavailable']);
    for (const line of h.lines) {
      const data = (JSON.parse(line) as { data: Record<string, unknown> }).data;
      expect(Object.keys(data)).toEqual(['method']);
    }
    expectClean(h.lines, [...tokenParts(portal), ...loginCodes, slotId]);
  });

  // M3b (AT-M3b-28): the status login, the status page and its withdrawal.
  it.each(['portalCheck', 'messagingSend', 'portalMint'] as const)(
    'a status login whose %s fails logs the method only, never the code, nonce or link',
    async (method) => {
      const h = await createHarness(failing([method]));
      const json = { token: SECRETS.link, purpose: 'status' };
      const sent = await h.request('POST', '/v1/otp/request' + query(), {
        json,
        headers: noisyHeaders(),
      });
      if (method === 'portalMint') {
        const res = await h.request('POST', '/v1/otp/verify' + query(), {
          json: { token: SECRETS.link, code: h.codes().at(-1) },
          headers: noisyHeaders(),
        });
        expect(res.status).toBe(503);
      } else {
        expect(sent.status).toBe(503);
      }
      expect(events(h.lines)).toEqual(['candidate_rpc.unavailable']);
      expect(JSON.parse(h.lines[0] ?? '{}')).toMatchObject({ data: { method } });
      const nonce = h.calls.find((c) => c.method === 'portalMint')?.input.nonce;
      expectClean(h.lines, [...h.codes(), ...(typeof nonce === 'string' ? [nonce] : [])]);
    },
  );

  it('the status page and its withdrawal log the method only, never a token, title, contact or answer', async () => {
    // An answer that does not fit, with a title and a contact in it, and a withdrawal api does not take.
    const h = await createHarness({
      ...failing(['consentWithdraw']),
      statusGet: async () => ({ title: SECRETS.label, support: { email: SECRETS.email } }),
    });
    const portal = await h.loginPortal();
    const codes = h.codes();
    const sends = [
      ['GET', '/v1/portal/status', undefined, 503],
      ['POST', '/v1/portal/withdraw', { confirm: 'withdraw', reason: SECRETS.answer }, 400],
      ['POST', '/v1/portal/withdraw', { confirm: 'withdraw' }, 200],
    ] as const;
    for (const [method, path, json, status] of sends) {
      const res = await h.request(method, path + query(), {
        token: portal,
        headers: noisyHeaders(),
        ...(json === undefined ? {} : { json }),
      });
      expect(res.status, path).toBe(status);
    }
    for (let n = 0; n < 3; n += 1) await h.otp.fireAlarm(INVITATION);
    expect(events(h.lines)).toEqual(['candidate_rpc.unavailable']);
    expectClean(h.lines, [...tokenParts(portal), ...codes]);
  });

  it('a photo refused under "no camera" logs nothing', async () => {
    const h = await createHarness();
    const token = await h.login();
    const flags = { applied: true, cameraOff: true, micMonitoringOff: false };
    await h.otp.cores.get(INVITATION)?.proposeDeclaration(NOTICE_ID, flags);
    const res = await h.request('PUT', '/v1/lobby/photo' + query(), {
      token,
      body: utf8(SECRETS.label),
      headers: { ...noisyHeaders(), 'content-type': 'image/jpeg' },
    });
    expect(res.status).toBe(409);
    expect(h.lines).toEqual([]);
  });

  it('a lobby-shaped, session-shaped or forged Bearer on a portal route is refused without a log line', async () => {
    const h = await createHarness();
    const lobby = await h.login();
    for (const bearer of [lobby, SECRETS.sessionToken, SECRETS.jwt]) {
      const res = await h.request('GET', '/v1/portal/slots' + query(), {
        token: bearer,
        headers: noisyHeaders(),
      });
      expect(res.status).toBe(401);
    }
    expect(h.lines).toEqual([]);
  });

  it('a session-shaped or forged Bearer is refused without a log line', async () => {
    const h = await createHarness();
    for (const bearer of [SECRETS.sessionToken, SECRETS.jwt]) {
      const res = await h.request('GET', '/v1/lobby/notice' + query(), {
        token: bearer,
        headers: noisyHeaders(),
      });
      expect(res.status).toBe(401);
    }
    expect(h.lines).toEqual([]);
  });

  it('an unexpected failure reaches the shared 500 path, which logs no message, token or body', async () => {
    const h = await createHarness();
    const token = await h.login();
    const loginCodes = h.codes();
    // The OTP namespace itself throws (not an object call, which otpCall turns into 503): the shared path logs it.
    (h.env as unknown as { OTP: unknown }).OTP = {
      idFromName: () => {
        throw boom();
      },
      get: () => {
        throw boom();
      },
    };
    const lobby = await h.request('POST', '/v1/lobby/age' + query(), {
      token,
      json: { adult: true },
      headers: noisyHeaders(),
    });
    const request = await h.request('POST', '/v1/otp/request' + query(), {
      json: { token: SECRETS.link },
      headers: noisyHeaders(),
    });
    expect([lobby.status, request.status]).toEqual([500, 500]);
    expect(events(h.lines)).toEqual(['request.failed', 'request.failed']);
    expect(SHARED_EVENTS).toContain(events(h.lines)[0]);
    expectClean(h.lines, [...tokenParts(token), ...loginCodes]);
  });

  it.each(['hash', 'schema'] as const)(
    'an invalid package (%s) logs one session.package_invalid with the cause constant, never the key or content',
    async (cause) => {
      const h = await sessionHarness();
      // The package bytes carry planted values; `schema` adds a key the strict schema refuses.
      const planted = makePackage({
        title: `${SECRETS.label} ${SECRETS.email}`,
        items: makePackage().items.map((item) => ({ ...item, prompt: SECRETS.answer })),
      });
      const sha = await installPackage(
        h.packages,
        cause === 'schema' ? { ...planted, answerKey: { 1: SECRETS.mobile } } : planted,
      );
      if (cause === 'schema') {
        // Keep the grant's hash equal to the stored bytes, so only the schema check fails.
        const api = h.env.API as unknown as Record<string, (i: unknown) => Promise<unknown>>;
        const grant = api.sessionGrant;
        if (grant === undefined) throw new Error('no grant');
        api.sessionGrant = async (input) => ({
          ...((await grant(input)) as object),
          packageSha256: sha,
        });
      }
      const token = await h.login();
      const loginCodes = h.codes();
      const res = await h.request('POST', '/v1/session/start' + query(), {
        token,
        json: { rulesAcknowledged: true, photo: { skippedReason: 'declined' } },
        headers: noisyHeaders(),
      });

      expect(res.status).toBe(503);
      expect(events(h.lines)).toEqual(['session.package_invalid']);
      const line = JSON.parse(h.lines[0] ?? '{}') as {
        level: string;
        data: Record<string, unknown>;
      };
      expect(line.level).toBe('error');
      expect(Object.keys(line.data).sort()).toEqual(['pkg', 'sessionId']);
      expect(line.data.pkg).toBe(cause);
      expectClean(h.lines, [...tokenParts(token), ...loginCodes, PACKAGE_KEY, sha, planted.title]);
      expect(h.lines.join('\n')).not.toContain('packages/');
    },
  );

  it('a mirror that fails for 24 h logs session.mirror_failed with sessionId and failures only', async () => {
    const h = await sessionHarness();
    const { token, view } = await h.startSession();
    await serveHttp(h, token, [WRITTEN]);
    const answer = `${SECRETS.answer} ${SECRETS.email} ${SECRETS.mobile} ${SECRETS.label}`;
    const typed = await postEvents(h, token, view.streamId, [
      {
        seq: 1,
        t: 100,
        kind: 'answer.text',
        item: WRITTEN,
        p: 0,
        d: 0,
        i: answer,
        n: serveNonce(WRITTEN),
      },
    ]);
    expect(typed.status).toBe(200);
    // R5-59 b: the planted answer lands (its position was served), so it reaches the final and mirror path.
    expect(await typed.json()).not.toHaveProperty('refusedSeqs');
    // Every send fails with an error whose message is full of planted values.
    h.queue.queue.send = () => Promise.reject(boom());
    h.clock.ms += 1000;
    const submitted = await h.request('POST', '/v1/session/submit' + query(), {
      token,
      json: { streamId: view.streamId, finalSeq: 1 },
      headers: noisyHeaders(),
    });
    expect(submitted.status).toBe(200);
    const session = h.session.sessions.get(INVITATION);
    if (session === undefined) throw new Error('no session');
    let guard = 0;
    while (session.alarm.at !== null && guard < 1000) {
      h.clock.ms = session.alarm.at;
      await session.core.alarm();
      guard += 1;
    }

    expect(events(h.lines)).toEqual(['session.mirror_failed']);
    const line = JSON.parse(h.lines[0] ?? '{}') as { level: string; data: Record<string, unknown> };
    expect(line.level).toBe('error');
    expect(Object.keys(line.data).sort()).toEqual(['failures', 'sessionId']);
    expect(typeof line.data.failures).toBe('number');
    expectClean(h.lines, [...tokenParts(token), answer]);
  });

  /** A live session with one served item, its buffer key held and an answer sent: every value M3a must not log. */
  const m3aSession = async () => {
    const h = await sessionHarness();
    const { token, view } = await h.startSession();
    const item = await h.request('GET', `/v1/session/items/${WRITTEN}`, { token });
    const { nonce } = (await item.json()) as { nonce: string };
    const key = letters(43, 21);
    const kept = await h.request('POST', '/v1/session/buffer-key', { token, json: { key } });
    expect(kept.status).toBe(200);
    const sent = await postEvents(h, token, view.streamId, [
      {
        seq: 1,
        t: 100,
        kind: 'answer.text',
        item: WRITTEN,
        p: 0,
        d: 0,
        i: SECRETS.answer,
        n: nonce,
      },
    ]);
    expect(sent.status).toBe(200);
    expect(await sent.json()).not.toHaveProperty('refusedSeqs');
    const claims = JSON.parse(
      atob((token.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/')),
    ) as Record<string, unknown>;
    const ids = [claims.nonce, claims.candidate_id, claims.invitation_id, claims.org_id].map(
      String,
    );
    const leafKey = h.session.sessions.get(INVITATION)?.kv.get<string>('leafkey');
    if (leafKey === undefined) throw new Error('no leaf key');
    const planted = [...tokenParts(token), nonce, key, leafKey, ...ids];
    return { h, token, view, nonce, key, planted };
  };

  it('a progress mirror that fails for 24 h logs an id and a count, never a nonce, key, claim or answer (AT-M3a-28)', async () => {
    const { h, planted } = await m3aSession();
    h.queue.queue.send = () => Promise.reject(boom());
    const session = h.session.sessions.get(INVITATION);
    if (session === undefined) throw new Error('no session');
    let guard = 0;
    while (session.alarm.at !== null && guard < 1000) {
      h.clock.ms = Math.max(h.clock.ms, session.alarm.at);
      await session.core.alarm();
      guard += 1;
    }
    expect(session.alarm.at).toBeNull();
    expect(events(h.lines)).toEqual(['session.mirror_failed']);
    const line = JSON.parse(h.lines[0] ?? '{}') as { data: Record<string, unknown> };
    expect(Object.keys(line.data).sort()).toEqual(['failures', 'sessionId']);
    expectClean(h.lines, planted);
  });

  it('a session route that throws logs request.failed only, never a nonce, key, claim or answer (AT-M3a-28)', async () => {
    const { h, token, view, nonce, key, planted } = await m3aSession();
    h.env.SESSION = {
      idFromName: () => {
        throw new Error(`no object for ${planted.join(' ')} ${SECRETS.answer}`);
      },
    } as unknown as NonNullable<typeof h.env.SESSION>;
    const headers = noisyHeaders();
    const statuses = [
      await h.request('POST', '/v1/session/attach' + query(), { token, json: {}, headers }),
      await h.request('POST', '/v1/session/buffer-key' + query(), {
        token,
        json: { key },
        headers,
      }),
      await h.request('GET', `/v1/session/items/${WRITTEN}` + query(), { token, headers }),
      await postEvents(h, token, view.streamId, [
        {
          seq: 2,
          t: 200,
          kind: 'answer.text',
          item: WRITTEN,
          p: 0,
          d: 0,
          i: SECRETS.answer,
          n: nonce,
        },
      ]),
    ].map((res) => res.status);
    expect(statuses).toEqual([500, 500, 500, 500]);
    expect(events(h.lines)).toEqual(Array(4).fill('request.failed'));
    expectClean(h.lines, planted);
  });
});

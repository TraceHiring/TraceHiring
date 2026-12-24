// The candidate's only network client (specs/d1-demo-slice.md §4.2, §4.7): exact routes, `Content-Type:
// application/json` on JSON bodies, Bearer auth, no cookies or credentials, constant error codes mapped by status,
// and responses narrowed by a hand check (no zod in the bundle). Each hand check is compared with the zod contract.
import {
  BufferKeyReq,
  BufferKeyRes,
  CANDIDATE_ERROR_STATUS,
  EventBatchAck,
  InviteResolveRes,
  NoticeRes,
  OtpRequestRes,
  OtpVerifyAnyRes,
  OtpVerifyRes,
  PhotoRes,
  PortalRescheduleRes,
  PortalSlotsRes,
  Receipt,
  ServedItem,
  SessionAttachRes,
  SessionStartRes,
  ServedItemV2,
  ServedItemV3,
  SessionAttachResV2,
  SessionAttachResV3,
  SessionStartResM3b,
  SessionStartResV2,
} from '@trace/shared/contracts/candidate';
import {
  AccommodationsRes,
  ExtraTimeStartNowRes,
  PortalStatusRes,
  VoiceChunkRes,
  WithdrawRes,
} from '@trace/shared/contracts/m3b';
import { VOICE_POLICY_V1 } from '@trace/shared/voice-policy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createApi,
  ERROR_STATUS,
  isAccommodationsRes,
  isAnyView,
  isEventBatchAck,
  isExtraTimeStartNowRes,
  isInviteResolveRes,
  isNoticeRes,
  isOtpRequestRes,
  isOtpVerifyRes,
  isPhotoRes,
  isPortalRescheduleRes,
  isPortalSlotsRes,
  isPortalStatusRes,
  isReceipt,
  isServedItem,
  isSessionAttachRes,
  isSessionStartRes,
  isServedItemV2,
  isServedItemV3,
  isSessionViewV2,
  isSessionViewV3,
  isSuspendedView,
  isV2,
  isVoiceChunkRes,
  isWithdrawRes,
  ITEM_IMAGE_MAX_BYTES,
  resolveEdgeOrigin,
} from './api';
import {
  ackOf,
  json,
  LINK_TOKEN,
  LOBBY_TOKEN,
  MCQ_ITEM,
  NOTICE,
  NOTICE_ID,
  RECEIPT,
  SESSION_ID,
  SESSION_TOKEN,
  SHA,
  STREAM_ID,
  viewAt,
  WRITTEN_ITEM,
  mcqItemV2,
  mcqSection,
  PNG_BYTES,
  BUFFER_KEY,
  lobbyContext,
  NO_FLAGS,
  statusRes,
  viewV3At,
  voiceItem,
  voiceSection,
  connectivityOf,
  suspendedViewAt,
  suspendedViewV2At,
  viewV2At,
  writtenItemV2,
  writtenSection,
} from './fixtures.test-helpers';
import {
  driveResolve,
  openWindow,
  PORTAL_TOKEN,
  scheduled,
  SLOT_A_STARTS,
  SLOT_B,
  SLOTS,
} from './schedule/fixtures.test-helpers';

const ORIGIN = 'https://trace-edge-staging.example-sub.workers.dev';
const NOW = Date.parse('2026-10-19T10:00:00.000Z');

type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
let answer: (call: Call) => Response | Promise<Response> = () => json(200, { ok: true });

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const call = { url, init };
      calls.push(call);
      return answer(call);
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const headersOf = (call: Call | undefined): Record<string, string> =>
  Object.fromEntries(new Headers(call?.init.headers).entries());

describe('resolveEdgeOrigin (fail closed)', () => {
  it('accepts an https origin and the two local http origins', () => {
    expect(resolveEdgeOrigin(ORIGIN)).toBe(ORIGIN);
    expect(resolveEdgeOrigin(`${ORIGIN}/`)).toBe(ORIGIN);
    expect(resolveEdgeOrigin('http://127.0.0.1:8787')).toBe('http://127.0.0.1:8787');
    expect(resolveEdgeOrigin('http://localhost:8787')).toBe('http://localhost:8787');
  });

  it('refuses anything else', () => {
    for (const bad of [
      undefined,
      null,
      '',
      ' ',
      'trace-edge-staging.example.workers.dev',
      'http://trace-edge-staging.example.workers.dev',
      'http://10.0.0.1:8787',
      'ftp://example.test',
      `${ORIGIN}/v1`,
      `${ORIGIN}?x=1`,
      `${ORIGIN}#x`,
      'https://user:pw@example.test',
      'javascript:alert(1)'.replace('javascript', 'data'),
      42,
    ])
      expect(resolveEdgeOrigin(bad), String(bad)).toBeNull();
  });
});

describe('ERROR_STATUS', () => {
  it('is the contract table exactly', () => {
    expect(ERROR_STATUS).toEqual(CANDIDATE_ERROR_STATUS);
  });
});

describe('requests', () => {
  const api = createApi(ORIGIN);

  it('resolve posts the link token as JSON, without credentials or Authorization', async () => {
    answer = () => json(200, { state: 'sent', title: 'Synthetic test', durationMinutes: 30 });
    const res = await api.resolve(LINK_TOKEN);
    expect(res).toEqual({
      ok: true,
      value: { state: 'sent', title: 'Synthetic test', durationMinutes: 30 },
    });
    const call = calls[0];
    expect(call?.url).toBe(`${ORIGIN}/v1/invite/resolve`);
    expect(call?.init.method).toBe('POST');
    expect(call?.init.credentials).toBe('omit');
    expect(call?.init.cache).toBe('no-store');
    expect(call?.init.referrerPolicy).toBe('no-referrer');
    expect(headersOf(call)).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(String(call?.init.body))).toEqual({ token: LINK_TOKEN });
  });

  it('OTP request and verify', async () => {
    answer = ({ url }) =>
      url.endsWith('/request')
        ? json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' })
        : json(200, {
            lobbyToken: LOBBY_TOKEN,
            expiresAt: '2026-10-19T10:30:00.000Z',
            next: 'age',
          });
    expect((await api.otpRequest(LINK_TOKEN)).ok).toBe(true);
    const verified = await api.otpVerify(LINK_TOKEN, '123456');
    expect(verified.ok && 'next' in verified.value && verified.value.next).toBe('age');
    expect(calls.map((c) => c.url)).toEqual([
      `${ORIGIN}/v1/otp/request`,
      `${ORIGIN}/v1/otp/verify`,
    ]);
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ token: LINK_TOKEN, code: '123456' });
  });

  it('lobby routes carry the Bearer lobby token', async () => {
    answer = ({ url }) => (url.endsWith('/notice') ? json(200, NOTICE) : json(200, { ok: true }));
    expect(await api.age(LOBBY_TOKEN, true)).toEqual({ ok: true, value: { ok: true } });
    expect(await api.notice(LOBBY_TOKEN)).toEqual({ ok: true, value: NOTICE });
    expect(
      await api.consent(LOBBY_TOKEN, {
        noticeVersionId: NOTICE_ID,
        renderedSha256: SHA,
        accepted: true,
      }),
    ).toEqual({ ok: true, value: { ok: true } });
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([
      ['POST', `${ORIGIN}/v1/lobby/age`],
      ['GET', `${ORIGIN}/v1/lobby/notice`],
      ['POST', `${ORIGIN}/v1/lobby/consent`],
    ]);
    expect(headersOf(calls[0])).toEqual({
      authorization: `Bearer ${LOBBY_TOKEN}`,
      'content-type': 'application/json',
    });
    // A GET has no body and so no content-type.
    expect(headersOf(calls[1])).toEqual({ authorization: `Bearer ${LOBBY_TOKEN}` });
    expect(calls[1]?.init.body).toBeUndefined();
  });

  it('the photo is a raw image/jpeg PUT with the lowercase hex hash', async () => {
    answer = () => json(200, { sha256: SHA, bytes: 3 });
    const bytes = new Uint8Array([0xff, 0xd8, 0xff]);
    const res = await api.photo(LOBBY_TOKEN, bytes, SHA);
    expect(res).toEqual({ ok: true, value: { sha256: SHA, bytes: 3 } });
    expect(calls[0]?.init.method).toBe('PUT');
    expect(calls[0]?.url).toBe(`${ORIGIN}/v1/lobby/photo`);
    expect(headersOf(calls[0])).toEqual({
      authorization: `Bearer ${LOBBY_TOKEN}`,
      'content-type': 'image/jpeg',
      'x-photo-sha256': SHA,
    });
    expect(calls[0]?.init.body).toBe(bytes);
  });

  it('session routes carry the Bearer session token', async () => {
    const view = viewAt(NOW);
    answer = ({ url }) => {
      if (url.endsWith('/start'))
        return json(200, {
          sessionToken: SESSION_TOKEN,
          expiresAt: '2026-10-19T12:00:00.000Z',
          view,
        });
      if (url.endsWith('/attach')) return json(200, { view });
      if (url.includes('/items/')) return json(200, WRITTEN_ITEM);
      if (url.endsWith('/events')) return json(200, ackOf(2, NOW, NOW + 60_000));
      return json(200, RECEIPT);
    };
    const started = await api.start(LOBBY_TOKEN, {
      rulesAcknowledged: true,
      photo: { skippedReason: 'declined' },
    });
    expect(started.ok).toBe(true);
    expect((await api.attach(SESSION_TOKEN)).ok).toBe(true);
    expect(await api.item(SESSION_TOKEN, 2)).toEqual({ ok: true, value: WRITTEN_ITEM });
    const ack = await api.events(SESSION_TOKEN, {
      streamId: STREAM_ID,
      events: [{ seq: 1, t: 0, kind: 'heartbeat' }],
    });
    expect(ack.ok && ack.value.ackSeq).toBe(2);
    expect(await api.submit(SESSION_TOKEN, { streamId: STREAM_ID, finalSeq: 2 })).toEqual({
      ok: true,
      value: RECEIPT,
    });
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([
      ['POST', `${ORIGIN}/v1/session/start`],
      ['POST', `${ORIGIN}/v1/session/attach`],
      ['GET', `${ORIGIN}/v1/session/items/2`],
      ['POST', `${ORIGIN}/v1/session/events`],
      ['POST', `${ORIGIN}/v1/session/submit`],
    ]);
    expect(headersOf(calls[0])['authorization']).toBe(`Bearer ${LOBBY_TOKEN}`);
    for (const call of calls.slice(1))
      expect(headersOf(call)['authorization']).toBe(`Bearer ${SESSION_TOKEN}`);
    for (const call of calls) expect(call.init.credentials).toBe('omit');
  });

  it('never sends a cookie header or an identity key', async () => {
    answer = () => json(200, { ok: true });
    await api.age(LOBBY_TOKEN, false);
    expect(headersOf(calls[0])['cookie']).toBeUndefined();
    expect(String(calls[0]?.init.body)).not.toMatch(/invitationId|sessionId|orgId|candidateId/);
  });

  it('refuses an item position that is not a positive integer without a request', async () => {
    expect(await api.item(SESSION_TOKEN, 0)).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await api.item(SESSION_TOKEN, 1.5)).toMatchObject({ ok: false, code: 'bad_request' });
    expect(calls).toHaveLength(0);
  });
});

describe('failures', () => {
  const api = createApi(ORIGIN);

  it('maps a contract error body by its status', async () => {
    for (const [code, status] of Object.entries(CANDIDATE_ERROR_STATUS)) {
      answer = () =>
        json(status, {
          error: code,
          ...(code === 'out_of_order' || code === 'stream_closed' ? { ackSeq: 0 } : {}),
          ...(code === 'stream_closed' ? { streamId: STREAM_ID } : {}),
        });
      const res = await api.age(LOBBY_TOKEN, true);
      expect(res, code).toMatchObject({ ok: false, code, status });
    }
  });

  it('carries ackSeq on 409 out_of_order and Retry-After on 429', async () => {
    answer = () => json(409, { error: 'out_of_order', ackSeq: 7 });
    expect(await api.events(SESSION_TOKEN, { streamId: STREAM_ID, events: [] })).toEqual({
      ok: false,
      code: 'out_of_order',
      status: 409,
      ackSeq: 7,
    });
    answer = () => json(429, { error: 'rate_limited' }, { 'retry-after': '3' });
    expect(await api.age(LOBBY_TOKEN, true)).toEqual({
      ok: false,
      code: 'rate_limited',
      status: 429,
      retryAfterSeconds: 3,
    });
  });

  it('R5-67, R5-68 e: a 409 out_of_order carries the refusedSeqs of the part the edge kept', async () => {
    answer = () => json(409, { error: 'out_of_order', ackSeq: 7, refusedSeqs: [2, 7] });
    expect(await api.events(SESSION_TOKEN, { streamId: STREAM_ID, events: [] })).toEqual({
      ok: false,
      code: 'out_of_order',
      status: 409,
      ackSeq: 7,
      refusedSeqs: [2, 7],
    });
    // Checked as an ack's: distinct, each acknowledged (<= ackSeq), at most 100; else the answer fits no contract.
    const tooMany = Array.from({ length: 101 }, (_, k) => k + 1);
    for (const refusedSeqs of [[8], [2, 2], [0], ['2'], 'x', null, tooMany]) {
      answer = () => json(409, { error: 'out_of_order', ackSeq: 7, refusedSeqs });
      expect(
        await api.events(SESSION_TOKEN, { streamId: STREAM_ID, events: [] }),
        JSON.stringify(refusedSeqs).slice(0, 20),
      ).toEqual({ ok: false, code: 'unexpected', status: 409 });
    }
    const hundred = Array.from({ length: 100 }, (_, k) => k + 1);
    answer = () => json(409, { error: 'out_of_order', ackSeq: 100, refusedSeqs: hundred });
    expect(await api.events(SESSION_TOKEN, { streamId: STREAM_ID, events: [] })).toMatchObject({
      code: 'out_of_order',
      refusedSeqs: hundred,
    });
  });

  it('M3a W2-6: a 409 stream_closed names the closed stream and its ackSeq, else it fits no contract', async () => {
    answer = () => json(409, { error: 'stream_closed', ackSeq: 4, streamId: STREAM_ID });
    expect(await api.events(SESSION_TOKEN, { streamId: STREAM_ID, events: [] })).toEqual({
      ok: false,
      code: 'stream_closed',
      status: 409,
      ackSeq: 4,
      streamId: STREAM_ID,
    });
    // W2-16: with the refused ones among what it has, checked as an ack's.
    const closed = { error: 'stream_closed', ackSeq: 4, streamId: STREAM_ID };
    answer = () => json(409, { ...closed, refusedSeqs: [2, 4] });
    expect(await api.events(SESSION_TOKEN, { streamId: STREAM_ID, events: [] })).toEqual({
      ok: false,
      code: 'stream_closed',
      status: 409,
      ackSeq: 4,
      streamId: STREAM_ID,
      refusedSeqs: [2, 4],
    });
    for (const body of [
      { ...closed, refusedSeqs: [5] },
      { ...closed, refusedSeqs: [2, 2] },
      { ...closed, refusedSeqs: 'x' },
      { ...closed, refusedSeqs: null },
      { error: 'stream_closed' },
      { error: 'stream_closed', ackSeq: 4 },
      { error: 'stream_closed', streamId: STREAM_ID },
      { error: 'stream_closed', ackSeq: -1, streamId: STREAM_ID },
      { error: 'stream_closed', ackSeq: 4, streamId: 'x' },
    ]) {
      answer = () => json(409, body);
      expect(
        await api.events(SESSION_TOKEN, { streamId: STREAM_ID, events: [] }),
        JSON.stringify(body),
      ).toEqual({ ok: false, code: 'unexpected', status: 409 });
    }
    answer = () => json(409, { error: 'suspended' });
    expect(await api.submit(SESSION_TOKEN, { streamId: STREAM_ID, finalSeq: 0 })).toEqual({
      ok: false,
      code: 'suspended',
      status: 409,
    });
  });

  it('parses odd bodies defensively', async () => {
    const cases: [Response, string][] = [
      [new Response('not json', { status: 503 }), 'unavailable'],
      [new Response('', { status: 502 }), 'unexpected'],
      [json(500, { error: { code: 'internal' } }), 'unexpected'],
      [json(401, { error: 'closed' }), 'unexpected'], // a known code on the wrong status
      [json(404, { error: 'not_found' }), 'unexpected'],
      [json(429, null), 'rate_limited'],
      [json(409, { error: 'out_of_order', ackSeq: -1 }), 'unexpected'],
      [json(413, 'x'), 'too_large'],
    ];
    for (const [res, code] of cases) {
      answer = () => res;
      expect(await api.age(LOBBY_TOKEN, true)).toMatchObject({ ok: false, code });
    }
  });

  it('a 200 whose body does not fit the contract is unexpected', async () => {
    answer = () => json(200, { state: 'nope' });
    expect(await api.resolve(LINK_TOKEN)).toMatchObject({ ok: false, code: 'unexpected' });
    answer = () => new Response('{', { status: 200 });
    expect(await api.resolve(LINK_TOKEN)).toMatchObject({ ok: false, code: 'unexpected' });
  });

  it('a network failure is "network"', async () => {
    answer = () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await api.resolve(LINK_TOKEN)).toEqual({ ok: false, code: 'network', status: 0 });
  });
});

describe('M2 schedule and portal (R5-19, R5-23, R5-24; E25, rule 5)', () => {
  const api = createApi(ORIGIN);

  it('resolve passes a drive schedule through; a D1 answer without one still parses', async () => {
    const drive = driveResolve(scheduled('wait_lobby'));
    answer = () => json(200, drive);
    expect(await api.resolve(LINK_TOKEN)).toEqual({ ok: true, value: drive });
    answer = () => json(200, { state: 'sent', schedule: null });
    expect(await api.resolve(LINK_TOKEN)).toEqual({
      ok: true,
      value: { state: 'sent', schedule: null },
    });
  });

  it('resolve refuses a schedule on a started row and a schedule carrying a count (R5-64 b, rule 5)', async () => {
    const counted = { ...scheduled('lobby_open'), seatsLeft: 3 };
    for (const body of [
      driveResolve(scheduled('window_missed'), 'started'),
      { ...driveResolve(scheduled('lobby_open')), schedule: counted },
    ]) {
      answer = () => json(200, body);
      expect(await api.resolve(LINK_TOKEN)).toMatchObject({ ok: false, code: 'unexpected' });
    }
  });

  it('OTP request sends purpose only for manage, so the D1 body is unchanged for the lobby', async () => {
    answer = () => json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' });
    expect((await api.otpRequest(LINK_TOKEN)).ok).toBe(true);
    expect((await api.otpRequest(LINK_TOKEN, 'lobby')).ok).toBe(true);
    expect((await api.otpRequest(LINK_TOKEN, 'manage')).ok).toBe(true);
    expect(calls.map((c) => JSON.parse(String(c.init.body)) as unknown)).toEqual([
      { token: LINK_TOKEN },
      { token: LINK_TOKEN },
      { token: LINK_TOKEN, purpose: 'manage' },
    ]);
  });

  it('OTP verify accepts the portal shape (a manage code) and refuses a mix of both shapes', async () => {
    const portal = { portalToken: PORTAL_TOKEN, expiresAt: '2026-10-19T10:30:00.000Z' };
    answer = () => json(200, portal);
    expect(await api.otpVerify(LINK_TOKEN, '123456')).toEqual({ ok: true, value: portal });
    answer = () => json(200, { ...portal, lobbyToken: LOBBY_TOKEN, next: 'age' });
    expect(await api.otpVerify(LINK_TOKEN, '123456')).toMatchObject({
      ok: false,
      code: 'unexpected',
    });
  });

  it('portal slots: GET with the Bearer portal token, no body, no credentials', async () => {
    answer = () => json(200, SLOTS);
    expect(await api.portalSlots(PORTAL_TOKEN)).toEqual({ ok: true, value: SLOTS });
    const call = calls[0];
    expect(call?.url).toBe(`${ORIGIN}/v1/portal/slots`);
    expect(call?.init.method).toBe('GET');
    expect(call?.init.body).toBeUndefined();
    expect(call?.init.credentials).toBe('omit');
    expect(headersOf(call)).toEqual({ authorization: `Bearer ${PORTAL_TOKEN}` });
  });

  it('portal slots: an answer carrying a count fits no contract (rule 5)', async () => {
    const slot = { slotId: SLOT_B, startsAt: SLOT_A_STARTS };
    for (const extra of [{ booked: 3 }, { capacity: 10 }, { left: 1 }]) {
      answer = () => json(200, { slots: [{ ...slot, available: true, ...extra }] });
      expect(await api.portalSlots(PORTAL_TOKEN)).toMatchObject({ ok: false, code: 'unexpected' });
    }
    answer = () => json(200, { slots: [{ ...slot, available: 2 }] });
    expect(await api.portalSlots(PORTAL_TOKEN)).toMatchObject({ ok: false, code: 'unexpected' });
  });

  it('portal reschedule: POST { toSlotId } with the Bearer portal token', async () => {
    answer = () => json(200, { ok: true, slotStartsAt: SLOT_A_STARTS });
    expect(await api.portalReschedule(PORTAL_TOKEN, SLOT_B)).toEqual({
      ok: true,
      value: { ok: true, slotStartsAt: SLOT_A_STARTS },
    });
    const call = calls[0];
    expect(call?.url).toBe(`${ORIGIN}/v1/portal/reschedule`);
    expect(call?.init.method).toBe('POST');
    expect(headersOf(call)).toEqual({
      authorization: `Bearer ${PORTAL_TOKEN}`,
      'content-type': 'application/json',
    });
    expect(JSON.parse(String(call?.init.body))).toEqual({ toSlotId: SLOT_B });
  });

  it('portal reschedule: a malformed slot id sends nothing', async () => {
    expect(await api.portalReschedule(PORTAL_TOKEN, 'not-a-uuid')).toEqual({
      ok: false,
      code: 'bad_request',
      status: 0,
    });
    expect(calls).toHaveLength(0);
  });

  it('maps the five M2 409 codes', async () => {
    for (const code of [
      'outside_start_window',
      'lobby_closed',
      'reschedule_used',
      'too_late_to_reschedule',
      'slot_full',
    ]) {
      answer = () => json(409, { error: code });
      expect(await api.portalReschedule(PORTAL_TOKEN, SLOT_B), code).toEqual({
        ok: false,
        code,
        status: 409,
      });
    }
  });
});

describe('package v2 (AT-M1-32; R5-10, R5-20, R5-45, R5-59 d, R5-66 e)', () => {
  const api = createApi(ORIGIN);
  const HASH = 'b'.repeat(64);
  const bytes = (n: number, type: string, headers: Record<string, string> = {}) =>
    new Response(new Uint8Array(n), {
      status: 200,
      headers: { 'content-type': type, 'cache-control': 'no-store', ...headers },
    });

  it('start and attach accept a v2 view', async () => {
    const view = viewV2At(NOW);
    answer = ({ url }) =>
      url.endsWith('/start')
        ? json(200, { sessionToken: SESSION_TOKEN, expiresAt: '2026-10-19T12:00:00.000Z', view })
        : json(200, { view });
    const started = await api.start(LOBBY_TOKEN, {
      rulesAcknowledged: true,
      photo: { skippedReason: 'declined' },
    });
    expect(started.ok && 'view' in started.value && started.value.view).toEqual(view);
    expect(await api.attach(SESSION_TOKEN)).toEqual({ ok: true, value: { view } });
  });

  it('a v2 item GET carries afterSeq; a call without it sends no query (v1 as D1)', async () => {
    answer = () => json(200, mcqItemV2(1));
    expect(await api.item(SESSION_TOKEN, 1, 7)).toEqual({ ok: true, value: mcqItemV2(1) });
    await api.item(SESSION_TOKEN, 2);
    expect(calls.map((c) => c.url)).toEqual([
      `${ORIGIN}/v1/session/items/1?afterSeq=7`,
      `${ORIGIN}/v1/session/items/2`,
    ]);
    expect(await api.item(SESSION_TOKEN, 1, -1)).toMatchObject({ ok: false, code: 'bad_request' });
    expect(calls).toHaveLength(2);
  });

  it('an item GET maps 410 section_closed and 409 out_of_order with ackSeq', async () => {
    answer = () => json(410, { error: 'section_closed' });
    expect(await api.item(SESSION_TOKEN, 3, 0)).toEqual({
      ok: false,
      code: 'section_closed',
      status: 410,
    });
    answer = () => json(409, { error: 'out_of_order', ackSeq: 4 });
    expect(await api.item(SESSION_TOKEN, 3, 6)).toEqual({
      ok: false,
      code: 'out_of_order',
      status: 409,
      ackSeq: 4,
    });
  });

  it('media: GETs the bytes with the session Bearer token and no credentials', async () => {
    answer = () =>
      new Response(PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } });
    const res = await api.media(SESSION_TOKEN, HASH);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.type).toBe('image/png');
      expect([...res.value.bytes]).toEqual([...PNG_BYTES]);
    }
    expect(calls[0]?.url).toBe(`${ORIGIN}/v1/session/media/${HASH}`);
    expect(calls[0]?.init.method).toBe('GET');
    expect(calls[0]?.init.credentials).toBe('omit');
    expect(headersOf(calls[0])['authorization']).toBe(`Bearer ${SESSION_TOKEN}`);
  });

  it('media: only png, jpeg and webp (never svg) and at most 1 MiB', async () => {
    for (const type of ['image/jpeg', 'image/webp', 'image/png; charset=binary']) {
      answer = () => bytes(10, type);
      expect((await api.media(SESSION_TOKEN, HASH)).ok, type).toBe(true);
    }
    for (const type of ['image/svg+xml', 'text/html', 'image/gif', 'application/octet-stream']) {
      answer = () => bytes(10, type);
      expect(await api.media(SESSION_TOKEN, HASH), type).toMatchObject({ ok: false });
    }
    answer = () => bytes(ITEM_IMAGE_MAX_BYTES, 'image/png');
    expect((await api.media(SESSION_TOKEN, HASH)).ok).toBe(true);
    answer = () => bytes(ITEM_IMAGE_MAX_BYTES + 1, 'image/png');
    expect(await api.media(SESSION_TOKEN, HASH)).toMatchObject({ ok: false });
    // A declared length over the cap is refused before the body is read.
    answer = () => bytes(10, 'image/png', { 'content-length': String(ITEM_IMAGE_MAX_BYTES + 1) });
    expect(await api.media(SESSION_TOKEN, HASH)).toMatchObject({ ok: false });
  });

  it('media: a 404 is invalid_link, a malformed hash sends nothing', async () => {
    answer = () => json(404, { error: 'invalid_link' });
    expect(await api.media(SESSION_TOKEN, HASH)).toEqual({
      ok: false,
      code: 'invalid_link',
      status: 404,
    });
    const before = calls.length;
    for (const bad of ['B'.repeat(64), 'b'.repeat(63), '../x', `${HASH}?x=1`]) {
      expect(await api.media(SESSION_TOKEN, bad)).toMatchObject({ ok: false, code: 'bad_request' });
    }
    expect(calls).toHaveLength(before);
  });
});

describe('M3a: suspended answers, the buffer key and the fields the app now needs (W2-4, W2-5)', () => {
  const api = createApi(ORIGIN);
  const expiresAt = '2026-10-19T12:00:00.000Z';
  const START = { rulesAcknowledged: true, photo: { skippedReason: 'declined' } } as const;

  it('bufferKey posts { key } with the session token and answers the key the session uses (E25)', async () => {
    const other = 'j'.repeat(43);
    answer = () => json(200, { key: other });
    expect(await api.bufferKey(SESSION_TOKEN, { key: BUFFER_KEY })).toEqual({
      ok: true,
      value: { key: other },
    });
    expect(calls[0]?.url).toBe(`${ORIGIN}/v1/session/buffer-key`);
    expect(calls[0]?.init.method).toBe('POST');
    expect(headersOf(calls[0])['authorization']).toBe(`Bearer ${SESSION_TOKEN}`);
    expect(BufferKeyReq.safeParse(JSON.parse(String(calls[0]?.init.body))).success).toBe(true);
    for (const body of [{}, { key: 'short' }, { key: `${'k'.repeat(42)}!` }, { key: 7 }]) {
      answer = () => json(200, body);
      expect(BufferKeyRes.safeParse(body).success).toBe(false);
      expect(await api.bufferKey(SESSION_TOKEN, { key: BUFFER_KEY })).toMatchObject({
        ok: false,
        code: 'unexpected',
      });
    }
  });

  it('start and attach carry the buffer key beside the view, never inside it', async () => {
    const view = viewAt(NOW);
    answer = () =>
      json(200, { sessionToken: SESSION_TOKEN, expiresAt, view, bufferKey: BUFFER_KEY });
    const started = await api.start(LOBBY_TOKEN, START);
    expect(started).toMatchObject({ ok: true, value: { bufferKey: BUFFER_KEY, view } });
    answer = () => json(200, { view, bufferKey: BUFFER_KEY });
    expect(await api.attach(SESSION_TOKEN)).toEqual({
      ok: true,
      value: { view, bufferKey: BUFFER_KEY },
    });
    answer = () => json(200, { view, bufferKey: 'short' });
    expect(await api.attach(SESSION_TOKEN)).toMatchObject({ ok: false, code: 'unexpected' });
  });

  it('a suspended start has a tail grant or null, and no view', async () => {
    const state = 'suspended_awaiting_reschedule';
    for (const tail of [
      null,
      { sessionToken: SESSION_TOKEN, expiresAt },
      { sessionToken: SESSION_TOKEN, expiresAt, bufferKey: BUFFER_KEY },
    ]) {
      const body = { state, sessionId: SESSION_ID, tail };
      expect(SessionStartRes.safeParse(body).success).toBe(true);
      answer = () => json(200, body);
      expect(await api.start(LOBBY_TOKEN, START)).toEqual({ ok: true, value: body });
    }
    for (const body of [
      { state, sessionId: SESSION_ID },
      { state, tail: null },
      { state, sessionId: 'x', tail: null },
      { state, sessionId: SESSION_ID, tail: {} },
      { state, sessionId: SESSION_ID, tail: { sessionToken: 'x', expiresAt } },
      {
        state,
        sessionId: SESSION_ID,
        tail: { sessionToken: SESSION_TOKEN, expiresAt, bufferKey: 'short' },
      },
      { sessionToken: SESSION_TOKEN, expiresAt, view: suspendedViewAt(NOW) },
    ]) {
      expect(SessionStartRes.safeParse(body).success, JSON.stringify(body)).toBe(false);
      expect(isSessionStartRes(body), JSON.stringify(body)).toBe(false);
    }
  });

  it('a finished view has its receipt and a running one has none', () => {
    for (const [running, finished] of [
      [viewAt(NOW), viewAt(NOW, { receipt: RECEIPT })],
      [viewV2At(NOW), viewV2At(NOW, { receipt: RECEIPT })],
    ] as const) {
      for (const view of [running, finished, { ...finished, state: 'auto_submitted' as const }])
        expect(isSessionAttachRes({ view }), view.state).toBe(true);
      for (const bad of [
        { ...running, receipt: RECEIPT },
        { ...running, state: 'submitted' as const },
        { ...running, state: 'auto_submitted' as const },
      ]) {
        expect(isSessionAttachRes({ view: bad }), bad.state).toBe(false);
        expect(isAnyView(bad), bad.state).toBe(false);
      }
    }
  });

  it('a start is exactly one of its three shapes', () => {
    const expiresAt = '2026-10-19T12:00:00.000Z';
    const live = { sessionToken: SESSION_TOKEN, expiresAt, view: viewAt(NOW) };
    const finished = { state: 'submitted', sessionId: SESSION_ID, receipt: RECEIPT };
    const suspended = {
      state: 'suspended_awaiting_reschedule',
      sessionId: SESSION_ID,
      tail: null,
    };
    const grant = { sessionToken: SESSION_TOKEN, expiresAt };
    for (const good of [live, finished, suspended, { ...suspended, tail: grant }])
      expect(isSessionStartRes(good), JSON.stringify(good)).toBe(true);
    for (const bad of [
      { ...live, state: 'in_progress' },
      { ...live, receipt: RECEIPT },
      { ...live, tail: null },
      { ...live, ...finished },
      { ...live, ...suspended },
      { ...finished, tail: null },
      { ...finished, view: viewAt(NOW) },
      { ...finished, ...grant },
      { ...finished, bufferKey: BUFFER_KEY },
      { ...suspended, receipt: RECEIPT },
      { ...suspended, ...grant },
      { ...suspended, bufferKey: BUFFER_KEY },
    ])
      expect(isSessionStartRes(bad), JSON.stringify(bad)).toBe(false);
  });

  it('attach accepts a suspended v1 and v2 view, without a stream, items, answers or receipt', () => {
    const cases = [
      [suspendedViewAt(NOW), viewAt(NOW), SessionAttachRes],
      [suspendedViewV2At(NOW), viewV2At(NOW), SessionAttachResV2],
    ] as const;
    for (const [view, live, schema] of cases) {
      expect(schema.safeParse({ view }).success).toBe(true);
      expect(isSessionAttachRes({ view })).toBe(true);
      expect(isSuspendedView(view)).toBe(true);
      expect(isSuspendedView(live)).toBe(false);
      expect(isAnyView(view)).toBe(false);
      for (const extra of [
        { streamId: STREAM_ID },
        { items: live.items },
        { answers: [] },
        { receipt: RECEIPT },
      ]) {
        const bad = { view: { ...view, ...extra } };
        expect(schema.safeParse(bad).success, JSON.stringify(extra)).toBe(false);
        expect(isSessionAttachRes(bad), JSON.stringify(extra)).toBe(false);
      }
      // A live view keeps all three.
      for (const key of ['streamId', 'items', 'answers'] as const) {
        const bad = { view: { ...live, [key]: undefined } };
        expect(schema.safeParse(bad).success, key).toBe(false);
        expect(isSessionAttachRes(bad), key).toBe(false);
      }
    }
  });

  it('needs an item nonce, an ack stream and connectivity (the contract follows with the C4 merge, W2-4)', () => {
    for (const [check, item] of [
      [isServedItem, MCQ_ITEM],
      [isServedItem, WRITTEN_ITEM],
      [isServedItemV2, mcqItemV2(1)],
      [isServedItemV2, writtenItemV2(3)],
    ] as const) {
      expect(check(item)).toBe(true);
      expect(check({ ...item, nonce: undefined })).toBe(false);
      expect(check({ ...item, nonce: 'short' })).toBe(false);
    }
    const ack = ackOf(1, NOW, NOW);
    expect(isEventBatchAck(ack)).toBe(true);
    expect(isEventBatchAck({ ...ack, state: 'suspended_awaiting_reschedule' })).toBe(true);
    for (const bad of [
      { ackStreamId: undefined },
      { ackStreamId: 'x' },
      { connectivity: undefined },
      { connectivity: { creditedSeconds: -1, creditedResumes: 0 } },
      { connectivity: { creditedSeconds: 0 } },
    ])
      expect(isEventBatchAck({ ...ack, ...bad }), JSON.stringify(bad)).toBe(false);
    for (const view of [viewAt(NOW), viewV2At(NOW), suspendedViewAt(NOW), suspendedViewV2At(NOW)]) {
      for (const connectivity of [
        undefined,
        {},
        { ...connectivityOf(), policyId: '' },
        { ...connectivityOf(), creditedSeconds: 1.5 },
        { ...connectivityOf(), resumesMax: undefined },
      ])
        expect(isSessionAttachRes({ view: { ...view, connectivity } })).toBe(false);
    }
  });
});

describe('M3b: the lobby, withdrawal, status and voice routes (§7.1)', () => {
  const api = createApi(ORIGIN);
  const always = (res: Response) => () => res;
  const sent = () => {
    const call = calls.at(-1);
    const { method, body } = call?.init ?? {};
    return { url: call?.url.slice(ORIGIN.length), method, body, headers: headersOf(call) };
  };

  it('the consent names the language shown, and the notice is asked for in one (B-3)', async () => {
    answer = () => json(200, NOTICE);
    await api.notice(LOBBY_TOKEN, 'hi');
    expect(sent()).toMatchObject({ method: 'GET', url: '/v1/lobby/notice?language=hi' });
    await api.notice(LOBBY_TOKEN);
    expect(sent().url).toBe('/v1/lobby/notice');
  });

  it('a status code is asked for with its purpose; a lobby code keeps the first body', async () => {
    answer = () => json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' });
    for (const [purpose, body] of [
      ['status', { token: LINK_TOKEN, purpose: 'status' }],
      ['lobby', { token: LINK_TOKEN }],
      [undefined, { token: LINK_TOKEN }],
    ] as const) {
      await api.otpRequest(LINK_TOKEN, purpose);
      expect(JSON.parse(String(sent().body))).toEqual(body);
    }
  });

  it('declares, and takes the automatic extra time, with the lobby token', async () => {
    const declared = { extraTime: null, flags: NO_FLAGS };
    answer = always(json(200, declared));
    const body = { declarationId: SESSION_ID, kinds: ['no_camera' as const], extraTime: null };
    expect(await api.accommodations(LOBBY_TOKEN, body)).toEqual({ ok: true, value: declared });
    expect(sent()).toMatchObject({ method: 'POST', url: '/v1/lobby/accommodations' });
    expect(sent().headers['authorization']).toBe(`Bearer ${LOBBY_TOKEN}`);
    expect(JSON.parse(String(sent().body))).toEqual(body);
    answer = always(json(409, { error: 'conflict' }));
    expect(await api.extraTimeStartNow(LOBBY_TOKEN)).toMatchObject({ code: 'conflict' });
    expect(sent()).toMatchObject({ method: 'POST', url: '/v1/lobby/extra-time/start-now' });
  });

  it('every withdrawal sends the literal word, with its own token, to its own route (AT-M3b-05)', async () => {
    answer = () => json(200, { state: 'withdrawn', pending: true });
    const calls = [
      ['/v1/lobby/withdraw', LOBBY_TOKEN, api.lobbyWithdraw],
      ['/v1/session/withdraw', SESSION_TOKEN, api.sessionWithdraw],
      ['/v1/portal/withdraw', PORTAL_TOKEN, api.portalWithdraw],
    ] as const;
    for (const [url, token, call] of calls) {
      expect(await call(token)).toEqual({ ok: true, value: { state: 'withdrawn', pending: true } });
      expect(sent()).toMatchObject({ method: 'POST', url, body: '{"confirm":"withdraw"}' });
      expect(sent().headers['authorization']).toBe(`Bearer ${token}`);
    }
  });

  it('the status page is read with the portal token; an answer with a score fits nothing (rule 5)', async () => {
    answer = always(json(200, statusRes()));
    expect(await api.portalStatus(PORTAL_TOKEN)).toEqual({ ok: true, value: statusRes() });
    expect(sent()).toMatchObject({ method: 'GET', url: '/v1/portal/status' });
    answer = always(json(200, { ...statusRes(), score: 71 }));
    expect(await api.portalStatus(PORTAL_TOKEN)).toMatchObject({ ok: false, code: 'unexpected' });
  });

  it('a retake is asked for only when the caller says so (W1-19)', async () => {
    answer = () => json(200, voiceItem(3));
    expect(await api.item(SESSION_TOKEN, 3, 7)).toEqual({ ok: true, value: voiceItem(3) });
    expect(sent().url).toBe('/v1/session/items/3?afterSeq=7');
    await api.item(SESSION_TOKEN, 3, 7, true);
    expect(sent().url).toBe('/v1/session/items/3?afterSeq=7&retake=1');
  });

  it('a piece of a recording is a raw PUT with its type and hash; a bad one sends nothing', async () => {
    const piece = {
      position: 3,
      attempt: 1 as const,
      chunk: 0,
      mime: 'audio/webm;codecs=opus' as const,
      sha256: SHA,
      body: new Uint8Array([1, 2, 3]),
    };
    answer = () => json(200, { chunk: 0, received: true });
    expect(await api.voiceChunk(SESSION_TOKEN, piece)).toMatchObject({ ok: true });
    expect(sent()).toMatchObject({
      method: 'PUT',
      url: '/v1/session/voice/3/1/0',
      body: piece.body,
    });
    expect(sent().headers).toMatchObject({
      authorization: `Bearer ${SESSION_TOKEN}`,
      'content-type': 'audio/webm;codecs=opus',
      'x-chunk-sha256': SHA,
    });
    calls = [];
    for (const bad of [
      { position: 0 },
      { chunk: -1 },
      { sha256: 'x' },
      { body: new Uint8Array(0) },
      { body: new Uint8Array(VOICE_POLICY_V1.chunkMaxBytes + 1) },
    ])
      expect(await api.voiceChunk(SESSION_TOKEN, { ...piece, ...bad })).toMatchObject({
        code: 'bad_request',
      });
    expect(calls).toEqual([]);
  });

  it('the network check times one round trip of 64 KiB of zeros, and says when it was not one', async () => {
    const zeros = (n: number) => new Response(new Uint8Array(n), { status: 200 });
    answer = always(zeros(65_536));
    const res = await api.netcheck(LOBBY_TOKEN);
    expect(res.ok && res.value.ms >= 0).toBe(true);
    const body = sent().body as unknown as Uint8Array;
    expect([sent().url, body.length, body.some((b) => b !== 0)]).toEqual([
      '/v1/lobby/netcheck',
      65_536,
      false,
    ]);
    answer = always(zeros(10));
    expect(await api.netcheck(LOBBY_TOKEN)).toMatchObject({ ok: false, code: 'unexpected' });
    answer = always(zeros(65_537));
    expect(await api.netcheck(LOBBY_TOKEN)).toMatchObject({ ok: false, code: 'unexpected' });
    answer = always(json(429, { error: 'rate_limited' }));
    expect(await api.netcheck(LOBBY_TOKEN)).toMatchObject({ ok: false, code: 'rate_limited' });
    answer = () => Promise.reject(new TypeError('offline'));
    expect(await api.netcheck(LOBBY_TOKEN)).toMatchObject({ ok: false, code: 'network' });
  });

  it('the practice questions come from the app’s own origin, without a token; nothing else is asked for', async () => {
    answer = always(json(200, { v: 1 }));
    expect(await api.practiceTest()).toEqual({ v: 1 });
    expect(calls.map((c) => c.url)).toEqual(['/practice/practice-v1.json']);
    expect(calls[0]?.init).toMatchObject({ credentials: 'omit' });
    expect(headersOf(calls[0])).toEqual({});
    answer = always(new Response('<html>', { status: 200 }));
    expect(await api.practiceTest()).toBeNull();
    answer = always(json(404, {}));
    expect(await api.practiceTest()).toBeNull();
    answer = () => Promise.reject(new TypeError('offline'));
    expect(await api.practiceTest()).toBeNull();
  });

  it('a v3 view has the rules of a v2 one', () => {
    expect([isV2(viewAt(NOW)), isV2(viewV2At(NOW)), isV2(viewV3At(NOW))]).toEqual([
      false,
      true,
      true,
    ]);
  });
});

describe('hand checks agree with the zod contracts', () => {
  const view = viewAt(NOW, {
    answers: [
      { position: 1, choice: 'b' },
      { position: 2, text: 'draft' },
    ],
  });
  const viewV2 = viewV2At(NOW);
  const login = { lobbyToken: LOBBY_TOKEN, expiresAt: '2026-10-19T10:30:00.000Z', next: 'photo' };
  const grant = { sessionToken: SESSION_TOKEN, expiresAt: '2026-10-19T12:00:00.000Z' };
  const over = { state: 'submitted', sessionId: SESSION_ID, receipt: RECEIPT };
  const PENDING = {
    status: 'pending' as const,
    requestedPct: 50 as const,
    grantedPct: null,
    decisionDueAt: '2026-10-21T10:00:00.000Z',
  };
  const cases: [
    string,
    (v: unknown) => boolean,
    { safeParse(v: unknown): { success: boolean } },
    unknown[],
    unknown[],
  ][] = [
    [
      'InviteResolveRes',
      isInviteResolveRes,
      InviteResolveRes,
      [
        { state: 'sent' },
        { state: 'started', title: 'T', durationMinutes: 30 },
        { state: 'started', schedule: null },
        { state: 'expired', schedule: null },
        { state: 'withdrawn' },
        driveResolve(scheduled('wait_lobby'), 'created'),
        driveResolve(scheduled('reschedule_offer'), 'otp_verified'),
        driveResolve(openWindow('lobby_open')),
        driveResolve({ mode: 'scheduled', phase: 'closed' }),
      ],
      [
        {},
        { state: 'nope' },
        { state: 'sent', durationMinutes: 1.5 },
        { state: 'sent', title: '' },
        null,
        // M2 (R5-23, R5-64 b): a schedule only before the start, its own fields only, real times.
        driveResolve(scheduled('lobby_open'), 'started'),
        driveResolve(scheduled('closed'), 'submitted'),
        driveResolve(scheduled('lobby_open'), 'blocked_age'),
        { state: 'sent', schedule: { ...scheduled('lobby_open'), phase: 'open' } },
        { state: 'sent', schedule: { ...scheduled('lobby_open'), mode: 'lab' } },
        { state: 'sent', schedule: { ...scheduled('lobby_open'), seatsLeft: 2 } },
        { state: 'sent', schedule: { ...scheduled('lobby_open'), slotStartsAt: 'soon' } },
        { state: 'sent', schedule: { phase: 'lobby_open' } },
        { state: 'sent', schedule: 'lobby_open' },
      ],
    ],
    [
      'OtpRequestRes',
      isOtpRequestRes,
      OtpRequestRes,
      [{ resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }],
      [{ resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'sms' }, { channel: 'email' }],
    ],
    [
      'OtpVerifyRes',
      isOtpVerifyRes,
      OtpVerifyRes,
      [{ lobbyToken: LOBBY_TOKEN, expiresAt: '2026-10-19T10:30:00.000Z', next: 'photo' }],
      [
        { lobbyToken: 'x', expiresAt: '2026-10-19T10:30:00.000Z', next: 'photo' },
        { lobbyToken: LOBBY_TOKEN, expiresAt: 'soon', next: 'photo' },
        { lobbyToken: LOBBY_TOKEN, expiresAt: '2026-10-19T10:30:00.000Z', next: 'test' },
      ],
    ],
    [
      'OtpVerifyAnyRes (M2: the portal shape too)',
      isOtpVerifyRes,
      OtpVerifyAnyRes,
      [
        { lobbyToken: LOBBY_TOKEN, expiresAt: '2026-10-19T10:30:00.000Z', next: 'age' },
        { portalToken: PORTAL_TOKEN, expiresAt: '2026-10-19T10:30:00.000Z' },
      ],
      [
        { portalToken: 'x', expiresAt: '2026-10-19T10:30:00.000Z' },
        { portalToken: PORTAL_TOKEN, expiresAt: 'soon' },
        { portalToken: PORTAL_TOKEN },
        { portalToken: PORTAL_TOKEN, expiresAt: '2026-10-19T10:30:00.000Z', next: 'age' },
        {
          portalToken: PORTAL_TOKEN,
          lobbyToken: LOBBY_TOKEN,
          expiresAt: '2026-10-19T10:30:00.000Z',
          next: 'age',
        },
      ],
    ],
    [
      'PortalSlotsRes',
      isPortalSlotsRes,
      PortalSlotsRes,
      [SLOTS, { slots: [] }],
      [
        {},
        { slots: null },
        { slots: [{ ...SLOTS.slots[0], available: 'yes' }] },
        { slots: [{ ...SLOTS.slots[0], booked: 1 }] },
        { slots: [{ ...SLOTS.slots[0], capacity: 5 }] },
        { slots: [{ ...SLOTS.slots[0], slotId: 'x' }] },
        { slots: [{ ...SLOTS.slots[0], startsAt: 'tomorrow' }] },
        { slots: [{ slotId: SLOT_B, available: true }] },
        { slots: Array.from({ length: 501 }, () => SLOTS.slots[1]) },
        { ...SLOTS, total: 3 },
      ],
    ],
    [
      'PortalRescheduleRes',
      isPortalRescheduleRes,
      PortalRescheduleRes,
      [{ ok: true, slotStartsAt: SLOT_A_STARTS }],
      [
        { ok: true },
        { ok: false, slotStartsAt: SLOT_A_STARTS },
        { ok: true, slotStartsAt: 'later' },
        { ok: true, slotStartsAt: SLOT_A_STARTS, slotId: SLOT_B },
      ],
    ],
    [
      'NoticeRes',
      isNoticeRes,
      NoticeRes,
      [NOTICE],
      [
        { ...NOTICE, language: 'ta' },
        { ...NOTICE, bodyText: '' },
        { ...NOTICE, renderedSha256: 'A'.repeat(64) },
      ],
    ],
    [
      'PhotoRes',
      isPhotoRes,
      PhotoRes,
      [{ sha256: SHA, bytes: 1000 }],
      [
        { sha256: SHA, bytes: 0 },
        { sha256: 'x', bytes: 10 },
        { sha256: SHA, bytes: 600_000 },
      ],
    ],
    [
      'SessionStartRes',
      isSessionStartRes,
      SessionStartRes,
      [
        { sessionToken: SESSION_TOKEN, expiresAt: '2026-10-19T12:00:00.000Z', view },
        { state: 'submitted', sessionId: SESSION_ID, receipt: RECEIPT },
      ],
      [
        { sessionToken: SESSION_TOKEN, expiresAt: '2026-10-19T12:00:00.000Z' },
        { state: 'submitted', receipt: RECEIPT },
        { state: 'submitted', sessionId: 'x', receipt: RECEIPT },
        {
          state: 'submitted',
          sessionId: SESSION_ID,
          receipt: { receiptRef: 'abc', submittedAt: RECEIPT.submittedAt },
        },
        { state: 'in_progress', sessionId: SESSION_ID, receipt: RECEIPT },
      ],
    ],
    [
      'SessionAttachRes',
      isSessionAttachRes,
      SessionAttachRes,
      [{ view }, { view: viewAt(NOW, { receipt: RECEIPT }) }],
      [
        { view: { ...view, heartbeatSeconds: 5 } },
        { view: { ...view, items: [] } },
        { view: { ...view, answers: [{ position: 2 }] } },
        { view: { ...view, streamId: 'not-a-uuid' } },
        {},
      ],
    ],
    [
      'ServedItem',
      isServedItem,
      ServedItem,
      [MCQ_ITEM, WRITTEN_ITEM, { ...WRITTEN_ITEM, maxChars: undefined }],
      [
        { ...MCQ_ITEM, options: undefined },
        { ...WRITTEN_ITEM, options: MCQ_ITEM.options },
        { ...MCQ_ITEM, position: 0 },
        { ...WRITTEN_ITEM, kind: 'code' },
      ],
    ],
    [
      'EventBatchAck',
      isEventBatchAck,
      EventBatchAck,
      [ackOf(0, NOW, NOW + 1000), { ...ackOf(3, NOW, NOW), refusedSeqs: [1, 3] }],
      [
        { ...ackOf(0, NOW, NOW), ackSeq: -1 },
        { ...ackOf(0, NOW, NOW), state: 'paused' },
        { ...ackOf(2, NOW, NOW), refusedSeqs: [3] },
        { ...ackOf(2, NOW, NOW), refusedSeqs: [1, 1] },
        { ...ackOf(2, NOW, NOW), refusedSeqs: [0] },
        { ...ackOf(2, NOW, NOW), refusedSeqs: 'x' },
      ],
    ],
    [
      'SessionStartResV2',
      isSessionStartRes,
      SessionStartResV2,
      [
        { sessionToken: SESSION_TOKEN, expiresAt: '2026-10-19T12:00:00.000Z', view: viewV2 },
        { state: 'submitted', sessionId: SESSION_ID, receipt: RECEIPT },
      ],
      [
        { sessionToken: SESSION_TOKEN, expiresAt: '2026-10-19T12:00:00.000Z' },
        {
          sessionToken: SESSION_TOKEN,
          expiresAt: '2026-10-19T12:00:00.000Z',
          view: { ...viewV2, v: 3 },
        },
      ],
    ],
    [
      'SessionAttachResV2',
      (v: unknown) =>
        typeof v === 'object' && v !== null && isSessionViewV2((v as { view?: unknown }).view),
      SessionAttachResV2,
      [
        { view: viewV2 },
        { view: viewV2At(NOW, { receipt: RECEIPT, served: [1] }) },
        {
          view: viewV2At(NOW, {
            sections: [
              mcqSection({ state: 'closed' }),
              writtenSection({
                pasteRule: 'allowed_logged',
                deadlineAt: '2026-10-19T10:20:00.000Z',
              }),
            ],
          }),
        },
        {
          view: viewV2At(NOW, {
            answers: [
              { position: 1, choice: 'a' },
              { position: 3, text: 'draft' },
            ],
          }),
        },
      ],
      [
        { view },
        { view: { ...viewV2, v: 1 } },
        { view: { ...viewV2, heartbeatSeconds: 5 } },
        { view: { ...viewV2, items: [] } },
        { view: { ...viewV2, pasteBlocked: true } },
        { view: viewV2At(NOW, { sections: [mcqSection({ state: 'paused' as 'open' })] }) },
        { view: viewV2At(NOW, { sections: [mcqSection({ navigation: 'back' as 'free' })] }) },
        // R5-24: a written section is forward-only with a paste rule; no other has one.
        { view: viewV2At(NOW, { sections: [writtenSection({ navigation: 'free' })] }) },
        { view: viewV2At(NOW, { sections: [writtenSection({ pasteRule: undefined })] }) },
        { view: viewV2At(NOW, { sections: [mcqSection({ pasteRule: 'blocked' })] }) },
        { view: viewV2At(NOW, { sections: [mcqSection({ deadlineAt: 'soon' })] }) },
        { view: { ...viewV2, items: [{ ...viewV2.items[0], sectionId: SHA.slice(0, 36) }] } },
        {
          view: {
            ...viewV2,
            items: [{ ...viewV2.items[0], sectionId: '12345678-1234-4123-8123-123456789012' }],
          },
        },
        {},
      ],
    ],
    [
      'ServedItemV2',
      isServedItemV2,
      ServedItemV2,
      [
        mcqItemV2(1),
        writtenItemV2(3),
        { ...mcqItemV2(1), variantId: undefined },
        { ...writtenItemV2(3), media: [{ hash: SHA, alt: 'A synthetic chart' }] },
        {
          ...mcqItemV2(1),
          media: Array.from({ length: 4 }, () => ({ hash: SHA, alt: 'x' })),
        },
      ],
      [
        { ...mcqItemV2(1), options: undefined },
        { ...writtenItemV2(3), variantId: '99999999-9999-4999-8999-999999999999' },
        { ...writtenItemV2(3), media: [] },
        { ...writtenItemV2(3), media: [{ hash: 'x', alt: 'a' }] },
        { ...writtenItemV2(3), media: [{ hash: SHA, alt: '' }] },
        { ...writtenItemV2(3), media: [{ hash: SHA, alt: 'a'.repeat(301) }] },
        { ...mcqItemV2(1), media: Array.from({ length: 5 }, () => ({ hash: SHA, alt: 'x' })) },
        { ...mcqItemV2(1), variantId: 'nope' },
      ],
    ],
    [
      'OtpVerifyRes with the lobby context (B-43)',
      isOtpVerifyRes,
      OtpVerifyRes,
      [
        { ...login, next: 'deviceCheck', lobby: lobbyContext() },
        {
          ...login,
          lobby: lobbyContext({ accommodationsDeclared: true, flags: null, extraTime: PENDING }),
        },
        { ...login, lobby: lobbyContext({ support: { email: null, whatsapp: null } }) },
      ],
      [
        { ...login, next: 'rules' },
        { ...login, lobby: null },
        { ...login, lobby: { ...lobbyContext(), kinds: ['no_camera'] } },
        { ...login, lobby: { ...lobbyContext(), flags: undefined } },
        { ...login, lobby: { ...lobbyContext(), extraTimeAutoMaxPct: 26 } },
        { ...login, lobby: { ...lobbyContext(), invitationEndsAt: 'soon' } },
        { ...login, lobby: lobbyContext({ extraTime: { ...PENDING, grantedPct: 25 } }) },
        { ...login, lobby: { ...lobbyContext(), support: { email: null, whatsapp: '0980' } } },
        { ...login, lobby: { ...lobbyContext(), uses: { voice: true } } },
      ],
    ],
    [
      'AccommodationsRes',
      isAccommodationsRes,
      AccommodationsRes,
      [
        { extraTime: null, flags: NO_FLAGS },
        { extraTime: PENDING, flags: NO_FLAGS },
        { extraTime: PENDING, flags: NO_FLAGS, extraTimeAutoMaxPct: 0 },
        { extraTime: PENDING, flags: NO_FLAGS, extraTimeAutoMaxPct: 25 },
      ],
      [
        { extraTime: PENDING, flags: NO_FLAGS, extraTimeAutoMaxPct: 26 },
        { extraTime: PENDING, flags: NO_FLAGS, extraTimeAutoMaxPct: null },
        { extraTime: PENDING, flags: NO_FLAGS, extraTimeAutoMaxPct: '10' },
        { extraTime: null },
        { extraTime: null, flags: null },
        { extraTime: null, flags: { ...NO_FLAGS, kinds: [] } },
        { extraTime: { ...PENDING, status: 'approved' }, flags: NO_FLAGS },
        { extraTime: { ...PENDING, requestedPct: 30 }, flags: NO_FLAGS },
      ],
    ],
    [
      'ExtraTimeStartNowRes',
      isExtraTimeStartNowRes,
      ExtraTimeStartNowRes,
      [{ extraTime: { ...PENDING, status: 'auto_approved', grantedPct: 0 } }],
      [{ extraTime: null }, { extraTime: { ...PENDING, grantedPct: 101 } }],
    ],
    [
      'WithdrawRes',
      isWithdrawRes,
      WithdrawRes,
      [
        { state: 'withdrawn', pending: true },
        { state: 'withdrawn', pending: false },
      ],
      [
        { state: 'withdrawn' },
        { state: 'submitted', pending: true },
        {},
        { state: 'withdrawn', pending: true, valueOf: 72 }, // a name every object has
      ],
    ],
    [
      'PortalStatusRes',
      isPortalStatusRes,
      PortalStatusRes,
      [
        statusRes(),
        statusRes({
          progress: 'withdrawn',
          reportDueAt: null,
          withdrawal: { status: 'recorded', requestedAt: RECEIPT.submittedAt },
        }),
        statusRes({
          progress: 'not_started',
          submittedAt: null,
          receiptRef: null,
          extraTime: PENDING,
        }),
      ],
      [
        { ...statusRes(), band: 'clear' },
        { ...statusRes(), title: '' },
        { ...statusRes(), progress: 'rejected' },
        { ...statusRes(), submittedAt: undefined },
        { ...statusRes(), receiptRef: 'ABCDEFGI' },
        { ...statusRes(), withdrawal: { status: 'recorded' } },
        { ...statusRes(), media: { startPhoto: true } },
        { ...statusRes(), media: { startPhoto: true, voiceAnswers: [{ number: 0 }] } },
      ],
    ],
    [
      'VoiceChunkRes',
      isVoiceChunkRes,
      VoiceChunkRes,
      [{ chunk: 0, received: true }],
      [{ chunk: 0, received: false }, { chunk: -1, received: true }, { received: true }],
    ],
    [
      'SessionStartResM3b',
      isSessionStartRes,
      SessionStartResM3b,
      [
        { ...grant, view: viewV3At(NOW) },
        { ...grant, view: viewV2, bufferKey: BUFFER_KEY },
        { state: 'withdrawn' },
        { ...over, settle: grant },
        { ...over, settle: { ...grant, bufferKey: BUFFER_KEY } },
        { ...over, settle: { ...grant, voice: [] } },
        {
          ...over,
          settle: {
            ...grant,
            voice: [{ position: 3, attempt: 1, state: 'open', retakeOffered: false }],
          },
        },
        { state: 'suspended_awaiting_reschedule', sessionId: SESSION_ID, tail: null },
      ],
      [
        { state: 'withdrawn', receipt: RECEIPT },
        { state: 'withdrawn', sessionId: SESSION_ID },
        { ...over, settle: null },
        { ...over, settle: { sessionToken: SESSION_TOKEN } },
        { ...over, settle: { ...grant, voice: null } },
        { ...over, settle: { ...grant, voice: [{ position: 3, attempt: 1, state: 'open' }] } },
        { ...grant, view: viewV3At(NOW), settle: grant },
        {
          state: 'suspended_awaiting_reschedule',
          sessionId: SESSION_ID,
          tail: null,
          settle: grant,
        },
      ],
    ],
    [
      'SessionAttachResV3',
      (v: unknown) =>
        typeof v === 'object' && v !== null && isSessionViewV3((v as { view?: unknown }).view),
      SessionAttachResV3,
      [
        { view: viewV3At(NOW) },
        {
          view: {
            ...viewV3At(NOW, {
              voice: [{ position: 3, attempt: 2, state: 'open', retakeOffered: false }],
            }),
            extraTimeSeconds: 450,
            nudgesShown: 3,
            accommodationFlags: NO_FLAGS,
            support: { email: null, whatsapp: null },
            scratch: '',
            language: 'hi',
          },
        },
      ],
      [
        { view: viewV2 },
        { view: { ...viewV3At(NOW), voice: undefined } },
        { view: { ...viewV3At(NOW), v: 2 } },
        { view: viewV3At(NOW, { sections: [voiceSection({ navigation: 'free' })] }) },
        { view: viewV3At(NOW, { sections: [voiceSection({ pasteRule: 'blocked' })] }) },
        {
          view: viewV3At(NOW, {
            voice: [{ position: 3, attempt: 3, state: 'open', retakeOffered: false }],
          }),
        },
        { view: { ...viewV3At(NOW), nudgesShown: 4 } },
        { view: { ...viewV3At(NOW), language: 'ta' } },
        { view: { ...viewV3At(NOW), extraTimeSeconds: -1 } },
        { view: { ...viewV3At(NOW), scratch: 'x'.repeat(10_001) } },
        { view: { ...viewV3At(NOW), accommodationFlags: { applied: true } } },
      ],
    ],
    [
      'ServedItemV3',
      isServedItemV3,
      ServedItemV3,
      [
        mcqItemV2(1),
        writtenItemV2(3),
        voiceItem(3),
        voiceItem(3, { attempt: 2, prepSeconds: 0, media: [{ hash: SHA, alt: 'A chart' }] }),
      ],
      [
        { ...voiceItem(3), attempt: 3 },
        { ...voiceItem(3), prepSeconds: 121 },
        { ...voiceItem(3), maxAnswerSeconds: 14 },
        { ...voiceItem(3), options: MCQ_ITEM.options },
        { ...voiceItem(3), maxChars: 10 },
        { ...writtenItemV2(3), kind: 'voice' },
      ],
    ],
    [
      'EventBatchAck with voice attempts (B-17)',
      isEventBatchAck,
      EventBatchAck,
      [
        {
          ...ackOf(3, NOW, NOW),
          voice: [{ position: 3, attempt: 1, state: 'incomplete', retakeOffered: true }],
        },
      ],
      [
        { ...ackOf(3, NOW, NOW), voice: [{ position: 3, attempt: 1, state: 'gone' }] },
        { ...ackOf(3, NOW, NOW), voice: null },
        { ...ackOf(3, NOW, NOW), state: 'withdrawn' },
      ],
    ],
    [
      'Receipt',
      isReceipt,
      Receipt,
      [RECEIPT],
      [{ ...RECEIPT, receiptRef: 'ABCDEFGI' }, { receiptRef: RECEIPT.receiptRef }],
    ],
  ];

  for (const [name, check, schema, good, bad] of cases) {
    it(`${name}: valid samples pass both, invalid ones fail both`, () => {
      for (const sample of good) {
        const clean = JSON.parse(JSON.stringify(sample)) as unknown;
        expect(schema.safeParse(clean).success, `${name} zod good`).toBe(true);
        expect(check(clean), `${name} hand good`).toBe(true);
      }
      for (const sample of bad) {
        const clean = JSON.parse(JSON.stringify(sample ?? null)) as unknown;
        expect(schema.safeParse(clean).success, `${name} zod bad ${JSON.stringify(clean)}`).toBe(
          false,
        );
        expect(check(clean), `${name} hand bad ${JSON.stringify(clean)}`).toBe(false);
      }
    });
  }
});

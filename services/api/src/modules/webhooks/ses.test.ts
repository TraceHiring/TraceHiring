// AT-M2-13 (specs/m2-scheduling-invites.md M2-15, R5-26, E15, E16): the SES webhook accepts only SNS messages signed
// (version 2, RSA-SHA256) by a certificate fetched from https://sns.ap-south-1.amazonaws.com/, for an allow-listed
// topic. A valid notification is recorded once (a replay is the same provider event id); a tampered message, a
// certificate or SubscribeURL on another host, a version-1 signature or another topic is 403 and writes nothing; a
// subscription is confirmed only for the allow-listed topic; the SPKI comes from the DER walker. Keys are generated at
// run time; the certificate is a synthetic DER shell around the test key. Synthetic data only.
import type { SerializedError } from '@trace/shared/log';
import { createHttpApp } from '@trace/workers-http';
import { describe, expect, it } from 'vitest';
import { BadCertificate, pemToDer, readTlv, spkiFromDer, spkiFromPem } from './der.js';
import {
  createSesWebhookRoutes,
  toRecord,
  type RecordOutcome,
  type SesEventRecord,
  type SesEventSink,
} from './ses.js';
import {
  CERT_CACHE_MAX,
  CERT_FAIL_MAX,
  CERT_FAIL_TTL_MS,
  onSnsHost,
  stringToSign,
  type SnsEnvelope,
} from './sns.js';

const TOPIC = 'arn:aws:sns:ap-south-1:123456789012:trace-ses-events-dev';
const CERT_URL =
  'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-0123456789abcdef0123456789abcdef.pem';
const ORG = 'a3000000-0000-4000-8000-000000000001';

// ---- a synthetic certificate around a run-time RSA key ------------------------------------------------------------

const lenBytes = (n: number): number[] =>
  n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 0xff];
const tlv = (tag: number, content: Uint8Array): Uint8Array =>
  new Uint8Array([tag, ...lenBytes(content.length), ...content]);
const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const bytes = (...b: number[]) => new Uint8Array(b);
const ALG = tlv(
  0x30,
  cat(tlv(0x06, bytes(0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b)), bytes(0x05, 0x00)),
);
const certificateOf = (spki: Uint8Array): Uint8Array => {
  const tbs = tlv(
    0x30,
    cat(
      tlv(0xa0, tlv(0x02, bytes(0x02))),
      tlv(0x02, bytes(0x01)),
      ALG,
      tlv(0x30, new Uint8Array()),
      tlv(
        0x30,
        cat(
          tlv(0x17, new TextEncoder().encode('260101000000Z')),
          tlv(0x17, new TextEncoder().encode('270101000000Z')),
        ),
      ),
      tlv(0x30, new Uint8Array()),
      spki,
    ),
  );
  return tlv(0x30, cat(tbs, ALG, tlv(0x03, bytes(0x00, 0x01))));
};
const pemOf = (der: Uint8Array) =>
  `-----BEGIN CERTIFICATE-----\n${btoa(String.fromCharCode(...der)).replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----\n`;

const signer = async () => {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const spki = new Uint8Array(
    (await crypto.subtle.exportKey('spki', pair.publicKey)) as ArrayBuffer,
  );
  return { pair, spki, pem: pemOf(certificateOf(spki)) };
};

type Signer = Awaited<ReturnType<typeof signer>>;

const sesEvent = (patch: Record<string, unknown> = {}) =>
  JSON.stringify({
    eventType: 'Delivery',
    mail: {
      messageId: '0109018a-synthetic-ses-message-id',
      timestamp: '2026-10-17T08:00:00.000Z',
      destination: ['cand9@example.test'],
      tags: { org: [ORG], msg: ['a3000000-0000-4000-8000-0000000000ff'] },
    },
    delivery: { timestamp: '2026-10-17T08:00:02.000Z', recipients: ['cand9@example.test'] },
    ...patch,
  });

const signed = async (
  s: Signer,
  m: Omit<SnsEnvelope, 'Signature' | 'SignatureVersion'>,
  version = '2',
) => {
  const env = { ...m, SignatureVersion: '2' as const, Signature: '' };
  const text = stringToSign(env) ?? '';
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      s.pair.privateKey,
      new TextEncoder().encode(text),
    ),
  );
  return { ...m, SignatureVersion: version, Signature: btoa(String.fromCharCode(...sig)) };
};

const notification = (patch: Partial<SnsEnvelope> = {}) => ({
  Type: 'Notification' as const,
  MessageId: 'a3000000-sns-message-0001',
  TopicArn: TOPIC,
  Message: sesEvent(),
  Timestamp: '2026-10-17T08:00:03.000Z',
  SigningCertURL: CERT_URL,
  ...patch,
});

const world = async (
  opts: {
    topic?: string;
    now?: () => number;
    /** Answers a fetch before the defaults (throw to simulate a network failure); undefined falls through. */
    serve?: (url: string, pem: string) => Response | undefined;
  } = {},
) => {
  const s = await signer();
  const fetched: string[] = [];
  const records: SesEventRecord[] = [];
  const seenIds = new Set<string>();
  const fetchFake: typeof fetch = async (input) => {
    const url = String(input);
    fetched.push(url);
    const served = opts.serve?.(url, s.pem);
    if (served !== undefined) return served;
    if (url === CERT_URL) return new Response(s.pem, { status: 200 });
    if (url.startsWith('https://sns.ap-south-1.amazonaws.com/?Action=ConfirmSubscription')) {
      return new Response('<ConfirmSubscriptionResponse/>', { status: 200 });
    }
    return new Response('no', { status: 404 });
  };
  const sink: SesEventSink = {
    record: async (e) => {
      const outcome: RecordOutcome = seenIds.has(e.providerEventId) ? 'duplicate' : 'applied';
      seenIds.add(e.providerEventId);
      if (outcome === 'applied') records.push(e);
      return outcome;
    },
    close: async () => {},
  };
  const app = createSesWebhookRoutes({
    sns: { fetch: fetchFake, ...(opts.now === undefined ? {} : { now: opts.now }) },
    sink: () => sink,
  });
  const env = { SES_SNS_TOPIC_ARN: opts.topic ?? TOPIC } as unknown as Env;
  const post = async (body: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(
      'http://api.test/webhooks/ses',
      {
        method: 'POST',
        headers: { 'content-type': 'text/plain; charset=UTF-8', ...headers },
        body: JSON.stringify(body),
      },
      env,
    );
    return { status: res.status, text: await res.text() };
  };
  return { s, fetched, records, post };
};

describe('POST /webhooks/ses (AT-M2-13)', () => {
  it('a valid signed delivery is recorded with ids, the event and the time only; a replay is a no-op (E15)', async () => {
    const w = await world();
    const body = await signed(w.s, notification());
    const res = await w.post(body, { 'x-amz-sns-message-type': 'Notification' });
    expect(res.status).toBe(200);
    expect(res.text).toBe('{"ok":true}');
    expect(w.records).toEqual([
      {
        providerEventId: 'a3000000-sns-message-0001',
        providerMessageId: '0109018a-synthetic-ses-message-id',
        event: 'delivery',
        bounceKind: null,
        occurredAt: '2026-10-17T08:00:02.000Z',
        orgTag: ORG,
      },
    ]);
    expect(JSON.stringify(w.records)).not.toContain('example.test');
    expect((await w.post(body)).status).toBe(200);
    expect(w.records).toHaveLength(1);
    // The certificate was fetched once and cached.
    expect(w.fetched.filter((u) => u === CERT_URL)).toHaveLength(1);
  });

  it('a permanent bounce keeps its kind; open and click events are acknowledged and not stored', async () => {
    const w = await world();
    const bounce = sesEvent({
      eventType: 'Bounce',
      bounce: { bounceType: 'Permanent', timestamp: '2026-10-17T08:01:00.000Z' },
    });
    await w.post(await signed(w.s, notification({ Message: bounce })));
    expect(w.records[0]).toMatchObject({ event: 'bounce', bounceKind: 'permanent' });
    const open = sesEvent({ eventType: 'Open' });
    expect(
      (await w.post(await signed(w.s, notification({ MessageId: 'sns-2', Message: open })))).status,
    ).toBe(200);
    expect(w.records).toHaveLength(1);
  });

  it.each([
    [
      'a tampered message',
      async (w: Awaited<ReturnType<typeof world>>) => ({
        ...(await signed(w.s, notification())),
        Message: sesEvent({ eventType: 'Complaint' }),
      }),
    ],
    [
      'a certificate on another host',
      async (w: Awaited<ReturnType<typeof world>>) =>
        signed(
          w.s,
          notification({
            SigningCertURL: 'https://sns.ap-south-1.amazonaws.com.evil.test/cert.pem',
          }),
        ),
    ],
    [
      'a certificate over http',
      async (w: Awaited<ReturnType<typeof world>>) =>
        signed(w.s, notification({ SigningCertURL: CERT_URL.replace('https', 'http') })),
    ],
    [
      'a certificate URL with a query',
      async (w: Awaited<ReturnType<typeof world>>) =>
        signed(w.s, notification({ SigningCertURL: `${CERT_URL}?x=1` })),
    ],
    [
      'another topic',
      async (w: Awaited<ReturnType<typeof world>>) =>
        signed(w.s, notification({ TopicArn: 'arn:aws:sns:ap-south-1:123456789012:someone-else' })),
    ],
    [
      'a signature by another key',
      async () => {
        const other = await signer();
        return signed(other, notification());
      },
    ],
  ])('%s is 403 and writes nothing (E16)', async (_name, build) => {
    const w = await world();
    const res = await w.post(await build(w));
    expect(res.status).toBe(403);
    expect(res.text).toBe('{"error":{"code":"forbidden"}}');
    expect(w.records).toEqual([]);
  });

  it('a version-1 signature and a missing field are refused before any certificate fetch', async () => {
    const w = await world();
    expect((await w.post(await signed(w.s, notification(), '1'))).status).toBe(400);
    expect((await w.post({ Type: 'Notification' })).status).toBe(400);
    expect(
      (
        await w.post(await signed(w.s, notification()), {
          'x-amz-sns-message-type': 'SubscriptionConfirmation',
        })
      ).status,
    ).toBe(400);
    expect(w.fetched).toEqual([]);
  });

  it('no allow-listed topic (unset) refuses everything', async () => {
    const w = await world({ topic: '' });
    expect((await w.post(await signed(w.s, notification()))).status).toBe(403);
  });

  it('confirms a subscription only for the allow-listed topic and only on the SNS host (R5-26)', async () => {
    const w = await world();
    const confirm = {
      Type: 'SubscriptionConfirmation' as const,
      MessageId: 'sns-sub-1',
      TopicArn: TOPIC,
      Message: 'You have chosen to subscribe to the topic.',
      Timestamp: '2026-10-17T08:00:00.000Z',
      SigningCertURL: CERT_URL,
      Token: 't'.repeat(64),
      SubscribeURL: `https://sns.ap-south-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=${TOPIC}&Token=${'t'.repeat(64)}`,
    };
    expect((await w.post(await signed(w.s, confirm))).status).toBe(200);
    expect(w.fetched.filter((u) => u.includes('ConfirmSubscription'))).toHaveLength(1);

    const elsewhere = await world();
    const evil = {
      ...confirm,
      SubscribeURL: 'https://attacker.example.test/?Action=ConfirmSubscription',
    };
    expect((await elsewhere.post(await signed(elsewhere.s, evil))).status).toBe(403);
    expect(elsewhere.fetched.some((u) => u.includes('attacker'))).toBe(false);

    const otherTopic = await world({ topic: 'arn:aws:sns:ap-south-1:123456789012:another-topic' });
    expect((await otherTopic.post(await signed(otherTopic.s, confirm))).status).toBe(403);
    expect(otherTopic.fetched.some((u) => u.includes('ConfirmSubscription'))).toBe(false);
  });

  it('a sink failure is 503 (SNS retries); no sink is 503', async () => {
    const w = await world();
    const app = createSesWebhookRoutes({
      sns: { fetch: async () => new Response(w.s.pem) },
      sink: () => null,
    });
    const res = await app.request(
      'http://api.test/webhooks/ses',
      { method: 'POST', body: JSON.stringify(await signed(w.s, notification())) },
      { SES_SNS_TOPIC_ARN: TOPIC } as unknown as Env,
    );
    expect(res.status).toBe(503);
  });
});

describe('SNS hardening: no fetch for an unknown topic or path, failed fetches cached (M2-REV-13)', () => {
  const certAt = (hex: string) =>
    `https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-${hex}.pem`;
  /** A pinned-path certificate URL the SNS host answers 404 for (the fake serves only CERT_URL). */
  const missing = (n: number) => certAt(n.toString(16).padStart(32, '0'));

  it('an unknown topic is 403 before any certificate fetch (the topic is checked before verify)', async () => {
    const w = await world();
    const other = 'arn:aws:sns:ap-south-1:123456789012:someone-else';
    const res = await w.post(await signed(w.s, notification({ TopicArn: other })));
    expect(res.status).toBe(403);
    expect(res.text).toBe('{"error":{"code":"forbidden"}}');
    const unset = await world({ topic: '' });
    expect((await unset.post(await signed(unset.s, notification()))).status).toBe(403);
    expect([...w.fetched, ...unset.fetched]).toEqual([]);
  });

  it.each([
    'https://sns.ap-south-1.amazonaws.com/x.pem',
    'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-0123.pem',
    certAt('0123456789ABCDEF0123456789ABCDEF'),
    certAt(`${'0'.repeat(32)}0`),
    `https://sns.ap-south-1.amazonaws.com/a${new URL(CERT_URL).pathname}`,
    'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-0123456789abcdef0123456789abcdef.pem.pem',
  ])(
    'a certificate path other than SimpleNotificationService-<32 hex>.pem is 403 with no fetch: %s',
    async (url) => {
      const w = await world();
      const res = await w.post(await signed(w.s, notification({ SigningCertURL: url })));
      expect(res.status).toBe(403);
      expect(w.fetched).toEqual([]);
      expect(onSnsHost(url, true)).toBe(false);
    },
  );

  it('a certificate URL that failed is fetched once within the negative-cache TTL, then again', async () => {
    let t = Date.parse('2026-10-17T08:00:00.000Z');
    const w = await world({ now: () => t });
    const body = await signed(w.s, notification({ SigningCertURL: missing(1) }));
    expect((await w.post(body)).status).toBe(403);
    expect((await w.post(body)).status).toBe(403);
    t += CERT_FAIL_TTL_MS - 1;
    expect((await w.post(body)).status).toBe(403);
    expect(w.fetched).toEqual([missing(1)]);
    t += 2;
    expect((await w.post(body)).status).toBe(403);
    expect(w.fetched).toEqual([missing(1), missing(1)]);
    // A good certificate is still fetched and verified (the negative cache is per URL).
    expect((await w.post(await signed(w.s, notification()))).status).toBe(200);
  });

  it.each([
    ['an explicit :443', CERT_URL.replace('.com/', '.com:443/')],
    [
      'an upper-case scheme and host',
      CERT_URL.replace('https://sns.ap-south-1', 'HTTPS://SNS.AP-SOUTH-1'),
    ],
    ['a dot segment', CERT_URL.replace('.com/', '.com/a/../')],
    ['a tab the URL parser strips', CERT_URL.replace('Simple', 'Sim	ple')],
  ])(
    '%s is the same certificate: verified, and no second fetch (sec F1)',
    async (_name, variant) => {
      const w = await world();
      expect((await w.post(await signed(w.s, notification()))).status).toBe(200);
      const res = await w.post(
        await signed(w.s, notification({ MessageId: 'sns-variant', SigningCertURL: variant })),
      );
      expect(res.status).toBe(200);
      expect(w.fetched).toEqual([CERT_URL]);
    },
  );

  it('a failing variant of a URL shares its negative-cache entry (one fetch)', async () => {
    const w = await world({ now: () => Date.parse('2026-10-17T08:00:00.000Z') });
    const url = missing(7);
    await w.post(await signed(w.s, notification({ SigningCertURL: url })));
    await w.post(
      await signed(w.s, notification({ SigningCertURL: url.replace('.com/', '.com:443/') })),
    );
    expect(w.fetched).toEqual([url]);
  });

  it('the certificate cache holds at most CERT_CACHE_MAX keys; the oldest is fetched again', async () => {
    const w = await world({
      now: () => Date.parse('2026-10-17T08:00:00.000Z'),
      serve: (url, pem) => (url === CERT_URL ? undefined : new Response(pem, { status: 200 })),
    });
    const post = async (n: number) =>
      w.post(
        await signed(
          w.s,
          notification({ MessageId: `sns-c${String(n)}`, SigningCertURL: missing(n) }),
        ),
      );
    for (let n = 1; n <= CERT_CACHE_MAX + 1; n += 1) {
      expect((await post(n)).status).toBe(200);
    }
    expect(w.fetched).toHaveLength(CERT_CACHE_MAX + 1);
    expect((await post(CERT_CACHE_MAX + 1)).status).toBe(200);
    expect(w.fetched).toHaveLength(CERT_CACHE_MAX + 1);
    expect((await post(1)).status).toBe(200);
    expect(w.fetched).toHaveLength(CERT_CACHE_MAX + 2);
    expect(CERT_CACHE_MAX).toBeLessThanOrEqual(8);
  });

  it.each([
    [
      'a thrown fetch (network)',
      () => {
        throw new TypeError('network down');
      },
    ],
    ['a 500', () => new Response('x', { status: 500 })],
    ['a 503', () => new Response('x', { status: 503 })],
    ['a 429', () => new Response('x', { status: 429 })],
  ])(
    '%s from the certificate host is 503 (SNS retries) and is not cached (sec F2)',
    async (_name, fail) => {
      let down = true;
      const w = await world({
        now: () => Date.parse('2026-10-17T08:00:00.000Z'),
        serve: (url) => (down && url === CERT_URL ? fail() : undefined),
      });
      const body = await signed(w.s, notification());
      const res = await w.post(body);
      expect(res.status).toBe(503);
      expect(res.text).toBe('{"error":{"code":"unavailable"}}');
      expect(w.records).toEqual([]);
      expect((await w.post(body)).status).toBe(503);
      down = false;
      expect((await w.post(body)).status).toBe(200);
      expect(w.fetched).toEqual([CERT_URL, CERT_URL, CERT_URL]);
    },
  );

  it('a 404, a bad PEM and a bad signature stay 403; the first two are cached (no refetch)', async () => {
    const w = await world({
      now: () => Date.parse('2026-10-17T08:00:00.000Z'),
      serve: (url) =>
        url === missing(9) ? new Response('not a certificate', { status: 200 }) : undefined,
    });
    for (const url of [missing(8), missing(9)]) {
      const body = await signed(w.s, notification({ SigningCertURL: url }));
      expect((await w.post(body)).status).toBe(403);
      expect((await w.post(body)).status).toBe(403);
    }
    expect(w.fetched).toEqual([missing(8), missing(9)]);
    const other = await signer();
    expect((await w.post(await signed(other, notification()))).status).toBe(403);
  });

  it('the negative cache is bounded: the oldest failed URL is forgotten first', async () => {
    const w = await world({ now: () => Date.parse('2026-10-17T08:00:00.000Z') });
    for (let n = 1; n <= CERT_FAIL_MAX + 1; n += 1) {
      await w.post(await signed(w.s, notification({ SigningCertURL: missing(n) })));
    }
    expect(w.fetched).toHaveLength(CERT_FAIL_MAX + 1);
    // missing(1) was evicted when the cache was full; missing(CERT_FAIL_MAX + 1) is still cached.
    await w.post(await signed(w.s, notification({ SigningCertURL: missing(CERT_FAIL_MAX + 1) })));
    expect(w.fetched).toHaveLength(CERT_FAIL_MAX + 1);
    await w.post(await signed(w.s, notification({ SigningCertURL: missing(1) })));
    expect(w.fetched).toHaveLength(CERT_FAIL_MAX + 2);
    expect(CERT_FAIL_TTL_MS).toBeLessThanOrEqual(5 * 60 * 1000);
  });
});

describe('no recipient address in a log line or an error report (AT-M2-19, B2-SR-4)', () => {
  const ADDRESS = 'cand9@example.test';
  /** The webhook behind the api's shared error handler, with a captured log sink and reporter. */
  const behindHandler = async (sink: SesEventSink) => {
    const w = await world();
    const lines: string[] = [];
    const reports: SerializedError[] = [];
    const app = createHttpApp<{ Bindings: Env }>('api', {
      reporter: { capture: (err) => void reports.push(err) },
      sink: (line) => void lines.push(line),
    });
    app.route(
      '/',
      createSesWebhookRoutes({
        sns: { fetch: async () => new Response(w.s.pem) },
        sink: () => sink,
      }),
    );
    const res = await app.request(
      'http://api.test/webhooks/ses',
      { method: 'POST', body: JSON.stringify(await signed(w.s, notification())) },
      { VERSION: 'dev', SES_SNS_TOPIC_ARN: TOPIC } as unknown as Env,
    );
    return { status: res.status, text: await res.text(), lines, reports };
  };

  it('the payload carries the address; a recorded event logs nothing and the record holds no address', async () => {
    expect(sesEvent()).toContain(ADDRESS);
    const seen: SesEventRecord[] = [];
    const out = await behindHandler({
      record: async (e) => {
        seen.push(e);
        return 'applied';
      },
      close: async () => {},
    });
    expect(out.status).toBe(200);
    expect(out.lines).toEqual([]);
    expect(JSON.stringify(seen)).not.toContain(ADDRESS);
  });

  it('a sink failure carrying the address in its message is a constant 503 and logs nothing', async () => {
    const out = await behindHandler({
      record: async () => {
        throw new Error(`record failed for ${ADDRESS}`);
      },
      close: async () => {},
    });
    expect(out.status).toBe(503);
    expect(out.text).toBe(JSON.stringify({ error: { code: 'unavailable' } }));
    expect(out.lines).toEqual([]);
    expect(out.reports).toEqual([]);
  });

  it('a failing close with the address in its message is a redacted 500 (SNS retries)', async () => {
    const out = await behindHandler({
      record: async () => 'applied',
      close: async () => {
        throw new Error(`close failed after ${ADDRESS}`);
      },
    });
    expect(out.status).toBe(500);
    expect(out.lines).toHaveLength(1);
    expect([out.text, ...out.lines, JSON.stringify(out.reports)].join(' ')).not.toContain(ADDRESS);
  });
});

describe('the DER walker and the SNS helpers (R5-26)', () => {
  it('extracts exactly the SPKI from a certificate', async () => {
    const s = await signer();
    expect(spkiFromPem(s.pem)).toEqual(s.spki);
    expect(spkiFromDer(certificateOf(s.spki))).toEqual(s.spki);
  });

  it('refuses truncated, trailing or malformed input', async () => {
    const s = await signer();
    const der = pemToDer(s.pem);
    expect(() => spkiFromDer(der.slice(0, der.length - 5))).toThrow(BadCertificate);
    expect(() => spkiFromDer(cat(der, bytes(0)))).toThrow(BadCertificate);
    expect(() => spkiFromPem('not a certificate')).toThrow(BadCertificate);
    expect(() => readTlv(bytes(0x30, 0x85, 1, 1, 1, 1, 1), 0)).toThrow(BadCertificate);
    expect(() => readTlv(bytes(0x30, 0x05, 1), 0)).toThrow(BadCertificate);
  });

  it('onSnsHost accepts only https on the SNS host of ap-south-1', () => {
    expect(onSnsHost(CERT_URL, true)).toBe(true);
    for (const url of [
      'https://sns.us-east-1.amazonaws.com/x.pem',
      'https://sns.ap-south-1.amazonaws.com:8443/x.pem',
      'https://user@sns.ap-south-1.amazonaws.com/x.pem',
      'https://sns.ap-south-1.amazonaws.com/x.pem#frag',
      'https://sns.ap-south-1.amazonaws.com/x.txt',
      undefined,
    ]) {
      expect(onSnsHost(url, true)).toBe(false);
    }
  });

  it('toRecord takes no address and drops an untagged org', () => {
    const r = toRecord(
      'sns-9',
      '2026-10-17T08:00:00.000Z',
      sesEvent({ mail: { messageId: 'm-1' } }),
    );
    expect(r).toMatchObject({
      providerMessageId: 'm-1',
      orgTag: null,
      occurredAt: '2026-10-17T08:00:02.000Z',
    });
    expect(toRecord('sns-9', '2026-10-17T08:00:00.000Z', 'not json')).toBeNull();
  });

  // CF-SEC-2: occurredAt reaches Postgres as text ($5::text::timestamptz); an offset beyond ±15:59 or year 0000 would
  // be a database error and a 503 SNS retries, so such a time is skipped like a malformed one.
  it('toRecord skips an event time Postgres would refuse and falls back to the SNS Timestamp', () => {
    const snsTime = '2026-10-17T08:00:05.000Z';
    for (const bad of ['2026-10-17T08:00:02.000+16:00', '2026-10-17T08:00:02-23:59']) {
      const r = toRecord(
        'sns-9',
        snsTime,
        sesEvent({ mail: { messageId: 'm-1' }, delivery: { timestamp: bad } }),
      );
      expect(r?.occurredAt, bad).toBe(snsTime);
    }
    const r = toRecord(
      'sns-9',
      snsTime,
      sesEvent({
        mail: { messageId: 'm-1', timestamp: '0000-01-01T00:00:00.000Z' },
        delivery: { timestamp: '2026-10-17T08:00:02.000+16:00' },
      }),
    );
    expect(r?.occurredAt).toBe(snsTime);
    // An SNS Timestamp Postgres would refuse leaves no time: the notification is not recorded.
    expect(
      toRecord(
        'sns-9',
        '2026-10-17T08:00:05.000+16:00',
        sesEvent({ mail: { messageId: 'm-1' }, delivery: {} }),
      ),
    ).toBeNull();
  });
});

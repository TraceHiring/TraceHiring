// SNS message verification (specs/m2-scheduling-invites.md M2-15, R5-26, E15, E16, §9): signature version 2
// (RSA-SHA256) checked with WebCrypto against the signing certificate, which is fetched only from
// `https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-<32 hex>.pem` (an SSRF guard: no other host, scheme,
// port, user info, query or path; M2-REV-13) and cached per isolate; the SPKI comes from the DER walker (der.ts). Both
// caches are keyed on the parsed URL's `href`, which is also what is fetched, so case, `:443`, dot-segment or
// stripped-whitespace variants of one URL are one entry and one fetch (M2-REV-13 fix round 1). The key cache holds at
// most CERT_CACHE_MAX certificates. A certificate URL whose fetch or import failed is not fetched again for
// CERT_FAIL_TTL_MS (a bounded negative cache), so repeating a forged message costs no subrequest; each new
// valid-pattern certificate name can still cost one fetch, and only for a caller that names an allow-listed topic.
// `SubscribeURL` must be on the same host. The topic must be on the allow-list (SES_SNS_TOPIC_ARN; unset means nothing is allowed); the route checks
// it before verifying (TopicArn is a signed field, so the verify still covers it). A certificate host that cannot
// answer (thrown fetch, 5xx, 429) is `unavailable`, not cached, and the route answers 503 so SNS retries (sec F2); any
// other failure is `forbidden`: the route answers 403 and writes nothing. Nothing here logs or returns the message.
import { z } from 'zod';
import { spkiFromPem } from './der.js';

export const SNS_HOST = 'sns.ap-south-1.amazonaws.com';
/** How long a fetched certificate's key is reused in this isolate. */
export const CERT_TTL_MS = 60 * 60 * 1000;
/** How long a certificate URL whose fetch or import failed is not fetched again (M2-REV-13). */
export const CERT_FAIL_TTL_MS = 60 * 1000;
/** At most this many failed URLs are remembered; the oldest is forgotten first. */
export const CERT_FAIL_MAX = 64;
/** At most this many certificate keys are kept (SNS signs with one or two at a time); the oldest is dropped first. */
export const CERT_CACHE_MAX = 8;
/** The path of an SNS signing certificate (AWS names them SimpleNotificationService-<32 lower-case hex>.pem). */
const CERT_PATH = /^\/SimpleNotificationService-[0-9a-f]{32}\.pem$/;

const text = (max: number) => z.string().min(1).max(max);

export const SnsEnvelope = z.object({
  Type: z.enum(['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation']),
  MessageId: text(255),
  TopicArn: text(256),
  Message: z.string().max(262_144),
  Timestamp: text(64),
  SignatureVersion: z.literal('2'),
  Signature: text(2048),
  SigningCertURL: text(1024),
  Subject: z.string().max(512).optional(),
  Token: z.string().max(2048).optional(),
  SubscribeURL: z.string().max(2048).optional(),
  UnsubscribeURL: z.string().max(2048).optional(),
});
export type SnsEnvelope = z.infer<typeof SnsEnvelope>;

/** Whether a URL is an https URL on the SNS host of ap-south-1 (the only place a certificate or confirmation goes). */
export const onSnsHost = (raw: string | undefined, pemOnly = false): boolean => {
  if (raw === undefined) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.hostname !== SNS_HOST || url.port !== '') return false;
  if (url.username !== '' || url.password !== '' || url.hash !== '') return false;
  if (pemOnly) return url.search === '' && CERT_PATH.test(url.pathname);
  return true;
};

/** The canonical string SNS signs, per message type (AWS "Verifying the signatures of Amazon SNS messages"). */
export const stringToSign = (m: SnsEnvelope): string | null => {
  const pairs: [string, string | undefined][] =
    m.Type === 'Notification'
      ? [
          ['Message', m.Message],
          ['MessageId', m.MessageId],
          ...(m.Subject === undefined ? [] : ([['Subject', m.Subject]] as [string, string][])),
          ['Timestamp', m.Timestamp],
          ['TopicArn', m.TopicArn],
          ['Type', m.Type],
        ]
      : [
          ['Message', m.Message],
          ['MessageId', m.MessageId],
          ['SubscribeURL', m.SubscribeURL],
          ['Timestamp', m.Timestamp],
          ['Token', m.Token],
          ['TopicArn', m.TopicArn],
          ['Type', m.Type],
        ];
  if (pairs.some(([, v]) => v === undefined)) return null;
  return pairs.map(([k, v]) => `${k}\n${v as string}\n`).join('');
};

/** What the verifier decides: the route answers 200 path, 503 (SNS retries) or 403. */
export type SnsVerdict = 'ok' | 'unavailable' | 'forbidden';

export interface SnsVerifierDeps {
  fetch: typeof fetch;
  now?: () => number;
}

const b64 = (s: string): Uint8Array | null => {
  try {
    return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
};

/** A verifier with its own certificate cache (one per isolate in production; one per test otherwise). */
export const createSnsVerifier = (deps: SnsVerifierDeps) => {
  const now = deps.now ?? (() => Date.now());
  const doFetch: typeof fetch = (input, init) => deps.fetch(input, init);
  const cache = new Map<string, { at: number; key: CryptoKey }>();
  /** Certificate URLs whose fetch or import failed, with the time; insertion order is age order. */
  const failed = new Map<string, number>();
  const remember = (certUrl: string): null => {
    failed.delete(certUrl);
    if (failed.size >= CERT_FAIL_MAX) {
      const oldest = failed.keys().next();
      if (oldest.done !== true) failed.delete(oldest.value);
    }
    failed.set(certUrl, now());
    return null;
  };

  /**
   * The certificate's public key; `null` for a refusal (another status, size, PEM or import failure), which is cached;
   * `'transient'` when the host could not answer (a thrown fetch or body read, a 5xx or a 429), which is not cached:
   * the route answers 503 and SNS retries (sec F2).
   */
  const fetchKey = async (certUrl: string): Promise<CryptoKey | null | 'transient'> => {
    let pem: string;
    try {
      // A redirect is never followed (it could leave the SNS host); only a direct 200 counts.
      const res = await doFetch(certUrl, { redirect: 'manual' });
      if (res.status >= 500 || res.status === 429) return 'transient';
      if (!res.ok) return null;
      pem = await res.text();
    } catch {
      return 'transient';
    }
    if (pem.length > 16_384) return null;
    try {
      return await crypto.subtle.importKey(
        'spki',
        spkiFromPem(pem),
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      );
    } catch {
      return null;
    }
  };

  /** `certUrl` is the parsed URL's href (one spelling per certificate). */
  const keyFor = async (certUrl: string): Promise<CryptoKey | null | 'transient'> => {
    const hit = cache.get(certUrl);
    if (hit !== undefined && now() - hit.at < CERT_TTL_MS) return hit.key;
    cache.delete(certUrl);
    const failedAt = failed.get(certUrl);
    if (failedAt !== undefined && now() - failedAt < CERT_FAIL_TTL_MS) return null;
    const key = await fetchKey(certUrl);
    if (key === 'transient') return key;
    if (key === null) return remember(certUrl);
    failed.delete(certUrl);
    if (cache.size >= CERT_CACHE_MAX) {
      const oldest = cache.keys().next();
      if (oldest.done !== true) cache.delete(oldest.value);
    }
    cache.set(certUrl, { at: now(), key });
    return key;
  };

  /**
   * `ok` only for a version-2 signature over the canonical string, by a certificate from the SNS host; `unavailable`
   * when the certificate host could not answer (retryable); `forbidden` for everything else.
   */
  return async (m: SnsEnvelope): Promise<SnsVerdict> => {
    if (!onSnsHost(m.SigningCertURL, true)) return 'forbidden';
    if (m.Type !== 'Notification' && !onSnsHost(m.SubscribeURL)) return 'forbidden';
    const signed = stringToSign(m);
    const signature = b64(m.Signature);
    if (signed === null || signature === null) return 'forbidden';
    // onSnsHost parsed it already; the href is the one spelling that is cached and fetched.
    const key = await keyFor(new URL(m.SigningCertURL).href);
    if (key === 'transient') return 'unavailable';
    if (key === null) return 'forbidden';
    try {
      const good = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        key,
        signature,
        new TextEncoder().encode(signed),
      );
      return good ? 'ok' : 'forbidden';
    } catch {
      return 'forbidden';
    }
  };
};

/** The allow-listed topic ARNs (comma-separated var); empty means none. */
export const allowedTopics = (value: string | undefined): ReadonlySet<string> =>
  new Set(
    (value ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^arn:aws:sns:ap-south-1:[0-9]{12}:[A-Za-z0-9_-]{1,256}$/.test(s)),
  );

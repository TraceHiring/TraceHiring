// A small DER walker for X.509 certificates (specs/m2-scheduling-invites.md R5-26): WebCrypto cannot import a
// certificate, so the SubjectPublicKeyInfo is cut out of the TBSCertificate and imported as `spki`. No library (no
// ADR). Only definite-length encodings are read (DER has no other); every length is checked against the buffer, so a
// malformed or truncated certificate throws `bad_certificate` instead of reading past the end.
//
// Certificate ::= SEQUENCE { tbsCertificate, signatureAlgorithm, signatureValue }
// TBSCertificate ::= SEQUENCE { [0] version OPTIONAL, serialNumber, signature, issuer, validity, subject,
//                               subjectPublicKeyInfo, … }

const SEQUENCE = 0x30;
const CONTEXT_0 = 0xa0;

export class BadCertificate extends Error {
  constructor() {
    super('bad_certificate');
    this.name = 'BadCertificate';
  }
}

const bad = (): never => {
  throw new BadCertificate();
};

interface Tlv {
  tag: number;
  /** Offset of the tag byte. */
  start: number;
  /** Offset of the first content byte. */
  body: number;
  /** Offset just past the content. */
  end: number;
}

/** Reads one TLV at `at`, within [at, limit). */
export const readTlv = (der: Uint8Array, at: number, limit: number = der.length): Tlv => {
  if (at + 2 > limit) return bad();
  const tag = der[at] as number;
  if ((tag & 0x1f) === 0x1f) return bad(); // high tag numbers never occur in a certificate's structure
  let len = der[at + 1] as number;
  let body = at + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4 || body + n > limit) return bad();
    len = 0;
    for (let i = 0; i < n; i += 1) len = len * 256 + (der[body + i] as number);
    body += n;
  }
  const end = body + len;
  if (end > limit) return bad();
  return { tag, start: at, body, end };
};

/** The DER bytes of a PEM `CERTIFICATE` block (exactly one). */
export const pemToDer = (pem: string): Uint8Array => {
  const m =
    /^-----BEGIN CERTIFICATE-----\s*([A-Za-z0-9+/=\s]+?)\s*-----END CERTIFICATE-----\s*$/.exec(
      pem.trim(),
    );
  if (m === null) return bad();
  try {
    return Uint8Array.from(atob((m[1] ?? '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  } catch {
    return bad();
  }
};

/** The SubjectPublicKeyInfo SEQUENCE (tag, length and content) of a DER certificate. */
export const spkiFromDer = (der: Uint8Array): Uint8Array => {
  const cert = readTlv(der, 0);
  if (cert.tag !== SEQUENCE || cert.end !== der.length) return bad();
  const tbs = readTlv(der, cert.body, cert.end);
  if (tbs.tag !== SEQUENCE) return bad();
  let at = tbs.body;
  let field = readTlv(der, at, tbs.end);
  if (field.tag === CONTEXT_0) {
    at = field.end;
    field = readTlv(der, at, tbs.end);
  }
  // serialNumber, signature, issuer, validity, subject: skip five fields.
  for (let i = 0; i < 5; i += 1) {
    at = field.end;
    field = readTlv(der, at, tbs.end);
  }
  if (field.tag !== SEQUENCE) return bad();
  return der.slice(field.start, field.end);
};

/** The SPKI of a PEM certificate. */
export const spkiFromPem = (pem: string): Uint8Array => spkiFromDer(pemToDer(pem));

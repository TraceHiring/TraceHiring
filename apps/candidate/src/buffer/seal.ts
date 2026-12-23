// Sealing one event of the offline buffer (specs/m3a-session-authority.md A-12): AES-GCM with a 256-bit key made in this
// browser, a random 96-bit IV per record, and the record's place as additional data (`sessionId|streamId|seq`), so a
// record moved to another session, stream or number does not open. The key is imported non-extractable; its raw text
// exists only while it is posted or imported and is never kept, logged or put in an error.
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import type { SealedRecord } from './store';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_TEXT = /^[A-Za-z0-9_-]{43}$/;

const encoder = new TextEncoder();

/** A new random key as base64url text (43 characters), to post. */
export const newRawKey = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(KEY_BYTES));
  const text = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  bytes.fill(0);
  return text;
};

/** The key as a non-extractable CryptoKey, or null when the text is no key or this browser has no WebCrypto. */
export const importKey = async (raw: string): Promise<CryptoKey | null> => {
  if (!KEY_TEXT.test(raw)) return null;
  try {
    const bytes = Uint8Array.from(atob(raw.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
      c.charCodeAt(0),
    );
    const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, [
      'encrypt',
      'decrypt',
    ]);
    bytes.fill(0);
    return key;
  } catch {
    return null;
  }
};

const placeOf = (sessionId: string, streamId: string, seq: number) =>
  encoder.encode(`${sessionId}|${streamId}|${seq}`);

type Edit = Extract<
  ClientEventV3,
  { kind: 'answer.text' | 'answer.choice' | 'answer.voice' | 'scratch.text' }
>;
/**
 * Something the candidate made and would miss: an edit of an answer, the end of a spoken one, a note (M3b). Not a signal, a
 * heartbeat or a finished section.
 */
export const isEdit = (e: ClientEventV3): e is Edit =>
  e.kind === 'answer.text' ||
  e.kind === 'answer.choice' ||
  e.kind === 'answer.voice' ||
  e.kind === 'scratch.text';
/** What an edit changes. A later one of the same place was made on it. */
export const placeOfEdit = (e: Edit): string => {
  if (e.kind === 'scratch.text') return 'notes';
  return e.kind === 'answer.voice' ? `${e.item}/${e.attempt}` : `${e.item}`;
};

export const encodeEvent = (event: ClientEventV3): Uint8Array<ArrayBuffer> =>
  encoder.encode(JSON.stringify(event));

/** The stored size of an encoded event, before it is sealed. */
export const sealedSize = (encoded: Uint8Array): number =>
  IV_BYTES + encoded.byteLength + TAG_BYTES;

export const sealEvent = async (
  key: CryptoKey,
  sessionId: string,
  streamId: string,
  event: ClientEventV3,
): Promise<SealedRecord> => {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: placeOf(sessionId, streamId, event.seq) },
    key,
    encodeEvent(event),
  );
  return { seq: event.seq, iv, data, edit: isEdit(event) };
};

/** The event, or null when the record was not sealed with this key for this place, or was changed since. */
export const unsealEvent = async (
  key: CryptoKey,
  sessionId: string,
  streamId: string,
  record: SealedRecord,
): Promise<ClientEventV3 | null> => {
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: record.iv,
        additionalData: placeOf(sessionId, streamId, record.seq),
      },
      key,
      record.data,
    );
    const event = JSON.parse(new TextDecoder().decode(plain)) as ClientEventV3;
    return event.seq === record.seq ? event : null;
  } catch {
    return null;
  }
};

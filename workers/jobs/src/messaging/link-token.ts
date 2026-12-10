// The invite link token (specs/m2-scheduling-invites.md M2-12, R2-4, R3-6, Q32; AT-M2-20). The messaging consumer
// generates a fresh random 256-bit token for every invite or reschedule send attempt, stores only its SHA-256 through
// private.rotate_link_for_send under the claim lease, and puts the token itself only in the rendered email. Nothing
// here logs; an error is the one constant code.

/** The token's size in bytes (Q32: 256 bits). */
export const LINK_TOKEN_BYTES = 32;

/** The constant error of this module. */
export const LINK_TOKEN_FAILED = 'link_token_failed';

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const base64UrlEncode = (bytes: Uint8Array): string => {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** Lower-case hex SHA-256 of a UTF-8 string (the same hash the api and the edge use for link_token_hash). */
export const sha256Hex = async (text: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
};

export interface LinkToken {
  /** base64url of 32 random bytes (43 characters): goes into the email only. */
  token: string;
  /** Its SHA-256 hex: the only form that leaves the Worker (invitations.link_token_hash). */
  hash: string;
}

/** A fresh link token and its hash. `fill` is the random source (crypto.getRandomValues; tests inject one). */
export const newLinkToken = async (
  fill: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b),
): Promise<LinkToken> => {
  const bytes = fill(new Uint8Array(LINK_TOKEN_BYTES));
  if (!(bytes instanceof Uint8Array) || bytes.length !== LINK_TOKEN_BYTES) {
    throw new Error(LINK_TOKEN_FAILED);
  }
  const token = base64UrlEncode(bytes);
  bytes.fill(0);
  if (!TOKEN_RE.test(token)) throw new Error(LINK_TOKEN_FAILED);
  return { token, hash: await sha256Hex(token) };
};

/** `${origin}/i#<token>`: the token travels in the fragment, never in a query string or a path a server logs. */
export const inviteUrl = (origin: string, token: string): string => {
  if (!TOKEN_RE.test(token)) throw new Error(LINK_TOKEN_FAILED);
  return `${origin}/i#${token}`;
};

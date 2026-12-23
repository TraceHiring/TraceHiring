// The entrypoint the edge calls, and what it builds from the Worker's env (specs/m3a-session-authority.md A-17, A-21;
// d1-demo-slice.md §4.2): each of its methods runs that method, on the real openers and a network that is shut; each
// key, outbox or key service that is missing or unreadable answers `unavailable`. Found by the coverage list (M3A-REV-10).
// Synthetic data only.
import { encryptField } from '@trace/pii-crypto';
import { createLogger } from '@trace/shared/log';
import { DevKeyManager } from '@trace/vendors';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeOutboxNamespace } from '../outbox/outbox.test-helpers.js';
import type { ApiDbHandle } from './api-db.js';
import {
  ApiRpcSchemas,
  CandidateRpc,
  depsFromEnv,
  dispatchCandidateMethod,
  ROUTE,
  type CandidateMethod,
  type CandidateRoutes,
} from './candidate-rpc.js';
import { codeOf, makeTestKeys, NOTICE, ORG, type TestKeys } from './candidate.test-helpers.js';
import { DEFAULT_NONCE } from './service.js';
import {
  importSigningKey,
  parsePublicJwks,
  signCandidateToken,
  verifyCandidateToken,
} from './token.js';

const NOW_SEC = Math.floor(Date.now() / 1000);
const INV = '66666666-6666-4666-8666-000000000001';
const CAND = '77777777-7777-4777-8777-000000000001';
const SLOT = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const IDS = { invitationId: INV, orgId: ORG };
const NOBODY = { connectionString: 'postgres://synthetic@db.invalid/work' };
// The one door to the network: it is shut, at once.
vi.mock('cloudflare:sockets', () => ({
  connect: () => {
    throw new Error('synthetic: no connection');
  },
}));

const tokenOf = (keys: TestKeys, typ: string) =>
  signCandidateToken(keys.signer, {
    ...{ sub: CAND, candidate_id: CAND, invitation_id: INV, org_id: ORG, typ },
    ...{ nonce: 'lobby-nonce-0123456789', iat: NOW_SEC, exp: NOW_SEC + 600 },
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CandidateRpc', () => {
  it('each method runs the one of its name, up to its own database login', async () => {
    const keys = await makeTestKeys();
    const lobbyToken = await tokenOf(keys, 'lobby');
    const portalToken = await tokenOf(keys, 'portal');
    const env = {
      ...{ API_DB: NOBODY, API_LINK_DB: NOBODY, API_CANDIDATE_DB: NOBODY },
      CANDIDATE_TOKEN_PUBLIC_JWK: keys.publicText,
    } as unknown as Env;
    const nonce = 'lobby-nonce-0123456789';
    const inputs: Record<CandidateMethod, object> = {
      inviteResolve: { token: 'A'.repeat(43) },
      messagingSend: { ...IDS, code: '123456', idempotencyKey: 'k' },
      lobbyMint: { ...IDS, nonce },
      portalMint: { ...IDS, nonce },
      photoPermit: { lobbyToken },
      sessionGrant: { lobbyToken, rulesAcknowledged: true, photo: { skippedReason: 'declined' } },
      sessionStarted: { ...IDS, sessionId: SLOT, startedAt: new Date().toISOString() },
      portalSlots: { portalToken },
      portalReschedule: { portalToken, toSlotId: SLOT },
      portalCheck: IDS,
      accommodationDeclare: { lobbyToken, declarationId: SLOT, kinds: [], extraTime: null },
      extraTimeStartNow: { lobbyToken },
      consentWithdraw: { token: portalToken, confirm: 'withdraw' },
      statusGet: { portalToken },
      ageDeclare: { lobbyToken, adult: true },
      noticeGet: { lobbyToken },
      consentRecord: {
        ...{ lobbyToken, noticeVersionId: NOTICE },
        ...{ renderedSha256: 'a'.repeat(64), accepted: true },
      },
    };
    expect(Object.keys(inputs).sort()).toEqual(Object.keys(ApiRpcSchemas).sort());
    // The entrypoint never reads ctx (as in candidate-rpc.test.ts).
    const rpc = new CandidateRpc({ props: {} } as unknown as ExecutionContext, env);
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => lines.push(line));
    for (const method of Object.keys(inputs) as CandidateMethod[]) {
      lines.length = 0;
      expect(await codeOf(rpc[method](inputs[method])), method).toBe('unavailable');
      const failed = lines
        .map((line) => JSON.parse(line) as { event: string; data?: { method?: string } })
        .filter((line) => line.event === 'candidate_rpc.failed');
      expect(
        failed.map((line) => line.data?.method),
        method,
      ).toEqual([method]);
      expect(lines.join('')).not.toContain(INV);
    }
  });

  it('an answer that is not what the contract says never leaves', async () => {
    const log = createLogger({ service: 'api', version: 'dev', sink: () => undefined });
    const routes = {
      gateway: { ageDeclare: async () => ({ blocked: 'no', extra: 1 }) },
    } as unknown as CandidateRoutes;
    const input = { lobbyToken: await tokenOf(await makeTestKeys(), 'lobby'), adult: true };
    expect(ROUTE.ageDeclare).toBe('gateway');
    expect(await codeOf(dispatchCandidateMethod('ageDeclare', input, routes, log))).toBe(
      'unavailable',
    );
  });
});

describe('the nonce of a session', () => {
  it('is 24 random bytes, another one each time', () => {
    const nonces = Array.from({ length: 50 }, () => DEFAULT_NONCE());
    for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(new Set(nonces).size).toBe(nonces.length);
  });
});

describe('what the env gives a method', () => {
  const handle: ApiDbHandle = {
    db: { withOrg: () => Promise.reject(new Error('unused')) },
    close: async () => undefined,
  };
  const deps = (env: object) => depsFromEnv(env as Env, handle).deps;
  const message = {
    kind: 'otp' as const,
    ...{ to: 'cand1@example.test', candidateLabel: 'Candidate 1' },
    ...{ bodyText: 'Synthetic code', idempotencyKey: 'otp:k' },
  };

  it('the signing key and the verify keys it was given; missing, empty or unreadable: unavailable', async () => {
    const keys = await makeTestKeys();
    const good = deps({
      CANDIDATE_TOKEN_PRIVATE_JWK: keys.privateText,
      CANDIDATE_TOKEN_PUBLIC_JWK: keys.publicText,
    });
    const { kid } = await good.signer();
    expect([...(await good.verifyKeys()).keys()]).toEqual([kid]);
    for (const text of [undefined, '', '{}', keys.publicText.slice(1)]) {
      const bad = deps({ CANDIDATE_TOKEN_PRIVATE_JWK: text, CANDIDATE_TOKEN_PUBLIC_JWK: text });
      expect(await codeOf(bad.signer())).toBe('unavailable');
      expect(await codeOf(bad.verifyKeys())).toBe('unavailable');
    }
  });

  it('the demo outbox where there is one; elsewhere a code cannot be sent by it', async () => {
    const outbox = fakeOutboxNamespace();
    await deps({ TRACE_ENV: 'dev', DEMO_OUTBOX: '1', OUTBOX: outbox }).outbox.write(ORG, message);
    for (const env of [{}, { TRACE_ENV: 'production', DEMO_OUTBOX: '1', OUTBOX: outbox }]) {
      expect(await codeOf(deps(env).outbox.write(ORG, message))).toBe('unavailable');
    }
  });

  it('no key service without its settings: a declaration is then refused, never stored plain', () => {
    expect(deps({}).keyManager()).toBeNull();
    const kek = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
    const dev = { TRACE_ENV: 'dev', KEY_MANAGER_PROVIDER: 'dev', KEY_MANAGER_DEV_KEK: kek };
    expect(deps(dev).keyManager()).not.toBeNull();
  });

  it('the code of a drive invitation goes out by its own key service and its own messaging', async () => {
    const kek = crypto.getRandomValues(new Uint8Array(32));
    const dk = await new DevKeyManager('dev', { kek }).generateDataKey(ORG, 'contacts', {
      keyVersion: 1,
    });
    const field = { orgId: ORG, field: 'email', keyVersion: 1 } as const;
    const mail = {
      ...{ orgId: ORG, candidateLabel: 'Candidate 1', purpose: 'lobby' as const },
      ...{ code: '246810', idempotencyKey: 'challenge-1' },
      recipient: {
        emailCt: await encryptField(dk.plaintext, field, 'cand1@example.test'),
        keyVersion: 1,
      },
      contactsKey: {
        ...{ purpose: 'contacts' as const, keyVersion: 1 },
        ...{ kmsKeyRef: dk.kmsKeyRef, wrappedDek: dk.wrapped },
      },
    };
    const outbox = fakeOutboxNamespace();
    const messaging = { DEMO_OUTBOX: '1', MESSAGING_EMAIL_PROVIDER: 'outbox', OUTBOX: outbox };
    const keyed = {
      KEY_MANAGER_PROVIDER: 'dev',
      KEY_MANAGER_DEV_KEK: btoa(String.fromCharCode(...kek)),
    };
    const sent = () => outbox.stores.get(ORG)?.list() ?? [];
    const send = async (env: object) => {
      const { mailer } = deps({ TRACE_ENV: 'dev', ...env });
      if (!mailer) throw new Error('no mailer');
      await mailer.send(mail);
    };
    for (const env of [messaging, keyed]) {
      expect(await codeOf(send(env))).toBe('unavailable');
    }
    expect(sent()).toEqual([]);
    await send({ ...messaging, ...keyed });
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ kind: 'otp', candidateLabel: 'Candidate 1' });
    expect(sent()[0]?.bodyText).toContain('246810');
  });
});

describe('keys and signatures that only look right', () => {
  it('a point that is not on the curve is no key, to sign or to verify with', async () => {
    const keys = await makeTestKeys();
    const priv = JSON.parse(keys.privateText) as Record<string, string>;
    const [pub] = JSON.parse(keys.publicText) as Record<string, string>[];
    const signing = JSON.stringify({ ...priv, y: priv.x });
    await expect(importSigningKey(signing)).rejects.toThrow(/^signing_key_invalid$/);
    const verifying = JSON.stringify([{ ...pub, y: pub?.x }]);
    await expect(parsePublicJwks(verifying)).rejects.toThrow(/^verify_keys_invalid$/);
  });

  it('a signature that is no base64url is refused like a wrong one', async () => {
    const keys = await makeTestKeys();
    const token = await tokenOf(keys, 'lobby');
    const [head, claims] = token.split('.');
    await expect(verifyCandidateToken(token, keys.keys, 'lobby', NOW_SEC)).resolves.toBeDefined();
    for (const signature of ['a', 'a+/=', '%%%%']) {
      const forged = `${String(head)}.${String(claims)}.${signature}`;
      await expect(verifyCandidateToken(forged, keys.keys, 'lobby', NOW_SEC)).rejects.toThrow(
        /^token_invalid$/,
      );
    }
  });
});

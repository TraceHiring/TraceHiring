// M2 test setup for the candidate service on drive rows: the in-memory store of candidate.test-helpers.ts, run-time
// keys, a recording OtpMailer and one clock shared by the service (deps.now) and the fake database (now()). Synthetic
// data only; the recipient is a ciphertext-shaped string the fake mailer never decrypts.
import { createLogger } from '@trace/shared/log';
import { createDemoOutbox } from '../outbox/outbox-writer.js';
import { fakeOutboxNamespace } from '../outbox/outbox.test-helpers.js';
import { runCandidateMethod, type ServiceMethod } from './candidate-rpc.js';
import { ORG, fakeStore, gatewayDeps, makeTestKeys } from './candidate.test-helpers.js';
import { sha256Hex } from './encoding.js';
import type { OtpMail } from './otp-mail.js';
import { createCandidateService, type CandidateDeps } from './service.js';

export const T0 = Date.parse('2026-10-17T08:00:00.000Z');
export const MIN = 60_000;
export const NONCE = 'lobby-nonce-0123456789';
export const at = (ms: number) => new Date(ms).toISOString();

export const m2Setup = async (opts: { mailer?: boolean } = {}) => {
  const fake = fakeStore();
  fake.clock.now = T0;
  const keys = await makeTestKeys();
  const outbox = createDemoOutbox({ TRACE_ENV: 'dev', DEMO_OUTBOX: '1' }, fakeOutboxNamespace());
  if (outbox === null) throw new Error('outbox');
  const mails: OtpMail[] = [];
  let id = 0;
  const gateway = gatewayDeps();
  const deps: CandidateDeps = {
    store: fake.store,
    signer: async () => keys.signer,
    verifyKeys: async () => keys.keys,
    outbox,
    mailer:
      opts.mailer === false
        ? null
        : {
            send: async (m) => {
              mails.push(m);
            },
          },
    ...gateway.deps,
    now: () => fake.clock.now,
    newId: () => {
      id += 1;
      return `88888888-8888-4888-8888-${String(id).padStart(12, '0')}`;
    },
    newNonce: () => 'session-nonce-0123456789',
  };
  const svc = createCandidateService(deps);
  const lines: string[] = [];
  const log = createLogger({ service: 'api', version: 'dev', sink: (l) => lines.push(l) });
  const run = <M extends ServiceMethod>(method: M, input: unknown) =>
    runCandidateMethod(method, input, () => ({ deps, close: async () => {} }), log);
  /** Moves both clocks (the api's and the database's). */
  const setNow = (ms: number) => {
    fake.clock.now = ms;
  };
  return { fake, keys, gateway, outbox, svc, deps, run, mails, lines, setNow };
};

export type M2Ctx = Awaited<ReturnType<typeof m2Setup>>;

/** The constant code a call fails with, or 'ok'. */
export const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'ok';
  } catch (err) {
    return err instanceof Error ? err.message : 'non-error';
  }
};

/** Decodes a compact JWS payload (test only; the signature is checked by the service). */
export const claimsOf = (token: string): Record<string, unknown> => {
  const part = token.split('.')[1] ?? '';
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as Record<string, unknown>;
};

/**
 * OTP verified, age declared, consent recorded (the lobby steps), at the current clock. Since M3a the age and consent
 * steps run on the candidate gateway (tested in modules/candidate-gateway); here the fake database applies their
 * committed effect, the session id and a drive row's grant minted as private.consent_mints_session does.
 */
export const toConsented = async (ctx: M2Ctx, invitationId: string, sessionLive?: boolean) => {
  const minted = await ctx.svc.lobbyMint({
    invitationId,
    orgId: ORG,
    nonce: NONCE,
    ...(sessionLive === undefined ? {} : { sessionLive }),
  });
  ctx.fake.lobbyAsGateway(invitationId);
  return minted;
};

export const grant = (ctx: M2Ctx, lobbyToken: string, sessionLive?: boolean) =>
  ctx.svc.sessionGrant({
    lobbyToken,
    rulesAcknowledged: true,
    photo: { skippedReason: 'declined' },
    ...(sessionLive === undefined ? {} : { sessionLive }),
  });

/** The synthetic invite link of the drive invitations below (its sha256 is the stored hash). */
export const LINK = 'S'.repeat(43);

/** A scheduled drive invitation whose slot starts `startsInMin` after T0 (15-min window, lobby 30 min early). */
export const scheduledInvite = async (
  ctx: M2Ctx,
  startsInMin: number,
  slot: { startWindowMinutes?: number; lobbyOpensMinutes?: number } = {},
  inv: Parameters<M2Ctx['fake']['addDriveInvitation']>[1] = {},
) => {
  ctx.fake.addDrive();
  const s = ctx.fake.addSlot({ startsAt: at(T0 + startsInMin * MIN), ...slot });
  const i = ctx.fake.addDriveInvitation(s, { linkHash: await sha256Hex(LINK), ...inv });
  return { slot: s, inv: i };
};

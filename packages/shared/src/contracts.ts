// M0a wire contracts (spec §9.4). Every schema is strict: an unknown key fails.
import { z } from 'zod';

export const Version = z.string().regex(/^[0-9a-f]{7,40}$|^dev$/);

/** A candidate-token key id (ADR-030; M3a A-20): the month, and a letter for a second key in one month. Public. */
export const KID_RE = /^d1-\d{4}-(0[1-9]|1[0-2])(-[a-z])?$/;
const Kid = z.string().regex(KID_RE);

export const HealthResponse = z
  .object({
    status: z.literal('ok'),
    service: z.enum(['edge', 'jobs', 'api']),
    version: Version,
    time: z.iso.datetime(),
    // M3a R3 SEC2-3, read by scripts/ops/candidate-key-probe.mjs. Key ids only: no key material fits the pattern.
    /** The kids of the public keys this Worker verifies candidate tokens with (edge and api). */
    kids: z.array(Kid).min(1).max(2).optional(),
    /** The kid of the key that signs them (api only). */
    signingKid: Kid.optional(),
  })
  .strict();
export type HealthResponse = z.infer<typeof HealthResponse>;

/** apps/{candidate,recruiter}/dist/version.json */
export const AppVersionFile = z
  .object({
    app: z.enum(['candidate', 'recruiter']),
    version: Version,
  })
  .strict();
export type AppVersionFile = z.infer<typeof AppVersionFile>;

/** One JSON line per log call. `data` is always post-redaction. */
export const LogLine = z
  .object({
    ts: z.iso.datetime(),
    level: z.enum(['debug', 'info', 'warn', 'error']),
    service: z.string().min(1),
    version: Version,
    event: z.string().regex(/^[a-z0-9_.]+$/),
    requestId: z.uuid().optional(),
    orgId: z.uuid().optional(),
    data: z.unknown().optional(),
  })
  .strict();
export type LogLine = z.infer<typeof LogLine>;

// The two result sides, plugged into this Worker (specs/m4-capture-integrity.md §12.2; docs/progress/m4-prep/bridge.md §3.2). The only
// file that imports both. It builds each side's context from the invocation's env, so that a side reaches its own login, its own
// queue and its own files, and nothing of the other: quality/** (M5) and integrity/** (M4) each fill one register file and never
// touch this folder. Every missing binding fails closed with a constant error.
import { resolveVersion } from '@trace/shared';
import { SessionMirrorMessage, checkMirrorV2 } from '@trace/shared/contracts/candidate';
import { IntegrityQueueMessage } from '@trace/shared/contracts/m4';
import { ScoringQueueMessage } from '@trace/shared/contracts/m5';
import type { EvidenceReader } from '@trace/shared/jobs';
import {
  createLogger,
  noopErrorReporter,
  reportError,
  type ErrorReporter,
} from '@trace/shared/log';
import type {
  SendOptions,
  SessionIds,
  Side,
  SideDb,
  SideRegistration,
} from '@trace/shared/stage-registry';
import type { z } from 'zod';
import { registerIntegrity } from '../integrity/register.js';
import { runStage } from '../mirror/pipeline.js';
import { registerQuality, type QualityEnv } from '../quality/register.js';
import {
  answerFiles,
  r2EvidenceReader,
  r2PictureEraser,
  r2TranscriptStore,
  unavailableEvidence,
} from './evidence.js';
import { BINDING_UNAVAILABLE } from './handlers.js';
import { withStageConnection, type OpenStage, type StageDbName } from './stage-db.js';

type Send<M> = (message: M, options?: SendOptions) => Promise<void>;

export interface RegisteredSide<M> {
  readonly registration: SideRegistration<M>;
  /** To the side's own queue. */
  readonly send: Send<M>;
}
export interface Registry {
  readonly quality: RegisteredSide<ScoringQueueMessage>;
  readonly integrity: RegisteredSide<IntegrityQueueMessage>;
}

/** The longest delay a queue takes (12 hours). */
const MAX_DELAY_SECONDS = 43_200;

const sender =
  <M>(side: Side, queue: Queue | undefined): Send<M> =>
  async (message, { delaySeconds } = {}) => {
    if (queue === undefined) throw new Error(BINDING_UNAVAILABLE);
    if (delaySeconds === undefined)
      return void (await queue.send(message, { contentType: 'json' }));
    if (!Number.isInteger(delaySeconds) || delaySeconds < 0 || delaySeconds > MAX_DELAY_SECONDS) {
      throw new Error(`${side}_bad_delay`);
    }
    await queue.send(message, { contentType: 'json', delaySeconds });
  };

/** The side's transactions, with the outage rules of the mirror pipeline (A-24). */
const sideDb = <S extends StageDbName>(env: Env, open: OpenStage): SideDb<S> => ({
  run: (stage, orgId, fn) =>
    runStage({ run: (s: S, o: string | null, f) => open(env, s, o, f) }, stage, orgId, fn),
});

/** The session's last message, or null: not there, not a final message, broken, or of other ids. Never which. */
const storedMirror =
  (evidence: EvidenceReader) =>
  async (ids: SessionIds): Promise<SessionMirrorMessage | null> => {
    const object = await evidence.get(`sessions/${ids.orgId}/${ids.sessionId}/mirror.json`);
    if (object === null) return null;
    try {
      const message = SessionMirrorMessage.parse(JSON.parse(await object.text()));
      if (message.v === 2) checkMirrorV2(message);
      const isIts =
        message.orgId === ids.orgId &&
        message.sessionId === ids.sessionId &&
        message.rulesetVersionId === ids.rulesetVersionId;
      return isIts ? message : null;
    } catch {
      return null; // nothing of the file is logged
    }
  };

/** Never the env itself: with the bucket in it the scoring side could read the events (rule 1). */
const qualityEnv = (env: Env): QualityEnv => ({
  TRACE_ENV: env.TRACE_ENV,
  GRADER_KIND: env.GRADER_KIND,
  GRADER_RPM: env.GRADER_RPM,
  GRADER_TPM: env.GRADER_TPM,
  SCORING_ORG_DAILY_CALLS: env.SCORING_ORG_DAILY_CALLS,
  BEDROCK_AWS_ACCESS_KEY_ID: env.BEDROCK_AWS_ACCESS_KEY_ID,
  BEDROCK_AWS_SECRET_ACCESS_KEY: env.BEDROCK_AWS_SECRET_ACCESS_KEY,
});

/** A side that could not be plugged in. The class name is all that reaches the reporter. */
export class SideRegisterError extends Error {
  override readonly name = 'SideRegisterError';
}

export const registryFor = (
  env: Env,
  open: OpenStage = withStageConnection,
  reporter: ErrorReporter = noopErrorReporter,
): Registry => {
  const evidence =
    env.EVIDENCE === undefined ? unavailableEvidence : r2EvidenceReader(env.EVIDENCE);
  const release = resolveVersion(env.VERSION);
  const log = createLogger({ service: 'jobs', version: release });
  const report = (error: Error): void => reportError(reporter, error, { release });
  const now = () => Date.now();
  /** A side whose register throws fails alone: its stage, its messages and its sweep are retried, everything else goes on. */
  const plugged = <M>(
    side: Side,
    message: z.ZodType<M>,
    register: () => SideRegistration<M>,
  ): SideRegistration<M> => {
    try {
      return register();
    } catch (err) {
      log.error('side.register_failed', { side }, { err });
      report(new SideRegisterError(`${side}_register_failed`));
      const fails = () => Promise.reject(new SideRegisterError(`${side}_register_failed`));
      const sweep = [{ replay: 'mirror', list: fails }] as const;
      // Only the integrity side has work after a progress message (A4-29). Left out, that work would be lost without a word.
      const hook = side === 'integrity' ? { afterProgress: fails } : {};
      return { side, message, sweep, concurrency: 1, afterMirror: fails, handle: fails, ...hook };
    }
  };
  const toQuality = sender<ScoringQueueMessage>('quality', env.SCORING_QUEUE);
  const toIntegrity = sender<IntegrityQueueMessage>('integrity', env.INTEGRITY_QUEUE);
  return {
    quality: {
      send: toQuality,
      registration: plugged('quality', ScoringQueueMessage, () =>
        registerQuality(qualityEnv(env), {
          ...{ log, report, now, send: toQuality },
          evidence: answerFiles(evidence),
          db: sideDb(env, open),
          transcripts: r2TranscriptStore(env.EVIDENCE),
          notifyIntegrity: ({ orgId, sessionId, rulesetVersionId }, cause) =>
            toIntegrity({
              ...{ v: 1, jobKind: 'integrity_band' },
              ...{ orgId, sessionId, rulesetVersionId, cause },
            }),
        }),
      ),
    },
    integrity: {
      send: toIntegrity,
      registration: plugged('integrity', IntegrityQueueMessage, () =>
        registerIntegrity({
          ...{ evidence, log, report, now, send: toIntegrity },
          db: sideDb(env, open),
          pictures: r2PictureEraser(env.EVIDENCE),
          fingerprintKey: env.FINGERPRINT_KEY || null,
          storedMirror: storedMirror(evidence),
        }),
      ),
    },
  };
};

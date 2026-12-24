// SessionDO (specs/d1-demo-slice.md §4.2 Durable Objects, §4.4, D1-4): SQLite-backed, `idFromName(invitation_id)` with
// the id from verified claims only. Reached only over the DO RPC stub from this Worker (no fetch route). A thin
// wrapper: the logic is SessionCore over the object's synchronous KV, its single alarm, the read-only package bucket
// (get only), the evidence bucket and the mirror queue (tested on fakes: the test pool has no SESSION binding).
// The object never reads Postgres and holds no secret.
import { DurableObject } from 'cloudflare:workers';
import type { MirrorQueueMessage, SessionPeekRes } from '@trace/shared/contracts/candidate';
import type { WithdrawBeforeStart } from './lobby-record.js';
import { edgeLogger } from './route-support.js';
import {
  SessionCore,
  type AttachResult,
  type BufferKeyResult,
  type EventBatch,
  type EventsResult,
  type MirrorQueueTransport,
  type ItemResult,
  type MediaResult,
  type SessionApi,
  type SessionAuth,
  type SessionWithdrawal,
  type StartInput,
  type StartResult,
  type StartWindowCheck,
  type SubmitResult,
  type VoiceChunk,
  type VoiceChunkResult,
  type WithdrawAfterEndResult,
  type WithdrawResult,
} from './session-core.js';

const evidenceOf = (env: Env): R2Bucket => {
  if (env.EVIDENCE === undefined) throw new Error('evidence_unbound');
  return env.EVIDENCE;
};

export class SessionDO extends DurableObject<Env> implements SessionApi {
  readonly #core: SessionCore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const storage = ctx.storage;
    // Final and progress mirrors share the one queue (M3a §5 MirrorQueueMessage, A-14).
    const queueTransport: MirrorQueueTransport = {
      send: async (message: MirrorQueueMessage) => {
        // MIRROR_TRANSPORT 'service' (DC-D2 fallback) has no binding on the edge yet: the send fails, the mirror
        // stays pending and the jobs sweep recovers the session from mirror.json (or suspend.json).
        const queue = env.MIRROR_QUEUE;
        if (env.MIRROR_TRANSPORT !== 'queue' || queue === undefined) {
          throw new Error('mirror_transport_unavailable');
        }
        await queue.send(message, { contentType: 'json' });
      },
    };
    this.#core = new SessionCore({
      kv: storage.kv,
      transaction: (fn) => storage.transactionSync(fn),
      alarm: {
        set: (atMs) => storage.setAlarm(atMs),
        clear: () => storage.deleteAlarm(),
      },
      packages: {
        get: async (key) => {
          const found = await env.PACKAGES?.get(key);
          if (found === undefined) throw new Error('packages_unbound');
          if (found === null) return null;
          return {
            size: found.size,
            bytes: async () => new Uint8Array(await found.arrayBuffer()),
          };
        },
      },
      evidence: {
        put: async (key, body, contentType) => {
          await evidenceOf(env).put(key, body, { httpMetadata: { contentType } });
        },
      },
      voice: {
        put: async (key, body, contentType) => {
          await evidenceOf(env).put(key, body, { httpMetadata: { contentType } });
        },
        get: async (key) => {
          const found = await evidenceOf(env).get(key);
          return found === null ? null : new Uint8Array(await found.arrayBuffer());
        },
        delete: (keys) => evidenceOf(env).delete(keys),
      },
      mirror: queueTransport,
      progress: queueTransport,
      log: edgeLogger(env.VERSION),
    });
  }

  override fetch(): Promise<Response> {
    return Promise.resolve(new Response(null, { status: 404 }));
  }

  override async alarm(): Promise<void> {
    await this.#core.alarm();
  }

  /** M2 R5-66 c: read only; whether this invitation's object holds a session. */
  peek(): Promise<SessionPeekRes> {
    return this.#core.peek();
  }

  /** Build-notes "B4 first reviews" b: read only; whether a first start would pass the window check now. */
  canStart(input: StartWindowCheck): Promise<boolean> {
    return this.#core.canStart(input);
  }

  start(input: StartInput): Promise<StartResult> {
    return this.#core.start(input);
  }

  attach(auth: SessionAuth): Promise<AttachResult> {
    return this.#core.attach(auth);
  }

  item(
    auth: SessionAuth,
    position: number,
    afterSeq?: number,
    retake?: boolean,
  ): Promise<ItemResult> {
    return this.#core.item(auth, position, afterSeq, retake);
  }

  media(auth: SessionAuth, hash: string): Promise<MediaResult> {
    return this.#core.media(auth, hash);
  }

  events(auth: SessionAuth, batch: EventBatch): Promise<EventsResult> {
    return this.#core.events(auth, batch);
  }

  /** M3a A-12: the set-once buffer key. */
  bufferKey(auth: SessionAuth, key: string): Promise<BufferKeyResult> {
    return this.#core.bufferKey(auth, key);
  }

  /** M3b B-19: one chunk of a voice answer; its bytes go to R2, never into this object's storage. */
  voiceChunk(auth: SessionAuth, chunk: VoiceChunk): Promise<VoiceChunkResult> {
    return this.#core.voiceChunk(auth, chunk);
  }

  /** M3b B-27, §3.6: the candidate's withdrawal, by where the test stands. */
  withdraw(auth: SessionAuth): Promise<WithdrawResult> {
    return this.#core.withdraw(auth);
  }

  withdrawBeforeStart(): Promise<WithdrawBeforeStart> {
    return this.#core.withdrawBeforeStart();
  }

  withdrawAfterEnd(): Promise<WithdrawAfterEndResult> {
    return this.#core.withdrawAfterEnd();
  }

  /** M3b W2-6: read only; what the status page asks. */
  withdrawal(): Promise<SessionWithdrawal> {
    return this.#core.withdrawal();
  }

  submit(
    auth: SessionAuth,
    request: { streamId: string; finalSeq: number },
  ): Promise<SubmitResult> {
    return this.#core.submit(auth, request);
  }
}

// PUT /v1/session/voice/:position/:attempt/:chunk (specs/m3b-candidate-experience.md B-19, §7.1, §7.3; rule 8): one chunk of a
// voice answer the candidate records. Session token, at most 256 KiB, one of the accepted audio types (415 otherwise) and the
// body's SHA-256 in `x-chunk-sha256`, which the session object checks against its own. The object decides everything else from
// the attempt it acknowledged; R2 is written only after that, under a key made from verified ids. The bytes are never logged.
import { VoiceChunkRes } from '@trace/shared/contracts/m3b';
import { voiceMime } from '@trace/shared/voice-policy';
import type { Hono } from 'hono';
import { capBody, fail, handle, sendJson, VOICE_CHUNK_LIMIT, type EdgeEnv } from './http.js';
import { otpCall, type RouteDeps } from './route-support.js';
import { refuseSession, sessionAuth } from './routes-session.js';

const POSITION = /^[1-9][0-9]{0,2}$/;
const CHUNK = /^(?:0|[1-9][0-9]{0,2})$/;

export const mountVoiceRoute = (app: Hono<EdgeEnv>, deps: RouteDeps): void => {
  app.put(
    '/v1/session/voice/:position/:attempt/:chunk',
    capBody(VOICE_CHUNK_LIMIT),
    handle(async (c) => {
      const { session, auth } = await sessionAuth(c, deps);
      const { position = '', attempt = '', chunk = '' } = c.req.param();
      if (!POSITION.test(position) || !/^[12]$/.test(attempt) || !CHUNK.test(chunk)) {
        return fail('bad_request');
      }
      const mime = voiceMime(c.req.header('content-type') ?? '');
      if (mime === null) return fail('bad_media');
      const sha256 = c.req.header('x-chunk-sha256') ?? '';
      if (!/^[0-9a-f]{64}$/.test(sha256)) return fail('bad_request');
      const body = new Uint8Array(await c.req.arrayBuffer());
      if (body.length > VOICE_CHUNK_LIMIT) return fail('too_large');
      const out = await otpCall(() =>
        session.voiceChunk(auth, {
          position: Number(position),
          attempt: Number(attempt),
          chunk: Number(chunk),
          mime,
          sha256,
          body,
        }),
      );
      if (!out.ok) return refuseSession(out);
      return sendJson(c, VoiceChunkRes, { chunk: out.chunk, received: true });
    }),
  );
};

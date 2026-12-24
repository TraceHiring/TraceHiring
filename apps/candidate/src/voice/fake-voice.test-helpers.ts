// A session's recordings without any (`fakeOpenVoice`), for the tests of the app (session-fakes.test-helpers.ts). Stream D7 owns this file and adds the
// members its screens need (voice/types.ts).
import type { VoiceMime } from '@trace/shared/voice-policy';
import { createMemorySink } from './memory-sink';
import type { OpenVoice, VoiceTakes, VoiceTakeState, VoiceUpload } from './types';

interface Device {
  log: string[];
  upload: { now: VoiceUpload; listeners: Set<(upload: VoiceUpload) => void> };
}
export const fakeOpenVoice =
  (device: Device): OpenVoice =>
  async ({ sessionId, sessionToken }) => {
    device.log.push(`voice:open:${sessionToken}`);
    return {
      sessionId,
      upload: () => device.upload.now,
      onUpload(listener) {
        device.upload.listeners.add(listener);
        return () => device.upload.listeners.delete(listener);
      },
      takes: {
        sink: () => createMemorySink(),
        known: () => undefined,
        refused: () => undefined,
        startRefused: () => undefined,
        retaken: () => undefined,
        heardAt: () => null,
        take: () => ({ state: 'none', sent: 0, total: 0 }),
        kept: () => true,
        onTake: () => () => undefined,
      },
      async wipe() {
        device.log.push('voice:wipe');
      },
      close() {
        device.log.push('voice:close');
      },
    };
  };

/** The end of a real recording waits for its last piece to be read. */
export const HANDS_OVER_MS = 20;
const NO_TAKE: VoiceTakeState = { state: 'none', sent: 0, total: 0 };

/**
 * The recordings as the test screen drives them, without a store or a line: the events of a recording are queued at once, with
 * made-up hashes, and a test says how far each one got.
 */
export const fakeTakes = () => {
  const told: string[] = [];
  const states = new Map<string, VoiceTakeState>();
  const listeners = new Set<() => void>();
  /** When the newest piece that the edge took was sent. */
  const heard = { at: null as number | null };
  let isKept = true;
  const nameOf = (position: number, attempt: number) => `${position}/${attempt}`;
  const set = (name: string, state: VoiceTakeState['state'], sent = 0, total = 0) => {
    states.set(name, { state, sent, total });
    for (const listener of [...listeners]) listener();
  };
  const takes: VoiceTakes = {
    sink({ position, attempt, nonce, emit }) {
      const name = nameOf(position, attempt);
      const whose = { item: position, attempt };
      let pieces = 0;
      let mime: VoiceMime = 'audio/webm;codecs=opus';
      return {
        begin(take) {
          mime = take.mime;
          told.push(`begin ${name}`);
          set(name, 'sending');
          emit({ kind: 'voice.start', ...whose, n: nonce, mime });
        },
        chunk: () => void (pieces += 1),
        async finish(result) {
          told.push(`finish ${name} ${result.endedBy}`);
          await new Promise((resolve) => setTimeout(resolve, HANDS_OVER_MS));
          if (pieces === 0) {
            set(name, 'lost');
            return emit({ kind: 'voice.fail', ...whose, reason: 'recorder_error' });
          }
          set(name, 'sending', 0, pieces);
          const chunkSha256 = Array.from({ length: pieces }, () => 'c'.repeat(64));
          const manifest = { bytes: pieces, chunkSha256, onsetMethod: 'energy-v1' } as const;
          emit({ kind: 'answer.voice', ...whose, n: nonce, mime, ...result, ...manifest });
        },
        fail(reason) {
          emit({ kind: 'voice.fail', ...whose, reason });
        },
        onProgress: () => () => undefined,
        dispose: () => undefined,
      };
    },
    known: (attempts) => void told.push(`known ${attempts.map((a) => a.state).join()}`),
    refused(position, attempt) {
      told.push(`refused ${nameOf(position, attempt)}`);
      set(nameOf(position, attempt), 'lost');
    },
    startRefused: (position, attempt) => void told.push(`not begun ${nameOf(position, attempt)}`),
    retaken: (position) => void told.push(`retaken ${position}`),
    heardAt: () => heard.at,
    take: (position, attempt) => states.get(nameOf(position, attempt)) ?? NO_TAKE,
    kept: () => isKept,
    onTake(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  /** Whether the device has a place for every piece. */
  const keep = (now: boolean) => {
    isKept = now;
    for (const listener of [...listeners]) listener();
  };
  return { takes, told, set, heard, keep };
};

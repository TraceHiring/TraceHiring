// A session's recordings without any, for the tests of the app (session-fakes.test-helpers.ts). Stream D7 owns this file and adds the
// members its screens need (voice/types.ts).
import { createMemorySink } from './memory-sink';
import type { OpenVoice, VoiceUpload } from './types';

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
        retaken: () => undefined,
        take: () => ({ state: 'none', sent: 0, total: 0 }),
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

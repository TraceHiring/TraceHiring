// The sound of the fake microphone (specs/m3b-candidate-experience.md DC-M3b-2): two seconds of a quiet room, then loud and
// quiet parts at the pace of speech, over and over. Synthetic, nobody's voice. Chromium's own beep would make recordings much
// smaller than real ones, and the upload measurement (AT-M3b-01) would mean nothing.
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const RATE = 48_000;
const QUIET_SECONDS = 2;
const SECONDS = 30;

const wav = (): Buffer => {
  const samples = RATE * SECONDS;
  const b = Buffer.alloc(44 + samples * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + samples * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(samples * 2, 40);
  let seed = 7; // the same file on every machine
  for (let i = 0; i < samples; i += 1) {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
    const t = i / RATE;
    const noise = (seed / 0x7fffffff - 0.5) * 0.004;
    const syllable = 0.6 + 0.4 * Math.sin(t * 25);
    const voice =
      0.3 * syllable * Math.sin(2 * Math.PI * 180 * t) + 0.1 * Math.sin(2 * Math.PI * 900 * t);
    b.writeInt16LE(Math.round((noise + (t < QUIET_SECONDS ? 0 : voice)) * 32_000), 44 + i * 2);
  }
  return b;
};

/** The file, made once per machine: every worker process of a run loads the config and asks for it. */
export const fakeSpeechFile = (): string => {
  const file = path.join(tmpdir(), `trace-e2e-speech-v1-${SECONDS}s.wav`);
  if (!existsSync(file)) {
    const own = `${file}.${process.pid}`;
    writeFileSync(own, wav());
    renameSync(own, file);
  }
  return file;
};

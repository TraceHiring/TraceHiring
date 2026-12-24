// A microphone and a MediaRecorder for the tests, that go wrong as real ones do: a prompt that is answered late or refused, a
// recorder that never starts or never stops, a track that ends. Pieces come when the test says so. Synthetic bytes only.
import { vi } from 'vitest';

export class FakeTrack extends EventTarget {
  readonly kind = 'audio';
  readyState: 'live' | 'ended' = 'live';
  readonly recorders = new Set<FakeRecorder>();
  /** By the page: the browser fires no event on the track, but a recorder without a live track stops. */
  stop = vi.fn(() => this.#over());
  /** The microphone was unplugged. */
  unplug() {
    this.#over();
    this.dispatchEvent(new Event('ended'));
  }
  #over() {
    if (this.readyState === 'ended') return;
    this.readyState = 'ended';
    for (const recorder of [...this.recorders]) recorder.trackEnded();
  }
}

type Handler<E> = ((event: E) => void) | null;

export class FakeRecorder {
  static supported: readonly string[] = [];
  static made: FakeRecorder[] = [];
  /** How the next ones behave. */
  static starts = true;
  static stops = true;
  static breaks = false;
  /** What the browser calls the type once it records; by default what was asked for. */
  static named: string | null = null;
  static isTypeSupported = (type: string) => FakeRecorder.supported.includes(type);

  state: 'inactive' | 'recording' = 'inactive';
  mimeType: string;
  timeslice: number | undefined;
  onstart: Handler<Event> = null;
  onstop: Handler<Event> = null;
  onerror: Handler<Event> = null;
  ondataavailable: Handler<{ data: Blob }> = null;
  /** What the encoder still holds: given out with the stop. */
  rest: string | null = null;

  constructor(
    readonly stream: { getAudioTracks(): FakeTrack[] },
    readonly options: { mimeType: string; audioBitsPerSecond: number },
  ) {
    if (FakeRecorder.breaks) throw new DOMException('', 'NotSupportedError');
    this.mimeType = options.mimeType;
    for (const track of stream.getAudioTracks()) track.recorders.add(this);
    FakeRecorder.made.push(this);
  }
  start(timeslice?: number) {
    this.timeslice = timeslice;
    this.state = 'recording';
    if (!FakeRecorder.starts) return;
    queueMicrotask(() => {
      if (FakeRecorder.named !== null) this.mimeType = FakeRecorder.named;
      this.onstart?.(new Event('start'));
    });
  }
  /** One piece, as the timeslice gives it. */
  piece(text: string) {
    this.ondataavailable?.({ data: new Blob([text]) });
  }
  stop() {
    if (this.state === 'inactive') throw new DOMException('', 'InvalidStateError');
    this.#end();
  }
  trackEnded() {
    if (this.state === 'recording') this.#end();
  }
  #end() {
    this.state = 'inactive';
    if (!FakeRecorder.stops) return;
    queueMicrotask(() => {
      this.ondataavailable?.({ data: new Blob([this.rest ?? '']) });
      this.onstop?.(new Event('stop'));
    });
  }
}

export interface FakeMicrophone {
  tracks: FakeTrack[];
  getUserMedia: ReturnType<typeof vi.fn<(c: MediaStreamConstraints) => Promise<MediaStream>>>;
  recorders: FakeRecorder[];
  /** The last recorder. */
  recorder(): FakeRecorder;
  /** Answers the prompts that `hold` kept open. */
  allow(): void;
}

/** Put in place of the browser's own; `vi.unstubAllGlobals` takes it away again. */
export const fakeMicrophone = ({
  deny,
  hold = false,
  supported = ['audio/webm;codecs=opus'],
}: { deny?: string; hold?: boolean; supported?: readonly string[] } = {}): FakeMicrophone => {
  const tracks: FakeTrack[] = [];
  const held: (() => void)[] = [];
  Object.assign(FakeRecorder, { supported, starts: true, stops: true, breaks: false, named: null });
  FakeRecorder.made = [];
  const getUserMedia = vi.fn<(c: MediaStreamConstraints) => Promise<MediaStream>>(async () => {
    if (hold) await new Promise<void>((resolve) => held.push(resolve));
    if (deny !== undefined) throw new DOMException('', deny);
    const track = new FakeTrack();
    tracks.push(track);
    return {
      getTracks: () => [track],
      getAudioTracks: () => [track],
      getVideoTracks: () => [],
      removeTrack: () => undefined,
    } as unknown as MediaStream;
  });
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  return {
    tracks,
    getUserMedia,
    recorders: FakeRecorder.made,
    recorder: () => {
      const last = FakeRecorder.made.at(-1);
      if (last === undefined) throw new Error('no recorder was made');
      return last;
    },
    allow: () => {
      for (const answer of held.splice(0)) answer();
    },
  };
};

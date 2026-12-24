// @vitest-environment happy-dom
// The media gate (specs/m3b-candidate-experience.md B-22, AT-M3b-03; rule 8, Q36).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dropConsent,
  proofFromConsent,
  proofFromLobby,
  proofFromSession,
  switchCameraOff,
  type ConsentProof,
} from './consent';
import {
  devicesPresent,
  openCamera,
  openMicrophone,
  permissionState,
  stopStream,
} from './permissions';

const track = (kind: string) => ({ kind, stop: vi.fn() });
type Track = ReturnType<typeof track>;
const streamOf = (...tracks: Track[]) => {
  const list = [...tracks];
  return {
    getTracks: () => [...list],
    getAudioTracks: () => list.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => list.filter((t) => t.kind === 'video'),
    removeTrack: (t: Track) => void list.splice(list.indexOf(t), 1),
  } as unknown as MediaStream;
};
const getUserMedia = vi.fn<(c: MediaStreamConstraints) => Promise<MediaStream>>();
const enumerateDevices = vi.fn(async () => [{ kind: 'audioinput', label: 'x', deviceId: 'y' }]);
const query = vi.fn(async () => ({ state: 'granted' }));
const calls = () =>
  getUserMedia.mock.calls.length + enumerateDevices.mock.calls.length + query.mock.calls.length;

beforeEach(() => {
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia, enumerateDevices },
    permissions: { query },
  });
  getUserMedia.mockImplementation(async (c) =>
    streamOf(track(c.video === false ? 'audio' : 'video')),
  );
});
afterEach(() => {
  dropConsent();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const proof = () => proofFromConsent({ ok: true })!;

describe('a camera that an accommodation switched off (E12, W2-8)', () => {
  it('opens for no proof, an open one goes off, and the microphone is not touched', async () => {
    const mine = proof();
    const live = await openCamera(mine);
    const tracks = live.ok ? live.stream.getTracks() : [];
    switchCameraOff();
    expect(tracks[0]?.stop).toHaveBeenCalled();
    getUserMedia.mockClear();
    expect(await openCamera(mine)).toEqual({ ok: false, reason: 'denied' });
    expect(await openCamera(proof())).toEqual({ ok: false, reason: 'denied' });
    expect(getUserMedia).not.toHaveBeenCalled();
    expect((await openMicrophone(mine)).ok).toBe(true);
  });

  it('a prompt that was still open ends in nothing', async () => {
    let answer: (s: MediaStream) => void = () => undefined;
    getUserMedia.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const asked = openCamera(proof());
    switchCameraOff();
    const late = track('video');
    answer(streamOf(late));
    expect(await asked).toEqual({ ok: false, reason: 'denied' });
    expect(late.stop).toHaveBeenCalled();
  });

  it('is the candidate’s own: the next one starts without it', async () => {
    switchCameraOff();
    dropConsent();
    expect((await openCamera(proof())).ok).toBe(true);
  });
});

describe('a proof', () => {
  it('comes from a successful consent, a lobby step after it, or a running session', () => {
    expect(proofFromConsent({ ok: false })).toBeNull();
    expect((['age', 'consent'] as const).map(proofFromLobby)).toEqual([null, null]);
    for (const next of ['deviceCheck', 'photo', 'start'] as const) {
      expect(proofFromLobby(next)).not.toBeNull();
    }
    const states = ['submitted', 'auto_submitted', 'suspended_awaiting_reschedule', 'withdrawn'];
    for (const state of states as 'submitted'[]) expect(proofFromSession({ state })).toBeNull();
    expect(proofFromSession({ state: 'in_progress' })).not.toBeNull();
  });

  it('cannot be made by a cast or a copy: no device function touches the browser', async () => {
    for (const fake of [{}, { ...proof() }, null, undefined] as unknown as ConsentProof[]) {
      if (fake === null || fake === undefined) continue;
      expect(await openCamera(fake)).toEqual({ ok: false, reason: 'denied' });
      expect(await openMicrophone(fake)).toEqual({ ok: false, reason: 'denied' });
      expect(await permissionState(fake, 'camera')).toBe('unknown');
      expect(await devicesPresent(fake)).toBeNull();
    }
    expect(calls()).toBe(0);
  });

  it('is required by the types', () => {
    // @ts-expect-error a call without a proof does not compile
    const noProof = () => openCamera();
    // @ts-expect-error nor does one with a plain object
    const plain = () => openMicrophone({});
    expect([noProof, plain]).toHaveLength(2);
  });
});

describe('with a proof', () => {
  it('opens the camera without sound and the microphone without a picture', async () => {
    expect((await openCamera(proof())).ok).toBe(true);
    expect((await openMicrophone(proof())).ok).toBe(true);
    const [camera, mic] = getUserMedia.mock.calls.map(([c]) => c);
    expect(camera).toMatchObject({ audio: false, video: { facingMode: 'user' } });
    expect(mic).toEqual({ audio: { channelCount: 1 }, video: false });
  });

  it('stops and removes a track nobody asked for', async () => {
    const [audio, video] = [track('audio'), track('video')];
    getUserMedia.mockResolvedValueOnce(streamOf(audio, video));
    const res = await openCamera(proof());
    expect(audio.stop).toHaveBeenCalledOnce();
    expect(video.stop).not.toHaveBeenCalled();
    expect(res.ok && res.stream.getTracks()).toEqual([video]);
  });

  it('tells a refusal from a missing device', async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException('', 'NotAllowedError'));
    expect(await openCamera(proof())).toEqual({ ok: false, reason: 'denied' });
    getUserMedia.mockRejectedValueOnce(new DOMException('', 'NotFoundError'));
    expect(await openMicrophone(proof())).toEqual({ ok: false, reason: 'missing' });
    vi.stubGlobal('navigator', {});
    expect(await openCamera(proof())).toEqual({ ok: false, reason: 'missing' });
  });

  it('says which devices exist without an id or a label, and never prompts', async () => {
    expect(await devicesPresent(proof())).toEqual({ camera: false, microphone: true });
    expect(await permissionState(proof(), 'microphone')).toBe('granted');
    query.mockRejectedValueOnce(new TypeError());
    expect(await permissionState(proof(), 'camera')).toBe('unknown');
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

describe('dropConsent (withdrawal)', () => {
  it('stops every open track and kills every proof made before it, used or not', async () => {
    const [used, unused] = [proof(), proof()];
    const video = track('video');
    getUserMedia.mockResolvedValueOnce(streamOf(video));
    await openCamera(used);
    dropConsent();
    expect(video.stop).toHaveBeenCalledOnce();
    getUserMedia.mockClear();
    expect((await openCamera(used)).ok || (await openMicrophone(unused)).ok).toBe(false);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect((await openCamera(proof())).ok).toBe(true);
  });

  it('a prompt that was open gives nothing: the stream it returns is stopped', async () => {
    const audio = track('audio');
    let answer: (s: MediaStream) => void = () => {};
    getUserMedia.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const pending = openMicrophone(proof());
    dropConsent();
    answer(streamOf(audio));
    expect(await pending).toEqual({ ok: false, reason: 'denied' });
    expect(audio.stop).toHaveBeenCalledOnce();
  });

  it('a stream the screen already stopped is not stopped twice', async () => {
    const video = track('video');
    getUserMedia.mockResolvedValueOnce(streamOf(video));
    const res = await openCamera(proof());
    if (res.ok) stopStream(res.stream);
    dropConsent();
    expect(video.stop).toHaveBeenCalledOnce();
  });
});

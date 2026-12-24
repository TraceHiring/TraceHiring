// AT-M3b-14 (the app's half): an accommodation acts from its answer on, and again after a reload from the login's answer. What
// the flags switch off, and that nothing opens where nobody knows them (W2-8). The walks through the real App are in
// candidate-guards.test.ts.
import { describe, expect, it } from 'vitest';
import { lobbyContext, NO_FLAGS } from '../fixtures.test-helpers';
import { cameraAllowed, deviceUses } from './accommodations';

const CAMERA_OFF = { applied: true, cameraOff: true, micMonitoringOff: false };
const VOICE_OFF = { applied: true, cameraOff: false, micMonitoringOff: true };

describe('the camera', () => {
  it('may be asked for unless it was switched off, by a stored declaration or an unanswered one', () => {
    expect(cameraAllowed(lobbyContext({ flags: null }))).toBe(true); // nothing declared yet
    expect(cameraAllowed(lobbyContext({ flags: NO_FLAGS }))).toBe(true);
    expect(cameraAllowed(lobbyContext({ flags: VOICE_OFF }))).toBe(true);
    for (const accommodationsDeclared of [true, false])
      expect(cameraAllowed(lobbyContext({ accommodationsDeclared, flags: CAMERA_OFF }))).toBe(
        false,
      );
  });

  it('may not where the flags are not known: a session holds them, or there was no lobby answer (W2-8, W2-3)', () => {
    expect(cameraAllowed(lobbyContext({ accommodationsDeclared: true, flags: null }))).toBe(false);
    expect(cameraAllowed(null)).toBe(false);
  });
});

describe('what the device check looks at (B-6)', () => {
  const uses = (voice: boolean, microphone: boolean, flags = NO_FLAGS) =>
    deviceUses(lobbyContext({ uses: { voice, microphone }, flags }));

  it('only what the test uses', () => {
    expect(uses(true, true)).toEqual({ camera: true, microphone: true, voice: true });
    expect(uses(false, true)).toEqual({ camera: true, microphone: true, voice: false });
    expect(uses(false, false)).toEqual({ camera: true, microphone: false, voice: false });
  });

  it('"no voice" ends the listening, not the spoken answers (B-8); "no camera" ends the camera', () => {
    expect(uses(false, true, VOICE_OFF).microphone).toBe(false);
    expect(uses(true, true, VOICE_OFF)).toEqual({ camera: true, microphone: true, voice: true });
    expect(uses(true, true, CAMERA_OFF).camera).toBe(false);
  });

  it('nothing without a login', () => {
    expect(deviceUses(null)).toEqual({ camera: false, microphone: false, voice: false });
  });
});

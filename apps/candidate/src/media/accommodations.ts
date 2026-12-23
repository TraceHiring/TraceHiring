// What the candidate's own accommodation switches off on this device (specs/m3b-candidate-experience.md B-7, B-10, W2-8): the
// one place that turns the flags of the lobby answer into "may the camera be asked for". It acts from the answer to the
// declaration on, before the next screen, and after a reload from the next login's answer.
import type { AccommodationsReq, LobbyContext } from '@trace/shared/contracts/candidate';

/**
 * Whether a screen may open the camera. Declared without flags means that a session holds them and nobody here knows them,
 * and no lobby answer at all means the same: then no camera (W2-8). A flag of a declaration that is still unanswered counts.
 */
export const cameraAllowed = (lobby: LobbyContext | null): boolean =>
  lobby !== null && (lobby.flags === null ? !lobby.accommodationsDeclared : !lobby.flags.cameraOff);

/** What the device check has to look at: what this test uses and this candidate did not switch off (B-6). */
export interface DeviceUses {
  camera: boolean;
  microphone: boolean;
  /** Spoken answers, which `no_voice` does not switch off (B-8). */
  voice: boolean;
}
export const deviceUses = (lobby: LobbyContext | null): DeviceUses => {
  const voice = lobby?.uses.voice === true;
  const listening = lobby?.uses.microphone === true && lobby.flags?.micMonitoringOff !== true;
  return { camera: cameraAllowed(lobby), microphone: voice || listening, voice };
};

/**
 * Whether sending this declaration starts the test at once: no photo step follows, and there is no answer to wait for (§3.3).
 * `automaticPct` is what the employer grants without being asked (B-11).
 */
export const startsTheTest = (
  { kinds, extraTime }: AccommodationsReq,
  automaticPct: number,
): boolean =>
  kinds.includes('no_camera') &&
  (extraTime === null || extraTime.choice === 'start_now' || extraTime.pct <= automaticPct);

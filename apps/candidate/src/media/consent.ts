// The proof that the server holds this candidate's consent (specs/m3b-candidate-experience.md B-22; Q36). It names no device and
// is part of the first load; media/permissions.ts, which does, is only in the chunks of the screens that need it.
import type { LobbyNext, SessionState } from '@trace/shared/contracts/candidate';

declare const consentProof: unique symbol;
/** Every camera and microphone call needs one. Only this module can make it, and a cast or a copy does not work. */
export interface ConsentProof {
  readonly [consentProof]: true;
}

/** Each proof with the generation it was made in; `dropConsent` starts a new one. */
const proofs = new WeakMap<ConsentProof, number>();
const onDropped = new Set<() => void>();
let generation = 0;

const prove = (): ConsentProof => {
  const proof = Object.freeze({}) as ConsentProof;
  proofs.set(proof, generation);
  return proof;
};

/** 1: the consent request was answered with success. */
export const proofFromConsent = (answer: { ok: boolean }): ConsentProof | null =>
  answer.ok ? prove() : null;

/** 2: a returning candidate, whose lobby answer sends them to a step after the consent. */
export const proofFromLobby = (next: LobbyNext): ConsentProof | null =>
  next === 'deviceCheck' || next === 'photo' || next === 'start' ? prove() : null;

/** 3: a start or attach answered a running session. Never a finished, suspended or withdrawn one. */
export const proofFromSession = (answer: {
  state: SessionState | 'withdrawn';
}): ConsentProof | null => (answer.state === 'in_progress' ? prove() : null);

/** False for anything this module did not make, and for every proof older than the last `dropConsent`. */
export const isProof = (proof: ConsentProof): boolean => proofs.get(proof) === generation;

/** The candidate's own accommodation (B-7, E12): from then on no camera opens on this page, whatever proof asks for it. */
let cameraOff = false;
const onCameraOff = new Set<() => void>();
export const switchCameraOff = (): void => {
  cameraOff = true;
  for (const listener of onCameraOff) listener();
};
export const isCameraOff = (): boolean => cameraOff;
export const onCameraSwitchedOff = (listener: () => void): void => void onCameraOff.add(listener);

/**
 * The candidate withdrew, the session ended or went on hold (B-20), or the next candidate begins: every proof so far is
 * worthless, and what is open is closed (`onConsentDropped`). The accommodation was that candidate's own.
 */
export const dropConsent = (): void => {
  generation += 1;
  cameraOff = false;
  for (const listener of onDropped) listener();
};
export const onConsentDropped = (listener: () => void): void => void onDropped.add(listener);

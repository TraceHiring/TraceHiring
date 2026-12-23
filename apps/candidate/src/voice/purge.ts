// Deletes stale recordings on app load (specs/m3b-candidate-experience.md B-21): stream D7 fills it with its store. It is loaded
// on every visit, so it stays small and pulls in no recorder and no uploader.
export const deleteStaleVoice = async (): Promise<void> => undefined;

/** The recordings of one session, whether or not they are open here: its candidate withdrew (§3.6). */
export const deleteVoiceOf: (sessionId: string) => Promise<void> = async () => undefined;

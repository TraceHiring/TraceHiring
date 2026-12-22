// The extra-time job of the every-minute cron (specs/m3b-candidate-experience.md §3.5): it closes requests nobody decided
// (private.extra_time_sla) and reminds the people who may decide (private.extra_time_reminders). Stream D3 replaces this
// stub; the signature is what index.ts wires.

/** One tick. The stub decides nothing and sends nothing: a request it leaves alone stays pending until D3's code runs. */
export const extraTimeSlaFor = (env: Env): Promise<void> => {
  void env;
  return Promise.resolve();
};

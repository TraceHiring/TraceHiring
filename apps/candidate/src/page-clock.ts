// The clock that the page reads the edge's time by (specs/m3a-session-authority.md A-4; SPEC-B-2, SPEC-B-3): `Date.now()` can be set
// while a test runs, by its owner or by the network, and no time has passed then. This one starts where the device's clock stood
// when the page was loaded and goes on by `performance.now()`, which nobody can set. Only differences matter: the edge's answers say
// how far it is from the edge's clock. In some browsers it stands still while the device sleeps; `clockGap` tells of that.
export const pageNow = (): number => (performance.timeOrigin || 0) + performance.now();

/**
 * How far the device's clock is from this one. It changes when the device's clock was set, and when the device slept and this one
 * stood still: nobody but the edge can tell which of the two it was.
 */
export const clockGap = (): number => Date.now() - pageNow();
/** Two clocks that run by themselves never part so far between two answers of the edge. */
export const GAP_MS = 2_000;

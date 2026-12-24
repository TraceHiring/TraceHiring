// @trace/band-engine public surface (specs/d1-demo-slice.md §5.2): pure TypeScript, no I/O, no clock, no randomness,
// no imports outside this package. An engine is never changed once a result was stored with it: engine 2 lies in engines/v2, its
// answers are recorded in fixtures/engine-2.json (specs/m4-capture-integrity.md M4-2).
export type {
  Band,
  BandInput,
  BandOutput,
  ContextItem,
  Flag,
  Observed,
  Rule,
  RuleTable,
  Severity,
  SignalEvent,
  Tier,
} from './engines/v2/types.js';
export type { BandInputErrorCode } from './engines/v2/band.js';
export type { RuleTableErrorCode } from './engines/v2/rules/parse.js';
export { BAND_ENGINE_VERSION, BandInputError, computeBand } from './engines/v2/band.js';
export { canonicalJson } from './canonical-json.js';
export { RuleTableError, parseRuleTable } from './engines/v2/rules/parse.js';

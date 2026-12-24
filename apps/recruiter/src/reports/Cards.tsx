// The two result cards (specs/d1-demo-slice.md §6.1), each in a file of its own since the M4 bridge: the quality card is M5's, the
// integrity card M4's. Both use the same shell, and neither ever sees the other's value (rule 1).
export { IntegrityCardPanel, IntegrityCardView } from './IntegrityCard';
export { QualityCardPanel, QualityCardView } from './QualityCard';

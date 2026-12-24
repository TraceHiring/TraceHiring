// The Integrity Signals card (specs/d1-demo-slice.md §6.1). Owned by M4 (specs/m4-capture-integrity.md §12.3). It takes only its own
// poller snapshot and never sees the score (rule 1).
import type { IntegrityCard } from '@trace/shared/contracts/d1';
import { EVIDENCE_STRENGTH_MEANS, NOT_EVERY_SIGNAL } from '@trace/shared/contracts/d1-integrity';
import { usePoller, type CardPoller, type PollSnapshot } from '../common/poller';
import { CardShell, Waiting } from './CardShell';
import styles from './Report.module.css';
import { BAND_LABEL, type ReadyIntegrity } from './labels';
import { bundledRuleTable, permilleAsPercent } from './rule-table';

/** The bundled rule table the card names, row by row; the fallback line when this build has no such table. */
function RuleTableView({ version }: { version: string }) {
  const table = bundledRuleTable(version);
  if (table === null) {
    return <p className={styles.note}>Rule table not available in this build</p>;
  }
  return (
    <>
      <p className={styles.note}>Families: {table.families.join(', ')}</p>
      <p className={styles.note}>
        Coverage floor {permilleAsPercent(table.coverageFloorPermille)} · Photo missing factor{' '}
        {permilleAsPercent(table.coveragePhotoMissingFactorPermille)}
      </p>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Rule</th>
            <th scope="col">Kinds</th>
            <th scope="col">Family</th>
            <th scope="col">Tier</th>
            <th scope="col">Severity</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {table.rules.map((rule) => (
            <tr key={rule.id}>
              <th scope="row" className={styles.mono}>
                {rule.id}
              </th>
              <td>{rule.kinds.join(', ')}</td>
              <td>{rule.family}</td>
              <td>{rule.tier}</td>
              <td>{rule.severity}</td>
              <td>{rule.validated ? 'Validated' : 'Context only'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function IntegrityReady({ card }: { card: ReadyIntegrity }) {
  const [first, ...more] = card.reasons;
  return (
    <>
      <p className={`${styles.band} ${styles[`band_${card.band}`] ?? ''}`} data-headline>
        {BAND_LABEL[card.band]}
      </p>
      <p className={styles.stats}>
        <span>Evidence strength {card.evidenceStrength.toFixed(2)}</span>
        <span>Coverage {Math.round(card.coveragePct)}%</span>
      </p>
      <p className={styles.note}>
        {EVIDENCE_STRENGTH_MEANS} {NOT_EVERY_SIGNAL.en}
      </p>
      {first !== undefined && <p>{first}</p>}
      {more.length > 0 && (
        <ul className={styles.reasons}>
          {more.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      <details className={styles.disclosure}>
        <summary>How the band is set</summary>
        <p>
          Rule table {card.ruleTableVersion}, engine {card.engineVersion}. The same inputs always
          give the same band. Client-reported (T3) signals can reach Review only; untrusted input is
          hard evidence. Signals that have not been validated are shown as context only.
        </p>
        <RuleTableView version={card.ruleTableVersion} />
      </details>
    </>
  );
}

/** A test with spoken answers (M3b W2-11, W2-14): signals are shown only after an Answer Quality result (rule 6). */
const NO_RESULT_TEXT = 'Not shown: there is no Answer Quality result';

export function IntegrityCardView({ snapshot }: { snapshot: PollSnapshot<IntegrityCard> }) {
  const { state } = snapshot;
  const card = state.kind === 'value' ? state.value : null;
  return (
    <CardShell region="integrity-card" title="Integrity Signals">
      {card?.state === 'ready' ? (
        <IntegrityReady card={card} />
      ) : card?.state === 'not_used_below_cutoff' ? (
        <>
          <p className={styles.headline} data-headline>
            Not reviewed (below cutoff)
          </p>
          <p>Integrity signals for candidates below the cutoff are not used in any decision</p>
        </>
      ) : card?.state === 'not_ready' ? (
        <p role="status">{NO_RESULT_TEXT}</p>
      ) : (
        <Waiting snapshot={snapshot} pendingText={card === null ? '' : 'Pending'} />
      )}
    </CardShell>
  );
}

export function IntegrityCardPanel({ poller }: { poller: CardPoller<IntegrityCard> }) {
  return <IntegrityCardView snapshot={usePoller(poller)} />;
}

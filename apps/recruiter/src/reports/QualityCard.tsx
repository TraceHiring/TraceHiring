// The Answer Quality card (specs/d1-demo-slice.md §6.1). Owned by M5 since the M4 bridge (specs/m4-capture-integrity.md §12.3). It takes
// only its own poller snapshot and never sees an integrity value (rule 1).
import type { QualityCard } from '@trace/shared/contracts/d1';
import { usePoller, type CardPoller, type PollSnapshot } from '../common/poller';
import { NOT_SCORED_TEXT } from '../common/result-states';
import { CardShell, Waiting } from './CardShell';
import styles from './Report.module.css';

type ReadyQuality = Extract<QualityCard, { state: 'ready' }>;

function QualityReady({ card }: { card: ReadyQuality }) {
  return (
    <>
      <p className={styles.note}>
        Grader {card.graderModelId} · rubric {card.rubricVersion} · scoring {card.scoringVersion} ·
        not affected by integrity signals
      </p>
      <p className={styles.headline} data-headline>
        {card.score} <span className={styles.headlineUnit}>/ 100</span>
      </p>
      {card.sections.map((section) => {
        const percent = Math.round(section.scoreHundredths / 100);
        return (
          <p key={section.sectionId} className={styles.sectionRow}>
            <span>{section.name}</span>
            <meter
              className={styles.meter}
              min={0}
              max={100}
              value={percent}
              aria-label={`${section.name}, ${percent} out of 100`}
            />
            <span className={styles.rowValue}>{percent}</span>
          </p>
        );
      })}
    </>
  );
}

export function QualityCardView({ snapshot }: { snapshot: PollSnapshot<QualityCard> }) {
  const { state } = snapshot;
  return (
    <CardShell region="quality-card" title="Answer Quality">
      {state.kind === 'value' && state.value.state === 'ready' ? (
        <QualityReady card={state.value} />
      ) : state.kind === 'value' && state.value.state === 'not_scored' ? (
        <p role="status">{NOT_SCORED_TEXT}</p>
      ) : (
        <Waiting snapshot={snapshot} pendingText={state.kind === 'value' ? 'Scoring...' : ''} />
      )}
    </CardShell>
  );
}

export function QualityCardPanel({ poller }: { poller: CardPoller<QualityCard> }) {
  return <QualityCardView snapshot={usePoller(poller)} />;
}

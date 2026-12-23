// The session waits for the recruiter (specs/m3a-session-authority.md A-4, §7): what happened, that the answers are
// kept, and what comes next. No score, outcome or judgement (rules 1, 2). The status page is the only way on (M3b B-29).
import { COPY } from '../copy';
import { StepHeading, ui } from '../ui';
import { StatusButton } from './StatusButton';

/** `unsaved`: this device held changes that could not be delivered. */
export function SuspendedStep({
  unsaved = false,
  onStatus,
}: {
  unsaved?: boolean | undefined;
  onStatus: (() => void) | null;
}) {
  return (
    <section>
      <StepHeading>{COPY.suspended.title}</StepHeading>
      <p className={ui.text}>{COPY.suspended.body}</p>
      {unsaved ? <p className={ui.text}>{COPY.unsaved}</p> : null}
      {onStatus === null ? null : <StatusButton onStatus={onStatus} />}
    </section>
  );
}

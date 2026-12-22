// The session waits for the recruiter (specs/m3a-session-authority.md A-4, §7): what happened, that the answers are
// kept, and what comes next. No score, outcome or judgement (rules 1, 2), and nothing to press.
import { COPY } from '../copy';
import { StepHeading, ui } from '../ui';

export function SuspendedStep() {
  return (
    <section>
      <StepHeading>{COPY.suspended.title}</StepHeading>
      <p className={ui.text}>{COPY.suspended.body}</p>
    </section>
  );
}

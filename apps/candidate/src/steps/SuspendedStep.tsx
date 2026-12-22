// The session waits for the recruiter (specs/m3a-session-authority.md A-4, §7): what happened, that the answers are
// kept, and what comes next. No score, outcome or judgement (rules 1, 2), and nothing to press.
import { COPY } from '../copy';
import { StepHeading, ui } from '../ui';

/** `unsaved`: this device held changes that could not be delivered. */
export function SuspendedStep({ unsaved = false }: { unsaved?: boolean | undefined }) {
  return (
    <section>
      <StepHeading>{COPY.suspended.title}</StepHeading>
      <p className={ui.text}>{COPY.suspended.body}</p>
      {unsaved ? <p className={ui.text}>{COPY.unsaved}</p> : null}
    </section>
  );
}

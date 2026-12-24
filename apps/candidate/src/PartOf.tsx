// A part of the app whose code comes on its own (parts.ts), in place of `lazy` and `Suspense`: those throw a failed load in render,
// for good, and take everything around them away. Here the part alone says what is wrong, with a button that loads it again, and
// an error inside it stays inside it: the question, the timer and the answers around it are not touched.
import { Component, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { commonCopy } from './i18n/common';
import { useCopy } from './i18n/language';
import type { Part } from './parts';
import { useBusy } from './steps/busy';
import { StepHeading, ui } from './ui';

function Loading() {
  const t = useCopy(commonCopy);
  return <p className={ui.text}>{t('common.loading')}</p>;
}

interface NotOpenedProps {
  /** `closed`: on a step without a running test. `inTest`: beside one. `test`: the test itself is not here yet, `testBroke`: it was. */
  says: 'closed' | 'inTest' | 'test' | 'testBroke';
  /** Resolves when it is known whether that helped. */
  onAgain(): Promise<void>;
  /** The way out of a part that lies over a step. Absent: it is the step, and has its heading. */
  onClose?: (() => void) | undefined;
}

function NotOpened({ says, onAgain, onClose }: NotOpenedProps) {
  const t = useCopy(commonCopy);
  const [busy, run] = useBusy();
  const again = useRef<HTMLButtonElement>(null);
  const over = onClose !== undefined;
  useEffect(() => {
    // The candidate asked for this part, which may stand far from the button. Whoever types meanwhile keeps the focus.
    const typing = document.activeElement?.matches('input, textarea') === true;
    if (over && !typing) again.current?.focus();
  }, [over]);
  return (
    <section>
      {over ? null : <StepHeading>{t('common.error.title')}</StepHeading>}
      <div role="alert" className={ui.error}>
        <p className={ui.errorBody}>{t(`common.part.${says}`)}</p>
      </div>
      <div className={ui.actions}>
        <button
          ref={again}
          type="button"
          className={ui.button}
          onClick={() => void run(onAgain)}
          disabled={busy}
        >
          {t('common.retry')}
        </button>
        {over ? (
          <button type="button" className={ui.secondary} onClick={onClose}>
            {t('common.close')}
          </button>
        ) : null}
      </div>
    </section>
  );
}

interface BoundaryProps {
  children: ReactNode;
  /** What stands there after an error; `again` shows the children anew. */
  broken(again: () => void): ReactNode;
  onBroken(): void;
}
class Boundary extends Component<BoundaryProps, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  override componentDidCatch() {
    this.props.onBroken();
  }
  override render() {
    if (!this.state.broken) return this.props.children;
    return this.props.broken(() => this.setState({ broken: false }));
  }
}

const NOTHING = () => undefined;

interface PartOfProps<Code> extends Pick<NotOpenedProps, 'says' | 'onClose'> {
  part: Part<Code>;
  /** The part, once its code is there. */
  children(code: Code): ReactNode;
  /** What this step has to say also while the part is not there: it is shown under the words about it (M3B-REV-2). */
  beside?: ReactNode;
  /** An error inside it has taken it away: what it left open has to end. */
  onBroken?(): void;
  /** What "Try again" does after such an error. Absent: the part is shown anew. */
  onAgain?: (() => void) | undefined;
}

export function PartOf<Code>(props: PartOfProps<Code>) {
  const { part, children, says, onClose, beside, onBroken = NOTHING, onAgain } = props;
  const code = useSyncExternalStore(part.subscribe, part.code, part.code);
  const failed = useSyncExternalStore(part.subscribe, part.failed, part.failed);
  const load = async () => {
    try {
      await part.load();
    } catch {
      // `failed` says it.
    }
  };
  useEffect(() => {
    part.load().catch(NOTHING);
  }, [part]);
  if (code === null)
    return (
      <>
        {failed ? (
          <NotOpened key={part.name} says={says} onAgain={load} onClose={onClose} />
        ) : (
          <Loading />
        )}
        {beside}
      </>
    );
  return (
    <Boundary
      key={part.name} // another part in the same place starts without the error of this one
      onBroken={() => {
        part.broke();
        onBroken();
      }}
      broken={(again) => (
        <>
          <NotOpened
            says={says === 'test' ? 'testBroke' : says} // nothing tries by itself after an error
            onAgain={async () => {
              part.mended();
              (onAgain ?? again)();
            }}
            onClose={onClose}
          />
          {beside}
        </>
      )}
    >
      {children(code)}
    </Boundary>
  );
}

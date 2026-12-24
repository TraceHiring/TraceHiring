// The registry has types and no code (specs/m4-capture-integrity.md §12.2; bridge.md B-3, B-4): what these tests say is checked
// by the compiler, and `pnpm typecheck` runs over them.
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { IntegrityQueueMessage } from './contracts-m4.js';
import type { ScoringQueueMessage } from './contracts-m5.js';
import type {
  Handled,
  IntegrityContext,
  QualityContext,
  SideRegistration,
  SweepSource,
} from './stage-registry.js';

type Quality = QualityContext<ScoringQueueMessage>;
type Integrity = IntegrityContext<IntegrityQueueMessage>;

describe('the two sides of the registry', () => {
  it("a registration of one side does not fit the other's context", () => {
    expectTypeOf<Quality>().not.toExtend<Integrity>();
    expectTypeOf<Integrity>().not.toExtend<Quality>();
    expectTypeOf<SideRegistration<ScoringQueueMessage>>().not.toExtend<
      SideRegistration<IntegrityQueueMessage>
    >();
    // Each opens the stages of its own login, and no other.
    expectTypeOf<Parameters<Quality['db']['run']>[0]>().toEqualTypeOf<
      'quality' | 'scoring_sweep'
    >();
    expectTypeOf<Parameters<Integrity['db']['run']>[0]>().toEqualTypeOf<
      'integrity' | 'integrity_sweep'
    >();
  });

  it('the quality side can say that a card or a fact is there, and nothing about it (rule 1)', () => {
    expectTypeOf<Parameters<Quality['notifyIntegrity']>[0]>().toEqualTypeOf<{
      orgId: string;
      sessionId: string;
      rulesetVersionId: string;
    }>();
    expectTypeOf<Parameters<Quality['notifyIntegrity']>[1]>().toEqualTypeOf<'quality' | 'fact'>();
    expectTypeOf<keyof Quality & 'pictures'>().toEqualTypeOf<never>();
    expectTypeOf<keyof Quality & 'storedMirror'>().toEqualTypeOf<never>();
    expectTypeOf<keyof Integrity & 'transcripts'>().toEqualTypeOf<never>();
    expectTypeOf<keyof Integrity & 'notifyIntegrity'>().toEqualTypeOf<never>();
  });

  it('a handler ends as done or asks for the same message again after a delay', () => {
    expectTypeOf<{ done: true }>().toExtend<Handled>();
    expectTypeOf<{ again: { delaySeconds: number } }>().toExtend<Handled>();
    expectTypeOf<{ again: object }>().not.toExtend<Handled>();
    expectTypeOf<SweepSource['replay']>().toEqualTypeOf<'mirror' | 'own'>();
  });

  it('is types only: it adds nothing to a bundle', async () => {
    expect(Object.keys(await import('./stage-registry.js'))).toEqual([]);
  });
});

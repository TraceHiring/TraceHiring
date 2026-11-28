// DemoOutboxDO (spec §4.2 Durable Objects, R-9): one per org (`idFromName(orgId)`), SQLite-backed. Reached only by
// services/api code over the DO RPC stub; it has no fetch route. Inputs are zod-checked again here. M2 (DB-8): the four
// purposes of the v2 demo outbox, each mapped to itself by outboxKindOf (exhaustive), anything else refused.
import { DurableObject } from 'cloudflare:workers';
import { z } from 'zod';
import {
  OUTBOX_KINDS,
  OutboxStore,
  outboxKindOf,
  type AppendResult,
  type OutboxEntry,
  type OutboxEntryInput,
} from './outbox-store.js';

const EntryInput = z.strictObject({
  kind: z.enum(OUTBOX_KINDS),
  candidateLabel: z.string().regex(/^Candidate [1-9][0-9]{0,8}$/),
  bodyText: z.string().min(1).max(5000),
  idempotencyKey: z.string().min(1).max(200),
});

export class DemoOutboxDO extends DurableObject<Env> {
  readonly #store: OutboxStore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#store = new OutboxStore(ctx.storage.sql);
  }

  append(entry: OutboxEntryInput): AppendResult {
    const parsed = EntryInput.safeParse(entry);
    if (!parsed.success) throw new Error('bad_request');
    return this.#store.append(
      { ...parsed.data, kind: outboxKindOf(parsed.data.kind) },
      crypto.randomUUID(),
      new Date().toISOString(),
    );
  }

  list(limit?: number): OutboxEntry[] {
    return this.#store.list(
      typeof limit === 'number' && Number.isInteger(limit) ? limit : undefined,
    );
  }
}

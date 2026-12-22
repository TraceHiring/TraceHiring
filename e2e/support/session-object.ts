// What only a session's Durable Object holds, read from the local stack's own files (`wrangler dev --persist-to`): one
// SQLite file per object, whose key-value table keeps each value as V8 wrote it. Read-only, local stack only.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { env } from './http.js';

const valueOf = (db: DatabaseSync, key: string): unknown => {
  const row = db.prepare('select value from _cf_KV where key = ?').get(key);
  const value = row?.['value'];
  return value instanceof Uint8Array ? (deserialize(value) as unknown) : undefined;
};

/** An object that has stored nothing yet has no table. */
const hasTable = (db: DatabaseSync): boolean =>
  db.prepare("select 1 from sqlite_master where type = 'table' and name = '_cf_KV'").get() !==
  undefined;

/** The secret that salts the chain leaves of answers (specs/m3a-session-authority.md FX-5). It is in no R2 file. */
export const leafKeyOf = (sessionId: string): string => {
  const root = env('E2E_OBJECTS_DIR');
  const folders = existsSync(root) ? readdirSync(root).filter((d) => d.endsWith('SessionDO')) : [];
  for (const folder of folders) {
    for (const file of readdirSync(path.join(root, folder))) {
      if (!file.endsWith('.sqlite') || file.startsWith('metadata')) continue;
      const db = new DatabaseSync(path.join(root, folder, file), { readOnly: true });
      try {
        if (!hasTable(db)) continue;
        if ((valueOf(db, 'meta') as { sessionId?: string } | undefined)?.sessionId !== sessionId)
          continue;
        const key = valueOf(db, 'leafkey');
        if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) throw new Error('no leaf key');
        return key;
      } finally {
        db.close();
      }
    }
  }
  throw new Error("the session's object is not in the local state folder");
};

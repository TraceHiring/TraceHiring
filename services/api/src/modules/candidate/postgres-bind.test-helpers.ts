// What postgres.js actually sends for a bound value, for the api's own path (openApiDb: `prepare: false`,
// `fetch_types: false`). postgres.js 3.4.9 describes every statement with parameters first and serialises each value by
// the type the server reports for its placeholder (cf/src/connection.js Bind): `options.serializers[oid]`, else
// `'' + value`. Postgres reports the type of the first cast written directly on the placeholder (`$5::timestamptz` is
// timestamptz, 1184; `$5::text::timestamptz` is text, 25). The serializer for 1082/1114/1184 is
// `new Date(x).toISOString()`, which cuts a microsecond text cursor to milliseconds (AT-M2-01: the drive invitation
// list repeated page 1). These helpers run the real driver's serializer table on the declared type.
import postgres from 'postgres';

/** The oids Postgres reports for the casts the api writes on placeholders (pg_type). */
const OIDS: Readonly<Record<string, number>> = {
  bool: 16,
  boolean: 16,
  int: 23,
  integer: 23,
  int4: 23,
  text: 25,
  'text[]': 1009,
  numeric: 1700,
  uuid: 2950,
  date: 1082,
  time: 1083,
  timestamp: 1114,
  timestamptz: 1184,
  timetz: 1266,
};

/** The serializer table of a client built with the api's options (no connection is opened). */
const serializers = (() => {
  const sql = postgres({ host: '127.0.0.1', port: 1, fetch_types: false, prepare: false, max: 1 });
  return sql.options.serializers;
})();

/** The type Postgres describes for `$n` in `text`: its first direct cast, or undefined when it has none. */
export const describedOid = (text: string, n: number): number | undefined => {
  const m = new RegExp(
    String.raw`\$${String(n)}(?!\d)\s*::\s*([a-z_][a-z0-9_.]*(?:\[\])?)`,
    'i',
  ).exec(text);
  if (m === null) return undefined;
  const name = (m[1] ?? '').toLowerCase();
  const oid = OIDS[name];
  if (oid === undefined) throw new Error(`describedOid: no oid for the cast ${name}`);
  return oid;
};

/** The text postgres.js puts on the wire for `value` bound to `$n` of `text`. */
export const wireValue = (text: string, n: number, value: string): string => {
  const oid = describedOid(text, n);
  if (oid === undefined)
    throw new Error(`wireValue: $${String(n)} has no cast to read its type from`);
  const serialize = serializers[oid];
  return serialize === undefined ? `${value}` : String(serialize(value));
};

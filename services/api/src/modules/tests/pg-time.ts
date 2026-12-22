// Date/time text the api binds as `$n::text::timestamptz` reaches Postgres unchanged (d363941), so it must be text
// Postgres takes. zod's `z.iso.datetime({ offset: true })` also takes year 0000 and UTC offsets up to ±23:59; Postgres
// refuses year 0 (22008) and offsets beyond ±15:59 (22009), which would surface as a 500 or 503 instead of a 400.

/** True when an ISO datetime zod already accepted is also one Postgres takes: not year 0000, offset within ±15:59. */
export const pgTimeInRange = (iso: string): boolean => {
  if (iso.startsWith('0000')) return false;
  const offset = /[+-](\d{2}):\d{2}$/.exec(iso);
  return offset === null || Number(offset[1]) <= 15;
};

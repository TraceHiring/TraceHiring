// A bound parameter is never cast straight to a date/time type in the jobs worker's SQL (static, on the real production
// sources; the same guard as services/api/src/sql-params.test.ts, CF-DB-2).
// postgres.js describes a statement first and serialises a parameter the server reports as date (1082), timestamp
// (1114) or timestamptz (1184) with `new Date(x).toISOString()`, which cuts a microsecond value to milliseconds (the
// drive invitation list repeated page 1, AT-M2-01). The pattern is `$n::text::timestamptz`: a text parameter reaches
// Postgres exactly as the code bound it.
import { describe, expect, it } from 'vitest';

declare global {
  interface ImportMeta {
    glob(
      pattern: string,
      options: { query: '?raw'; import: 'default'; eager: true },
    ): Record<string, string>;
  }
}

const sources = import.meta.glob('./**/*.ts', { query: '?raw', import: 'default', eager: true });
const production = Object.entries(sources).filter(
  ([path]) => !/\.test(-helpers)?\.ts$/.test(path) && !path.endsWith('.d.ts'),
);

/** `$5::timestamptz`, `$1 :: date` and the like: a parameter cast straight to a date or time type. */
const DIRECT_TIME_CAST = /\$\d+\s*::\s*(?:timestamptz|timestamp|date|timetz|time)\b/i;

describe('SQL parameters (postgres.js date serialiser truncates microseconds)', () => {
  it('scans the jobs sources', () => {
    expect(production.length).toBeGreaterThan(30);
    expect(production.some(([path]) => path === './mirror/writes.ts')).toBe(true);
  });

  it('no production SQL casts a bound parameter straight to a date or time type', () => {
    const hits = production.flatMap(([path, text]) =>
      text
        .split(/\r?\n/)
        .map((line, i) => ({ line, i }))
        .filter(({ line }) => DIRECT_TIME_CAST.test(line))
        .map(({ i }) => `${path}:${String(i + 1)}`),
    );
    expect(hits).toEqual([]);
  });

  it('the guard catches the broken forms and lets the text form through', () => {
    expect(DIRECT_TIME_CAST.test("values ($4::timestamptz + interval '90 days')")).toBe(true);
    expect(DIRECT_TIME_CAST.test('set started_at = $4 :: TIMESTAMPTZ')).toBe(true);
    expect(DIRECT_TIME_CAST.test('where day = $2::date')).toBe(true);
    expect(DIRECT_TIME_CAST.test("values ($4::text::timestamptz + interval '90 days')")).toBe(
      false,
    );
    expect(DIRECT_TIME_CAST.test('claim_due_messages(null::timestamptz, $1::int)')).toBe(false);
  });
});

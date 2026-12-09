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

/**
 * A date/time type as a cast target: `timestamptz`, `pg_catalog.timestamptz`, `"timestamptz"`, `_timestamptz`,
 * `timestamptz[]`, `timestamp with time zone`, `date`, `time`, `timetz` (any case).
 */
const TIME_TYPE = String.raw`(?:pg_catalog\s*\.\s*)?"?_?(?:timestamptz|timestamp|date|timetz|time)\b`;
/**
 * The forms that make Postgres describe `$n` as a date/time type: `$n::t`; `($n)::t` (a parenthesis that is not a
 * function call's); `cast($n as t)`. `$n::text::t`, `($n::text)::t` and `f($n)::t` type the parameter otherwise.
 */
const TIME_CASTS: readonly RegExp[] = [
  new RegExp(String.raw`\$\d+\s*::\s*${TIME_TYPE}`, 'i'),
  new RegExp(String.raw`(?<![\w"$])\((?:\s*\()*\s*\$\d+(?:\s*\))+\s*::\s*${TIME_TYPE}`, 'i'),
  new RegExp(String.raw`\bcast\s*\((?:\s*\()*\s*\$\d+(?:\s*\))*\s+as\s+${TIME_TYPE}`, 'i'),
];

/** True when `line` casts a bound parameter straight to a date or time type (the guard below). */
const castsParamToTime = (line: string): boolean => TIME_CASTS.some((re) => re.test(line));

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
        .filter(({ line }) => castsParamToTime(line))
        .map(({ i }) => `${path}:${String(i + 1)}`),
    );
    expect(hits).toEqual([]);
  });

  it('the guard catches every form that types the parameter as a date or time (CF-DB-3)', () => {
    for (const broken of [
      'drive_invitations($4::uuid, $5::timestamptz, $6::uuid)',
      'set started_at = $4 :: TIMESTAMPTZ',
      'where day = $2::date',
      '$3::timestamp with time zone',
      '$3::timestamp(6) without time zone',
      '$1::time',
      '$1::time with time zone',
      '$1::timetz',
      'cast($5 as timestamptz)',
      'CAST ( $5 AS timestamp with time zone )',
      'cast($5 as date)',
      'cast($5 as time)',
      'cast(($5) as timestamptz)',
      'values (($5)::timestamptz)',
      'values ( ( $5 ) ) :: timestamptz',
      '$5::pg_catalog.timestamptz',
      '$5 :: pg_catalog . timestamptz',
      '$5::"timestamptz"',
      '$5::pg_catalog."timestamptz"',
      '$5::timestamptz[]',
      '$5::_timestamptz',
      'cast($5 as timestamptz[])',
    ]) {
      expect(castsParamToTime(broken), broken).toBe(true);
    }
  });

  it('the guard lets the text form and casts on other values through', () => {
    for (const fine of [
      'drive_invitations($5::text::timestamptz, $6::uuid)',
      '$5 :: text :: timestamptz',
      '($5::text)::timestamptz',
      'cast($5 as text)::timestamptz',
      'cast(cast($5 as text) as timestamptz)',
      'claim_due_messages(null::timestamptz, $1::int)',
      'lower($1)::date',
      '$1::text, $2::uuid',
      '$1::daterange',
      "$4::text::timestamptz + interval '90 days'",
    ]) {
      expect(castsParamToTime(fine), fine).toBe(false);
    }
  });
});

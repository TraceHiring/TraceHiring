// A bound parameter is never cast straight to json/jsonb, nor to a date/time type, in the api's SQL (static, on the
// real production sources).
// postgres.js describes a statement first and serialises a parameter the server reports as json/jsonb with
// JSON.stringify, even with `fetch_types: false`: a value the code already JSON-encoded is then encoded twice and
// reaches Postgres as a JSON string (`cannot extract elements from a scalar`). That broke every library reference read
// (templates, presets, browse) on the local stack and staging (M1 BUILD 4, Linux CI run 40344843041). The pattern is
// `$n::text::jsonb`: a text parameter, so no driver re-encodes it (as workers/jobs/src/{integrity,quality}/store.ts).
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

/** `$3::jsonb`, `$1 :: json` and the like: a parameter cast to json without passing through text. */
const DIRECT_JSON_CAST = /\$\d+\s*::\s*jsonb?\b/;

describe('SQL parameters (postgres.js double JSON encoding)', () => {
  it('scans the api sources', () => {
    expect(production.length).toBeGreaterThan(50);
  });

  it('no production SQL casts a bound parameter straight to json or jsonb', () => {
    const hits = production.flatMap(([path, text]) =>
      text
        .split(/\r?\n/)
        .map((line, i) => ({ line, i }))
        .filter(({ line }) => DIRECT_JSON_CAST.test(line))
        .map(({ i }) => `${path}:${String(i + 1)}`),
    );
    expect(hits).toEqual([]);
  });

  it('the guard catches the broken form and lets the text form through', () => {
    expect(DIRECT_JSON_CAST.test('jsonb_array_elements_text($3::jsonb)')).toBe(true);
    expect(DIRECT_JSON_CAST.test('select $1 :: json')).toBe(true);
    expect(DIRECT_JSON_CAST.test('jsonb_array_elements_text($3::text::jsonb)')).toBe(false);
  });
});

/**
 * `$5::timestamptz`, `$1 :: date`, `$2::timestamp with time zone` and the like: a parameter cast straight to a date or
 * time type. postgres.js then serialises the bound text with `new Date(x).toISOString()` (types 1082, 1114, 1184),
 * which cuts a microsecond cursor to milliseconds: a keyset `(created_at, id) > ($5, $6)` re-admits every row of a
 * microsecond tie group, and the drive invitation list repeated page 1 for 100 pages (AT-M2-01). The pattern is
 * `$n::text::timestamptz`: a text parameter reaches Postgres exactly as the code bound it.
 *
 * TIME_TYPE is a date/time type as a cast target: `timestamptz`, `pg_catalog.timestamptz`, `"timestamptz"`,
 * `_timestamptz`, `timestamptz[]`, `timestamp with time zone`, `date`, `time`, `timetz` (any case).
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

// The repository gitleaks config extends a vendored copy of gitleaks 8.30.1's default config in which one
// global allowlist regex is anchored (S1.4 N10-N13 security re-review). Real gitleaks, required on every
// machine and in CI; these tests fail, never skip, if it is missing.
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, randomInt } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  REPO_ROOT,
  extendPath,
  genericApiKeyStopwords,
  genericKeyKeeps,
  keptSecret,
  randomAlnum,
  tokenWith,
  upstreamAllowlistVictims,
} from './fixtures/gitleaks-config.mjs';

const VENDORED_REL = 'config/gitleaks-8.30.1/gitleaks.toml';
const VENDORED = join(REPO_ROOT, ...VENDORED_REL.split('/'));
// sha256 of upstream config/gitleaks.toml at tag v8.30.1 (97,731 bytes), taken before the one line
// changed: https://raw.githubusercontent.com/gitleaks/gitleaks/v8.30.1/config/gitleaks.toml
const UPSTREAM_SHA256 = 'e163e53b9e7e8a8511e77271e2b323ed057759542a6d988258afe3a1fa329caf';
const UPSTREAM_LINE = "    '''(?i)^true|false|null$''',";
const FIXED_LINE = "    '''(?i)^(?:true|false|null)$''',";

describe('.gitleaks.toml', () => {
  it('extends the vendored default config by path, not the built-in default', () => {
    const live = readFileSync(join(REPO_ROOT, '.gitleaks.toml'), 'utf8')
      .split(/\r?\n/)
      .filter((l) => !/^\s*#/.test(l))
      .join('\n');
    expect(live).not.toMatch(/useDefault/);
    expect(extendPath()).toBe(VENDORED_REL);
    expect(existsSync(VENDORED)).toBe(true);
  });

  it('keeps the supabase-secret-key rule', () => {
    expect(readFileSync(join(REPO_ROOT, '.gitleaks.toml'), 'utf8')).toContain(
      'id = "supabase-secret-key"',
    );
  });
});

describe('vendored gitleaks 8.30.1 default config', () => {
  const text = () => readFileSync(VENDORED, 'latin1'); // byte-exact round trip

  it('is upstream v8.30.1 with the allowlist regex line as the only change', () => {
    const t = text();
    expect(t.split('\n').filter((l) => l === FIXED_LINE)).toHaveLength(1);
    expect(t).not.toContain(UPSTREAM_LINE);
    // A function replacement: UPSTREAM_LINE holds `$'`, a special pattern in a replacement string.
    const upstream = t.replace(FIXED_LINE, () => UPSTREAM_LINE);
    expect(createHash('sha256').update(upstream, 'latin1').digest('hex')).toBe(UPSTREAM_SHA256);
    expect(t).not.toContain('\r'); // LF only (.gitattributes eol=lf; check-boundaries fails CRLF)
  });

  it('allows only the whole words true, false and null, in any case', () => {
    const [line, ...rest] = text()
      .split('\n')
      .filter((l) => l.includes('true|false|null'));
    expect(rest).toEqual([]);
    expect(line).toBe(FIXED_LINE);
    const re = new RegExp(
      line
        .trim()
        .replace(/^'''|''',$/g, '')
        .replace('(?i)', ''),
      'i',
    );
    for (const word of ['true', 'false', 'null', 'TRUE', 'False', 'NuLl']) {
      expect(re.test(word), word).toBe(true);
    }
    for (const other of ['xtrue', 'true1', 'falsey', 'ghp_abcFalseXyz', 'abcnull', 'nulls']) {
      expect(re.test(other), other).toBe(false);
    }
  });
});

describe('real gitleaks with the repository config (run at the repository root)', () => {
  /** `gitleaks stdin` over one line; output is redacted. */
  const scan = (line) => {
    const r = spawnSync(
      'gitleaks',
      [
        'stdin',
        '--no-banner',
        '--no-color',
        '--redact',
        '--config',
        join(REPO_ROOT, '.gitleaks.toml'),
      ],
      { cwd: REPO_ROOT, input: `${line}\n`, encoding: 'utf8' },
    );
    expect(r.error).toBeUndefined();
    return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
  };

  it('loads the config and still finds a plain key (control)', () => {
    const r = scan(`const t = "${tokenWith()}";`);
    expect(r.out).not.toMatch(/Failed to load config/);
    expect(r.out).toMatch(/leaks found: 1/);
    expect(r.status).toBe(1);
    const sb = scan(`const t = "${['sb', 'secret', randomAlnum(40)].join('_')}";`);
    expect(sb.out).toMatch(/leaks found: 1/);
  });

  it('passes a line without any secret (control)', () => {
    const r = scan('const enabled = false; const value = null; const on = true;');
    expect(r.out).toMatch(/no leaks found/);
    expect(r.status).toBe(0);
  });

  // Chat E staging dispatch: the staging recruiter bundle inlines the public publishable key (H10) as
  // VITE_SUPABASE_PUBLISHABLE_KEY:`sb_publishable_…`, which generic-api-key flagged. Only that exact
  // key shape is allowed, and only for generic-api-key.
  // Random bodies avoid generic-api-key's stopwords: gitleaks drops a match whose secret holds one, so
  // an unlucky body would make these cases pass or fail by chance (security review SEC-GL-1).
  const STOPWORDS = genericApiKeyStopwords().map((w) => w.toLowerCase());
  const body = (n) => {
    for (;;) {
      const s = randomAlnum(n);
      const lower = `sb_publishable_${s}`.toLowerCase();
      if (!STOPWORDS.some((w) => lower.includes(w))) return s;
    }
  };
  const NAME = 'VITE_SUPABASE_PUBLISHABLE_KEY';
  /** `gitleaks stdin -v` over one line; the rule ids it reports (output redacted). */
  const rules = (line) => {
    const r = spawnSync(
      'gitleaks',
      [
        'stdin',
        '--no-banner',
        '--no-color',
        '--redact',
        '-v',
        '--config',
        join(REPO_ROOT, '.gitleaks.toml'),
      ],
      { cwd: REPO_ROOT, input: `${line}\n`, encoding: 'utf8' },
    );
    expect(r.error).toBeUndefined();
    return [...`${r.stdout}\n${r.stderr}`.matchAll(/RuleID:\s*(\S+)/g)].map((m) => m[1]);
  };

  it('passes the publishable key as the staging recruiter bundle inlines it', () => {
    const r = scan(`${NAME}:\`${['sb', 'publishable', body(32)].join('_')}\``);
    expect(r.out).not.toMatch(/Failed to load config/);
    expect(r.out).toMatch(/no leaks found/);
    expect(r.status).toBe(0);
  });

  it('still finds a secret key, or any other value, under the same name', () => {
    expect(rules(`${NAME}:\`${['sb', 'secret', body(32)].join('_')}\``)).toContain(
      'supabase-secret-key',
    );
    // generic-api-key itself (not github-pat): a plain high-entropy value, a prefixed one, and a
    // publishable-looking value with a `.` tail that the anchored character set refuses (SEC-GL-2).
    // Each whole secret is one generic-api-key keeps (a digit, no stopword), so none passes by chance.
    const kept = (make) => keptSecret(make, STOPWORDS);
    expect(rules(`${NAME}:\`${kept(() => body(40))}\``)).toContain('generic-api-key');
    expect(
      rules(`${NAME}:\`${kept(() => `x${['sb', 'publishable', body(32)].join('_')}`)}\``),
    ).toContain('generic-api-key');
    expect(
      rules(
        `${NAME}:\`${kept(() => `${['sb', 'publishable', body(24)].join('_')}.${body(16)}`)}\``,
      ),
    ).toContain('generic-api-key');
  });

  // Audit A-024 (A-AUD-22): the shapes of the project's own most valuable secrets. Every value is made here, at run time.
  const digit = (make) => {
    for (;;) {
      const s = make();
      if (/[0-9]/.test(s)) return s;
    }
  };
  const password = () => digit(() => randomAlnum(20));
  const base64 = () => digit(() => randomBytes(32).toString('base64'));
  const url = (pw, { scheme = 'postgresql', user = 'postgres', host = 'db.example.test' } = {}) =>
    `${scheme}://${user}:${pw}@${host}:5432/postgres`;
  const jwk = (type, options) =>
    generateKeyPairSync(type, options).privateKey.export({ format: 'jwk' });
  const ec = () => jwk('ec', { namedCurve: 'P-256' });
  const literal = (key) =>
    `{ ${Object.entries(key)
      .map(([k, v]) => `${k}: '${v}'`)
      .join(', ')} }`;

  it.each([
    ['a pooler URL in an env line', () => `X=${url(password(), { user: 'postgres.abcdefgh' })}`],
    ['the short scheme, in code', () => `connect('${url(password(), { scheme: 'postgres' })}')`],
    ['a percent-encoded password', () => url(`${randomAlnum(8)}%40%2F${randomAlnum(4)}`)],
    ['a short password', () => url(digit(() => randomAlnum(6)))],
    ['another password on this computer', () => url(password(), { host: '127.0.0.1' })],
    ['the local default password elsewhere', () => url('postgres')],
    ['a placeholder with something behind it', () => url(`\${PW}${randomAlnum(8)}`)],
  ])('postgres-url-password: %s', (_name, line) => {
    expect(rules(line())).toContain('postgres-url-password');
  });

  it.each([
    ['JSON', () => JSON.stringify(ec())],
    ['JSON over several lines', () => JSON.stringify(ec(), null, 2)],
    ['JSON inside a string', () => JSON.stringify({ key: JSON.stringify(ec()) })],
    ['an env line', () => `KEY='${JSON.stringify(ec())}'`],
    ['an object literal', () => `const key = ${literal(ec())};`],
    ['an Ed25519 key', () => JSON.stringify(jwk('ed25519'))],
    ['an RSA key', () => JSON.stringify(jwk('rsa', { modulusLength: 2048 }))],
  ])('private-jwk: %s', (_name, line) => {
    expect(rules(line())).toContain('private-jwk');
  });

  it.each([
    ['a pepper in an env line', () => `MEMBER_INVITE_PEPPER=${base64()}`],
    [
      'a pepper in hex, in JSON',
      () => `{"MEMBER_INVITE_PEPPER":"${randomBytes(32).toString('hex')}"}`,
    ],
    ['a key-encryption key in code', () => `KEY_MANAGER_DEV_KEK: '${base64()}',`],
    ['a name with a version, in YAML', () => `dev_kek_v2: ${base64()}`],
    [
      'a database URL without a scheme',
      () => ['API_DB_URL', `api_login:${password()}@db.example.test/db`].join('='),
    ],
    [
      'a database URL of another scheme',
      () => `JOBS_DB_URL="${url(password(), { scheme: 'pg' })}"`,
    ],
  ])('trace-named-secret: %s', (_name, line) => {
    expect(rules(line())).toContain('trace-named-secret');
  });

  // A-AUD-22 review: a short pepper can be random and hold no digit, so "no digit" is no sign of a name. Every value here
  // is letters only, in every length from the rule's 16 characters up.
  const letters = (alphabet, n) =>
    Array.from({ length: n }, () => alphabet[randomInt(alphabet.length)]).join('');
  const LOWER = 'abcdefghijklmnopqrstuvwxyz';
  const UPPER = LOWER.toUpperCase();
  const words = (n, sep) => Array.from({ length: n }, () => letters(LOWER, 5)).join(sep);
  const capital = (w) => `${w[0].toUpperCase()}${w.slice(1)}`;

  it.each([
    ['mixed case', (n) => letters(LOWER + UPPER, n)],
    ['lower case', (n) => letters(LOWER, n)],
    ['upper case', (n) => letters(UPPER, n)],
    [
      'base64url with a _ and a -',
      (n) => `${letters(LOWER + UPPER, n - 6)}_${letters(UPPER, 2)}-ab`,
    ],
  ])(
    'trace-named-secret: a pepper of letters only, %s, 16 to 24 and 32 characters',
    (_name, make) => {
      const lengths = [16, 17, 18, 19, 20, 21, 22, 23, 24, 32];
      const lines = lengths.map((n) => `MEMBER_INVITE_PEPPER=${make(n)}`);
      expect(rules(lines.join('\n')).filter((id) => id === 'trace-named-secret')).toHaveLength(
        lengths.length,
      );
    },
  );

  it.each([
    ['words joined by _', () => `MEMBER_INVITE_PEPPER=${words(4, '_')}`],
    ['words joined by -', () => `MEMBER_INVITE_PEPPER=${words(4, '-')}`],
    [
      'words in camelCase',
      () => `dev_kek: '${letters(LOWER, 5)}${capital(words(1))}${capital(words(1))}Ab'`,
    ],
    [
      'its own name with a random tail',
      () => `PEPPER=member_invite_pepper_${letters(LOWER + UPPER, 20)}Aa`,
    ],
    ['its own name with a random word', () => `PEPPER=member_invite_pepper_${letters(LOWER, 16)}`],
    ['the type name with a random tail', () => `PEPPER=SecretsStoreSecret${letters(LOWER, 8)}`],
    [
      'a database password of letters only',
      () => ['API_DB_URL', `api_login:${letters(LOWER, 20)}@db.example.test/db`].join('='),
    ],
  ])('trace-named-secret: a passphrase or a near miss of an allowed name: %s', (_name, line) => {
    expect(rules(line())).toContain('trace-named-secret');
  });

  // Where else a value stands beside such a name (security review of the M3b fix round).
  it.each([
    ['the argument of a function named so', (v) => `usePepper('${v}');`],
    ['the argument, on a line of its own', (v) => `const key = importDevKek(\n  "${v}",\n);`],
    ['the argument after the name', (v) => `vi.stubEnv('MEMBER_INVITE_PEPPER', '${v}');`],
    ['a typed constant', (v) => `const MEMBER_INVITE_PEPPER: string = '${v}';`],
    ['a typed constant with a longer type', (v) => `let devKek: Readonly<string> | null = "${v}";`],
    ['a YAML name and value', (v) => `- name: MEMBER_INVITE_PEPPER\n  value: ${v}`],
    ['the same in quotes', (v) => `- name: "MEMBER_INVITE_PEPPER"\n  value: "${v}"`],
    ['the same as JSON', (v) => JSON.stringify([{ name: 'KEY_MANAGER_DEV_KEK', value: v }])],
    [
      'the same as JSON over lines',
      (v) => JSON.stringify([{ name: 'DEV_KEK', value: v }], null, 2),
    ],
  ])('trace-named-secret: %s', (_name, line) => {
    expect(rules(line(base64()))).toContain('trace-named-secret');
    expect(rules(line(letters(LOWER, 20)))).toContain('trace-named-secret');
  });

  it.each([
    ['alter role', (v) => `alter role api_login password '${v}';`],
    ['create role', (v) => `CREATE ROLE api_login LOGIN NOINHERIT PASSWORD '${v}';`],
    ['with encrypted', (v) => `alter user postgres with encrypted password '${v}'`],
    ['in a string of code', (v) => `sql: "create user x login password '${v}'"`],
  ])('sql-role-password: %s', (_name, line) => {
    expect(rules(line(password()))).toContain('sql-role-password');
    expect(rules(line(letters(LOWER, 12)))).toContain('sql-role-password');
  });

  it('a list of names is no excuse for a value: only a name in the list form passes', () => {
    const words = `${letters(UPPER, 6)}_${letters(UPPER, 6)}_${letters(UPPER, 6)}`;
    expect(rules(`MEMBER_INVITE_PEPPER=${words}`)).toContain('trace-named-secret');
    expect(rules(`usePepper('${words}')`)).toContain('trace-named-secret');
    expect(rules(`stub('DEV_KEK', '${words.toLowerCase()}')`)).toContain('trace-named-secret');
    expect(rules(`stub('DEV_KEK', '${letters(UPPER, 20)}')`)).toContain('trace-named-secret');
  });

  it('the three rules and the one for roles pass placeholders, the local default, public keys and code', () => {
    const lines = [
      url('${DB_PASSWORD}'),
      url('<password>', { user: 'postgres.<ref>' }),
      url('password', { user: 'user' }),
      url('postgres', { host: '127.0.0.1' }),
      `JOBS_TEST_DB_URL="${url('scratch', { host: '127.0.0.1' })}"`,
      'postgresql://db.example.test:5432/postgres',
      JSON.stringify(
        generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' }),
      ),
      'const pepper = await env.MEMBER_INVITE_PEPPER.get();',
      'MEMBER_INVITE_PEPPER: SecretsStoreSecret;',
      // The secret's own name as the value: the error codes of the repo, a constant, a variable.
      "if (pepper === '') return { pepper: 'member_invite_pepper_empty' };",
      "const MEMBER_INVITE_PEPPER = 'member_invite_pepper_unavailable';",
      'const names = { pepper: MEMBER_INVITE_PEPPER, kek: KEY_MANAGER_DEV_KEK };',
      'const values = { pepper: memberInvitePepper, kek: localDevKekValue };',
      `API_DB_URL=${url('password', { user: 'user' })}`,
      'const pepper: SecretsStoreSecret = env.MEMBER_INVITE_PEPPER;',
      "const MEMBER_INVITE_PEPPER: string = 'member_invite_pepper_empty';",
      "stub('MEMBER_INVITE_PEPPER', 'member_invite_pepper_unavailable');",
      "const NAMES = ['MEMBER_INVITE_PEPPER', 'SUPABASE_SECRET_KEY_JOBS', 'KEY_MANAGER_DEV_KEK'];",
      '- name: MEMBER_INVITE_PEPPER\n  value: ${{ secrets.MEMBER_INVITE_PEPPER }}',
      "`create role ${login} login noinherit password '${pw}';`",
      "alter role api_login password '<password>';",
      'alter role api_login password null;',
      "const kek = randomBytes(32).toString('base64');",
      'SUPABASE_STAGING_DB_URL: ${{ secrets.SUPABASE_STAGING_DB_URL }}',
    ];
    expect(rules(lines.join('\n'))).toEqual([]);
  });

  it.each(upstreamAllowlistVictims().map((v) => [v.label, v]))('finds %s', (_label, v) => {
    const r = scan(v.line);
    expect(r.out).not.toMatch(/Failed to load config/);
    expect(r.out).toMatch(/leaks found: 1/);
    expect(r.status).toBe(1);
  });
});

describe('upstreamAllowlistVictims (test-data hygiene)', () => {
  // generic-api-key drops a match whose secret contains one of its stopwords (case-insensitive), so a
  // random value that happens to contain "ajax", "akka", "amqp"... made the scan-dist case flaky.
  it('reads the generic-api-key stopwords from the vendored config', () => {
    const words = genericApiKeyStopwords();
    expect(words.length).toBeGreaterThan(1000);
    expect(words).toEqual(expect.arrayContaining(['ajax', 'akka', 'amqp']));
  });

  it('never builds an api_key victim that contains a stopword', () => {
    const words = genericApiKeyStopwords();
    for (let i = 0; i < 500; i += 1) {
      const v = upstreamAllowlistVictims().find((x) => x.label.startsWith('an api_key value'));
      const lower = v.secret.toLowerCase();
      expect(words.find((w) => lower.includes(w))).toBeUndefined();
      expect(v.secret.startsWith('true')).toBe(true);
    }
  });

  // generic-api-key's own allowlist `^[a-zA-Z_.-]+$` drops a secret with no digit; 30 random
  // alphanumerics have none about once in 200 draws, which made "finds an api_key value" flaky.
  it('never builds an api_key victim without a digit', () => {
    for (let i = 0; i < 2000; i += 1) {
      const v = upstreamAllowlistVictims().find((x) => x.label.startsWith('an api_key value'));
      expect(v.secret).toMatch(/[0-9]/);
    }
  });
});

describe('genericKeyKeeps (test-data hygiene)', () => {
  const words = genericApiKeyStopwords();
  // A digit-free value and a value with a stopword, each built so the other reason cannot apply.
  const lettersOnly = `sb_publishable_${'QzWxRvTn'.repeat(4)}`;
  const withDigit = `sb_publishable_${'QzWxRvT7'.repeat(4)}`;
  const stopword = words.find((w) => /^[a-z]{4,}$/.test(w));

  it('keeps a value only when it holds a digit and no stopword', () => {
    for (const s of [withDigit, lettersOnly]) {
      expect(words.some((w) => s.toLowerCase().includes(w))).toBe(false);
    }
    expect(genericKeyKeeps(withDigit, words)).toBe(true);
    expect(genericKeyKeeps(lettersOnly, words)).toBe(false);
    expect(genericKeyKeeps(`${withDigit.slice(0, -8)}${stopword}7`, words)).toBe(false);
  });

  it('agrees with real gitleaks on the x-prefixed publishable shape (line-160 case)', () => {
    const found = (secret) => {
      const r = spawnSync(
        'gitleaks',
        ['stdin', '--no-banner', '--no-color', '--redact', '-v', '--config', '.gitleaks.toml'],
        {
          cwd: REPO_ROOT,
          input: `VITE_SUPABASE_PUBLISHABLE_KEY:\`x${secret}\`\n`,
          encoding: 'utf8',
        },
      );
      expect(r.error).toBeUndefined();
      return /RuleID:\s*generic-api-key/.test(`${r.stdout}\n${r.stderr}`);
    };
    expect(found(withDigit)).toBe(true);
    expect(found(lettersOnly)).toBe(false);
  });
});

// The candidate gateway's lint rules (specs/m3a-session-authority.md A-16, §4.4 (a) and (d), SEC2-6; AT-M3a-20). The
// gateway (services/api/src/modules/candidate-gateway) holds the candidate database login, shares a Worker with
// modules that hold others, and must see none of theirs:
// - trace/gateway-names: API_CANDIDATE_DB(_URL) is named only in the gateway's db.ts and API_LINK_DB(_URL) only in
//   candidate/candidate-rpc.ts; the gateway names no other credential, no whole Env and no dynamic import;
// - trace/gateway-imports: of candidate/token.ts it takes the verifier only, never the signer; never candidate/api-db.ts
//   nor the ambient env, a test file or helper, or a path that hides its file. ./boundaries.js allows its module
//   edges, by file;
// - trace/postgres-import, trace/postgres-dynamic-import: the driver is imported by the two database modules of
//   services/api only, and statically;
// - trace/gateway-constant-sql (./rules/gateway-constant-sql.js).
// All but the last are ESLint's own rules under `trace/` names (./rules/index.js), so scripts/check-boundaries.mjs
// rule 6 refuses an eslint-disable comment for them too, and no comment changes a rule inside the gateway. Tests are
// exempt; the Env declaration may name every binding.
// The patterns match a binding and its local-only connection-string twin, whose full name this package may not hold
// (check-boundaries rule 1).

const EXT = '{js,mjs,cjs,ts,mts,cts,tsx,jsx}';
const API = 'services/api/src';
const GATEWAY = `${API}/modules/candidate-gateway`;
const CANDIDATE = `${API}/modules/candidate`;

const GATEWAY_DB = `${GATEWAY}/db.ts`;
const LINK_OPENER = `${CANDIDATE}/candidate-rpc.ts`;
const TESTS = [`**/*.test.${EXT}`, `**/*.test-helpers.${EXT}`];

/** The names of candidate/token.ts the gateway may import: the verifier and its caps, never the signer. */
const VERIFIER_NAMES = [
  'verifyCandidateToken',
  'parsePublicJwks',
  'VerifyKeys',
  'VerifiedClaims',
  'CandidateTokenTyp',
  'LOBBY_VERIFY_CAP_SECONDS',
  'SESSION_TTL_CAP_SECONDS',
  'IAT_SKEW_SECONDS',
];

/**
 * no-restricted-syntax selectors for a binding name in code: an identifier, a string or a template's constant text.
 * @param {string} pattern
 * @param {string} message
 */
const namesOf = (pattern, message) => {
  const re = `/^(?:${pattern})$/`;
  return [`Identifier[name=${re}]`, `Literal[value=${re}]`, `TemplateElement[value.raw=${re}]`].map(
    (selector) => ({ selector, message }),
  );
};

const CANDIDATE_NAMES = namesOf(
  'API_CANDIDATE_DB(?:_URL)?',
  'Only modules/candidate-gateway/db.ts reads the candidate gateway login (m3a A-16).',
);
const LINK_NAMES = namesOf(
  'API_LINK_DB(?:_URL)?',
  'Only modules/candidate/candidate-rpc.ts reads the link login (m3a SEC2-6).',
);

const NARROW_ENV = 'The candidate gateway takes Pick<Env, …> of the names it needs (m3a §4.4 (d)).';
const PICKED =
  "TSTypeReference[typeName.name='Pick'] > TSTypeParameterInstantiation > TSTypeReference";
const GATEWAY_SYNTAX = [
  ...namesOf(
    // trace_api's login, and any private key (the token signer's).
    'API_DB(?:_URL)?|\\w*PRIVATE\\w*',
    'The candidate gateway holds no other credential (m3a §4.4 (d)).',
  ),
  { selector: `TSTypeReference[typeName.name='Env']:not(${PICKED})`, message: NARROW_ENV },
  { selector: "TSQualifiedName[right.name='Env']", message: NARROW_ENV },
  { selector: "TSInterfaceHeritage[expression.name='Env']", message: NARROW_ENV },
  {
    selector: 'ImportExpression',
    message: 'No dynamic import in the candidate gateway: its imports are checked by name.',
  },
];

const POSTGRES_ONLY =
  'Only the two database modules of services/api import the driver, statically (m3a §4.4 (d)).';
/** `postgres` or a file inside it (the escape is a slash, which would end the selector's regex). */
const POSTGRES_RE = '/^postgres(?:\\u002F|$)/';

/** @type {import('eslint').Linter.Config[]} */
export const gatewayConfig = [
  // A disable comment changes nothing here; check-boundaries rule 6 reads the text and can miss one.
  {
    files: [`${GATEWAY}/**/*.${EXT}`],
    ignores: TESTS,
    linterOptions: { noInlineConfig: true },
  },
  // trace/gateway-names: four disjoint places.
  {
    files: [`{apps,packages,workers,services,e2e}/**/*.${EXT}`],
    ignores: [...TESTS, 'packages/config/**', `${CANDIDATE}/env.ts`, LINK_OPENER, `${GATEWAY}/**`],
    rules: { 'trace/gateway-names': ['error', ...CANDIDATE_NAMES, ...LINK_NAMES] },
  },
  {
    files: [LINK_OPENER],
    rules: { 'trace/gateway-names': ['error', ...CANDIDATE_NAMES] },
  },
  {
    files: [`${GATEWAY}/**/*.${EXT}`],
    ignores: [...TESTS, GATEWAY_DB],
    rules: {
      'trace/gateway-names': ['error', ...GATEWAY_SYNTAX, ...CANDIDATE_NAMES, ...LINK_NAMES],
    },
  },
  {
    files: [GATEWAY_DB],
    rules: { 'trace/gateway-names': ['error', ...GATEWAY_SYNTAX, ...LINK_NAMES] },
  },
  {
    files: [`${GATEWAY}/**/*.${EXT}`],
    ignores: TESTS,
    rules: {
      'trace/gateway-constant-sql': 'error',
      'trace/gateway-imports': [
        'error',
        {
          paths: [{ name: 'cloudflare:workers', message: NARROW_ENV }],
          patterns: [
            {
              regex: '(?:^|/)candidate/token(?:\\.[jt]s)?$',
              allowImportNames: VERIFIER_NAMES,
              message: 'The candidate gateway verifies tokens; it never signs them (m3a §4.4 (d)).',
            },
            {
              regex: '(?:^|/)candidate/api-db(?:\\.[jt]s)?$',
              message: 'The candidate gateway never reaches trace_api’s database (m3a §4.4 (d)).',
            },
            {
              regex: '\\.test(?:-helpers)?(?:\\.[cm]?[jt]sx?)?$',
              message: 'No rule checks a test file: gateway code never imports one.',
            },
            {
              // `/./`, `//`, or `..` after a folder name
              regex: '/\\.?/|[^./]/(?:.*/)?\\.\\.(?:/|$)',
              message: 'Write the path plainly: the gateway’s imports are checked by their text.',
            },
          ],
        },
      ],
    },
  },
  {
    files: [`${API}/**/*.${EXT}`],
    ignores: [...TESTS, `${CANDIDATE}/api-db.ts`, GATEWAY_DB],
    rules: {
      'trace/postgres-import': [
        'error',
        {
          paths: [{ name: 'postgres', message: POSTGRES_ONLY }],
          patterns: [{ regex: '^postgres/', message: POSTGRES_ONLY }],
        },
      ],
    },
  },
  {
    files: [`services/api/**/*.${EXT}`],
    ignores: TESTS,
    rules: {
      'trace/postgres-dynamic-import': [
        'error',
        ...[
          `ImportExpression[source.value=${POSTGRES_RE}]`,
          `ImportExpression > TemplateLiteral > TemplateElement[value.raw=${POSTGRES_RE}]`,
        ].map((selector) => ({ selector, message: POSTGRES_ONLY })),
      ],
    },
  },
];

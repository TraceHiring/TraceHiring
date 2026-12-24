// Workspace import boundaries and the rule 1 quality/integrity split (spec specs/m0-foundations.md §10.1).
// eslint-plugin-boundaries 7.2.0: elements classify folders, files classify quality/integrity/tooling code,
// and `boundaries/dependencies` allows only the listed edges (default: disallow).
// Fail closed: every linted file must be classified (`no-unknown-files`) and every local import must
// land in a known element (`no-unknown-dependencies`), so a directory import, an import of a root file,
// a `#subpath` or a path through node_modules can never slip past as "unknown".
import { createRequire } from 'node:module';
import boundaries from 'eslint-plugin-boundaries';

const require = createRequire(import.meta.url);

/** Package name → workspace folder (spec §2). The resolver maps `@trace/*` imports through this. */
export const workspacePackages = {
  '@trace/candidate': 'apps/candidate',
  '@trace/recruiter': 'apps/recruiter',
  '@trace/config': 'packages/config',
  '@trace/shared': 'packages/shared',
  '@trace/ui': 'packages/ui',
  '@trace/vendors': 'packages/vendors',
  '@trace/band-engine': 'packages/band-engine',
  '@trace/item-variants': 'packages/item-variants',
  '@trace/item-delivery': 'packages/item-delivery',
  '@trace/scoring': 'packages/scoring',
  '@trace/integrity-derive': 'packages/integrity-derive',
  '@trace/capture': 'packages/capture',
  '@trace/jpeg-check': 'packages/jpeg-check',
  '@trace/pii-crypto': 'packages/pii-crypto',
  '@trace/db-types': 'packages/db-types',
  '@trace/workers-http': 'packages/workers-http',
  '@trace/edge': 'workers/edge',
  '@trace/jobs': 'workers/jobs',
  '@trace/api': 'services/api',
  '@trace/e2e': 'e2e',
};

const resolverPath = require.resolve('./resolver.cjs');
/** @type {{ UNMAPPED_DIR: string }} */
const { UNMAPPED_DIR } = require('./resolver.cjs');

/** Element types (folders), anchored at the repo root (`partialMatch: false`). */
const elements = [
  { type: 'apps', pattern: 'apps/*' },
  { type: 'ui', pattern: 'packages/ui' },
  { type: 'shared', pattern: 'packages/shared' },
  { type: 'vendors', pattern: 'packages/vendors' },
  { type: 'db-types', pattern: 'packages/db-types' },
  // Pure integrity band engine (specs/d1-demo-slice.md §5.2): imports nothing, not even @trace/shared. Only
  // integrity files, services/api and the recruiter app may import it; quality files never (rule 1).
  { type: 'band-engine', pattern: 'packages/band-engine' },
  // M1 pure packages (specs/m1-test-authoring.md §11.3 A1): parameterised variants (§6.3; the api generates them)
  // and section draws (§6.5; the edge SessionDO and the api's publish check). They import only @trace/shared; the
  // candidate app never draws (the server holds the truth).
  { type: 'item-variants', pattern: 'packages/item-variants' },
  { type: 'item-delivery', pattern: 'packages/item-delivery' },
  // M4 and M5 pure packages (specs/m4-capture-integrity.md §12.2). scoring: the arithmetic of Answer Quality, for quality files
  // and services/api. integrity-derive: evidence to signals, and jpeg-check: is a picture blurred; both for integrity files alone.
  // capture: the browser code of the test, for the candidate app alone; it gets its streams handed in.
  { type: 'scoring', pattern: 'packages/scoring' },
  { type: 'integrity-derive', pattern: 'packages/integrity-derive' },
  { type: 'jpeg-check', pattern: 'packages/jpeg-check' },
  { type: 'capture', pattern: 'packages/capture' },
  // M2 contact-data crypto (specs/m2-scheduling-invites.md R5-36, stream B1): normalise, encrypt/decrypt, blind
  // index, hints. Imports only @trace/shared; only services/api and workers/jobs import it, so plaintext contact data
  // exists only in their memory (never the edge, an app or another package).
  { type: 'pii-crypto', pattern: 'packages/pii-crypto' },
  // Playwright end-to-end package (specs/d1-demo-slice.md §7.2): imports no workspace code; nothing imports it.
  { type: 'e2e', pattern: 'e2e' },
  // Workers-only HTTP helpers (specs/m0b-tenancy.md §1.1 item 9b): never imported by an app or a package.
  { type: 'workers-http', pattern: 'packages/workers-http' },
  { type: 'config', pattern: 'packages/config' },
  { type: 'edge', pattern: 'workers/edge' },
  { type: 'jobs', pattern: 'workers/jobs' },
  { type: 'api', pattern: 'services/api' },
  { type: 'scripts', pattern: 'scripts' },
  { type: 'supabase', pattern: 'supabase' },
  // An `@trace/*` name missing from `workspacePackages`; no policy allows it.
  { type: 'unmapped-workspace', pattern: `${UNMAPPED_DIR}/*` },
].map((element) => ({ ...element, partialMatch: false }));

/** Every element type except config: what a tooling config may never import. */
const NOT_CONFIG = elements.map((e) => e.type).filter((type) => type !== 'config');

/** Every element the candidate gateway may not import (m3a §4.4 (d)); its own files are allowed back by name. */
const GATEWAY_ELEMENTS = new Set(['shared', 'workers-http', 'db-types']);
const NOT_SHARED = elements.map((e) => e.type).filter((type) => !GATEWAY_ELEMENTS.has(type));

/** Rule 1 (CLAUDE.md): the roots under which quality and integrity code must stay apart. */
const RULE1_ROOTS = '{services/api/src/modules,workers/jobs/src}';

const CANDIDATE_GATEWAY = 'services/api/src/modules/candidate-gateway';

const CONFIG_EXT = '{,.{js,mjs,cjs,ts,mts,cts}}';

const files = [
  // The api's two report card modules are the two sides as well (d1 §6.2, L-19): report-quality and
  // report-integrity import neither each other nor any neutral module.
  {
    category: 'quality',
    pattern: [
      `${RULE1_ROOTS}/**/quality/**`,
      'services/api/src/modules/report-quality/**',
      'workers/jobs/src/{grading,transcribe}/**',
    ],
  },
  {
    category: 'integrity',
    pattern: [
      `${RULE1_ROOTS}/**/integrity/**`,
      'services/api/src/modules/report-integrity/**',
      'workers/jobs/src/{similarity,media-check}/**',
    ],
  },
  // M3a §4.4 (d) (specs/m3a-session-authority.md): the candidate gateway of services/api, its one public file, and the
  // three files of modules/candidate it may import (the token verifier; ./gateway.js keeps the signer out by name).
  { category: 'candidate-gateway', pattern: `${CANDIDATE_GATEWAY}/**` },
  { category: 'candidate-gateway-entry', pattern: `${CANDIDATE_GATEWAY}/index{,.ts,.js}` },
  { category: 'candidate-gateway-test', pattern: `${CANDIDATE_GATEWAY}/**/*.test{,.ts}` },
  {
    category: 'candidate-gateway-import',
    pattern: 'services/api/src/modules/candidate/{token,encoding,errors}{,.ts,.js}',
  },
  // The recruiter app reads the rule table labels, so it may import @trace/band-engine (d1 §7.4, R-19).
  { category: 'recruiter-app', pattern: 'apps/recruiter/**' },
  // Only the candidate app records a test (@trace/capture).
  { category: 'candidate-app', pattern: 'apps/candidate/**' },
  // Build tooling: root config files (classified only by this category; elements match folders)
  // and each workspace's vite/vitest/eslint config.
  {
    category: 'tooling',
    pattern: [`*.config${CONFIG_EXT}`, `*/*/{vite,vitest,eslint}.config${CONFIG_EXT}`],
  },
];

/** @param {string | string[]} type */
const element = (type) => ({ element: { type } });
/** @param {string} category */
const fileIn = (category) => ({ file: { categories: category } });
const internal = { relationship: { to: 'internal' } };

/** The packages that work out one side's result. */
const RESULT_PACKAGES = {
  quality: ['scoring'],
  integrity: ['band-engine', 'integrity-derive', 'jpeg-check'],
};

/**
 * Rule 1 for one side: files in `side` may import only files of the same side in the same host,
 * plus shared/vendors/db-types and npm/Node packages (externals are never checked). Any other local
 * file, including neutral code in the same module tree, could re-export the other side (a bridge).
 * @param {'quality' | 'integrity'} side
 */
const rule1 = (side) => [
  // Each side has result packages of its own and never the other's, even inside services/api where an element-level allow above
  // would otherwise let it through (d1 §5.1: the quality/** wall).
  {
    from: fileIn(side),
    disallow: { to: element(RESULT_PACKAGES[side === 'quality' ? 'integrity' : 'quality']) },
    message: `Rule 1: ${side} code may not import a result package of the other side.`,
  },
  { from: fileIn(side), allow: { to: element(RESULT_PACKAGES[side]) } },
  {
    from: fileIn(side),
    disallow: { to: element(['api', 'jobs']) },
    message: `Rule 1: ${side} code may import only other ${side} files and shared packages.`,
  },
  {
    from: fileIn(side),
    allow: { to: fileIn(side), dependency: internal },
  },
];

/**
 * M3a §4.4 (d): services/api files import the candidate gateway only through its index file; the gateway's own code
 * imports its own files, three named files of modules/candidate and shared packages, so no neutral file can bridge it
 * to another login or to the signer. Its tests may import any api file.
 */
const candidateGateway = [
  {
    from: element('api'),
    disallow: { to: fileIn('candidate-gateway') },
    message: 'Import the candidate gateway through its index file only (m3a §4.4 (d)).',
  },
  {
    from: element('api'),
    allow: { to: fileIn('candidate-gateway-entry'), dependency: internal },
  },
  {
    from: fileIn('candidate-gateway'),
    disallow: { to: element(NOT_SHARED) },
    message: 'The candidate gateway imports only its own files and shared packages (m3a §4.4 (d)).',
  },
  {
    from: fileIn('candidate-gateway-test'),
    allow: { to: element('api'), dependency: internal },
  },
  {
    from: fileIn('candidate-gateway'),
    allow: {
      to: fileIn('candidate-gateway'),
      dependency: internal,
    },
  },
  {
    from: fileIn('candidate-gateway'),
    allow: { to: fileIn('candidate-gateway-import'), dependency: internal },
  },
];

const policies = [
  // Files inside one element may import each other (checkInternals is on for rule 1).
  { allow: { dependency: internal } },
  { from: element('apps'), allow: { to: element(['ui', 'shared', 'db-types']) } },
  {
    from: element(['edge', 'jobs', 'api']),
    allow: { to: element(['shared', 'vendors', 'db-types', 'workers-http']) },
  },
  { from: element('workers-http'), allow: { to: element('shared') } },
  { from: element('ui'), allow: { to: element('shared') } },
  { from: element('vendors'), allow: { to: element('shared') } },
  // band-engine: services/api and the recruiter app read it; workers/jobs only through integrity files
  // (rule1('integrity') below), so neutral jobs code, edge and the other apps cannot.
  { from: element('api'), allow: { to: element('band-engine') } },
  { from: fileIn('recruiter-app'), allow: { to: element('band-engine') } },
  { from: element(['item-variants', 'item-delivery']), allow: { to: element('shared') } },
  { from: element('api'), allow: { to: element(['item-variants', 'item-delivery']) } },
  { from: element('edge'), allow: { to: element('item-delivery') } },
  { from: element(['scoring', 'integrity-derive', 'capture']), allow: { to: element('shared') } },
  { from: element('integrity-derive'), allow: { to: element('band-engine') } },
  { from: element('api'), allow: { to: element('scoring') } },
  { from: fileIn('candidate-app'), allow: { to: element('capture') } },
  { from: element('pii-crypto'), allow: { to: element('shared') } },
  { from: element(['api', 'jobs']), allow: { to: element('pii-crypto') } },
  // shared, db-types, band-engine, jpeg-check, e2e, config, scripts and supabase import no other element.
  // Nothing allows importing an app, a Worker or a service.
  // Before rule 1, so that rule 1 wins inside services/api.
  ...candidateGateway,
  ...rule1('quality'),
  ...rule1('integrity'),
  // Tooling configs may import only @trace/config and their own workspace's tooling files. Last, so it wins.
  {
    from: fileIn('tooling'),
    disallow: { to: element(NOT_CONFIG) },
    message: 'Tooling configs may import only @trace/config.',
  },
  { from: fileIn('tooling'), allow: { to: element('config') } },
  { from: fileIn('tooling'), allow: { to: fileIn('tooling'), dependency: internal } },
];

/**
 * Flat-config block for the boundary checks.
 * @param {string} rootPath absolute repo root; element and file patterns are relative to it
 * @returns {import('eslint').Linter.Config}
 */
export function boundariesConfig(rootPath) {
  return {
    files: ['**/*.{js,mjs,cjs,ts,mts,cts,tsx,jsx}'],
    plugins: { boundaries },
    settings: {
      'boundaries/root-path': rootPath,
      'boundaries/elements': elements,
      'boundaries/files': files,
      'boundaries/legacy-templates': false,
      'import/resolver': { [resolverPath]: { rootPath, packages: workspacePackages } },
    },
    rules: {
      'boundaries/dependencies': ['error', { default: 'disallow', checkInternals: true, policies }],
      'boundaries/no-unknown-dependencies': ['error', { require: 'element' }],
      'boundaries/no-unknown-files': 'error',
    },
  };
}

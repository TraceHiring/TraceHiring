#!/usr/bin/env node
// Operator script: the live check of the candidate-token key ids (specs/m3a-session-authority.md A-20, SEC2-3;
// docs/infra/candidate-token-keys.md). Run after every staging deploy, rollback and key change:
//   node scripts/ops/candidate-key-probe.mjs --env staging [--retired <kid>] [--expect-signing <kid>] [--ships <list>]
// The api signs candidate tokens with one private key; the edge and the api each verify with a public list. A
// dashboard rollback, or a key set before its list is live, breaks every candidate login without any deploy check
// seeing it, so this reads the two public /health routes (`kids` of both, `signingKid` of the api) and exits 1 unless
// both Workers verify with the same kids and those hold the kid the api signs with. It compares key ids only, so a
// wrong public key under a right kid is not seen here. No credential, two GETs to the pinned staging origins; a body
// is never printed.
// --retired         also fails while that kid is live on either Worker (after an exposed key)
// --expect-signing  also fails unless the api signs with that kid (before the last deploy of a rotation)
// --ships           before a deploy that changes the list: fails unless the public list about to ship (its JSON, or `-`
//                   to read it from stdin) holds the kid the api signs with now. It judges that list, not what is live,
//                   so a deploy that repairs a mismatch may go on.
// Exit codes: 0 the kids match, 1 they do not or a Worker cannot be read, 2 bad arguments (nothing was called).
import { API_STAGING_ORIGIN } from '../check-deploy-vars.mjs';
import { MAX_LIVE_KIDS, isCandidateKid } from '../lib/candidate-kids.mjs';
import { isEntryPoint } from '../lib/cli.mjs';
import { line, parseFlags, realDeps } from './lib.mjs';

const TAG = 'candidate-key-probe';
const TIMEOUT_MS = 15_000;
const MAX_BODY_CHARS = 10_000;
const OPTIONS = {
  env: { type: 'string' },
  retired: { type: 'string' },
  'expect-signing': { type: 'string' },
  ships: { type: 'string' },
};

/** One kid or two, each a kid, none twice. */
const isKidList = (kids) =>
  Array.isArray(kids) &&
  kids.length >= 1 &&
  kids.length <= MAX_LIVE_KIDS &&
  kids.every(isCandidateKid) &&
  new Set(kids).size === kids.length;

/** The kids of a CANDIDATE_TOKEN_PUBLIC_JWK value, or null when it is not one. */
function kidsOfList(text) {
  let list = null;
  try {
    list = JSON.parse(text.replace(/^\ufeff/, ''));
  } catch {
    // null below
  }
  if (!Array.isArray(list)) return null;
  const isPublic = (k) => k !== null && typeof k === 'object' && !Object.hasOwn(k, 'd');
  const kids = list.map((k) => (isPublic(k) ? k.kid : undefined));
  return isKidList(kids) ? kids : null;
}

/** The public origins of the two staging Workers that know a key (docs/infra/environments.md). */
export const STAGING_ORIGINS = Object.freeze({
  edge: 'https://trace-edge-staging.abhayraj.workers.dev',
  api: API_STAGING_ORIGIN,
});

/** One Worker's /health → `{ kids, signingKid }` or `{ problem }` (value-free: a fixed message or an HTTP status). */
async function readWorker(deps, service) {
  let text;
  try {
    const res = await deps.fetch(`${STAGING_ORIGINS[service]}/health`, {
      method: 'GET',
      redirect: 'error',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status !== 200) return { problem: `${service}: HTTP ${Number(res.status)}` };
    text = await res.text();
  } catch {
    return { problem: `${service}: /health cannot be read (network, timeout or a redirect)` };
  }
  let body = null;
  try {
    if (text.length <= MAX_BODY_CHARS) body = JSON.parse(text);
  } catch {
    // reported below
  }
  if (body === null || typeof body !== 'object' || body.service !== service) {
    return { problem: `${service}: /health is not the expected JSON` };
  }
  const { kids, signingKid } = body;
  if (!isKidList(kids)) {
    return { problem: `${service}: reports no valid list of kids` };
  }
  if (service === 'api' && !isCandidateKid(signingKid)) {
    return { problem: 'api: reports no signing kid' };
  }
  return { kids, signingKid };
}

/** What both Workers report now: `{ ok: true, edgeKids, apiKids, signingKid }` or `{ ok: false, problems }`. */
export async function readLiveKids(deps) {
  const edge = await readWorker(deps, 'edge');
  const api = await readWorker(deps, 'api');
  const problems = [edge.problem, api.problem].filter((p) => p !== undefined);
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, edgeKids: edge.kids, apiKids: api.kids, signingKid: api.signingKid };
}

/** The rules of A-20 on what is live, both ways; an empty list when they hold. Kids are public and may be named. */
export function kidMismatches({ edgeKids, apiKids, signingKid }) {
  const out = [];
  if ([...edgeKids].sort().join() !== [...apiKids].sort().join()) {
    out.push(
      `edge and api report different kids (edge ${edgeKids.join(', ')}; api ${apiKids.join(', ')})`,
    );
  }
  if (!edgeKids.includes(signingKid)) {
    out.push(
      `the edge does not accept the kid the api signs with (${signingKid}): every candidate token fails`,
    );
  }
  if (!apiKids.includes(signingKid)) {
    out.push(`the api does not accept the kid it signs with (${signingKid})`);
  }
  return out;
}

/** What the options ask of what is live; an empty list when it holds. */
function optionProblems({ edgeKids, apiKids, signingKid }, { retired, expected, shipped }) {
  const out = [];
  const where = [edgeKids.includes(retired) && 'edge', apiKids.includes(retired) && 'api'];
  const still = where.filter((w) => w !== false);
  if (still.length > 0) {
    out.push(`the retired key ${retired} is still accepted by ${still.join(', ')}`);
  }
  if (retired === signingKid) out.push(`the retired key ${retired} is what the api signs with`);
  if (expected !== undefined && expected !== signingKid) {
    out.push(`the api signs with ${signingKid}, not ${expected}`);
  }
  if (shipped !== undefined && !shipped.includes(signingKid)) {
    out.push(
      `the api signs with ${signingKid}, which is not in the list about to ship: every login would fail after that deploy`,
    );
  }
  return out;
}

/** Returns the exit code: 0 match, 1 mismatch or unreadable, 2 bad arguments. */
export async function main({ argv, deps = { ...realDeps(), readStdin } }) {
  const refuse = (text) => {
    line(deps.stderr, `${TAG}: ${text} (nothing was called)`);
    return 2;
  };
  let flags;
  try {
    flags = parseFlags(argv, OPTIONS);
  } catch {
    flags = {};
  }
  if (flags.env !== 'staging') return refuse('use --env staging');
  const { retired, 'expect-signing': expected, ships } = flags;
  if ([retired, expected].some((kid) => kid !== undefined && !isCandidateKid(kid))) {
    return refuse('--retired and --expect-signing take a key id, such as d1-2026-12');
  }
  let shipped;
  if (ships !== undefined) {
    shipped = kidsOfList(ships === '-' ? await deps.readStdin() : ships);
    if (shipped === null) {
      return refuse('--ships takes the JSON of CANDIDATE_TOKEN_PUBLIC_JWK, or - to read it');
    }
  }
  const live = await readLiveKids(deps);
  const problems = live.ok
    ? [
        ...(shipped === undefined ? kidMismatches(live) : []),
        ...optionProblems(live, { retired, expected, shipped }),
      ]
    : live.problems;
  if (problems.length > 0) {
    for (const p of problems) line(deps.stderr, `${TAG}: ${p}`);
    line(deps.stderr, `${TAG}: what to do: docs/infra/candidate-token-keys.md`);
    return 1;
  }
  line(
    deps.stdout,
    shipped === undefined
      ? `${TAG}: OK (edge and api accept ${live.apiKids.join(', ')}; the api signs with ${live.signingKid})`
      : `${TAG}: OK to ship ${shipped.join(', ')}: the api signs with ${live.signingKid}`,
  );
  return 0;
}

/** All of stdin, as text. */
async function readStdin() {
  let text = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
  return text;
}

if (isEntryPoint(import.meta.url)) {
  process.exitCode = await main({ argv: process.argv.slice(2) });
}

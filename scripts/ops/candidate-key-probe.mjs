#!/usr/bin/env node
// Operator script: the live check of the candidate-token key ids (specs/m3a-session-authority.md A-20, SEC2-3;
// docs/infra/candidate-token-keys.md). Run after every staging deploy, rollback and key change:
//   node scripts/ops/candidate-key-probe.mjs --env staging
// The api signs candidate tokens with one private key; the edge and the api each verify with a public list. A
// dashboard rollback, or a key set before its list is live, breaks every candidate login without any deploy check
// seeing it, so this reads the two public /health routes (`kids` of both, `signingKid` of the api) and exits 1 unless
// both Workers verify with the same kids and those hold the kid the api signs with. It compares key ids only, so a
// wrong public key under a right kid is not seen here. No credential, two GETs to the pinned staging origins; a body
// is never printed.
// Exit codes: 0 the kids match, 1 they do not or a Worker cannot be read, 2 bad arguments (nothing was called).
import { API_STAGING_ORIGIN } from '../check-deploy-vars.mjs';
import { MAX_LIVE_KIDS, isCandidateKid } from '../lib/candidate-kids.mjs';
import { isEntryPoint } from '../lib/cli.mjs';
import { line, parseFlags, realDeps } from './lib.mjs';

const TAG = 'candidate-key-probe';
const TIMEOUT_MS = 15_000;
const MAX_BODY_CHARS = 10_000;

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
  if (
    !Array.isArray(kids) ||
    kids.length < 1 ||
    kids.length > MAX_LIVE_KIDS ||
    !kids.every(isCandidateKid) ||
    new Set(kids).size !== kids.length
  ) {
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

/** Returns the exit code: 0 match, 1 mismatch or unreadable, 2 bad arguments. */
export async function main({ argv, deps = realDeps() }) {
  let flags;
  try {
    flags = parseFlags(argv, { env: { type: 'string' } });
  } catch {
    flags = {};
  }
  if (flags.env !== 'staging') {
    line(deps.stderr, `${TAG}: use --env staging (nothing was called)`);
    return 2;
  }
  const live = await readLiveKids(deps);
  const problems = live.ok ? kidMismatches(live) : live.problems;
  if (problems.length > 0) {
    for (const p of problems) line(deps.stderr, `${TAG}: ${p}`);
    line(deps.stderr, `${TAG}: what to do: docs/infra/candidate-token-keys.md`);
    return 1;
  }
  line(
    deps.stdout,
    `${TAG}: OK (edge and api accept ${live.apiKids.join(', ')}; the api signs with ${live.signingKid})`,
  );
  return 0;
}

if (isEntryPoint(import.meta.url)) {
  process.exitCode = await main({ argv: process.argv.slice(2) });
}

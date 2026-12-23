#!/usr/bin/env node
// Operator script: a new candidate-token signing key for staging, the private half never on disk
// (specs/m3a-session-authority.md A-20, SEC2-3; the whole procedure is docs/infra/candidate-token-keys.md).
//   node scripts/ops/candidate-key-new.mjs --env staging --kid d1-YYYY-MM[-x] [--exposed]
// Run by the founder, in a terminal, with wrangler logged in. It
//   1. checks that the api Worker exists (`wrangler secret put` would otherwise create an empty draft Worker) and that
//      both Workers report one live kid, which is not --kid;
//   2. generates an ES256 pair in memory, self-tests it and prints the public JWK only;
//   3. waits. The api starts to sign with the new key the moment the secret is set, so both Workers must accept the
//      new kid first: the operator deploys [current, new] while this window stays open, then types the kid. The
//      script reads /health of both Workers itself and asks again until both list the kid;
//   4. pipes the private JWK to `pnpm exec wrangler secret put CANDIDATE_TOKEN_PRIVATE_JWK --env staging` in
//      services/api, on stdin, and waits until the api reports that it signs with the new kid.
// --exposed is for one case: the api signs with an exposed key that the edge no longer accepts, or must not. It starts
// in that broken state and asks for a list of the new key alone, so that no deploy brings the exposed key back.
// The private key is never printed, logged, written to a file, or passed in an argument or an environment variable,
// and no wrangler output is shown. `quit`, the end of input or a closed window drops it; nothing has changed then.
// Exit codes: 0 the key is set and live, 1 dropped, failed or not seen live, 2 bad arguments or a refusal (nothing
// changed).
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { WORKER_DIRS, parseSecretList } from '../check-staging-secrets.mjs';
import { isCandidateKid } from '../lib/candidate-kids.mjs';
import { isEntryPoint } from '../lib/cli.mjs';
import { kidMismatches, readLiveKids } from './candidate-key-probe.mjs';
import { generateJwks, selfTest } from './candidate-token-key.mjs';
import { line, parseFlags, runWrangler } from './lib.mjs';

const TAG = 'candidate-key-new';
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SECRET = 'CANDIDATE_TOKEN_PRIVATE_JWK';
const RUNBOOK = 'docs/infra/candidate-token-keys.md';
const OPTIONS = {
  env: { type: 'string' },
  kid: { type: 'string' },
  exposed: { type: 'boolean' },
};
/** A-20: the 18,000 s session cap (M3b B-14) plus 60 s of clock skew, after which no token of the old key is still alive. */
const OLD_KEY_WAIT_S = 18_060;
/** How long the new secret may take to reach the api after the put: 24 reads, 5 s apart. */
const LIVE_READS = 24;
const LIVE_READ_GAP_MS = 5_000;

/** Returns the exit code (see the header). */
export async function main({ argv, deps = realScriptDeps() }) {
  const say = (text) => line(deps.stdout, text);
  const warn = (text) => line(deps.stderr, `${TAG}: ${text}`);
  const fail = (code, text) => {
    warn(text);
    return code;
  };

  let flags;
  try {
    flags = parseFlags(argv, OPTIONS);
  } catch {
    return fail(2, 'unknown or malformed argument');
  }
  const { kid, exposed = false } = flags;
  if (flags.env !== 'staging' || !isCandidateKid(kid)) {
    return fail(
      2,
      'use --env staging --kid d1-YYYY-MM, or d1-YYYY-MM-x for a second key in one month',
    );
  }
  if (!deps.isTty) {
    return fail(2, 'run this in a terminal: it waits for you before it changes anything');
  }

  // 1. What is there now. Nothing is generated before this passes.
  const apiDir = join(deps.repoRoot ?? REPO_ROOT, WORKER_DIRS.api);
  const list = ['secret', 'list', '--env', 'staging', '--format', 'json'];
  const listed = runWrangler(deps, apiDir, list);
  if (listed.error || listed.status !== 0 || parseSecretList(listed.stdout).error) {
    return fail(
      2,
      'wrangler cannot list the secrets of trace-api-staging; check `pnpm exec wrangler whoami`. Nothing was changed',
    );
  }
  const before = await readLiveKids(deps);
  if (!before.ok) {
    for (const p of before.problems) warn(p);
    return fail(2, `repair what is live first (${RUNBOOK}). Nothing was changed`);
  }
  if ([...before.edgeKids, ...before.apiKids, before.signingKid].includes(kid)) {
    return fail(2, `the kid ${kid} is already live; choose another. Nothing was changed`);
  }
  const problems = exposed ? [] : kidMismatches(before);
  if (problems.length > 0) {
    for (const p of problems) warn(p);
    return fail(
      2,
      `repair what is live first (${RUNBOOK}, "When something is wrong"). If the api signs with an exposed key, never deploy a list with that key: use --exposed. Nothing was changed`,
    );
  }
  if (before.apiKids.length > 1 && !exposed) {
    return fail(
      2,
      `two keys are already live (${before.apiKids.join(', ')}); finish that rotation first, or follow "Emergency" if one of them is exposed (${RUNBOOK}). Nothing was changed`,
    );
  }

  // 2. The pair, in memory only.
  const subtle = deps.subtle ?? globalThis.crypto.subtle;
  let jwks;
  try {
    jwks = await generateJwks(subtle, kid);
    if (!(await selfTest(subtle, jwks.privateJwk, jwks.publicJwk))) jwks = undefined;
  } catch {
    jwks = undefined;
  }
  if (jwks === undefined) return fail(1, 'generating the key pair failed; nothing was changed');

  say(`${TAG}: generated ${kid}. The private key is only in this window's memory: keep it open.`);
  say('The public JWK (safe to share):');
  say(JSON.stringify(jwks.publicJwk));
  say('');
  say('Now, from another window:');
  say('  1. set the GitHub variable CANDIDATE_TOKEN_PUBLIC_JWK (environment staging) to');
  if (exposed) {
    say('     a list of only the line above, inside [ and ]');
    say(`     and CANDIDATE_TOKEN_KID to ${kid}`);
    say('     and RELOGIN_AMNESTY_UNTIL as the runbook says under "Emergency"');
  } else {
    say(`     the list [<the ${before.signingKid} key it holds now>, <the line above>]`);
    say(`     and leave CANDIDATE_TOKEN_KID at ${before.signingKid}`);
  }
  say('  2. run the staging deploy and wait until it is green (edge and api both at 100 %)');
  say(`  3. come back here (the steps in full: ${RUNBOOK})`);

  // 3. Both Workers must accept the new kid before the api signs with it.
  for (;;) {
    const answer = await deps.ask(`Type ${kid} when the deploy is live, or quit: `);
    if (answer === null || answer.trim() === 'quit') {
      return fail(
        1,
        exposed
          ? 'stopped: the new key is dropped and nothing was changed by this script. The exposed key is still set: start again, with another kid'
          : 'stopped: the new key is dropped and nothing was changed by this script. If a list with the new key is already deployed, deploy it again without that key',
      );
    }
    if (answer.trim() !== kid) continue;
    const live = await readLiveKids(deps);
    if (!live.ok) {
      for (const p of live.problems) warn(p);
      continue;
    }
    const missing = [
      ['edge', live.edgeKids],
      ['api', live.apiKids],
    ].filter(([, kids]) => !kids.includes(kid) || (exposed && kids.length > 1));
    if (missing.length === 0) break;
    for (const [worker] of missing) {
      warn(`${worker} does not accept ${exposed ? 'only ' : ''}${kid} yet`);
    }
  }

  // 4. The private half, on stdin only.
  const put = runWrangler(
    deps,
    apiDir,
    ['secret', 'put', SECRET, '--env', 'staging'],
    JSON.stringify(jwks.privateJwk),
  );
  if (put.error || put.status !== 0) {
    return fail(
      1,
      `setting ${SECRET} on trace-api-staging failed, and the new key is dropped. Run \`node scripts/ops/candidate-key-probe.mjs --env staging\` and follow "A failed secret put" in ${RUNBOOK}`,
    );
  }
  // The secret reaches the api a little after the put. Until it does, a list without the old key breaks every login.
  const isLive = async () => {
    const live = await readLiveKids(deps);
    return live.ok && live.signingKid === kid;
  };
  for (let reads = 1; !(await isLive()); reads += 1) {
    if (reads === LIVE_READS) {
      return fail(
        1,
        `the secret is set, but the api does not report that it signs with ${kid} yet; do not deploy ${kid} alone. In a few minutes run \`node scripts/ops/candidate-key-probe.mjs --env staging --expect-signing ${kid}\`: when it passes, go on with the next step of ${RUNBOOK}`,
      );
    }
    await deps.sleep(LIVE_READ_GAP_MS);
  }
  const until = new Date(deps.now() + OLD_KEY_WAIT_S * 1000).toISOString();
  say(`${TAG}: set ${SECRET} on trace-api-staging; new tokens are signed by ${kid}.`);
  say('Next:');
  if (exposed) {
    say(
      `  1. node scripts/ops/candidate-key-probe.mjs --env staging --expect-signing ${kid} --retired ${before.signingKid}`,
    );
    say(`  2. go on with the last two steps of "Emergency" in ${RUNBOOK}`);
    return 0;
  }
  say('  1. node scripts/ops/candidate-key-probe.mjs --env staging');
  say(`  2. set CANDIDATE_TOKEN_KID to ${kid} and put its key first in CANDIDATE_TOKEN_PUBLIC_JWK`);
  say(`  3. planned rotation: wait at least 18,060 s, until ${until}; check with`);
  say(`     node scripts/ops/candidate-key-probe.mjs --env staging --expect-signing ${kid}`);
  say(`     and then deploy ${kid} alone`);
  say(`     key exposed: do not wait; follow "Emergency" in ${RUNBOOK}`);
  return 0;
}

/** The real world; tests pass their own. */
function realScriptDeps() {
  return {
    env: process.env,
    platform: process.platform,
    spawnSync,
    fetch: globalThis.fetch,
    isTty: process.stdin.isTTY === true,
    now: () => Date.now(),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    stdout: process.stdout,
    stderr: process.stderr,
    /** One line from the terminal, or null at the end of input. */
    ask: (question) =>
      new Promise((done) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        rl.once('close', () => done(null));
        rl.question(question, (answer) => {
          done(answer);
          rl.close();
        });
      }),
  };
}

if (isEntryPoint(import.meta.url)) {
  process.exitCode = await main({ argv: process.argv.slice(2) });
}

// D1 staging resources (specs/d1-demo-slice.md §7.1; docs/reviews/D1-security-review-bindings.md
// F5): scripts/ensure-staging-resources.mjs creates the staging R2 buckets and Queues before the
// Workers deploy, only if missing, and never deletes. wrangler is replaced by a fake `run`; no
// Cloudflare call is made.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BUCKETS,
  EXPIRY_RULES,
  QUEUES,
  ensureResources,
  main,
  wranglerRunner,
} from '../ensure-staging-resources.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Every resource, buckets then queues (counts below are derived, so the lists above stay the one pin). */
const N_ALL = BUCKETS.length + QUEUES.length;

const ok = { status: 0, stdout: '', stderr: '' };
const exists = (what) => ({
  status: 1,
  stdout: '',
  stderr: `✘ [ERROR] A request to the Cloudflare API failed.\n  ${what} already exists. [code: 10004]\n`,
});
const fail = { status: 1, stdout: '', stderr: '✘ [ERROR] Authentication error [code: 10000]\n' };
const queueExists = {
  status: 1,
  stdout: '',
  stderr:
    '✘ [ERROR] A request to the Cloudflare API failed.\n  Queue is a duplicate [code: 11009]\n',
};
/** What `wrangler r2 bucket info <name> --json` prints (wrangler 4.149 r2BucketInfoCommand). */
const bucketInfo = (name, location = 'APAC') => ({
  status: 0,
  stdout: `${JSON.stringify({ name, created: '2026-10-16T00:00:00.000Z', location, default_storage_class: 'Standard', object_count: '0', bucket_size: '0 B' })}\n`,
  stderr: '',
});
/** What `wrangler queues info <name>` prints (wrangler 4.149 queuesInfoCommand). */
const queueInfo = (name) => ({
  status: 0,
  stdout: `Queue Name: ${name}\nQueue ID: q-id\nCreated On: 2026-10-16\nNumber of Producers: 0\nNumber of Consumers: 0\n`,
  stderr: '',
});
/** The verb of a fake wrangler call: `r2 bucket <verb>` or `queues <verb>`. */
const verbOf = (args) => (args[2] === 'r2' ? args[4] : args[3]);
/** Every create says "already exists"; every info confirms the resource as asked. */
const existing =
  ({ location = 'APAC', bucketAs, queueAs } = {}) =>
  (args) => {
    if (verbOf(args) === 'create')
      return args[2] === 'r2' ? exists('The bucket you tried to create') : queueExists;
    if (args[2] === 'r2') return bucketInfo(bucketAs ?? args[5], location);
    return queueInfo(queueAs ?? args[4]);
  };

const isRuleCall = (args) => args[2] === 'r2' && args[4] === 'lifecycle';
const NO_RULES = {
  status: 0,
  stdout:
    "Listing lifecycle rules for bucket 'b'...\nThere are no lifecycle rules for bucket 'b'.\n",
  stderr: '',
};
/** What `wrangler r2 bucket lifecycle list` prints (wrangler 4.149 tableFromLifecycleRulesResponse), one block a rule. */
const ruleList = (...rules) => ({
  status: 0,
  stdout: `Listing lifecycle rules for bucket 'b'...\n${rules
    .map(
      ({ name, enabled = 'Yes', prefix, action }) =>
        `name:     ${name}\nenabled:  ${enabled}\nprefix:   ${prefix}\naction:   ${action}`,
    )
    .join('\n\n')}\n`,
  stderr: '',
});
const VOICE_RULE = {
  name: 'voice-parts-3-days',
  prefix: 'voice-parts/',
  action: 'Expire objects after 3 days',
};
const DEFAULT_RULE = {
  name: 'Default Multipart Abort Rule',
  prefix: '(all prefixes)',
  action: 'Abort incomplete multipart uploads after 7 days',
};

/**
 * A fake wrangler that records each call and answers with `answer(args)`. The lifecycle calls are kept apart
 * (`ruleCalls`) and answered by `rules(args)`: by default no rule exists and adding one works.
 */
const recorder = (answer = () => ok, rules = (args) => (args[5] === 'list' ? NO_RULES : ok)) => {
  const calls = [];
  const ruleCalls = [];
  return {
    calls,
    ruleCalls,
    run: (args) => {
      if (isRuleCall(args)) {
        ruleCalls.push(args);
        return rules(args);
      }
      calls.push(args);
      return answer(args);
    },
  };
};

describe('the resource names', () => {
  it('are exactly the staging buckets and queues of spec §7.1 and M1 R5-13', () => {
    expect([...BUCKETS]).toEqual([
      'trace-packages-staging',
      'trace-evidence-staging',
      // M1 R5-13: item images (api writes, edge reads with get/head only).
      'trace-item-media-staging',
    ]);
    // Each DLQ before its queue: the queue's consumer config names it. M1 R5-13 adds the drafting and member
    // provisioning queues, named as D1's mirror queue: <name>-<env> with the DLQ <name>-dlq-<env>.
    expect([...QUEUES]).toEqual([
      'trace-session-mirror-dlq-staging',
      'trace-session-mirror-staging',
      'trace-authoring-dlq-staging',
      'trace-authoring-staging',
      'trace-admin-dlq-staging',
      'trace-admin-staging',
      // M2 R5-9: the messaging queue (max_retries 7 = 8 attempts, then its DLQ).
      'trace-messages-dlq-staging',
      'trace-messages-staging',
      // M4 bridge: the two result sides, integrity (M4) and scoring (M5).
      'trace-integrity-dlq-staging',
      'trace-integrity-staging',
      'trace-scoring-dlq-staging',
      'trace-scoring-staging',
    ]);
  });

  it('are exactly the -staging names in the three wrangler.jsonc files', () => {
    const found = new Set();
    for (const dir of ['workers/edge', 'workers/jobs', 'services/api']) {
      const text = readFileSync(path.join(REPO, dir, 'wrangler.jsonc'), 'utf8');
      for (const m of text.matchAll(/"(?:bucket_name|queue|dead_letter_queue)":\s*"([^"]+)"/g)) {
        if (m[1].endsWith('-staging')) found.add(m[1]);
      }
    }
    expect([...found].sort()).toEqual([...BUCKETS, ...QUEUES].sort());
  });

  it('are frozen', () => {
    expect(Object.isFrozen(BUCKETS)).toBe(true);
    expect(Object.isFrozen(QUEUES)).toBe(true);
  });
});

describe('ensureResources', () => {
  it('creates buckets, then the DLQ, then the queue, with the plan location for buckets', () => {
    const w = recorder();
    const { violations, report } = ensureResources({ run: w.run });
    expect(violations).toEqual([]);
    expect(w.calls).toEqual([
      [
        'exec',
        'wrangler',
        'r2',
        'bucket',
        'create',
        'trace-packages-staging',
        '--location',
        'apac',
      ],
      [
        'exec',
        'wrangler',
        'r2',
        'bucket',
        'create',
        'trace-evidence-staging',
        '--location',
        'apac',
      ],
      [
        'exec',
        'wrangler',
        'r2',
        'bucket',
        'create',
        'trace-item-media-staging',
        '--location',
        'apac',
      ],
      ['exec', 'wrangler', 'queues', 'create', 'trace-session-mirror-dlq-staging'],
      ['exec', 'wrangler', 'queues', 'create', 'trace-session-mirror-staging'],
      ['exec', 'wrangler', 'queues', 'create', 'trace-authoring-dlq-staging'],
      ['exec', 'wrangler', 'queues', 'create', 'trace-authoring-staging'],
      ['exec', 'wrangler', 'queues', 'create', 'trace-admin-dlq-staging'],
      ['exec', 'wrangler', 'queues', 'create', 'trace-admin-staging'],
      ['exec', 'wrangler', 'queues', 'create', 'trace-messages-dlq-staging'],
      ['exec', 'wrangler', 'queues', 'create', 'trace-messages-staging'],
      ['exec', 'wrangler', 'queues', 'create', 'trace-integrity-dlq-staging'],
      ['exec', 'wrangler', 'queues', 'create', 'trace-integrity-staging'],
      ['exec', 'wrangler', 'queues', 'create', 'trace-scoring-dlq-staging'],
      ['exec', 'wrangler', 'queues', 'create', 'trace-scoring-staging'],
    ]);
    expect(report).toHaveLength(N_ALL + EXPIRY_RULES.length);
    expect(report.join('\n')).toMatch(/created/);
  });

  it('treats a confirmed "already exists" as success, so a re-run is idempotent', () => {
    const w = recorder(existing());
    const { violations, report } = ensureResources({ run: w.run });
    expect(violations).toEqual([]);
    expect(report).toHaveLength(N_ALL + EXPIRY_RULES.length);
    expect(report.join('\n')).toMatch(/already exists \(confirmed\)/);
    expect(report.join('\n')).not.toMatch(/: created/);
  });

  // Security review S6 (docs/reviews/D1-security-review-wave0-rest.md): an "exists" answer is
  // confirmed with `wrangler r2 bucket info --json` (name and APAC location) or `wrangler queues
  // info` (its Queue Name line) before it counts as success.
  it('confirms each "exists" answer with exactly one info call per resource', () => {
    const w = recorder(existing());
    ensureResources({ run: w.run });
    expect(w.calls.filter((a) => verbOf(a) === 'info')).toEqual([
      ['exec', 'wrangler', 'r2', 'bucket', 'info', 'trace-packages-staging', '--json'],
      ['exec', 'wrangler', 'r2', 'bucket', 'info', 'trace-evidence-staging', '--json'],
      ['exec', 'wrangler', 'r2', 'bucket', 'info', 'trace-item-media-staging', '--json'],
      ['exec', 'wrangler', 'queues', 'info', 'trace-session-mirror-dlq-staging'],
      ['exec', 'wrangler', 'queues', 'info', 'trace-session-mirror-staging'],
      ['exec', 'wrangler', 'queues', 'info', 'trace-authoring-dlq-staging'],
      ['exec', 'wrangler', 'queues', 'info', 'trace-authoring-staging'],
      ['exec', 'wrangler', 'queues', 'info', 'trace-admin-dlq-staging'],
      ['exec', 'wrangler', 'queues', 'info', 'trace-admin-staging'],
      ['exec', 'wrangler', 'queues', 'info', 'trace-messages-dlq-staging'],
      ['exec', 'wrangler', 'queues', 'info', 'trace-messages-staging'],
      ['exec', 'wrangler', 'queues', 'info', 'trace-integrity-dlq-staging'],
      ['exec', 'wrangler', 'queues', 'info', 'trace-integrity-staging'],
      ['exec', 'wrangler', 'queues', 'info', 'trace-scoring-dlq-staging'],
      ['exec', 'wrangler', 'queues', 'info', 'trace-scoring-staging'],
    ]);
  });

  it('makes no info call for a resource it created', () => {
    const w = recorder();
    ensureResources({ run: w.run });
    expect(w.calls.some((a) => verbOf(a) === 'info')).toBe(false);
  });

  it('accepts the location in any case (the API has returned both)', () => {
    expect(
      ensureResources({ run: recorder(existing({ location: 'apac' })).run }).violations,
    ).toEqual([]);
  });

  it('fails an existing bucket in another location (a location cannot change later)', () => {
    const { violations } = ensureResources({ run: recorder(existing({ location: 'ENAM' })).run });
    expect(violations).toHaveLength(BUCKETS.length);
    expect(violations[0]).toMatch(/trace-packages-staging.*location ENAM.*apac/);
  });

  it('fails an existing bucket whose location is missing or unknown', () => {
    for (const location of ['(unknown)', '', undefined]) {
      const run = recorder((args) =>
        verbOf(args) === 'info' && args[2] === 'r2'
          ? {
              status: 0,
              stdout: JSON.stringify({
                name: args[5],
                ...(location === undefined ? {} : { location }),
              }),
              stderr: '',
            }
          : existing()(args),
      ).run;
      expect(ensureResources({ run }).violations, String(location)).toHaveLength(BUCKETS.length);
    }
  });

  it('fails when the info call fails, is killed, throws or prints something else', () => {
    const answers = [
      {
        status: 1,
        stdout: '',
        stderr: '✘ [ERROR] The specified bucket does not exist. [code: 10006]\n',
      },
      { status: null, signal: 'SIGKILL', stdout: '', stderr: '' },
      { status: 0, stdout: 'not json\n', stderr: '' },
      { status: 0, stdout: '', stderr: '' },
      { status: 0, stdout: '[]', stderr: '' },
    ];
    for (const answer of answers) {
      const run = recorder((args) => (verbOf(args) === 'info' ? answer : existing()(args))).run;
      const { violations } = ensureResources({ run });
      expect(violations, JSON.stringify(answer)).toHaveLength(N_ALL);
      expect(violations[0]).toMatch(/already exists.*could not be confirmed/);
    }
    const throws = recorder((args) => {
      if (verbOf(args) === 'info') throw new Error('boom');
      return existing()(args);
    });
    expect(ensureResources({ run: throws.run }).violations).toHaveLength(N_ALL);
  });

  it('fails when the info answer names another bucket or queue', () => {
    expect(
      ensureResources({ run: recorder(existing({ bucketAs: 'someone-else' })).run }).violations,
    ).toHaveLength(BUCKETS.length);
    expect(
      ensureResources({ run: recorder(existing({ queueAs: 'trace-session-mirror' })).run })
        .violations,
    ).toHaveLength(QUEUES.length);
    // The name line must be exactly the queue's, not a longer name that starts with it.
    const longer = recorder((args) =>
      verbOf(args) === 'info' && args[2] === 'queues'
        ? queueInfo(`${args[4]}-old`)
        : existing()(args),
    );
    expect(ensureResources({ run: longer.run }).violations).toHaveLength(QUEUES.length);
  });

  it('matches "exists" only in wrangler\'s error block on stderr, with the code of its kind', () => {
    const notExists = [
      // the wording on stdout only
      { status: 1, stdout: 'already exists [code: 10004]\n', stderr: '✘ [ERROR] Something else\n' },
      // the wording before the error line (a warning, a banner, an echoed name)
      {
        status: 1,
        stdout: '',
        stderr:
          '▲ [WARNING] trace-packages-staging already exists?\n✘ [ERROR] Authentication error [code: 10000]\n',
      },
      // no error line at all
      { status: 1, stdout: '', stderr: 'already exists [code: 10004]\n' },
      // the queue code on a bucket
      { status: 1, stdout: '', stderr: '✘ [ERROR] Request failed.\n  duplicate [code: 11009]\n' },
    ];
    for (const answer of notExists) {
      const w = recorder((args) =>
        args[2] === 'r2' && verbOf(args) === 'create' ? answer : existing()(args),
      );
      const { violations } = ensureResources({ run: w.run });
      expect(violations, JSON.stringify(answer)).toHaveLength(BUCKETS.length);
      expect(violations[0]).toMatch(/create failed/);
      // No confirmation is attempted for an answer that is not an "exists" answer.
      expect(w.calls.filter((a) => a[2] === 'r2' && verbOf(a) === 'info')).toEqual([]);
    }
    // The bucket code on a queue is not a queue "exists" answer either.
    const w = recorder((args) =>
      args[2] === 'queues' && verbOf(args) === 'create'
        ? { status: 1, stdout: '', stderr: '✘ [ERROR] Request failed.\n  [code: 10004]\n' }
        : existing()(args),
    );
    expect(ensureResources({ run: w.run }).violations).toHaveLength(QUEUES.length);
  });

  // Staging dispatch 5 (run 39486961836): the first line ("A request to the Cloudflare API (…) failed.") hid the
  // reason; the Cloudflare error codes are on later lines of the error block. Codes only, never other text.
  it('reports the Cloudflare error codes of a failed create, from the error block only', () => {
    const w = recorder((args) =>
      args[2] === 'r2' && verbOf(args) === 'create'
        ? {
            status: 1,
            stdout: '[code: 99999]\n',
            stderr:
              '✘ [ERROR] A request to the Cloudflare API (/accounts/x/r2/buckets) failed.\n' +
              '  Authentication error [code: 10000]\n  token=abc [code: 10042]\n',
          }
        : existing()(args),
    );
    const { violations } = ensureResources({ run: w.run });
    expect(violations).toHaveLength(BUCKETS.length);
    expect(violations[0]).toMatch(/create failed \(exit 1\): .*; Cloudflare codes 10000, 10042$/);
    expect(violations.join('\n')).not.toMatch(/99999|Authentication error|token=abc/);
  });

  // Staging dispatch 6 (run 39489428243): wrangler colours its output in CI, so `[ERROR]` arrives as
  // `[\x1b[41;97mERROR\x1b[41;31m]`; the error block, the exists answer and the codes must survive that.
  it('reads a colour-coded error block: exists answers are confirmed and codes are reported', () => {
    const red = (t) =>
      `\x1b[31m✘ \x1b[41;31m[\x1b[41;97mERROR\x1b[41;31m]\x1b[0m \x1b[1m${t}\x1b[0m`;
    const queueExists = recorder((args) =>
      args[2] === 'queues' && verbOf(args) === 'create'
        ? {
            status: 1,
            stdout: '',
            stderr: `${red('A request to the Cloudflare API (/accounts/x/queues) failed.')}\n  \x1b[1mQueue name already taken [code: 11009]\x1b[0m\n`,
          }
        : existing()(args),
    );
    expect(ensureResources({ run: queueExists.run }).violations).toEqual([]);
    const denied = recorder((args) =>
      args[2] === 'r2' && verbOf(args) === 'create'
        ? {
            status: 1,
            stdout: '',
            stderr: `${red('A request to the Cloudflare API (/accounts/x/r2/buckets) failed.')}\n  \x1b[1mAuthentication error [code: 10000]\x1b[0m\n`,
          }
        : existing()(args),
    );
    const { violations } = ensureResources({ run: denied.run });
    expect(violations).toHaveLength(BUCKETS.length);
    expect(violations[0]).toMatch(/; Cloudflare codes 10000$/);
    expect(violations.join('\n')).not.toContain('\x1b');
  });

  // Re-review N-2: the info output is read with its colours removed too.
  it('confirms an existing queue whose info output is colour-coded', () => {
    const w = recorder((args) => {
      if (args[2] === 'queues' && verbOf(args) === 'create') {
        return { status: 1, stdout: '', stderr: '✘ [ERROR] Request failed.\n  [code: 11009]\n' };
      }
      if (args[2] === 'queues' && verbOf(args) === 'info') {
        return {
          status: 0,
          stdout: `\x1b[1mQueue Name:\x1b[0m ${args[4]}\nQueue ID: q-id\n`,
          stderr: '',
        };
      }
      return existing()(args);
    });
    expect(ensureResources({ run: w.run }).violations).toEqual([]);
  });

  it('accepts the queue "exists" answer by code 11009 and by wording', () => {
    expect(ensureResources({ run: recorder(existing()).run }).violations).toEqual([]);
    const worded = recorder((args) =>
      args[2] === 'queues' && verbOf(args) === 'create'
        ? {
            status: 1,
            stdout: '',
            stderr:
              '✘ [ERROR] A request to the Cloudflare API failed.\n  The queue already exists.\n',
          }
        : existing()(args),
    );
    expect(ensureResources({ run: worded.run }).violations).toEqual([]);
  });

  it('fails on any other error, names the resource and keeps going so every problem shows', () => {
    const w = recorder((args) => (args.includes('trace-evidence-staging') ? fail : ok));
    const { violations } = ensureResources({ run: w.run });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatch(/trace-evidence-staging/);
    expect(violations[0]).toMatch(/Authentication error/);
    expect(w.calls).toHaveLength(N_ALL);
  });

  it('fails when wrangler cannot be started or is killed, and when run throws', () => {
    const spawnError = recorder(() => ({
      status: null,
      stdout: '',
      stderr: '',
      error: new Error('ENOENT'),
    }));
    expect(ensureResources({ run: spawnError.run }).violations).toHaveLength(N_ALL);
    const killed = recorder(() => ({ status: null, signal: 'SIGKILL', stdout: '', stderr: '' }));
    expect(ensureResources({ run: killed.run }).violations).toHaveLength(N_ALL);
    const throws = ensureResources({
      run: () => {
        throw new Error('boom');
      },
    });
    expect(throws.violations).toHaveLength(N_ALL);
  });

  it('never deletes, whatever wrangler answers', () => {
    for (const answer of [() => ok, () => exists('x'), () => fail, existing()]) {
      const w = recorder(answer);
      ensureResources({ run: w.run });
      for (const args of [...w.calls, ...w.ruleCalls]) {
        expect(args.join(' ')).not.toMatch(/delete|remove|purge|--force| set /i);
        if (isRuleCall(args)) {
          expect(['list', 'add']).toContain(args[5]);
          continue;
        }
        expect(['create', 'info']).toContain(verbOf(args));
      }
    }
  });
});

// M3b B-19, B-20: a voice chunk is deleted at assembly or at the end of the settle window. R2 itself deletes what a crash
// left behind, three days later. The rule names one prefix, so nothing else in the evidence bucket can expire.
describe('the expiry rule on voice-parts/', () => {
  const list = ['exec', 'wrangler', 'r2', 'bucket', 'lifecycle', 'list', 'trace-evidence-staging'];
  const add = [
    'exec',
    'wrangler',
    'r2',
    'bucket',
    'lifecycle',
    'add',
    'trace-evidence-staging',
    'voice-parts-3-days',
    'voice-parts/',
    '--expire-days',
    '3',
  ];

  it('is the only one, on the prefix that voicePartKey writes', () => {
    expect(EXPIRY_RULES).toEqual([
      {
        bucket: 'trace-evidence-staging',
        name: 'voice-parts-3-days',
        prefix: 'voice-parts/',
        days: 3,
      },
    ]);
    const policy = readFileSync(path.join(REPO, 'packages/shared/src/voice-policy.ts'), 'utf8');
    expect(policy).toContain('`voice-parts/$' + '{place.orgId}/');
  });

  it('is added when it is missing, beside whatever rules exist', () => {
    for (const existingRules of [NO_RULES, ruleList(DEFAULT_RULE)]) {
      const w = recorder(undefined, (args) => (args[5] === 'list' ? existingRules : ok));
      const { violations, report } = ensureResources({ run: w.run });
      expect(violations).toEqual([]);
      expect(w.ruleCalls).toEqual([list, add]);
      expect(report.at(-1)).toMatch(/voice-parts-3-days: added/);
    }
  });

  it('is left alone when it is there as it should be, also in colour', () => {
    const plainList = ruleList(DEFAULT_RULE, VOICE_RULE);
    const coloured = {
      ...plainList,
      stdout: plainList.stdout.replace(
        /^(\w+:)(\s+)(.*)$/gm,
        '\x1b[37m$1\x1b[39m$2\x1b[90m$3\x1b[39m',
      ),
    };
    for (const answer of [plainList, coloured]) {
      const w = recorder(undefined, () => answer);
      const { violations, report } = ensureResources({ run: w.run });
      expect(violations).toEqual([]);
      expect(w.ruleCalls).toEqual([list]);
      expect(report.at(-1)).toMatch(/voice-parts-3-days: already set \(confirmed\)/);
    }
  });

  it.each([
    ['another age', { action: 'Expire objects after 30 days' }],
    ['another prefix', { prefix: 'media/' }],
    ['every prefix', { prefix: '(all prefixes)' }],
    ['switched off', { enabled: 'No' }],
    ['a second action', { action: 'Expire objects after 3 days, Transition to Infrequent Access' }],
  ])('a rule of that name with %s fails the deploy and is not replaced', (_label, patch) => {
    const w = recorder(undefined, () => ruleList({ ...VOICE_RULE, ...patch }));
    const { violations } = ensureResources({ run: w.run });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatch(/voice-parts-3-days: exists but differs/);
    expect(w.ruleCalls).toEqual([list]);
  });

  it('fails when the list fails or is not understood, and when the rule cannot be added', () => {
    for (const answer of [fail, { status: 0, stdout: '', stderr: '' }]) {
      const w = recorder(undefined, () => answer);
      expect(ensureResources({ run: w.run }).violations).toHaveLength(1);
      expect(w.ruleCalls).toEqual([list]);
    }
    const w = recorder(undefined, (args) => (args[5] === 'list' ? NO_RULES : fail));
    const { violations } = ensureResources({ run: w.run });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatch(/voice-parts-3-days: add failed.*Cloudflare codes 10000/);
  });

  it('is not tried on a bucket that could not be confirmed', () => {
    const w = recorder((args) => (args.includes('trace-evidence-staging') ? fail : ok));
    expect(ensureResources({ run: w.run }).violations).toHaveLength(1);
    expect(w.ruleCalls).toEqual([]);
  });
});

describe('wranglerRunner', () => {
  it('runs pnpm without a shell, in the repository root, and returns its result', () => {
    const seen = [];
    const spawn = (cmd, args, options) => {
      seen.push({ cmd, args, options });
      return ok;
    };
    expect(wranglerRunner('/repo', spawn)(['exec', 'wrangler', 'queues', 'create', 'q'])).toBe(ok);
    expect(seen).toEqual([
      {
        cmd: 'pnpm',
        args: ['exec', 'wrangler', 'queues', 'create', 'q'],
        options: { cwd: '/repo', encoding: 'utf8', shell: false },
      },
    ]);
  });
});

describe('main', () => {
  it('exits 0 and prints OK when every resource exists or is created', () => {
    const outs = [];
    expect(main({ run: recorder().run, out: (l) => outs.push(l), err: () => {} })).toBe(0);
    expect(outs.join('\n')).toMatch(/OK/);
  });

  it('exits 1 on a violation', () => {
    const errs = [];
    expect(main({ run: recorder(() => fail).run, out: () => {}, err: (l) => errs.push(l) })).toBe(
      1,
    );
    expect(errs.length).toBeGreaterThan(0);
  });
});

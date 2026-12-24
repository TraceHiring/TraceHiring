// D1 Wave 0: the three wrangler.jsonc files carry exactly the bindings of specs/d1-demo-slice.md
// §4.2 ("Bindings per wrangler.jsonc") in their `dev` and `staging` env blocks (§7.1, L-10, L-11).
// Only binding names, resource names and non-secret var names are checked; no value is a secret.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { WORKERS_OBSERVABILITY, parseJsonc } from '../check-boundaries.mjs';
import {
  HYPERDRIVE_PLAN,
  PENDING_BINDINGS,
  allHyperdriveProblems,
  hyperdriveProblems,
} from '../lib/hyperdrive.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (dir) => parseJsonc(readFileSync(path.join(REPO, dir, 'wrangler.jsonc'), 'utf8'));
const CONFIGS = {
  edge: load('workers/edge'),
  api: load('services/api'),
  jobs: load('workers/jobs'),
};
const ENVS = ['dev', 'staging'];
const STAGING_SUBDOMAIN = 'abhayraj.workers.dev';

/**
 * M2 messaging and key vars on api and jobs (specs/m2-scheduling-invites.md M2-2, M2-3, §6.4, R5-27; names fixed by the
 * build-notes row "M2 BUILD 2, Wave 1 lead part" g). The api also holds SES_SNS_TOPIC_ARN (the webhook's allow-list).
 */
const M2_MESSAGING_VARS = [
  'MESSAGING_EMAIL_PROVIDER',
  'MESSAGING_SMS_ENABLED',
  'MESSAGING_WHATSAPP_ENABLED',
  'SES_FROM_ADDRESS',
  'SES_CONFIGURATION_SET',
  'SES_ALLOWED_TEST_RECIPIENT_HMAC',
  'KEY_MANAGER_PROVIDER',
  'KMS_KEY_ARN',
];

/** §4.2 table, per Worker. `<env>` is substituted per env block. */
const EXPECTED = {
  edge: {
    durableObjects: { SESSION: 'SessionDO', OTP: 'InviteOtpDO' },
    migrations: [{ tag: 'v1', new_sqlite_classes: ['SessionDO', 'InviteOtpDO'] }],
    // M1 R5-10: ITEM_MEDIA (item images), get/head only (check-boundaries rule 11).
    r2: {
      PACKAGES: 'trace-packages-<env>',
      EVIDENCE: 'trace-evidence-<env>',
      ITEM_MEDIA: 'trace-item-media-<env>',
    },
    producers: { MIRROR_QUEUE: 'trace-session-mirror-<env>' },
    consumers: [],
    services: [{ binding: 'API', service: 'trace-api-<env>', entrypoint: 'CandidateRpc' }],
    vars: [
      'VERSION',
      'CANDIDATE_TOKEN_PUBLIC_JWK',
      'CANDIDATE_APP_ORIGIN',
      'MIRROR_TRANSPORT',
      // M3a A-20: the emergency-rotation amnesty (epoch seconds; "0" is off), a public var.
      'RELOGIN_AMNESTY_UNTIL',
    ],
    crons: undefined,
    // ADR-032 (OPEN-13): the link-route limit, one namespace per env so counters are never shared. M3a A-21 c: 1,000.
    ratelimits: [
      { name: 'LINK_LIMITER', namespace_id: '<ns>', simple: { limit: 1000, period: 10 } },
    ],
  },
  api: {
    durableObjects: { OUTBOX: 'DemoOutboxDO', MEDIA_LINKS: 'MediaLinkDO' },
    migrations: [{ tag: 'v1', new_sqlite_classes: ['DemoOutboxDO', 'MediaLinkDO'] }],
    // M1 Wave 2 (A2, §6.9): ITEM_MEDIA receives the import images (PUT …/imports/:id/images/:sha256).
    r2: {
      PACKAGES: 'trace-packages-<env>',
      EVIDENCE: 'trace-evidence-<env>',
      ITEM_MEDIA: 'trace-item-media-<env>',
    },
    // M1 R5-13: the api enqueues AI drafting jobs and member invite jobs; workers/jobs consumes them.
    producers: { AUTHORING_QUEUE: 'trace-authoring-<env>', ADMIN_QUEUE: 'trace-admin-<env>' },
    consumers: [],
    services: [],
    vars: [
      'VERSION',
      'CANDIDATE_TOKEN_KID',
      'CANDIDATE_TOKEN_PUBLIC_JWK',
      'CANDIDATE_APP_ORIGIN',
      'ALLOWED_ORIGINS',
      'TRACE_ENV',
      'DEMO_OUTBOX',
      'SENTRY_DSN_WORKERS',
      'SUPABASE_URL',
      'SUPABASE_PUBLISHABLE_KEY',
      ...M2_MESSAGING_VARS,
      'SES_SNS_TOPIC_ARN',
    ],
    crons: undefined,
    // M1 R5-56 g: the per-user library read limit (60 a minute), shared by GET …/library/items and
    // POST …/tests/from-template; one namespace per env.
    ratelimits: [
      { name: 'LIBRARY_LIMITER', namespace_id: '<lib>', simple: { limit: 60, period: 60 } },
    ],
  },
  jobs: {
    durableObjects: {},
    migrations: undefined,
    r2: { EVIDENCE: 'trace-evidence-<env>' },
    // M2 R5-9: the cron claim stage enqueues ids to trace-messages-<env>; the same Worker consumes them.
    producers: {
      MIRROR_QUEUE: 'trace-session-mirror-<env>',
      MESSAGES_QUEUE: 'trace-messages-<env>',
      // M4 bridge: each result side sends to its own queue; the same Worker consumes both.
      SCORING_QUEUE: 'trace-scoring-<env>',
      INTEGRITY_QUEUE: 'trace-integrity-<env>',
    },
    consumers: [
      {
        queue: 'trace-session-mirror-<env>',
        max_batch_size: 10,
        // M3a A-24: 15 retries; Wave 1 (C3) adds the delay that spreads them over about 115 min.
        max_retries: 15,
        dead_letter_queue: 'trace-session-mirror-dlq-<env>',
      },
      // M1 R5-13: one job per message (an LLM call or an admin API call each), 5 tries, then the DLQ.
      {
        queue: 'trace-authoring-<env>',
        max_batch_size: 1,
        max_retries: 5,
        retry_delay: 60,
        dead_letter_queue: 'trace-authoring-dlq-<env>',
      },
      {
        queue: 'trace-admin-<env>',
        max_batch_size: 1,
        max_retries: 5,
        retry_delay: 60,
        dead_letter_queue: 'trace-admin-dlq-<env>',
      },
      // M2 R5-9: max_retries 7 = 8 attempts (spec §6.3), then the DLQ. BUILD 4 lead decision L4: one consumer
      // invocation at a time, the premise of the per-isolate send limiter (workers/jobs/src/messaging/rate-limit.ts).
      // L11: batches of 50 (the claim stage's ENQUEUE_BATCH), so the per-invocation cost is spread over 50 messages.
      {
        queue: 'trace-messages-<env>',
        max_batch_size: 50,
        max_retries: 7,
        max_concurrency: 1,
        dead_letter_queue: 'trace-messages-dlq-<env>',
      },
      // M4 bridge: 15 retries with the mirror's back-off (A-24). The grader's quota is divided by max_concurrency.
      {
        queue: 'trace-integrity-<env>',
        max_batch_size: 10,
        max_retries: 15,
        dead_letter_queue: 'trace-integrity-dlq-<env>',
      },
      {
        queue: 'trace-scoring-<env>',
        max_batch_size: 10,
        max_retries: 15,
        max_concurrency: 40,
        dead_letter_queue: 'trace-scoring-dlq-<env>',
      },
    ],
    services: [],
    // M2 Wave 2 (lead decision d, 2026-11-28): CANDIDATE_APP_ORIGIN builds the invite link `${origin}/i#<token>`.
    vars: [
      'VERSION',
      'TRACE_ENV',
      'SENTRY_DSN_WORKERS',
      ...M2_MESSAGING_VARS,
      'CANDIDATE_APP_ORIGIN',
      // M3b §3.5: the extra-time reminder links to the recruiter app's list of requests.
      'RECRUITER_APP_ORIGIN',
      // M4 bridge, read by M5 only (docs/progress/m4-prep/bridge.md §6).
      'GRADER_KIND',
      'GRADER_RPM',
      'GRADER_TPM',
      'DRAFTER_RPM',
      'SCORING_ORG_DAILY_CALLS',
    ],
    crons: ['* * * * *'],
    ratelimits: [],
  },
};

/**
 * Amended decision (d) (build-notes 2026-11-28): the jobs candidate origin per env. An https origin everywhere;
 * dev also accepts http://localhost:<port> and http://127.0.0.1:<port> (loopback only) for the local loadsim run.
 */
const JOBS_CANDIDATE_ORIGIN = {
  dev: /^(https:\/\/[a-z0-9.-]+(:[0-9]{1,5})?|http:\/\/(localhost|127\.0\.0\.1):[0-9]{1,5})$/,
  staging: /^https:\/\/[a-z0-9.-]+(:[0-9]{1,5})?$/,
};

/** ADR-032: the LINK_LIMITER namespace id per env (unique, so dev and staging never share counters). */
const NAMESPACE = { dev: '1101', staging: '1102' };
/** M1 R5-56 g: the LIBRARY_LIMITER namespace id per env (unique across Workers and envs). */
const LIBRARY_NAMESPACE = { dev: '1201', staging: '1202' };
const sub = (value, env) =>
  JSON.parse(
    JSON.stringify(value)
      .replaceAll('<env>', env)
      .replaceAll('<ns>', NAMESPACE[env])
      .replaceAll('<lib>', LIBRARY_NAMESPACE[env]),
  );
const block = (worker, env) => CONFIGS[worker].env[env];
const names = (list, key) => (list ?? []).map((entry) => entry[key]);
const sorted = (list) => [...list].sort();

describe.each(Object.keys(EXPECTED))('%s wrangler.jsonc (spec §4.2)', (worker) => {
  describe.each(ENVS)('env.%s', (env) => {
    const exp = EXPECTED[worker];
    const cfg = () => block(worker, env);

    it('is named trace-<worker>-<env>', () => {
      expect(cfg().name).toBe(`trace-${worker === 'api' ? 'api' : worker}-${env}`);
    });

    it('binds exactly the Durable Objects of the table', () => {
      const bound = Object.fromEntries(
        (cfg().durable_objects?.bindings ?? []).map((b) => [b.name, b.class_name]),
      );
      expect(bound).toEqual(exp.durableObjects);
      for (const b of cfg().durable_objects?.bindings ?? []) {
        expect(b.script_name, `${b.name} must live in this Worker`).toBeUndefined();
      }
    });

    it('declares migration v1 with new_sqlite_classes only (SQLite-backed)', () => {
      const migrations = cfg().migrations;
      expect(migrations).toEqual(exp.migrations);
      for (const m of migrations ?? []) expect(m).not.toHaveProperty('new_classes');
    });

    it('binds exactly the R2 buckets of the table', () => {
      const bound = Object.fromEntries(
        (cfg().r2_buckets ?? []).map((b) => [b.binding, b.bucket_name]),
      );
      expect(bound).toEqual(sub(exp.r2, env));
    });

    it('has the queue producers of the table', () => {
      const bound = Object.fromEntries(
        (cfg().queues?.producers ?? []).map((p) => [p.binding, p.queue]),
      );
      expect(bound).toEqual(sub(exp.producers, env));
    });

    it('has the queue consumers of the table (their retries, a DLQ each)', () => {
      expect(cfg().queues?.consumers ?? []).toEqual(sub(exp.consumers, env));
    });

    it('has the service bindings of the table', () => {
      expect(cfg().services ?? []).toEqual(sub(exp.services, env));
    });

    it('has the rate limits of the table (ADR-032)', () => {
      expect(cfg().ratelimits ?? []).toEqual(sub(exp.ratelimits, env));
    });

    it('has the cron triggers of the table', () => {
      expect(cfg().triggers?.crons).toEqual(exp.crons);
    });

    it('has exactly the vars of the table', () => {
      expect(sorted(Object.keys(cfg().vars ?? {}))).toEqual(sorted(exp.vars));
    });

    it('binds no other resource kind', () => {
      const allowed = new Set([
        'name',
        'workers_dev',
        'vars',
        'durable_objects',
        'migrations',
        'r2_buckets',
        'queues',
        'services',
        'triggers',
        'ratelimits',
        // ADR-031 amendment 1: the database logins, staging only (checked below).
        ...(env === 'staging' ? ['hyperdrive'] : []),
      ]);
      for (const key of Object.keys(cfg()))
        expect(allowed.has(key), `env.${env}.${key}`).toBe(true);
    });
  });

  // ADR-031 amendment 1 (revision 4o): staging reaches Postgres only through one Hyperdrive binding per login role;
  // dev and the top level have none (the local stack uses the loopback URL secrets). The founder has created all
  // nine configs and their ids are committed, so staging must carry every one, exact (the deploy's
  // check-deploy-vars applies the same rule).
  it('carries exactly the Hyperdrive bindings of scripts/lib/hyperdrive.mjs, staging only', () => {
    expect(hyperdriveProblems(worker, CONFIGS[worker], { requireStaging: true })).toEqual([]);
  });

  it('commits no binding that is still marked pending (empty PENDING_BINDINGS once the ids land)', () => {
    for (const env of ENVS) {
      const bound = names(block(worker, env).hyperdrive, 'binding');
      for (const b of PENDING_BINDINGS) expect(bound, `env.${env}`).not.toContain(b);
    }
  });

  it('keeps observability exactly as rule 8 requires, with no env override', () => {
    expect(CONFIGS[worker].observability).toEqual(WORKERS_OBSERVABILITY);
    for (const env of ENVS) expect(block(worker, env)).not.toHaveProperty('observability');
  });

  it('names no secret-looking var and holds no credential value', () => {
    const SECRET_NAME = /PRIVATE|SECRET|PASSWORD|HMAC|DB_URL|SERVICE_ROLE|(?<!PUBLISHABLE)_KEY$/;
    const SECRET_VALUE =
      /postgres(ql)?:\/\/|sb_secret_|"d"\s*:|BEGIN [A-Z ]*PRIVATE KEY|eyJ[\w-]{20,}/;
    // The one exact exemption (M2 R5-27): the SES test-inbox digest is a keyed HMAC of an address, public by design
    // (the key is the Worker secret SES_TEST_RECIPIENT_HMAC_KEY); its value must still be empty or 64 hex.
    const PUBLIC_DIGEST_VARS = new Set(['SES_ALLOWED_TEST_RECIPIENT_HMAC']);
    for (const scope of [CONFIGS[worker], ...ENVS.map((e) => block(worker, e))]) {
      for (const [name, value] of Object.entries(scope.vars ?? {})) {
        if (PUBLIC_DIGEST_VARS.has(name)) {
          expect(String(value), `value of ${name}`).toMatch(/^(?:|[0-9a-f]{64})$/);
          continue;
        }
        expect(name, `var ${name}`).not.toMatch(SECRET_NAME);
        expect(String(value), `value of ${name}`).not.toMatch(SECRET_VALUE);
      }
    }
  });
});

describe('edge Worker rules (L-10, L-11, check-boundaries rule 1 and 7)', () => {
  it('has no TRACE_ENV var at any level', () => {
    for (const scope of [CONFIGS.edge, ...ENVS.map((e) => block('edge', e))]) {
      expect(scope.vars ?? {}).not.toHaveProperty('TRACE_ENV');
    }
  });

  it('MIRROR_TRANSPORT is "queue" in every env, with no JOBS service binding', () => {
    for (const env of ENVS) {
      expect(block('edge', env).vars.MIRROR_TRANSPORT).toBe('queue');
      expect(names(block('edge', env).services, 'binding')).not.toContain('JOBS');
    }
  });

  it('reaches api only through the CandidateRpc service binding to the same env', () => {
    for (const env of ENVS) {
      expect(block('edge', env).services).toEqual([
        { binding: 'API', service: `trace-api-${env}`, entrypoint: 'CandidateRpc' },
      ]);
    }
  });

  it('names no Supabase or database credential and no trace_* role in its config text', () => {
    const text = readFileSync(path.join(REPO, 'workers/edge/wrangler.jsonc'), 'utf8');
    expect(text).not.toMatch(/SUPABASE|DB_URL|service_role|trace_(api|worker|quality|integrity)/i);
  });
});

describe('cross-Worker wiring', () => {
  it('commits every planned Hyperdrive binding on staging, with nine different ids', () => {
    expect([...PENDING_BINDINGS]).toEqual([]);
    expect(allHyperdriveProblems(CONFIGS, { requireStaging: true })).toEqual([]);
    const committed = Object.keys(CONFIGS).flatMap((worker) =>
      (block(worker, 'staging').hyperdrive ?? []).map((e) => ({ worker, ...e })),
    );
    expect(committed.map((e) => `${e.worker}:${e.binding}`).sort()).toEqual(
      HYPERDRIVE_PLAN.map((p) => `${p.worker}:${p.binding}`).sort(),
    );
    expect(new Set(committed.map((e) => e.id)).size).toBe(9);
  });

  it.each(ENVS)('env %s: producers and the consumer share one queue and one DLQ', (env) => {
    const queue = `trace-session-mirror-${env}`;
    expect(block('edge', env).queues.producers).toEqual([{ binding: 'MIRROR_QUEUE', queue }]);
    expect(block('jobs', env).queues.producers).toEqual([
      { binding: 'MIRROR_QUEUE', queue },
      { binding: 'MESSAGES_QUEUE', queue: `trace-messages-${env}` },
      { binding: 'SCORING_QUEUE', queue: `trace-scoring-${env}` },
      { binding: 'INTEGRITY_QUEUE', queue: `trace-integrity-${env}` },
    ]);
    // The edge and the api send to neither side's queue (rule 1: only a stage starts a result).
    for (const worker of ['edge', 'api']) {
      const sends = names(block(worker, env).queues?.producers, 'queue');
      expect(sends.filter((q) => /scoring|integrity/.test(q))).toEqual([]);
    }
    expect(block('jobs', env).queues.consumers[0]).toEqual({
      queue,
      max_batch_size: 10,
      max_retries: 15,
      dead_letter_queue: `trace-session-mirror-dlq-${env}`,
    });
  });

  // M3a A-24: the session mirror and, since the M4 bridge, the two queues that share its back-off; the drafting, member and
  // messaging queues keep theirs.
  it.each(ENVS)(
    'env %s: 15 retries on the session mirror and the two result queues only (A-24)',
    (env) => {
      expect(block('jobs', env).queues.consumers.map((c) => [c.queue, c.max_retries])).toEqual([
        [`trace-session-mirror-${env}`, 15],
        [`trace-authoring-${env}`, 5],
        [`trace-admin-${env}`, 5],
        [`trace-messages-${env}`, 7],
        [`trace-integrity-${env}`, 15],
        [`trace-scoring-${env}`, 15],
      ]);
    },
  );

  // M1-REV-5 (ruling B-14): six deliveries within seconds all fall into one short outage of the database. The other queues set the
  // delay of each retry in code.
  it.each(ENVS)(
    'env %s: a minute between two deliveries of a drafting or member message',
    (env) => {
      expect(block('jobs', env).queues.consumers.map((c) => [c.queue, c.retry_delay])).toEqual([
        [`trace-session-mirror-${env}`, undefined],
        [`trace-authoring-${env}`, 60],
        [`trace-admin-${env}`, 60],
        [`trace-messages-${env}`, undefined],
        [`trace-integrity-${env}`, undefined],
        [`trace-scoring-${env}`, undefined],
      ]);
    },
  );

  // M3a A-20: off in every committed config; only a deploy sets it (check-deploy-vars bounds the value).
  it('RELOGIN_AMNESTY_UNTIL is "0" on the edge in every env, and on no other Worker', () => {
    for (const env of ENVS) {
      expect(block('edge', env).vars.RELOGIN_AMNESTY_UNTIL).toBe('0');
      for (const worker of ['api', 'jobs']) {
        expect(block(worker, env).vars).not.toHaveProperty('RELOGIN_AMNESTY_UNTIL');
      }
    }
  });

  // M3a A-16, A-21 (F-M3a-4): the gateway and link bindings exist on staging only.
  it('names API_CANDIDATE_DB and API_LINK_DB in env.staging only', () => {
    const text = readFileSync(path.join(REPO, 'services/api/wrangler.jsonc'), 'utf8');
    for (const b of ['API_CANDIDATE_DB', 'API_LINK_DB']) {
      expect(names(block('api', 'dev').hyperdrive, 'binding')).not.toContain(b);
      expect(names(block('api', 'staging').hyperdrive, 'binding')).toContain(b);
      expect(text).not.toContain(`"${b}_URL"`);
    }
  });

  // M1 R5-13: the api produces, workers/jobs consumes (5 tries, then <name>-dlq-<env>); nobody else touches them.
  it.each(ENVS)(
    'env %s: the api produces and jobs consumes the authoring and admin queues',
    (env) => {
      for (const [binding, name] of [
        ['AUTHORING_QUEUE', 'trace-authoring'],
        ['ADMIN_QUEUE', 'trace-admin'],
      ]) {
        const queue = `${name}-${env}`;
        expect(block('api', env).queues.producers).toContainEqual({ binding, queue });
        const consumers = block('jobs', env).queues.consumers.filter((c) => c.queue === queue);
        expect(consumers).toEqual([
          {
            queue,
            max_batch_size: 1,
            max_retries: 5,
            retry_delay: 60,
            dead_letter_queue: `${name}-dlq-${env}`,
          },
        ]);
        for (const worker of ['edge', 'jobs']) {
          expect(names(block(worker, env).queues?.producers, 'queue')).not.toContain(queue);
        }
      }
    },
  );

  // M2 R5-9: jobs alone produces (the cron claim) and consumes trace-messages-<env>; 8 attempts, then the DLQ.
  // BUILD 4 lead decision L4: max_concurrency 1 in every env, so the per-isolate send limiter is the global one
  // (rate-limit.ts ASSUMPTION B3-SR-5, DB-B3-9). L11 (AT-M2-01 run 2: batches of 10 left a retry 9.5 min behind the
  // backlog): batches of 50 in every env.
  it.each(ENVS)('env %s: only jobs produces and consumes the messages queue', (env) => {
    const queue = `trace-messages-${env}`;
    expect(block('jobs', env).queues.consumers.filter((c) => c.queue === queue)).toEqual([
      {
        queue,
        max_batch_size: 50,
        max_retries: 7,
        max_concurrency: 1,
        dead_letter_queue: `trace-messages-dlq-${env}`,
      },
    ]);
    for (const worker of ['edge', 'api']) {
      expect(names(block(worker, env).queues?.producers, 'queue')).not.toContain(queue);
      expect(names(block(worker, env).queues?.consumers, 'queue')).not.toContain(queue);
    }
  });

  it.each(ENVS)('env %s: the same packages and evidence buckets back edge, api and jobs', (env) => {
    for (const worker of ['edge', 'api']) {
      const buckets = Object.fromEntries(
        block(worker, env).r2_buckets.map((b) => [b.binding, b.bucket_name]),
      );
      expect(buckets).toMatchObject({
        PACKAGES: `trace-packages-${env}`,
        EVIDENCE: `trace-evidence-${env}`,
      });
    }
    // M1 R5-10: the edge binds the item media bucket (read only, check-boundaries rule 11). The api's write
    // binding for image upload is not wired in Wave 0 (a lead change when stream A2 needs it).
    expect(block('edge', env).r2_buckets.find((b) => b.binding === 'ITEM_MEDIA')?.bucket_name).toBe(
      `trace-item-media-${env}`,
    );
    expect(block('jobs', env).r2_buckets).toEqual([
      { binding: 'EVIDENCE', bucket_name: `trace-evidence-${env}` },
    ]);
  });

  // L4: the messages consumer is the only one pinned to one invocation at a time; L3: the load-sim profile is never
  // a repo var (only the local harness sets it, in the jobs .dev.vars).
  it('pins max_concurrency on the messages (1) and scoring (40) consumers only, and no MESSAGING_LOADSIM_PROFILE var (L3, L4)', () => {
    for (const env of ENVS) {
      const pinned = block('jobs', env)
        .queues.consumers.filter((c) => c.max_concurrency !== undefined)
        .map((c) => [c.queue, c.max_concurrency]);
      expect(pinned).toEqual([
        [`trace-messages-${env}`, 1],
        [`trace-scoring-${env}`, 40],
      ]);
      expect(block('jobs', env).vars).not.toHaveProperty('MESSAGING_LOADSIM_PROFILE');
    }
    expect(CONFIGS.jobs.vars ?? {}).not.toHaveProperty('MESSAGING_LOADSIM_PROFILE');
  });

  it('runs the jobs cron every minute in both envs (L-18)', () => {
    for (const env of ENVS) expect(block('jobs', env).triggers).toEqual({ crons: ['* * * * *'] });
  });

  it('staging origins live on the abhayraj.workers.dev or pages.dev hosts only', () => {
    const origin = /^https:\/\/trace-[a-z-]+-staging\.(abhayraj\.workers\.dev|pages\.dev)$/;
    for (const worker of ['edge', 'api', 'jobs']) {
      expect(block(worker, 'staging').vars.CANDIDATE_APP_ORIGIN).toMatch(origin);
    }
    for (const origin_ of block('api', 'staging').vars.ALLOWED_ORIGINS.split(',')) {
      expect(origin_).toMatch(origin);
    }
    expect(STAGING_SUBDOMAIN).toBe('abhayraj.workers.dev');
  });

  // M2 Wave 2 (lead decision d, 2026-11-28): the messaging consumer writes the same invite link the api returns
  // (services/api/src/modules/invitations/routes.ts), so jobs carries the api's candidate origin in every env.
  it('jobs carries the same CANDIDATE_APP_ORIGIN as the api in each env', () => {
    for (const env of ENVS) {
      const origin = block('jobs', env).vars.CANDIDATE_APP_ORIGIN;
      expect(origin, env).toBe(block('api', env).vars.CANDIDATE_APP_ORIGIN);
      expect(origin, env).toMatch(JOBS_CANDIDATE_ORIGIN[env]);
    }
    expect(CONFIGS.jobs.vars?.CANDIDATE_APP_ORIGIN).toBeUndefined();
  });

  // M3b §3.5: the link in the staff reminder opens the recruiter app, whose origin is the one the api lets in.
  it('jobs RECRUITER_APP_ORIGIN is the recruiter app the api allows, https in staging', () => {
    for (const env of ENVS) {
      const origin = block('jobs', env).vars.RECRUITER_APP_ORIGIN;
      expect(origin, env).toBe(block('api', env).vars.ALLOWED_ORIGINS);
      expect(origin, env).toMatch(JOBS_CANDIDATE_ORIGIN[env]);
    }
    expect(CONFIGS.jobs.vars?.RECRUITER_APP_ORIGIN).toBeUndefined();
  });

  // Amended decision (d) (build-notes 2026-11-28; SEC-W2L-1, W2L-1, DB-3): https everywhere; loopback http with a
  // port only in dev, so a staging invite link is never plain http.
  it('jobs CANDIDATE_APP_ORIGIN is https in staging and https or loopback http in dev (amended decision d)', () => {
    expect(block('jobs', 'staging').vars.CANDIDATE_APP_ORIGIN).toMatch(/^https:\/\//);
    for (const env of ENVS) {
      expect(block('jobs', env).vars.CANDIDATE_APP_ORIGIN, env).toMatch(JOBS_CANDIDATE_ORIGIN[env]);
    }
  });

  it('the jobs origin rule refuses http outside dev loopback (amended decision d)', () => {
    for (const ok of [
      'http://localhost:5173',
      'http://127.0.0.1:8788',
      'https://trace-candidate-dev.pages.dev',
    ]) {
      expect(ok).toMatch(JOBS_CANDIDATE_ORIGIN.dev);
    }
    expect('https://trace-candidate-staging.pages.dev').toMatch(JOBS_CANDIDATE_ORIGIN.staging);
    for (const bad of [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://trace-candidate-staging.pages.dev',
    ]) {
      expect(bad).not.toMatch(JOBS_CANDIDATE_ORIGIN.staging);
    }
    for (const bad of [
      'http://localhost',
      'http://127.0.0.1',
      'http://example.test:5173',
      'http://127.0.0.2:5173',
      'http://localhost.example.test:5173',
      'http://[::1]:5173',
      'http://localhost:5173/i',
      'https://localhost:5173/',
    ]) {
      expect(bad).not.toMatch(JOBS_CANDIDATE_ORIGIN.dev);
    }
  });

  it('api keeps DEMO_OUTBOX off the production value and sets TRACE_ENV per env', () => {
    expect(block('api', 'dev').vars.TRACE_ENV).toBe('dev');
    expect(block('api', 'staging').vars.TRACE_ENV).toBe('staging');
    expect(block('jobs', 'dev').vars.TRACE_ENV).toBe('dev');
    expect(block('jobs', 'staging').vars.TRACE_ENV).toBe('staging');
    for (const env of ENVS) expect(block('api', env).vars.DEMO_OUTBOX).toBe('1');
  });

  // M2 (M2-2, M2-3, §6.4; build-notes "Wave 1 lead part" g): email goes to the demo outbox until the founder's SES
  // gates, SMS and WhatsApp stay off, dev wraps keys with DevKeyManager and staging fails closed on KMS until F-2.
  it('api and jobs carry the M2 messaging and key vars with safe values', () => {
    for (const worker of ['api', 'jobs']) {
      for (const env of ENVS) {
        const vars = block(worker, env).vars;
        expect(vars.MESSAGING_EMAIL_PROVIDER, `${worker} ${env}`).toBe('outbox');
        expect(vars.MESSAGING_SMS_ENABLED, `${worker} ${env}`).toBe('0');
        expect(vars.MESSAGING_WHATSAPP_ENABLED, `${worker} ${env}`).toBe('0');
        expect(vars.KEY_MANAGER_PROVIDER, `${worker} ${env}`).toBe(env === 'dev' ? 'dev' : 'kms');
        for (const name of [
          'SES_FROM_ADDRESS',
          'SES_CONFIGURATION_SET',
          'SES_ALLOWED_TEST_RECIPIENT_HMAC',
          'KMS_KEY_ARN',
        ]) {
          expect(vars[name], `${worker} ${env} ${name}`).toBe('');
        }
      }
      for (const name of M2_MESSAGING_VARS) expect(CONFIGS[worker].vars?.[name]).toBeUndefined();
    }
    for (const env of ENVS) expect(block('api', env).vars.SES_SNS_TOPIC_ARN).toBe('');
  });

  it('every Worker has exactly the dev and staging env blocks and no top-level DEMO_OUTBOX (D1-SPEC-4)', () => {
    // A production block (or a top-level var, which a block without its own vars would inherit) could carry
    // DEMO_OUTBOX into production; the runtime guards stay, but the config must not offer it.
    for (const worker of ['edge', 'api', 'jobs']) {
      expect(Object.keys(CONFIGS[worker].env ?? {}).sort(), worker).toEqual(ENVS);
      expect(CONFIGS[worker].vars?.DEMO_OUTBOX, worker).toBeUndefined();
    }
  });

  it('the staging deploy order in specs is api, jobs, edge (service target first)', () => {
    // The deploy job is lead-owned (§7.1); this pins the dependency the order exists for: edge
    // names the api service, so api must exist first. No order list lives in wrangler config.
    expect(block('edge', 'staging').services[0].service).toBe('trace-api-staging');
    for (const worker of ['edge', 'api', 'jobs']) {
      expect(CONFIGS[worker]).not.toHaveProperty('deploy_order');
    }
  });
});

// A simulated Amazon Bedrock for Claude (specs/m5-scoring.md §11.3, AT-M5-02, 03, 12, 14): a `fetch` that answers like
// `POST https://bedrock-runtime.ap-south-1.amazonaws.com/model/{id}/invoke`. No network and no account; CI never calls AWS (ADR-038).
// In-house, node built-ins only; no Worker and no deployed code imports it.
//
// What it copies from AWS's pages, read on 2026-12-24 (InvokeModel API reference; quotas-token-burndown; structured outputs; model cards):
//   - error names in the header `x-amzn-ErrorType` with their HTTP status and a body `{message}`;
//   - quota: a request takes input + max_tokens from the minute at its start; at its end input + cache writes + 10 x output count;
//     cache reads never count;
//   - prompt caching from 512 tokens on, for 5 minutes, everything up to the last `cache_control`;
//   - a schema failure of the 5.6 models is a 400 with the text of AWS's page; older ones end with `max_tokens` or odd JSON.
// What it does not copy: how good a grade is. Tokens are a rough count (UTF-8 bytes / 4), not Claude's tokenizer.
//
// Deterministic with a seed: the same requests in the same order get the same answers, delays and faults.

const HOST = 'bedrock-runtime.ap-south-1.amazonaws.com';
const BURNDOWN = 10;
const CACHE_MIN_TOKENS = 512;
const CACHE_TTL_MS = 5 * 60_000;

/** kind -> [status, error name, message]. A kind that is not here answers 200 with an odd body. */
const HTTP_FAULTS = {
  throttled: [429, 'ThrottlingException', 'Too many tokens, please wait before trying again.'],
  not_ready: [429, 'ModelNotReadyException', 'The model is not ready to serve inference requests.'],
  quota: [400, 'ServiceQuotaExceededException', 'Your request exceeds the service quota.'],
  unavailable: [503, 'ServiceUnavailableException', 'The service is not currently available.'],
  internal: [500, 'InternalServerException', 'An internal server error occurred.'],
  model_timeout: [408, 'ModelTimeoutException', 'The request took too long to process.'],
  model_error: [424, 'ModelErrorException', 'An error occurred while processing the model.'],
  access_denied: [403, 'AccessDeniedException', "You don't have access to the model."],
  not_found: [404, 'ResourceNotFoundException', 'Could not resolve the foundation model.'],
  retention: [400, 'ValidationException', 'data retention mode does not allow this model'],
  bad_request: [400, 'ValidationException', 'messages: text content blocks must be non-empty'],
  schema: [
    400,
    'ValidationException',
    'output_config.format: the response could not be completed to match the schema',
  ],
};
const BODY_FAULTS = ['refusal', 'max_tokens', 'not_json', 'wrong_ids', 'out_of_range'];
export const SIM_BEDROCK_FAULTS = [...Object.keys(HTTP_FAULTS), ...BODY_FAULTS, 'hang', 'network'];

/** mulberry32: a small seeded generator, 0 <= x < 1. */
export const seeded = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const tokensOf = (text) => Math.ceil(Buffer.byteLength(text, 'utf8') / 4);
const blocksOf = (content) =>
  typeof content === 'string' ? [{ type: 'text', text: content }] : (content ?? []);

/** Everything a request sends to the model, in order: system blocks, then the messages. */
const promptBlocks = (body) => [
  ...blocksOf(body.system),
  ...(body.messages ?? []).flatMap((m) => blocksOf(m.content)),
];

/** A value that fits a JSON schema: the first enum value, 0 for a number, a short text. Objects hold every property. */
export const valueOfSchema = (schema) => {
  if (schema.const !== undefined) return schema.const;
  if (Array.isArray(schema.enum)) return schema.enum[0];
  switch (schema.type) {
    case 'object':
      return Object.fromEntries(
        Object.entries(schema.properties ?? {}).map(([key, value]) => [key, valueOfSchema(value)]),
      );
    case 'array':
      return schema.items === undefined ? [] : [valueOfSchema(schema.items)];
    case 'integer':
    case 'number':
      return 0;
    case 'boolean':
      return false;
    default:
      return 'Scored against the rubric level';
  }
};

/** The faults of a wrong answer: rename every id of an object of criteria, or push every number out of its range. */
const spoil = (value, kind) => {
  if (Array.isArray(value)) return value.map((v) => spoil(v, kind));
  if (typeof value === 'number') return kind === 'out_of_range' ? 1_000_000 : value;
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => {
      const nested = typeof v === 'object' && v !== null && !Array.isArray(v);
      if (key === 'id' && kind === 'wrong_ids') return [key, 'another_id'];
      return [nested && kind === 'wrong_ids' ? `${key}_x` : key, spoil(v, kind)];
    }),
  );
};

/** A minute's allowance that refills all the time. `take` answers false and takes nothing when there is not enough. */
const bucket = (perMinute, now) => {
  let level = perMinute;
  let at = now();
  const refill = () => {
    const t = now();
    level = Math.min(perMinute, level + ((t - at) / 60_000) * perMinute);
    at = t;
  };
  return {
    take(n) {
      refill();
      if (n > level) return false;
      level -= n;
      return true;
    },
    give(n) {
      refill();
      level = Math.min(perMinute, level + n);
    },
  };
};

/**
 * @param {object} [options]
 * @param {number} [options.seed]
 * @param {number} [options.speed] 10 = ten times as fast: delays shrink and quotas refill accordingly.
 * @param {[number, number]} [options.latencyMs] shortest and longest answer time, before `speed`.
 * @param {[number, number]} [options.outputTokens] fewest and most output tokens of one answer, thinking included.
 * @param {Record<string, {rpm?: number, tpm?: number}>} [options.quotas] by model id; a model without an entry has no limit.
 * @param {Record<string, number>} [options.rates] share of the requests that end in a fault, by kind, e.g. `{throttled: 0.02}`.
 * @param {readonly string[]} [options.models] the ids that exist; any other is 404.
 * @param {(body: object, schema: object | null) => unknown} [options.respond] the model's answer; the default fits the schema.
 * @param {() => number} [options.now] @param {(ms: number, signal?: AbortSignal) => Promise<void>} [options.sleep]
 */
export function createSimBedrock({
  seed = 1,
  speed = 1,
  latencyMs = [0, 0],
  outputTokens = [300, 500],
  quotas = {},
  rates = {},
  models = ['in.anthropic.claude-haiku-5-5', 'in.anthropic.claude-sonnet-5-6'],
  respond = (_body, schema) => (schema === null ? 'ok' : valueOfSchema(schema)),
  now = Date.now,
  sleep = defaultSleep,
} = {}) {
  for (const kind of Object.keys(rates)) known(kind);
  const random = seeded(seed);
  const clock = () => now() * speed;
  const between = ([min, max]) => Math.round(min + random() * (max - min));
  const buckets = new Map(
    Object.entries(quotas).map(([model, q]) => [
      model,
      {
        requests: q.rpm === undefined ? null : bucket(q.rpm, clock),
        tokens: q.tpm === undefined ? null : bucket(q.tpm, clock),
      },
    ]),
  );
  const cache = new Map();
  const forced = [];
  const calls = [];

  const pickFault = () => {
    const next = forced.shift();
    const roll = random();
    if (next !== undefined) return next;
    let sum = 0;
    for (const [kind, rate] of Object.entries(rates)) {
      sum += rate;
      if (roll < sum) return kind;
    }
    return null;
  };

  const usageOf = (model, body, output) => {
    const blocks = promptBlocks(body);
    const last = blocks.findLastIndex((b) => b.cache_control !== undefined);
    const count = (list) => list.reduce((n, b) => n + tokensOf(b.text ?? ''), 0);
    const prefix = blocks.slice(0, last + 1);
    const cached = count(prefix);
    let read = 0;
    let written = 0;
    if (cached >= CACHE_MIN_TOKENS) {
      const key = JSON.stringify([model, prefix.map((b) => b.text)]);
      if ((cache.get(key) ?? -Infinity) > clock()) read = cached;
      else written = cached;
      cache.set(key, clock() + CACHE_TTL_MS);
    }
    return {
      input_tokens: count(blocks) - read - written,
      cache_creation_input_tokens: written,
      cache_read_input_tokens: read,
      output_tokens: output,
    };
  };

  const answer = async (request, signal) => {
    const url = new URL(request.url);
    const model = decodeURIComponent(/^\/model\/([^/]+)\/invoke$/.exec(url.pathname)?.[1] ?? '');
    const call = { model, status: 0, fault: null, body: null, usage: null, atMs: clock() };
    calls.push(call);
    const fail = (kind) => {
      const [status, name, message] = HTTP_FAULTS[kind];
      Object.assign(call, { status, fault: kind });
      return Response.json({ message }, { status, headers: { 'x-amzn-ErrorType': name } });
    };
    if (url.protocol !== 'https:' || url.host !== HOST || request.method !== 'POST') {
      throw new TypeError('sim-bedrock: a request to another place');
    }
    if (
      !/^AWS4-HMAC-SHA256 .*\/ap-south-1\/bedrock\/aws4_request/.test(
        request.headers.get('authorization') ?? '',
      )
    ) {
      return fail('access_denied');
    }
    if (!models.includes(model)) return fail('not_found');
    let body;
    try {
      body = JSON.parse(await request.text());
    } catch {
      return fail('bad_request');
    }
    call.body = body;
    if (
      body.anthropic_version !== 'bedrock-2023-05-31' ||
      !Number.isInteger(body.max_tokens) ||
      promptBlocks(body).length === 0
    ) {
      return fail('bad_request');
    }

    const fault = pickFault();
    if (fault === 'network') {
      call.fault = fault;
      throw new TypeError('fetch failed');
    }
    if (fault === 'hang') {
      call.fault = fault;
      await new Promise((_, reject) => {
        const stop = () => reject(signal.reason);
        if (signal?.aborted) stop();
        signal?.addEventListener('abort', stop, { once: true });
      });
    }
    const quota = buckets.get(model);
    const input = promptBlocks(body).reduce((n, b) => n + tokensOf(b.text ?? ''), 0);
    const reserved = input + body.max_tokens;
    if (quota?.requests?.take(1) === false) return fail('throttled');
    if (quota?.tokens?.take(reserved) === false) return fail('throttled');

    if (fault !== null && fault in HTTP_FAULTS) {
      quota?.tokens?.give(reserved);
      return fail(fault);
    }
    // Decided before the wait, so that answers that overlap stay the same from run to run.
    const wait = between(latencyMs);
    const wanted = between(outputTokens);
    if (wait > 0) await sleep(wait / speed, signal);

    const cut = fault === 'max_tokens' || wanted > body.max_tokens;
    const usage = usageOf(model, body, cut ? body.max_tokens : wanted);
    quota?.tokens?.give(
      reserved -
        (usage.input_tokens + usage.cache_creation_input_tokens + BURNDOWN * usage.output_tokens),
    );
    const schema = body.output_config?.format?.schema ?? null;
    const value = respond(body, schema);
    const text = typeof value === 'string' && schema === null ? value : JSON.stringify(value);
    const content =
      fault === 'refusal'
        ? []
        : [
            {
              type: 'text',
              text: cut
                ? text.slice(0, Math.floor(text.length / 2))
                : fault === 'not_json'
                  ? `Here is the grade: ${text}`
                  : fault === 'wrong_ids' || fault === 'out_of_range'
                    ? JSON.stringify(spoil(value, fault))
                    : text,
            },
          ];
    Object.assign(call, { status: 200, fault: cut ? 'max_tokens' : fault, usage });
    return Response.json({
      id: `msg_sim_${String(calls.length)}`,
      type: 'message',
      role: 'assistant',
      model: model.replace(/^in\.anthropic\./, ''),
      content,
      stop_reason: fault === 'refusal' ? 'refusal' : cut ? 'max_tokens' : 'end_turn',
      stop_sequence: null,
      usage,
    });
  };

  return {
    /** Give this to the client in place of the global `fetch`. */
    fetch: async (input, init) => {
      const request = new Request(input, init);
      init?.signal?.throwIfAborted();
      return answer(request, init?.signal ?? request.signal);
    },
    /** The next requests end like this, one each, before `rates` is asked. */
    failNext: (...kinds) => {
      for (const kind of kinds) forced.push(known(kind));
    },
    /** Every request so far: model, status, fault, parsed body, usage, time. */
    calls,
  };
}

function known(kind) {
  if (!SIM_BEDROCK_FAULTS.includes(kind)) throw new Error(`sim-bedrock: no fault ${kind}`);
  return kind;
}

export function defaultSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener('abort', stop);
      resolve();
    }
    function stop() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
  });
}

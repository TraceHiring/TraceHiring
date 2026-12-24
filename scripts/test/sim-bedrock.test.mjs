// The simulated Bedrock (scripts/lib/sim-bedrock.mjs; specs/m5-scoring.md §11.3): each failure on request, both quotas, the cache, and
// the same run twice. The signature is only looked at for its scope; packages/vendors tests the signing.
import { describe, expect, it } from 'vitest';
import { SIM_BEDROCK_FAULTS, createSimBedrock, valueOfSchema } from '../lib/sim-bedrock.mjs';

const HAIKU = 'in.anthropic.claude-haiku-5-5';
const SONNET = 'in.anthropic.claude-sonnet-5-6';
const SCOPE = 'AWS4-HMAC-SHA256 Credential=AKIDSIM/20261224/ap-south-1/bedrock/aws4_request, x';
const urlOf = (model) =>
  `https://bedrock-runtime.ap-south-1.amazonaws.com/model/${encodeURIComponent(model)}/invoke`;
const schema = {
  type: 'object',
  properties: {
    clarity: {
      type: 'object',
      properties: { points: { type: 'integer', enum: [3, 6] }, reason: { type: 'string' } },
    },
    tone: { type: 'object', properties: { points: { type: 'integer' } } },
  },
};
const bodyOf = (patch = {}) => ({
  anthropic_version: 'bedrock-2023-05-31',
  max_tokens: 4000,
  messages: [{ role: 'user', content: 'a synthetic answer' }],
  output_config: { format: { type: 'json_schema', schema } },
  ...patch,
});
const call = (sim, { model = HAIKU, body = bodyOf(), auth = SCOPE, signal, url } = {}) =>
  sim.fetch(url ?? urlOf(model), {
    method: 'POST',
    headers: { authorization: auth, 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    signal,
  });
const textOf = async (res) => (await res.json()).content[0].text;

describe('a request that succeeds', () => {
  it('answers in the shape of the Messages API with JSON that fits the schema', async () => {
    const sim = createSimBedrock();
    const res = await call(sim);
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out).toMatchObject({ type: 'message', role: 'assistant', stop_reason: 'end_turn' });
    expect(JSON.parse(out.content[0].text)).toEqual({
      clarity: { points: 3, reason: 'Scored against the rubric level' },
      tone: { points: 0 },
    });
    expect(out.usage.output_tokens).toBeGreaterThanOrEqual(300);
    expect(sim.calls[0]).toMatchObject({ model: HAIKU, status: 200, fault: null });
  });
  it('a test can decide the answer from what the model read', async () => {
    const respond = (body) => ({ read: body.messages[0].content });
    expect(await textOf(await call(createSimBedrock({ respond })))).toBe(
      '{"read":"a synthetic answer"}',
    );
  });
});

describe('what AWS refuses', () => {
  it.each([
    ['throttled', 429, 'ThrottlingException'],
    ['not_ready', 429, 'ModelNotReadyException'],
    ['quota', 400, 'ServiceQuotaExceededException'],
    ['unavailable', 503, 'ServiceUnavailableException'],
    ['internal', 500, 'InternalServerException'],
    ['model_timeout', 408, 'ModelTimeoutException'],
    ['model_error', 424, 'ModelErrorException'],
    ['access_denied', 403, 'AccessDeniedException'],
    ['not_found', 404, 'ResourceNotFoundException'],
    ['retention', 400, 'ValidationException'],
    ['bad_request', 400, 'ValidationException'],
    ['schema', 400, 'ValidationException'],
  ])('%s is %i %s, once', async (kind, status, name) => {
    const sim = createSimBedrock();
    sim.failNext(kind);
    const res = await call(sim);
    expect([res.status, res.headers.get('x-amzn-errortype')]).toEqual([status, name]);
    expect(Object.keys(await res.json())).toEqual(['message']);
    expect((await call(sim)).status).toBe(200);
  });
  it('an unsigned request, one for another region or service, an unknown model and a broken body', async () => {
    const sim = createSimBedrock();
    const status = async (options) => (await call(sim, options)).status;
    expect(await status({ auth: '' })).toBe(403);
    expect(await status({ auth: SCOPE.replace('ap-south-1', 'us-east-1') })).toBe(403);
    expect(await status({ auth: SCOPE.replace('/bedrock/', '/ses/') })).toBe(403);
    expect(await status({ model: 'global.anthropic.claude-haiku-5-5' })).toBe(404);
    expect(await status({ body: '{' })).toBe(400);
    expect(await status({ body: bodyOf({ max_tokens: undefined }) })).toBe(400);
    expect(await status({ body: bodyOf({ anthropic_version: 'x' }) })).toBe(400);
  });
  it('a request to any other host never gets an answer', async () => {
    const sim = createSimBedrock();
    const url = urlOf(HAIKU).replace('ap-south-1', 'us-east-1');
    await expect(call(sim, { url })).rejects.toThrow('another place');
  });
});

describe('answers that arrive and are wrong', () => {
  const after = async (kind) => {
    const sim = createSimBedrock();
    sim.failNext(kind);
    return (await call(sim)).json();
  };
  it('a refusal has no content', async () => {
    expect(await after('refusal')).toMatchObject({ stop_reason: 'refusal', content: [] });
  });
  it('a cut-off answer is half of the JSON and used all its tokens', async () => {
    const out = await after('max_tokens');
    expect(out).toMatchObject({ stop_reason: 'max_tokens', usage: { output_tokens: 4000 } });
    expect(() => JSON.parse(out.content[0].text)).toThrow();
  });
  it('an answer longer than max_tokens is cut off without being asked to', async () => {
    const sim = createSimBedrock({ outputTokens: [900, 900] });
    const out = await (await call(sim, { body: bodyOf({ max_tokens: 800 }) })).json();
    expect(out.stop_reason).toBe('max_tokens');
  });
  it('text around the JSON, other ids, points out of range', async () => {
    expect((await after('not_json')).content[0].text).toMatch(/^Here is the grade: \{/);
    expect(Object.keys(JSON.parse((await after('wrong_ids')).content[0].text))).toEqual([
      'clarity_x',
      'tone_x',
    ]);
    const spoiled = JSON.parse((await after('out_of_range')).content[0].text);
    expect(spoiled.clarity.points).toBe(1_000_000);
  });
});

describe('no answer at all', () => {
  it('a dropped connection rejects; a hanging one waits for the abort', async () => {
    const sim = createSimBedrock();
    sim.failNext('network', 'hang');
    await expect(call(sim)).rejects.toThrow('fetch failed');
    const stop = new AbortController();
    const hanging = call(sim, { signal: stop.signal });
    stop.abort(new Error('timeout of the caller'));
    await expect(hanging).rejects.toThrow('timeout of the caller');
  });
  it('an abort during the wait ends it', async () => {
    const sim = createSimBedrock({ latencyMs: [60_000, 60_000] });
    const stop = new AbortController();
    const slow = call(sim, { signal: stop.signal });
    setTimeout(() => stop.abort(new Error('enough')), 5);
    await expect(slow).rejects.toThrow('enough');
  });
});

describe('quotas (input + max_tokens at the start, 10 x output at the end)', () => {
  const clock = () => {
    let t = 0;
    return { now: () => t, move: (ms) => (t += ms) };
  };
  it('requests a minute', async () => {
    const time = clock();
    const sim = createSimBedrock({ now: time.now, quotas: { [HAIKU]: { rpm: 2 } } });
    const status = async (model) => (await call(sim, { model })).status;
    expect([await status(), await status(), await status()]).toEqual([200, 200, 429]);
    expect(await status(SONNET)).toBe(200); // a quota of its own, or none
    time.move(30_000);
    expect([await status(), await status()]).toEqual([200, 429]);
  });
  it('tokens a minute: max_tokens is reserved, then given back except ten times the output', async () => {
    const time = clock();
    const sim = createSimBedrock({
      now: time.now,
      latencyMs: [20, 20], // so that two requests overlap
      outputTokens: [100, 100],
      quotas: { [HAIKU]: { tpm: 6000 } },
    });
    // About 5 input tokens. The first takes 4,005 of 6,000 and keeps about 1,005; the second and third as well.
    const status = async () => (await call(sim)).status;
    expect([await status(), await status(), await status()]).toEqual([200, 200, 429]);
    // Two at once: the second finds the reservation of the first.
    time.move(60_000);
    const pair = await Promise.all([call(sim), call(sim)]);
    expect(pair.map((r) => r.status).sort()).toEqual([200, 429]);
  });
  it('speed 60 turns a minute into a second', async () => {
    const time = clock();
    const sim = createSimBedrock({ now: time.now, speed: 60, quotas: { [HAIKU]: { rpm: 1 } } });
    const status = async () => (await call(sim)).status;
    expect([await status(), await status()]).toEqual([200, 429]);
    time.move(1000);
    expect(await status()).toBe(200);
  });
});

describe('the prompt cache', () => {
  const cached = (n) => ({
    type: 'text',
    text: 'r'.repeat(n),
    cache_control: { type: 'ephemeral' },
  });
  const usage = async (sim, prefix, answer) => {
    const messages = [{ role: 'user', content: [prefix, { type: 'text', text: answer }] }];
    return (await (await call(sim, { body: bodyOf({ messages }) })).json()).usage;
  };
  it('writes a prefix of 512 tokens once, reads it for the next answer, and never holds the answer', async () => {
    const sim = createSimBedrock();
    expect(await usage(sim, cached(4000), 'x'.repeat(400))).toMatchObject({
      input_tokens: 100,
      cache_creation_input_tokens: 1000,
      cache_read_input_tokens: 0,
    });
    expect(await usage(sim, cached(4000), 'y'.repeat(800))).toMatchObject({
      input_tokens: 200,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 1000,
    });
    expect((await usage(sim, cached(400), 'x')).cache_creation_input_tokens).toBe(0); // too short
  });
});

describe('determinism', () => {
  const run = async (seed) => {
    const sim = createSimBedrock({
      seed,
      latencyMs: [1, 2],
      sleep: async () => {},
      rates: { throttled: 0.3, refusal: 0.2 },
    });
    for (let i = 0; i < 30; i += 1) await call(sim);
    return sim.calls.map((c) => [c.fault, c.usage?.output_tokens ?? 0]);
  };
  it('one seed, one run; another seed, another', async () => {
    const first = await run(7);
    expect(await run(7)).toEqual(first);
    expect(await run(8)).not.toEqual(first);
    const kinds = new Set(first.map(([fault]) => fault));
    expect([...kinds].sort()).toEqual(['refusal', 'throttled', null].sort());
  });
  it('an unknown fault is a mistake in the test, not a silent success', () => {
    const sim = createSimBedrock();
    expect(() => sim.failNext('nothing')).toThrow('no fault');
    expect(() => createSimBedrock({ rates: { nothing: 1 } })).toThrow('no fault');
    expect(SIM_BEDROCK_FAULTS).toHaveLength(19);
  });
  it('valueOfSchema fills every kind it is given', () => {
    expect(
      valueOfSchema({
        type: 'object',
        properties: {
          a: { type: 'array', items: { type: 'boolean' } },
          b: { const: 'fixed' },
          c: { type: 'number' },
        },
      }),
    ).toEqual({ a: [false], b: 'fixed', c: 0 });
  });
});

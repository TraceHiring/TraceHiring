# ADR-038: `aws4fetch` also signs Bedrock `InvokeModel`, for the India profile only

- **Status:** Accepted (autopilot, 2026-12-24). Amends [ADR-034](ADR-034-aws4fetch-sigv4.md) decision 4 ("only these calls"). Spec `specs/m5-scoring.md` M5-6, M5-20, §7, §10.
- **Rests on:** [ADR-019](ADR-019-llm-hosting.md) (Claude in an India inference region) and the founder's answer F-M5-1 of 2026-12-22: the India profile (Mumbai and Hyderabad) is allowed, `apac.` and `global.` stay refused.

## Context
M5 grades written answers, drafts questions and compares the last question with an answer through Claude on Amazon Bedrock. The jobs Worker has to sign those requests. ADR-034 allows `aws4fetch` for SES and KMS and asks for a review of any other AWS call; this is that review. No current Claude model runs in Mumbai alone: Haiku 5.5 and Sonnet 5.6 are reached from there through the profile `in.anthropic.*`, which AWS routes to `ap-south-1` and `ap-south-2` only (AWS model cards, read on 2026-12-24).

## Decision
1. **One more call:** `POST https://bedrock-runtime.ap-south-1.amazonaws.com/model/{id}/invoke` (`InvokeModel`), service name `bedrock`, region `ap-south-1`. The host is a constant; the id comes from a list in code. No streaming, no `Converse`, no `bedrock-mantle` (it has retention settings of its own), no batch.
2. **The list holds two ids:** `in.anthropic.claude-haiku-5-5`, `in.anthropic.claude-sonnet-5-6`. Anything else is refused before a request is built: `apac.`, `global.`, a bare model id, and every model that AWS lets keep prompts for a review (Fable 5.x, Opus 5.6). A new model is a change of code, a new grader config and a new calibration run (M5-7).
3. **A client of its own** in `packages/vendors/src/bedrock/`. `messaging-aws.ts` stays as it is: a client that can send mail and unwrap keys must not learn to talk to a model, nor the other way round.
4. **A key of its own**, `BEDROCK_AWS_ACCESS_KEY_ID` and `BEDROCK_AWS_SECRET_ACCESS_KEY`, on the jobs Worker only. Its policy ([docs/infra/bedrock.md](../infra/bedrock.md), step 5) allows `bedrock:InvokeModel` on the two profiles, and on their models only through those profiles, and denies any change of retention or logging. If it leaks, the finder can spend money; they can read nothing.
5. **No prompt is stored at AWS:** the retention mode is `none` in both Regions and invocation logging is off, checked with an ops script before the first real call. With `none` Bedrock itself refuses a model that needs retention.
6. **CI never calls AWS.** Tests run against `scripts/lib/sim-bedrock.mjs` and an injected `fetch`. The mock grades until the founder's steps are done and the config has passed its calibration (M5-7, M5-22).
7. **Errors hold a kind and a status** (`VendorError`): never the prompt, the answer or a word of the vendor's text.

## Rejected alternatives, and why
- **AWS SDK v3 (`client-bedrock-runtime`), Anthropic's Bedrock SDK:** a large bundle and more CPU in a Worker, retries and logging we do not control, one more dependency to audit, for one HTTPS call.
- **A Bedrock API key (bearer token) without signing:** simpler, but a long-lived secret that travels with each request; a signature is bound to one request and a few minutes.
- **The AWS key of SES and KMS with more rights:** one leaked key would then open contact data and the model.
- **Anthropic's own API:** no processing in India.
- **`Converse` instead of `InvokeModel`:** neutral between vendors, which `LlmGrader` already is; structured output of Claude is documented by AWS for `InvokeModel`.

## Consequences
- No new dependency. The boundary rule already keeps `aws4fetch` inside `packages/vendors`.
- A model that AWS withdraws stops grading with an alert; nobody gets a zero (M5-9).
- The founder has steps to do that can take a week or longer (payment method, access): `docs/infra/bedrock.md`.

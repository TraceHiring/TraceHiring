// The vendor interfaces of M5 (specs/m5-scoring.md §4.2, §4.5, §7, AT-M5-12): what a request may hold is pinned here by its keys. Every
// adapter and mock has its own tests; these keep the shapes from growing a field that names a person, an org or a cause.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { RubricV2 } from '@trace/shared/contracts/m5';
import { VOICE_ITEM_LIMITS } from '@trace/shared/contracts/m1';
import {
  STT_JOB_REF,
  TRANSCRIPT_LIMITS,
  VENDOR_ERROR_KINDS,
  VENDOR_INTERFACES,
  VendorError,
  type ConsistencyRequest,
  type GradeRequest,
  type GradeRequestV2,
  type GradeResult,
  type GradeResultV2,
  type LlmGrader,
  type LlmGraderV2,
  type SttRequest,
} from './index.js';

describe('the key sets of the requests (no identity, org, position, cause or accommodation)', () => {
  it('GradeRequestV2 holds the rubric, the question, the answer and how it was given', () => {
    expectTypeOf<keyof GradeRequestV2>().toEqualTypeOf<
      'rubric' | 'question' | 'answer' | 'source'
    >();
    expectTypeOf<GradeRequestV2['rubric']>().toEqualTypeOf<RubricV2>();
    expectTypeOf<GradeRequestV2['source']>().toEqualTypeOf<'typed' | 'transcript'>();
  });
  it('ConsistencyRequest holds three texts, SttRequest the sound and its languages', () => {
    expectTypeOf<keyof ConsistencyRequest>().toEqualTypeOf<'quote' | 'probeText' | 'answer'>();
    expectTypeOf<keyof SttRequest>().toEqualTypeOf<'audio' | 'mime' | 'languages' | 'diarise'>();
  });
  it('a grade gives points and a reason by criterion, and no sum of its own (M5-8)', () => {
    expectTypeOf<keyof GradeResultV2>().toEqualTypeOf<
      'criteria' | 'modelId' | 'adapterVersion' | 'promptVersion' | 'usage'
    >();
    expectTypeOf<keyof GradeResultV2['criteria'][number]>().toEqualTypeOf<
      'id' | 'points' | 'reason'
    >();
  });
  it('the grader of older tests keeps its shape (A5-7)', () => {
    expectTypeOf<keyof GradeRequest>().toEqualTypeOf<'rubric' | 'item' | 'answer'>();
    expectTypeOf<ReturnType<LlmGrader['grade']>>().toEqualTypeOf<Promise<GradeResult>>();
    expectTypeOf<ReturnType<LlmGraderV2['grade']>>().toEqualTypeOf<Promise<GradeResultV2>>();
  });
});

describe('VendorError', () => {
  it.each(VENDOR_ERROR_KINDS)('%s: the message is the kind and nothing else', (kind) => {
    const error = new VendorError(kind, 429);
    expect(error).toBeInstanceOf(Error);
    expect({ ...error, message: error.message, cause: error.cause }).toEqual({
      name: 'VendorError',
      kind,
      status: 429,
      message: `vendor: ${kind}`,
      cause: undefined,
    });
    expect(new VendorError(kind).status).toBeNull();
  });
});

describe('the limits of an untrusted speech vendor', () => {
  it('a reference is plain text of 8 to 128 characters that cannot leave its place in a URL', () => {
    for (const good of ['abcd1234', 'A_b-9'.repeat(5), 'x'.repeat(128)]) {
      expect(STT_JOB_REF.test(good), good).toBe(true);
    }
    for (const bad of ['short', 'x'.repeat(129), 'abcd/../1234', 'abcd1234?x=1', 'abcd1234\n']) {
      expect(STT_JOB_REF.test(bad), JSON.stringify(bad)).toBe(false);
    }
  });
  it('the longest answer fits', () => {
    expect(TRANSCRIPT_LIMITS.endMs).toBeGreaterThan(VOICE_ITEM_LIMITS.maxAnswerSeconds.max * 1000);
  });
  // Rule 7: such an option may not even be nameable.
  it('no interface has a word for emotion, stress, accent, gender or age', () => {
    expect(VENDOR_INTERFACES).toEqual(expect.arrayContaining(['ConsistencyCheck', 'SttProvider']));
    for (const file of ['stt-provider.ts', 'consistency-check.ts', 'llm-grader.ts']) {
      const code = readFileSync(resolve(import.meta.dirname, file), 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
        .join('\n');
      expect(code, file).not.toMatch(/emotion|stress|accent|gender|\bage\b|sentiment|personality/i);
    }
  });
});

// One key-id pattern (specs/m3a-session-authority.md A-20). The contract holds it; both Workers' verifiers must use it,
// and the operator scripts, which import no TypeScript, hold a copy. A key id that one side accepts and another refuses
// fails every candidate login.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CANDIDATE_KID_RE } from '../lib/candidate-kids.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => readFileSync(path.join(REPO, file), 'utf8');
const VERIFIERS = ['workers/edge/src/token.ts', 'services/api/src/modules/candidate/token.ts'];

describe('the candidate key id pattern', () => {
  it('is the same in the contract and in the scripts', () => {
    const found = /export const KID_RE = \/(.+)\/;/.exec(read('packages/shared/src/contracts.ts'));
    expect(found?.[1]).toBe(CANDIDATE_KID_RE.source);
    expect(CANDIDATE_KID_RE.flags).toBe('');
  });

  it.each(VERIFIERS)('is the contract’s in %s, which holds no copy', (file) => {
    const src = read(file);
    expect(src).toMatch(/import \{[^}]*\bKID_RE\b[^}]*\} from '@trace\/shared\/contracts';/);
    expect(src).toContain('kid: z.string().regex(KID_RE)');
    expect(src).not.toContain('^d1-');
  });

  it.each([
    ['d1-2026-10', true],
    ['d1-2026-10-b', true],
    ['d1-2026-13', false],
    ['d1-2026-10-B', false],
    ['d1-2026-10-bc', false],
  ])('%s: %s', (kid, ok) => {
    expect(CANDIDATE_KID_RE.test(kid)).toBe(ok);
  });
});

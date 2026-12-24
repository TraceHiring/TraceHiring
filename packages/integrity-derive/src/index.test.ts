import { describe, expect, it } from 'vitest';

describe('@trace/integrity-derive', () => {
  it('exports nothing yet', async () => {
    expect(Object.keys(await import('./index.js'))).toEqual([]);
  });
});

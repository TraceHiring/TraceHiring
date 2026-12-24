import { describe, expect, it } from 'vitest';

describe('@trace/capture', () => {
  it('exports nothing yet', async () => {
    expect(Object.keys(await import('./index.js'))).toEqual([]);
  });

  it('has an entry for the listeners alone', async () => {
    expect(Object.keys(await import('./signals.js'))).toEqual([]);
  });
});

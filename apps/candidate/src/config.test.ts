// Trace's support address of a build (specs/m3b-candidate-experience.md B-25, F-M3b-7): shown only when it is set and is one.
import { expect, it } from 'vitest';
import { supportAddress, TRACE_SUPPORT } from './config';

it('is hidden until a build sets it, and never anything but an address', () => {
  expect(TRACE_SUPPORT).toBeNull();
  expect(supportAddress('help@example.test')).toBe('help@example.test');
  for (const bad of [
    undefined,
    '',
    'help',
    'a b@example.test',
    'x@y.test?subject=1',
    'x@y.test\nz',
  ])
    expect(supportAddress(bad)).toBeNull();
});

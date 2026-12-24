// @vitest-environment happy-dom
// The warning before a reload while offline (M3A-REV-21). It asks and does nothing else (B-27).
import { afterEach, expect, it, vi } from 'vitest';
import { mount, type Mounted } from './dom.test-helpers';
import { useLeaveWarning } from './leave-guard';

function Probe({ active }: { active: boolean }) {
  useLeaveWarning(active);
  return null;
}
let app: Mounted | undefined;
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  vi.unstubAllGlobals();
});
const asks = () => {
  const event = new Event('beforeunload', { cancelable: true });
  globalThis.dispatchEvent(event);
  return event.defaultPrevented;
};

it('asks only while it is on, never after, and sends nothing', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  app = await mount(<Probe active={false} />);
  expect(asks()).toBe(false);
  await app.unmount();
  app = await mount(<Probe active />);
  expect(asks()).toBe(true);
  await app.unmount();
  app = undefined;
  expect(asks()).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
});

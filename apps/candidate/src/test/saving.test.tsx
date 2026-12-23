// @vitest-environment happy-dom
// The test screen and the device's copy of the unacknowledged events (specs/m3a-session-authority.md §7, W2-10, W2-13):
// what is typed is stored until the edge acknowledged it, "Keep this page open" when the device is not saving, and the
// stored records of a stream that a section transition ended.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  click,
  mount,
  settle,
  typeInto,
  waitFor,
  waitForButton,
  type Mounted,
} from '../dom.test-helpers';
import { createFakeSession, type FakeSession } from '../fake-session.test-helpers';
import {
  mcqSection,
  nonceOf,
  SESSION_ID,
  SESSION_TOKEN,
  writtenSection,
} from '../fixtures.test-helpers';
import { createSessionBuffers } from '../session-buffers';
import {
  fakeDevice,
  fakeRecover,
  type FakeDevice,
  testDefaults,
} from '../session-fakes.test-helpers';
import { Test } from './Test';
import { testCopy } from './copy';

let app: Mounted | undefined;
let device: FakeDevice;

const render = async (edge: FakeSession) => {
  app = await mount(
    <Test
      {...testDefaults()}
      api={edge.api}
      sessionToken={SESSION_TOKEN}
      view={edge.view()}
      offsetMs={0}
      buffers={createSessionBuffers(device.openBuffer, edge.api)}
      sentAtMono={performance.now()}
      recover={fakeRecover}
      onSuspended={() => undefined}
      onReceipt={() => undefined}
      onEnd={() => undefined}
    />,
  );
  return app.container;
};

beforeEach(() => {
  device = fakeDevice();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  vi.restoreAllMocks();
});

const textarea = (c: HTMLElement) => waitFor(() => c.querySelector('textarea'), 'textarea');

describe('the test screen and the device', { timeout: 20_000 }, () => {
  it('keeps every unacknowledged event on the device, with its nonce, until the edge has it', async () => {
    const edge = createFakeSession();
    const container = await render(edge);
    await click(await waitForButton(container, testCopy['test.next'].en));
    const box = await textarea(container);
    edge.net.up = false;
    await typeInto(box, 'kept here');
    const edit = { kind: 'answer.text', item: 2, i: 'kept here', n: nonceOf(2) };
    expect(device.events(SESSION_ID)).toContainEqual(expect.objectContaining(edit));
    await waitFor(
      () => container.textContent?.includes(testCopy['test.offline'].en),
      'offline',
      6_000,
    );
    expect(device.events(SESSION_ID)).toContainEqual(expect.objectContaining(edit));
    edge.net.up = true;
    await waitFor(() => edge.texts.get(2) === 'kept here', 'the edit', 6_000);
    await waitFor(() => device.events(SESSION_ID).length === 0, 'an empty store');
  });

  it('says "Keep this page open" while the device is not saving, and only then', async () => {
    const container = await render(createFakeSession());
    expect(testCopy['test.keepOpen'].en).toBe('Keep this page open');
    expect(container.textContent).not.toContain(testCopy['test.keepOpen'].en);
    for (const [status, shown] of [
      ['full', true],
      ['saving', false],
      ['off', true],
    ] as const) {
      device.setStatus(status);
      await settle();
      expect(container.textContent?.includes(testCopy['test.keepOpen'].en), status).toBe(shown);
    }
  });

  it('after a section transition the old stream leaves the device once its held events are on the next one', async () => {
    const edge = createFakeSession({
      sections: [{ section: mcqSection() }, { section: writtenSection() }],
    });
    const container = await render(edge);
    const [old] = [...edge.streams.keys()];
    await click(await waitForButton(container, testCopy['test.finishSection'].en));
    await click(await waitForButton(container, testCopy['test.finishConfirm'].en));
    await textarea(container);
    await waitFor(() => device.log.includes(`drop:${old}`), 'the drop');
    const next = [...edge.streams.keys()].at(-1);
    expect(next).not.toBe(old);
    expect([...(device.stores.get(SESSION_ID)?.keys() ?? [])].filter((id) => id !== next)).toEqual(
      [],
    );
  });
});

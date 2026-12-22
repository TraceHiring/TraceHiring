// One buffer per session and page (specs/m3a-session-authority.md A-12, W2-12): the same object for every caller, closed
// (never wiped) when the page moves to another session, and a status the screen can subscribe to.
import { describe, expect, it, vi } from 'vitest';
import { SESSION_ID, SESSION_TOKEN } from './fixtures.test-helpers';
import { createSessionBuffers } from './session-buffers';
import { fakeDevice } from './session-fakes.test-helpers';

const OTHER = '99999999-1111-4111-8111-111111111111';
const api = { bufferKey: async () => ({ ok: false, code: 'network', status: 0 }) as const };

describe('session buffers', () => {
  it('opens one buffer per session and token, and closes the one before it without deleting anything', () => {
    const device = fakeDevice();
    const buffers = createSessionBuffers(device.openBuffer, api);
    const first = buffers.open(SESSION_TOKEN, SESSION_ID);
    expect(buffers.open(SESSION_TOKEN, SESSION_ID)).toBe(first);
    expect(device.log).toEqual(['open']);
    const next = buffers.open('new.session.token', SESSION_ID);
    expect(next).not.toBe(first);
    expect(buffers.open('new.session.token', OTHER)).not.toBe(next);
    expect(device.log).toEqual(['open', 'close', 'open', 'close', 'open']);
  });

  it('close keeps the store, wipe deletes it; both forget the buffer and may be repeated', async () => {
    const device = fakeDevice();
    const buffers = createSessionBuffers(device.openBuffer, api);
    const events = [{ seq: 1, t: 0, kind: 'heartbeat' }] as const;
    await buffers.open(SESSION_TOKEN, SESSION_ID).sync({ streamId: OTHER, events });
    buffers.close();
    buffers.close();
    expect(device.events(SESSION_ID)).toEqual(events);
    buffers.open(SESSION_TOKEN, SESSION_ID);
    await buffers.wipe();
    await buffers.wipe();
    expect(device.events(SESSION_ID)).toEqual([]);
    expect(device.log).toEqual(['open', 'close', 'open', 'wipe']);
  });

  it('tells its subscribers of every status change, across buffers', () => {
    const device = fakeDevice();
    const buffers = createSessionBuffers(device.openBuffer, api);
    const listener = vi.fn();
    const off = buffers.subscribe(listener);
    expect(buffers.status()).toBeNull();
    buffers.open(SESSION_TOKEN, SESSION_ID);
    expect(buffers.status()).toBe('saving');
    device.setStatus('full');
    expect(buffers.status()).toBe('full');
    expect(listener).toHaveBeenCalledTimes(2);
    buffers.close();
    expect(buffers.status()).toBeNull();
    off();
    device.setStatus('off');
    expect(listener).toHaveBeenCalledTimes(3);
  });
});

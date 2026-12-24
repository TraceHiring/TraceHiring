// AT-M3b-11, edge half (specs/m3b-candidate-experience.md B-36, B-43): the device summary of the first start is pinned and
// carried by every message; it can refuse nothing, and a start without one says "unknown". Synthetic data only.
import { DEVICE_CHECK_UNKNOWN, type DeviceCheckSummary } from '@trace/shared/contracts/m3b';
import { describe, expect, it } from 'vitest';
import {
  coreHarness,
  extras,
  progressOf,
  sessionHarness,
  startCore,
  startInput,
} from './session.test-helpers.js';

const DEVICE: DeviceCheckSummary = {
  policyId: 'dev-v1',
  tier: 1,
  inputMethod: 'touch',
  browser: { family: 'samsung', major: 27 },
  cameraAvailable: false,
  micAvailable: false,
  network: 'slow',
};
const START = { rulesAcknowledged: true, photo: { skippedReason: 'camera_denied' } };

describe('the device summary of a session (B-36)', () => {
  it('is pinned at the first start and sent with every message; a later login changes nothing', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h, { extras: extras({ device: DEVICE }) });
    const other = extras({ device: { ...DEVICE, tier: 3 } });
    expect(await h.core.start(startInput(h.sha256, { extras: other }))).toMatchObject({ ok: true });
    expect(h.progress[0]?.device).toEqual(DEVICE);
    // The view shows the candidate nothing about it.
    expect(JSON.stringify(view)).not.toContain('samsung');
    const attached = await h.core.start(startInput(h.sha256));
    if (!attached.ok || attached.kind !== 'live') throw new Error('refused');
    await h.core.submit(
      { nonce: startInput(h.sha256).nonce, orgId: startInput(h.sha256).orgId },
      { streamId: attached.view.streamId, finalSeq: 0 },
    );
    expect(h.queue.sent[0]).toMatchObject({ device: DEVICE, accommodationApplied: false });
  });

  it('the weakest device starts like any other, and a start without a summary is unknown', async () => {
    for (const device of [DEVICE, undefined]) {
      const h = await sessionHarness();
      const lobby = await h.login();
      const res = await h.request('POST', '/v1/session/start', {
        token: lobby,
        json: { ...START, ...(device === undefined ? {} : { device }) },
      });
      expect(res.status).toBe(200);
      for (const session of h.session.sessions.values()) await session.core.alarm();
      expect(progressOf(h.queue.sent)[0]?.device).toEqual(device ?? DEVICE_CHECK_UNKNOWN);
    }
  });

  it('a summary that says more than the contract is refused', async () => {
    const h = await sessionHarness();
    const lobby = await h.login();
    const res = await h.request('POST', '/v1/session/start', {
      token: lobby,
      json: { ...START, device: { ...DEVICE, lowLight: true } },
    });
    expect(res.status).toBe(400);
  });
});

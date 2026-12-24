// What the invitation's object holds about the photo and about a portal login, on the bare OtpCore (specs/m3b-candidate-experience.md
// B-9, B-10, B-29). Found by the coverage list (M3A-REV-10). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MapKv } from './edge.test-helpers.js';
import { OtpCore } from './otp-core.js';

const T0 = 1_790_000_000_000;

describe('the start photo of a candidate whose camera is off (B-9, B-10)', () => {
  const FLAGS = { applied: true, cameraOff: true, micMonitoringOff: false };
  const ID = '12121212-3434-4565-8787-909090909090';

  it('takes no upload slot, declared or only proposed; with the camera on it does', async () => {
    const core = new OtpCore(new MapKv(), { now: () => T0 });
    await core.proposeDeclaration(ID, FLAGS);
    expect(core.takePhotoSlot()).toEqual({ ok: false, error: 'conflict' });
    await core.confirmDeclaration(ID);
    expect(core.takePhotoSlot()).toEqual({ ok: false, error: 'conflict' });

    const other = new OtpCore(new MapKv(), { now: () => T0 });
    await other.proposeDeclaration(ID, { ...FLAGS, cameraOff: false });
    expect(other.takePhotoSlot()).toEqual({ ok: true, n: 1 });
  });
});

describe('a portal login from before logins had a purpose (B-29)', () => {
  it('opens what it was made for: the time slots, and the status page', async () => {
    const kv = new MapKv();
    const core = new OtpCore(kv, { now: () => T0 });
    const out = await core.issue('status');
    if (!out.ok) throw new Error('no code');
    const login = await core.verify(out.code);
    if (!login.ok) throw new Error('no login');
    expect(await core.portalGate(login.nonce, 'portal_slots')).toEqual({
      ok: false,
      error: 'token_invalid',
    });
    kv.delete('portal:purpose');
    expect(await core.portalGate(login.nonce, 'portal_slots')).toEqual({ ok: true });
    expect(await core.portalGate(login.nonce, 'portal_status')).toEqual({ ok: true });
  });
});

// The device check (specs/m3b-candidate-experience.md B-6, §3.2): a stub that stream D7 replaces with the probes. The props are
// fixed: it names no api, store or uploader (SEC-13), its pictures and sound stay on the device, and "Continue" is always
// there.
import type { DeviceCheckSummary } from '@trace/shared/contracts/candidate';
import { DEVICE_TIER_POLICY_V1 } from '@trace/shared/device-policy';
import { commonCopy } from '../i18n/common';
import { useCopy } from '../i18n/language';
import type { DeviceUses } from '../media/accommodations';
import type { ConsentProof } from '../media/consent';
import { StepHeading, ui } from '../ui';
import { deviceCheckCopy } from './copy';

export interface DeviceCheckProps {
  /** Only what this test uses and this candidate did not switch off is looked at. */
  uses: DeviceUses;
  consent: ConsentProof;
  /** One round trip of 64 KiB each way, in ms; null when there was no result. It can take 30 s: the probe has its own limit. */
  netcheck(): Promise<number | null>;
  onDone(summary: DeviceCheckSummary): void;
}

/** Nothing was looked at. */
const UNKNOWN: DeviceCheckSummary = {
  policyId: DEVICE_TIER_POLICY_V1.id,
  tier: 'unknown',
  inputMethod: 'unknown',
  browser: { family: 'other', major: null },
  cameraAvailable: null,
  micAvailable: null,
  network: 'unknown',
};

export default function DeviceCheck({ onDone }: DeviceCheckProps) {
  const t = useCopy(deviceCheckCopy);
  const common = useCopy(commonCopy);
  return (
    <section>
      <StepHeading>{t('device.title')}</StepHeading>
      <p className={ui.text}>{t('device.intro')}</p>
      <div className={ui.actions}>
        <button type="button" className={ui.button} onClick={() => onDone(UNKNOWN)}>
          {common('common.continue')}
        </button>
      </div>
    </section>
  );
}

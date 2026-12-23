// Runs the fixed work on a thread of its own and tells how long each run took. It reads and sends nothing else.
import { DEVICE_TIER_POLICY_V1 } from '@trace/shared/device-policy';
import { work } from './benchmark';

for (let run = 0; run < DEVICE_TIER_POLICY_V1.runs; run += 1) {
  const from = performance.now();
  // The result is part of the message, so that no engine leaves the work out.
  const result = work();
  self.postMessage({ ms: performance.now() - from, result });
}

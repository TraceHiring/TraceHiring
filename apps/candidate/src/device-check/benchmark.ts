// The device check's fixed piece of work (specs/m3b-candidate-experience.md B-6, B-36): the same sums on every device, timed in a
// worker, so the page stays usable. The thresholds are `DEVICE_TIER_POLICY_V1`'s and provisional until a real low-end phone
// was measured (DC-M3b-3). Another amount of work would need another policy id.
const ROUNDS = 6_000_000;

export const work = (): number => {
  let x = 123_456_789;
  let sum = 0;
  for (let i = 0; i < ROUNDS; i += 1) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    sum += Math.sqrt(x & 0xffff) * 0.5;
  }
  return sum;
};

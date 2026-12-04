// DC-M2-5 (specs/m2-scheduling-invites.md §8): WebCrypto AES-GCM + HMAC cost of one 200-row invite batch with the
// real package: protectContact per row (the api's ingest path, §6.2) and revealContact per row (the messaging
// consumer, §6.3). Measured locally (Node WebCrypto); the staging half waits for OPEN-8a like DC-M2-3. The test checks
// correctness and a loose regression ceiling only; the printed numbers are the recorded measurement. Synthetic data.
import { describe, expect, it } from 'vitest';
import { CIPHERTEXT_RE, protectContact, revealContact } from './index.js';
import type { ContactKeys, ProtectedContact } from './index.js';

const ORG = '00000000-0000-4000-8000-0000000000d5';
const ROWS = 200;
// 20 batches: Windows process CPU accounting moves in ~15.6 ms ticks, so a single batch is too coarse to read.
const RUNS = 20;

function cpuMs(start: NodeJS.CpuUsage): number {
  const d = process.cpuUsage(start);
  return (d.user + d.system) / 1000;
}

async function keys(): Promise<ContactKeys> {
  return {
    contactsKey: await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]),
    bidxKey: await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
    keyVersion: 1,
  };
}

const row = (i: number) => ({
  orgId: ORG,
  fullName: `Synthetic Candidate ${String(i)}`,
  email: `candidate.${String(i)}@example.test`,
  phone: `98765${String(10000 + i).slice(-5)}`,
});

describe('DC-M2-5 crypto cost for a 200-row batch', () => {
  it('protects and reveals 200 rows; records CPU and wall time', async () => {
    const k = await keys();
    // Warm-up (JIT and key import paths), not counted.
    await protectContact(k, row(0));
    const results: {
      protectCpu: number;
      protectWall: number;
      revealCpu: number;
      revealWall: number;
    }[] = [];
    let last: ProtectedContact[] = [];
    for (let r = 0; r < RUNS; r += 1) {
      let c = process.cpuUsage();
      let t = performance.now();
      const out: ProtectedContact[] = [];
      for (let i = 0; i < ROWS; i += 1) out.push(await protectContact(k, row(i)));
      const protectWall = performance.now() - t;
      const protectCpu = cpuMs(c);
      c = process.cpuUsage();
      t = performance.now();
      for (const p of out) await revealContact(k.contactsKey, ORG, p);
      results.push({
        protectCpu,
        protectWall,
        revealCpu: cpuMs(c),
        revealWall: performance.now() - t,
      });
      last = out;
    }
    expect(last).toHaveLength(ROWS);
    expect(last.every((p) => CIPHERTEXT_RE.test(p.emailCt))).toBe(true);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const summary = {
      rows: ROWS,
      runs: RUNS,
      node: process.version,
      protectCpuMsMean: Number(mean(results.map((x) => x.protectCpu)).toFixed(1)),
      protectWallMsMean: Number(mean(results.map((x) => x.protectWall)).toFixed(1)),
      revealCpuMsMean: Number(mean(results.map((x) => x.revealCpu)).toFixed(1)),
      revealWallMsMean: Number(mean(results.map((x) => x.revealWall)).toFixed(1)),
    };
    console.log(`DC-M2-5 ${JSON.stringify(summary)}`);
    // Loose regression ceiling (a slow shared runner must still pass): 25 ms of CPU per row would mean a broken path.
    expect(summary.protectCpuMsMean / ROWS).toBeLessThan(25);
  }, 120_000);
});

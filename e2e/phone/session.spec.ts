// A person takes a test on a real Android phone against the local stack (specs/m3b-candidate-experience.md DC-M3b-3, DC-M3b-8;
// the steps: docs/progress/m3b-phone-test.md). Started by `node scripts/e2e-local.mjs --phone`. The phone hangs on the USB
// cable and reaches the stack as its own `localhost`, which a browser trusts with a camera and a microphone. This run opens the
// invitation on the phone, shows each one-time code in the terminal, gives the way back after the cable was out, and at the end
// writes down what the server keeps: numbers and times only. Synthetic candidate, local stack, no evidence for a gate by itself.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { readDb } from '../support/db.js';
import { env, poll, sleep } from '../support/http.js';
import { M3aRun } from '../support/m3a.js';
import { publishSpoken, type SpokenShape } from '../support/m3b.js';
import { STANDARD } from '../support/m3b-voice.js';
import { otpCodeIn } from '../support/outbox.js';

const RECORD = path.join('test-results', 'm3b-phone.json');
const PROBE_PORT = 5181;
const CHROME = 'com.android.chrome';
const SHAPE: SpokenShape = {
  ...{ mcq: 3, written: 1, voice: 2, durationMinutes: 60 },
  ...{ prepSeconds: 30, maxAnswerSeconds: 60, settings: STANDARD },
};
const ADB =
  process.env['E2E_ADB'] ??
  path.join(homedir(), 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', 'adb.exe');

const adb = (...args: string[]): string | null => {
  const r = spawnSync(ADB, args, { encoding: 'utf8', timeout: 20_000, windowsHide: true });
  return r.status === 0 ? r.stdout : null;
};
/** For the person at the computer. */
const say = (text: string) => process.stdout.write(`\n>>> ${text}\n`);
const portOf = (name: string) => new URL(env(name)).port;

/** The phone's own `localhost` leads here. Lost when the cable is out, so it is set again whenever it is missing. */
const connect = (ports: readonly string[]): boolean => {
  const there = adb('reverse', '--list');
  if (there === null) return false;
  return ports.every(
    (port) =>
      there.includes(`tcp:${port} `) || adb('reverse', `tcp:${port}`, `tcp:${port}`) !== null,
  );
};
const open = (url: string) => {
  // The phone's shell reads the line: single quotes keep `#` and `&` in the address.
  if (adb('shell', `am start -a android.intent.action.VIEW -d '${url}' ${CHROME}`) === null)
    throw new Error('Chrome did not open on the phone');
};

const PROBE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Trace</title>
<p style="font:20px sans-serif">Looking at this browser. Your test opens by itself in a moment.</p><script>
const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/mp4;codecs=mp4a.40.2', 'audio/ogg;codecs=opus'];
const has = typeof MediaRecorder === 'function';
fetch('/', { method: 'POST', body: JSON.stringify({ secure: isSecureContext, recorder: has,
  types: Object.fromEntries(types.map((t) => [t, has && MediaRecorder.isTypeSupported(t)])),
  wasDiscarded: 'wasDiscarded' in document, screen: [screen.width, screen.height], cores: navigator.hardwareConcurrency,
  memoryGb: navigator.deviceMemory ?? null }) });
</script>`;

/** What this browser can record, asked on a page of this run's own. */
const probe = async (): Promise<unknown> => {
  let got: unknown;
  const server = createServer((req, res) => {
    if (req.method !== 'POST') {
      res.setHeader('content-type', 'text/html').end(PROBE);
      return;
    }
    let body = '';
    req.on('data', (part: Buffer) => (body += part.toString('utf8')));
    req.on('end', () => {
      got = JSON.parse(body) as unknown;
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(PROBE_PORT, '127.0.0.1', resolve));
  try {
    open(`http://localhost:${PROBE_PORT}/`);
    return await poll('the phone’s answer', { timeoutMs: 60_000, everyMs: 500 }, async () => got);
  } finally {
    server.close();
    server.closeAllConnections();
  }
};

const sessionOf = (invitationId: string): { id: string; state: string } | null => {
  const [line] = readDb(
    `select to_jsonb(x) from (select id, state from public.sessions where invitation_id = :'inv') x;`,
    { inv: invitationId },
    'looking for the session',
  );
  return line === undefined ? null : (JSON.parse(line) as { id: string; state: string });
};

test('a person takes a test on the phone', async () => {
  test.setTimeout(115 * 60_000);
  const ports = [portOf('E2E_CANDIDATE_URL'), portOf('E2E_EDGE_URL'), String(PROBE_PORT)];
  say(
    'Connect the phone with the USB cable. If the phone asks "Allow USB debugging?", press Allow.',
  );
  await poll('a phone on the cable', { timeoutMs: 15 * 60_000, everyMs: 2_000 }, async () =>
    adb('get-state')?.trim() === 'device' && connect(ports) ? true : undefined,
  );
  const version = /versionName=(\S+)/.exec(adb('shell', `dumpsys package ${CHROME}`) ?? '')?.[1];
  const android = adb('shell', 'getprop ro.build.version.release')?.trim();
  const record: Record<string, unknown> & { codes: string[]; cable: string[] } = {
    ...{ startedAt: new Date().toISOString(), chrome: version ?? null, android: android ?? null },
    ...{ codes: [], cable: [] },
  };
  const keep = () => {
    mkdirSync(path.dirname(RECORD), { recursive: true });
    writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`);
  };
  record['browser'] = await probe();
  keep();

  const tag = randomBytes(3).toString('hex');
  const run = await M3aRun.open(
    'M3B_VOICE_UPLOAD',
    `Phone test ${tag}`,
    SHAPE,
    publishSpoken(SHAPE),
  );
  try {
    const invitation = await run.invite(`phone-${tag}`);
    open(`${new URL(env('E2E_CANDIDATE_URL')).origin}/i#${invitation.token}`);
    say('The test is open on the phone. Follow the steps in docs/progress/m3b-phone-test.md.');

    const seen = new Set<string>();
    let there = true;
    let session: ReturnType<typeof sessionOf> = null;
    /** After the end there are ten more minutes for the last steps. */
    let until = Date.now() + 100 * 60_000;
    while (Date.now() < until) {
      const connected = connect(ports);
      if (connected !== there) {
        there = connected;
        record.cable.push(`${new Date().toISOString()} ${there ? 'in' : 'out'}`);
        say(there ? 'The phone is connected again.' : 'The phone is not connected.');
        keep();
      }
      for (const entry of await run.outbox.list()) {
        if (entry.kind !== 'otp' || entry.candidateLabel !== invitation.label || seen.has(entry.id))
          continue;
        seen.add(entry.id);
        record.codes.push(entry.createdAt);
        say(`CODE FOR THE PHONE: ${otpCodeIn(entry.bodyText) ?? '(none in the message)'}`);
        keep();
      }
      const before = session?.state;
      session = sessionOf(invitation.invitationId);
      if (session !== null && session.state !== before) {
        say(`The test is now: ${session.state}`);
        if (session.state !== 'in_progress') until = Math.min(until, Date.now() + 10 * 60_000);
      }
      await sleep(2_000);
    }
    if (session === null) throw new Error('no test was started on the phone');

    const { id } = session;
    record['state'] = session.state;
    const lines = (await run.evidence(id, 'chain.ndjson')) ?? '';
    record['chain'] = lines
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { kind: string; at: string })
      .filter(({ kind }) => kind !== 'batch')
      .map(({ kind, at }) => `${at} ${kind}`);
    const mirror = JSON.parse((await run.evidence(id, 'mirror.json')) ?? '{}') as {
      voice?: Record<string, unknown>[];
    };
    const FACTS =
      'position attempt mime bytes durationMs ttfsMs prepUsedMs endedBy complete failure'.split(
        ' ',
      );
    record['recordings'] = (mirror.voice ?? []).map((v) =>
      Object.fromEntries(FACTS.filter((name) => name in v).map((name) => [name, v[name]])),
    );
    keep();
    say(`Finished. What was measured is in e2e/${RECORD.replaceAll('\\', '/')}`);
    expect(session.state).toBe('submitted');
  } finally {
    adb('reverse', '--remove-all');
    keep();
    await run.close();
  }
});

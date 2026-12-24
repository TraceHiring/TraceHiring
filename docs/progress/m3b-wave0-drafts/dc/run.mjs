// Day-one checks DC-M3b-1, 2 and 5 in Playwright's Chromium (specs/m3b-candidate-experience.md §10). Stand-alone: its own
// page and server, nothing of the app or of e2e/. node run.mjs [throttle] [audio] [font <original 400.woff2>]
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../../..');
const { chromium } = createRequire(path.join(root, 'e2e/package.json'))('@playwright/test');
const which = process.argv.slice(2);
const has = (n) => which.length === 0 || which.includes(n);
const dir = mkdtempSync(path.join(tmpdir(), 'trace-dc-'));
const files = new Map();
const server = http.createServer((req, res) => {
  if (req.method === 'POST') {
    let n = 0;
    req.on('data', (d) => (n += d.length)).on('end', () => res.end(String(n)));
    return;
  }
  const f = files.get(req.url);
  res.writeHead(200, { 'content-type': f ? 'font/woff2' : 'text/html; charset=utf-8' });
  res.end(f ?? '<!doctype html><html lang="hi"><body></body></html>');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const RATE = 48000;
const [LEAD_S, TALK_S] = [2, 10];
/** A quiet room, then something with the loudness steps of speech. Synthetic: nobody's voice. */
const wav = () => {
  const n = RATE * (LEAD_S + TALK_S);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0).toString();
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  let seed = 7;
  for (let i = 0; i < n; i += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const noise = (seed / 0x7fffffff - 0.5) * 0.004;
    const t = i / RATE;
    const talk =
      t < LEAD_S
        ? 0
        : 0.3 * (0.6 + 0.4 * Math.sin(t * 25)) * Math.sin(2 * Math.PI * 180 * t) +
          0.1 * Math.sin(2 * Math.PI * 900 * t);
    b.writeInt16LE(Math.round((noise + talk) * 32000), 44 + i * 2);
  }
  return b;
};

const jobs = [];
if (has('throttle')) {
  jobs.push(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(url);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      ...{ offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 64000 },
    });
    const ms = await page.evaluate(async () => {
      const body = new Uint8Array(1 << 20);
      const t0 = performance.now();
      const got = await (await fetch('/', { method: 'POST', body })).text();
      return got === String(1 << 20) ? performance.now() - t0 : -1;
    });
    console.log(`DC-M3b-1: 1 MiB POST at 64,000 B/s took ${(ms / 1000).toFixed(1)} s (16.4 ± 20 %)`);
    await browser.close();
  });
}
if (has('audio')) {
  jobs.push(async () => {
    const file = path.join(dir, 'talk.wav');
    writeFileSync(file, wav());
    const browser = await chromium.launch({
      args: [
        ...['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
        `--use-file-for-fake-audio-capture=${file}%noloop`,
      ],
    });
    const page = await browser.newPage();
    await page.goto(url);
    const out = await page.evaluate(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
      const type = 'audio/webm;codecs=opus';
      const rec = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32000 });
      const chunks = [];
      const at = [];
      const t0 = performance.now();
      rec.ondataavailable = (e) => {
        chunks.push(e.data);
        at.push(Math.round(performance.now() - t0));
      };
      rec.start(5000);
      await new Promise((r) => setTimeout(r, 12500));
      await new Promise((r) => {
        rec.onstop = r;
        rec.stop();
      });
      const all = await new Blob(chunks).arrayBuffer();
      const head = [...new Uint8Array(all.slice(0, 4))].map((v) => v.toString(16)).join(' ');
      const pcm = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(all);
      const x = pcm.getChannelData(0);
      const win = Math.round(pcm.sampleRate * 0.03);
      const db = [];
      for (let i = 0; i + win <= x.length; i += win) {
        let s = 0;
        for (let k = i; k < i + win; k += 1) s += x[k] * x[k];
        db.push(10 * Math.log10(s / win + 1e-10));
      }
      const floor = db.slice(0, 10).reduce((a, b) => a + b, 0) / 10;
      const on = db.findIndex((_, i) => db.slice(i, i + 5).every((v) => v >= floor + 12));
      return {
        mime: rec.mimeType,
        at,
        sizes: chunks.map((c) => c.size),
        head,
        seconds: pcm.duration,
        floor,
        onsetMs: on < 0 ? null : on * 30,
        // The fake microphone plays from getUserMedia on, a little before the recorder starts: the truth is in the samples.
        firstLoudSampleMs: Math.round((x.findIndex((v) => Math.abs(v) > 0.05) / pcm.sampleRate) * 1000),
      };
    });
    console.log(`DC-M3b-2: ${JSON.stringify(out)} (onsetMs within 100 of firstLoudSampleMs)`);
    await browser.close();
  });
}
const original = which[which.indexOf('font') + 1];
if (which.includes('font') && original) {
  jobs.push(async () => {
    files.set('/full.woff2', readFileSync(original));
    files.set('/sub.woff2', readFileSync(path.join(root, 'apps/candidate/public/fonts/plex-devanagari-400.v1.woff2')));
    const notice = readFileSync(path.join(import.meta.dirname, '../notice/candidate-notice-v2.hi.txt'), 'utf8');
    const catalog = readFileSync(path.join(root, 'apps/candidate/src/i18n/catalog.ts'), 'utf8');
    const words = [...new Set(`${notice} ${catalog}`.match(/[\u0900-\u097F\u200C\u200D]+/g))].join(' ');
    const extra = 'क्ष त्र ज्ञ श्र द्ध ट्ठ र्क्ष्य ड़ ढ़ ऑ कॉ ॐ ० १ २ ९ । ॥ ₹';
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1200, height: 1600 } });
    await page.goto(url);
    const draw = (font) =>
      page.evaluate(
        async ([name, text]) => {
          document.body.innerHTML = '';
          const face = new FontFace('T', `url(/${name}.woff2)`);
          document.fonts.clear();
          document.fonts.add(await face.load());
          // No fallback a missing glyph could hide behind: every word is a box of its own.
          for (const w of text.split(' ')) {
            const span = document.createElement('span');
            span.style.cssText = 'font: 40px T, monospace; display: inline-block; margin: 4px';
            span.textContent = w;
            document.body.append(span);
          }
          await document.fonts.ready;
          return [...document.querySelectorAll('span')].map((e) => [
            e.textContent,
            e.getBoundingClientRect().width,
          ]);
        },
        [font, `${words} ${extra}`],
      );
    const full = await draw('full');
    const sub = await draw('sub');
    writeFileSync(path.join(dir, 'hindi.png'), await page.screenshot({ fullPage: true }));
    const off = full.filter(([, w], i) => Math.abs(w - sub[i][1]) > 0.5).map(([w]) => w);
    console.log(`DC-M3b-5: ${full.length} words, wider or narrower than in the full font: ${off.length} ${off}`);
    await browser.close();
  });
}
const done = await Promise.allSettled(jobs.map((j) => j()));
// A job that threw left its browser open.
for (const d of done) if (d.status === 'rejected') console.error(String(d.reason).slice(0, 2000));
server.close();
process.exit(done.some((d) => d.status === 'rejected') ? 1 : 0);

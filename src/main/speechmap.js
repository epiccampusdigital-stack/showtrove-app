/* Where people are talking in a video: ten values a second (0–255), how much of each tenth of a second sounds like speech.
   Used to line downloaded subtitles up with the dialogue. Runs once per video and sound track, then comes from disk. */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const STEP = 0.1;           // seconds per value
const FRAME = 160;          // 20 ms at 8 kHz
const pending = new Map();

function keyFor(file, audio) {
  let st = { size: 0, mtimeMs: 0 };
  try { st = fs.statSync(file); } catch { /* gone */ }
  return crypto.createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}|${audio}|v1`).digest('hex').slice(0, 24);
}

/* energies (dB, one per 20 ms) → speech map. A frame counts as speech when it stands well above the quiet level
   around it (the 15th percentile of the surrounding 10 s), so loud and quiet scenes are judged on their own terms. */
function toMap(db) {
  const per = Math.round(STEP / 0.02), block = 500; // 500 frames = 10 s
  const floors = [];
  for (let i = 0; i < db.length; i += block) {
    const part = Array.from(db.subarray(i, Math.min(db.length, i + block))).sort((a, b) => a - b);
    floors.push(part[Math.floor(part.length * 0.15)] ?? -90);
  }
  const out = Buffer.alloc(Math.ceil(db.length / per));
  for (let b = 0; b < out.length; b++) {
    let n = 0, on = 0;
    for (let i = b * per; i < Math.min(db.length, (b + 1) * per); i++) {
      const f = i / block, fi = Math.floor(f), w = f - fi;   // floor blended between neighbouring blocks
      const floor = floors[Math.min(floors.length - 1, fi)] * (1 - w) + floors[Math.min(floors.length - 1, fi + 1)] * w;
      n++; if (db[i] > floor + 9 && db[i] > -52) on++;
    }
    out[b] = n ? Math.round(255 * on / n) : 0;
  }
  return out;
}

function build(ffmpegPath, file, audio, channels, onProgress, duration) {
  return new Promise((resolve, reject) => {
    // Speech lives in the centre channel of 5.1/7.1 mixes; the band filter keeps voices and drops rumble and hiss
    const chain = (/^[5-7]\.1/.test(channels || '') ? 'pan=mono|c0=FC,' : '') + 'highpass=f=250,lowpass=f=3400';
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', file, '-map', `0:a:${audio}?`, '-vn', '-sn', '-dn',
      '-af', chain, '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'];
    const p = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let db = new Float32Array(1 << 16), n = 0, carry = Buffer.alloc(0), lastPct = -1;
    p.stdout.on('data', chunk => {
      const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      const whole = buf.length - (buf.length % (FRAME * 2));
      for (let o = 0; o < whole; o += FRAME * 2) {
        let s = 0;
        for (let i = 0; i < FRAME; i++) { const x = buf.readInt16LE(o + i * 2); s += x * x; }
        if (n >= db.length) { const d = new Float32Array(db.length * 2); d.set(db); db = d; }
        db[n++] = 10 * Math.log10(s / FRAME / 1073741824 + 1e-10);
      }
      carry = buf.subarray(whole);
      if (duration && onProgress) { const pct = Math.min(99, Math.floor(n * 0.02 / duration * 100)); if (pct !== lastPct && pct % 5 === 0) { lastPct = pct; onProgress(pct); } }
    });
    p.on('error', reject);
    p.on('close', () => n ? resolve(toMap(db.subarray(0, n))) : reject(new Error('Couldn\'t read the sound of this video')));
  });
}

async function speechMap({ ffmpegPath, file, audio = 0, channels = '', cacheDir, duration = 0, onProgress }) {
  if (!ffmpegPath) throw new Error('The converter isn\'t available, so subtitles can\'t be matched to the sound');
  const key = keyFor(file, audio), cached = path.join(cacheDir, key + '.bin');
  try { return { step: STEP, data: await fs.promises.readFile(cached) }; } catch { /* make it */ }
  if (!pending.has(key)) {
    pending.set(key, build(ffmpegPath, file, audio, channels, onProgress, duration).then(async data => {
      await fs.promises.mkdir(cacheDir, { recursive: true }).catch(() => {});
      await fs.promises.writeFile(cached, data).catch(() => {});
      return data;
    }).finally(() => pending.delete(key)));
  }
  return { step: STEP, data: await pending.get(key) };
}

module.exports = { speechMap, toMap, STEP };

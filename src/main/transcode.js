// On-the-fly conversion for files the built-in player can't decode:
//  - "audio" mode: keep the picture as-is, convert AC3 / DTS / TrueHD sound to AAC (cheap)
//  - "full" mode: also convert the picture to H.264 (for HEVC 10-bit, MPEG-2, VC-1, old AVI codecs …)
// Output is fragmented MP4 streamed straight into the <video> element.

const { spawn, execFile } = require('child_process');
const { Readable } = require('stream');

let ffmpegPath = null;
try { ffmpegPath = require('ffmpeg-static'); } catch { /* not bundled */ }
if (ffmpegPath) ffmpegPath = ffmpegPath.replace('app.asar', 'app.asar.unpacked');

const available = () => !!ffmpegPath;

// Codecs Chromium plays natively (HEVC only with hardware support, so it is tried first and checked)
const OK_VIDEO = new Set(['h264', 'vp8', 'vp9', 'av1', 'hevc']);
const OK_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_f32le']);

const probeCache = new Map();
function probe(file) {
  if (!ffmpegPath) return Promise.resolve(null);
  if (probeCache.has(file)) return Promise.resolve(probeCache.get(file));
  return new Promise(resolve => {
    execFile(ffmpegPath, ['-hide_banner', '-i', file], { maxBuffer: 4 << 20, timeout: 20000, windowsHide: true }, (_err, _out, stderr = '') => {
      const dm = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      const duration = dm ? (+dm[1]) * 3600 + (+dm[2]) * 60 + (+dm[3]) : 0;
      const audio = [], subtitles = [];
      let video = null, n = 0, sn = 0;
      for (const line of stderr.split('\n')) {
        const sm = line.match(/Stream #\d+:\d+(?:\[\w+\])?(?:\((\w+)\))?: Subtitle: (\w+)/);
        if (sm) {
          const idx = stderr.split('\n').indexOf(line);
          let title = '';
          const rest = stderr.split('\n').slice(idx + 1, idx + 6);
          for (const r of rest) { if (/Stream #/.test(r)) break; const t = r.match(/^\s*title\s*:\s*(.+)$/); if (t) { title = t[1].trim(); break; } }
          const codec = sm[2];
          subtitles.push({ index: sn++, codec, lang: sm[1] || '', title, forced: /forced/i.test(line + ' ' + title), text: TEXT_SUBS.has(codec) });
          continue;
        }
        const m = line.match(/Stream #\d+:\d+(?:\[\w+\])?(?:\((\w+)\))?: (Video|Audio): (\w+)/);
        if (!m) continue;
        if (m[2] === 'Video' && !video && !/attached pic|mjpeg|png/i.test(line)) {
          video = { codec: m[3], tenBit: /p10|10le|yuv420p10/.test(line) };
        }
        if (m[2] === 'Audio') {
          const ch = (line.match(/(\d\.\d|stereo|mono)/) || [])[1] || '';
          audio.push({ index: n++, codec: m[3], lang: m[1] || '', channels: ch, label: [langName(m[1]), m[3].toUpperCase(), ch].filter(Boolean).join(' · ') });
        }
      }
      // Chapters ("Opening", "Intro", "Ending", "Credits" …) for Skip intro / Skip credits
      const chapters = [];
      const lines = stderr.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const c = lines[i].match(/Chapter #\d+:\d+: start (\d+(?:\.\d+)?), end (\d+(?:\.\d+)?)/);
        if (!c) continue;
        let title = '';
        for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) { const t = lines[j].match(/^\s*title\s*:\s*(.+)$/); if (t) { title = t[1].trim(); break; } }
        chapters.push({ start: +c[1], end: +c[2], title });
      }
      const info = {
        duration, video, audio, chapters, subtitles,
        audioOk: !audio.length || OK_AUDIO.has(audio[0].codec),
        videoOk: !video || (OK_VIDEO.has(video.codec) && !(video.codec === 'h264' && video.tenBit))
      };
      probeCache.set(file, info);
      resolve(info);
    });
  });
}

const TEXT_SUBS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);

// Pull one built-in text subtitle track out as WebVTT (cached on disk, so it's instant next time)
const subCache = new Map();
function extractSub(file, index, cacheDir) {
  const key = file + '#' + index;
  if (subCache.has(key)) return subCache.get(key);
  const fs = require('fs'), path = require('path'), crypto = require('crypto');
  const cachePath = cacheDir && path.join(cacheDir, crypto.createHash('sha1').update(key).digest('hex').slice(0, 20) + '.vtt');
  const p = new Promise((resolve, reject) => {
    if (cachePath && fs.existsSync(cachePath)) return resolve(fs.readFileSync(cachePath, 'utf8'));
    if (!ffmpegPath) return reject(new Error('no converter'));
    execFile(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', file, '-map', `0:s:${index}`, '-f', 'webvtt', 'pipe:1'],
      { maxBuffer: 64 << 20, timeout: 120000, windowsHide: true }, (err, out) => {
        if (err || !out) return reject(err || new Error('empty'));
        try { if (cachePath) { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cachePath, out); } } catch { /* cache is optional */ }
        resolve(out);
      });
  });
  subCache.set(key, p);
  p.catch(() => subCache.delete(key));
  return p;
}

const AUDIO_EXT = new Set(['.mka', '.ac3', '.eac3', '.dts', '.aac', '.m4a', '.mp3', '.flac', '.opus']);
// Extra audio files for a video: same name, next to it or in an "Audio" subfolder
function findExternalAudio(file) {
  const fs = require('fs'), path = require('path');
  const dir = path.dirname(file), base = path.parse(file).name.toLowerCase();
  const out = [];
  for (const d of [dir, path.join(dir, 'Audio'), path.join(dir, 'audio'), path.join(dir, 'Audios')]) {
    let names = []; try { names = fs.readdirSync(d); } catch { continue; }
    for (const n of names) {
      const e = path.extname(n).toLowerCase(); if (!AUDIO_EXT.has(e)) continue;
      if (!path.parse(n).name.toLowerCase().startsWith(base)) continue;
      const rest = path.parse(n).name.slice(base.length).replace(/^[.\s_-]+/, '');
      out.push({ path: path.join(d, n), label: [rest || 'Extra audio', e.slice(1).toUpperCase(), 'file'].join(' · ') });
    }
  }
  return out;
}

const LANGS = { eng: 'English', sin: 'Sinhala', tam: 'Tamil', hin: 'Hindi', jpn: 'Japanese', kor: 'Korean', chi: 'Chinese', zho: 'Chinese', spa: 'Spanish', fre: 'French', fra: 'French', ger: 'German', deu: 'German', ita: 'Italian', rus: 'Russian', por: 'Portuguese', ara: 'Arabic', tel: 'Telugu', mal: 'Malayalam', und: '' };
const langName = c => (c && LANGS[c] !== undefined ? LANGS[c] : c || '');

/* Sync for the converted stream, worked out from the first packets after the same seek.
   The fragmented MP4 we send starts every track at zero, so the file's own gaps are lost unless we put them back:
   - the copied picture begins at the keyframe before the seek (V), shown after its decode delay (Pv)
   - the sound is cut exactly at the seek, or begins later if the file's sound starts later (A)
   - the AAC encoder adds 1024 samples of silence at the front (Pa)
   delta = how much to delay the sound so both line up; start = the file time the player's clock 0 stands for.
   Checked by measuring a beep against a flash in Chrome, with and without seeks. */
const startCache = new Map();
function analyzeStart(file, ss = 0, audio = 0, { mode = 'audio', ext = false } = {}) {
  const key = `${file}|${ss.toFixed(2)}|${audio}|${mode}|${ext ? 1 : 0}`;
  if (startCache.has(key)) return startCache.get(key);
  const p = new Promise(resolve => {
    const fallback = { start: ss, delta: 0 };
    if (!ffmpegPath) return resolve(fallback);
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
    if (ss > 0) args.push('-ss', String(ss));
    args.push('-copyts', '-i', file, '-map', '0:v:0?', '-map', `0:a:${audio}?`, '-c', 'copy', '-frames:v', '60', '-f', 'framecrc', '-');
    execFile(ffmpegPath, args, { timeout: 20000, maxBuffer: 4 << 20, windowsHide: true }, (_e, out = '') => {
      const tb = {}, type = {}, first = {}, rate = {};
      for (const line of String(out).split('\n')) {
        let m = line.match(/^#tb (\d+): (\d+)\/(\d+)/); if (m) { tb[m[1]] = +m[2] / +m[3]; continue; }
        m = line.match(/^#media_type (\d+): (\w+)/); if (m) { type[m[1]] = m[2]; continue; }
        m = line.match(/^#sample_rate (\d+): (\d+)/); if (m) { rate[m[1]] = +m[2]; continue; }
        m = line.match(/^(\d+),\s*(-?\d+),\s*(-?\d+),\s*(\d+),/); // stream, dts, pts, duration, …
        if (m && first[m[1]] === undefined && tb[m[1]]) first[m[1]] = { dts: +m[2] * tb[m[1]], pts: +m[3] * tb[m[1]], dur: +m[4] * tb[m[1]] };
      }
      const vk = Object.keys(first).find(k => type[k] === 'video'), ak = Object.keys(first).find(k => type[k] === 'audio');
      if (vk === undefined) return resolve(fallback);
      const fv = first[vk];
      const full = mode === 'full';
      const trimmed = full && ss > 0;
      const V = trimmed ? Math.max(ss, fv.pts) : fv.pts;           // copy: the keyframe before the seek; full: cut exactly at the seek
      // copy: decode delay of the copied picture; full (encoded without B-frames): after a cut Chrome shows it one frame later
      const Pv = full ? (trimmed ? Math.max(0, Math.min(0.1, fv.dur || 0.04)) : 0) : Math.max(0, Math.min(1, fv.pts - fv.dts));
      const A = ext ? ss : ak !== undefined ? Math.max(ss, first[ak].pts) : V;
      const Pa = 1024 / ((ak !== undefined && rate[ak]) || 48000);
      let delta = A - V + Pv - Pa;
      if (!isFinite(delta) || Math.abs(delta) > 15) delta = 0;
      resolve({ start: V - Pv, delta: Math.round(delta * 1000) / 1000 });
    });
  });
  if (startCache.size > 200) startCache.clear();
  startCache.set(key, p);
  return p;
}

let current = null; // one conversion at a time per screen: a new seek replaces the old stream
const slots = {};
function stream(file, { ss = 0, audio = 0, mode = 'audio', slot = 'local', maxWidth = 1920, ext = null, delay = 0, boost = false, multi = false } = {}) {
  if (!ffmpegPath) throw new Error('Converter not available');
  if (slot === 'local' && current) { try { current.kill('SIGKILL'); } catch { /* gone */ } }
  if (slot !== 'local' && slots[slot]) { try { slots[slot].kill('SIGKILL'); } catch { /* gone */ } }
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  // Picture comes from input 0. Sound comes from input 1 when it is an extra audio file.
  if (ss > 0) args.push('-ss', String(ss));
  args.push('-i', file);
  if (ext) { if (ss > 0) args.push('-ss', String(ss)); args.push('-i', ext); }
  args.push('-map', '0:v:0?', '-map', ext ? '1:a:0?' : `0:a:${audio}?`, '-sn', '-dn');
  if (mode === 'full') args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-bf', '0', '-pix_fmt', 'yuv420p', '-vf', `scale='min(${maxWidth},iw)':-2`, '-g', '96');
  else args.push('-c:v', 'copy');
  // Sound filters: a sync shift (late sound: delay=-0.2 plays it earlier, early sound: delay=+0.2 holds it back)
  // and Dialogue boost: lift quiet speech, tame loud effects (compress the dynamics, then make up the gain)
  const af = [];
  if (delay > 0) af.push(`adelay=${Math.round(delay * 1000)}:all=1`);
  else if (delay < 0) af.push(`atrim=start=${(-delay).toFixed(3)}`, 'asetpts=PTS-STARTPTS');
  if (boost) af.push('acompressor=threshold=0.06:ratio=5:attack=8:release=250:makeup=5', 'alimiter=limit=0.95');
  if (af.length) args.push('-af', af.join(','));
  args.push('-avoid_negative_ts', 'make_zero', '-c:a', 'aac', ...(multi ? ['-b:a', '384k', '-ac', '6'] : ['-b:a', '192k', '-ac', '2']), '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1');
  const proc = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stderr.on('data', d => console.log('[ffmpeg]', String(d).trim().slice(0, 300)));
  if (slot === 'local') current = proc; else slots[slot] = proc;
  proc.on('exit', () => { if (current === proc) current = null; if (slots[slot] === proc) delete slots[slot]; });
  return { node: proc.stdout, get body() { return Readable.toWeb(proc.stdout); }, kill: () => { try { proc.kill('SIGKILL'); } catch { /* gone */ } } };
}
function stopAll() { if (current) { try { current.kill('SIGKILL'); } catch { /* gone */ } current = null; } }

function stopSlot(slot) { if (slots[slot]) { try { slots[slot].kill('SIGKILL'); } catch { /* gone */ } delete slots[slot]; } }

/* Seek-bar preview: one small picture from the keyframe nearest a time, kept on disk. One at a time, newest first. */
const thumbQ = [];
let thumbBusy = false;
function thumb(file, t, cacheDir) {
  const crypto = require('crypto'), fsx = require('fs'), px = require('path');
  let st = { size: 0, mtimeMs: 0 }; try { st = fsx.statSync(file); } catch { /* gone */ }
  const dir = px.join(cacheDir, crypto.createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 20));
  const out = px.join(dir, `${Math.round(t)}.jpg`);
  if (fsx.existsSync(out)) return fsx.promises.readFile(out);
  return new Promise((resolve, reject) => {
    thumbQ.unshift({ file, t, out, dir, resolve, reject });
    while (thumbQ.length > 4) thumbQ.pop().reject(new Error('skipped'));
    pump();
  });
  function pump() {
    if (thumbBusy || !thumbQ.length) return;
    thumbBusy = true;
    const j = thumbQ.shift();
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-skip_frame', 'nokey', '-ss', String(Math.max(0, j.t)), '-i', j.file,
      '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=256:-2', '-q:v', '6', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'];
    execFile(ffmpegPath, args, { encoding: 'buffer', maxBuffer: 4 << 20, timeout: 15000, windowsHide: true }, (err, buf) => {
      thumbBusy = false;
      if (err || !buf?.length) j.reject(err || new Error('no picture'));
      else { j.resolve(buf); fsx.promises.mkdir(j.dir, { recursive: true }).then(() => fsx.promises.writeFile(j.out, buf)).catch(() => {}); }
      pump();
    });
  }
}

module.exports = { thumb, available, probe, analyzeStart, stream, findExternalAudio, AUDIO_EXT, stopAll, stopSlot, extractSub, langName, get ffmpegPath() { return ffmpegPath; } };

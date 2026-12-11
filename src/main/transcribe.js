// Offline speech-to-text with whisper.cpp: audiobook transcripts (read-along, search) and AI subtitles for videos.
// The model downloads once; after that everything runs on this PC with no internet.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const MODELS = {
  fast: { file: 'ggml-base.bin', size: 147951465, label: 'Fast', url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin' },
  best: { file: 'ggml-small.bin', size: 487601967, label: 'Best quality', url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin' }
};
const CHUNK = 300; // seconds of audio per step: results show up as each step finishes

function createTranscriber({ store, tx, ffmpegPath, dataDir, appRoot, send, fetchImpl }) {
  const modelsDir = path.join(dataDir, 'models');
  const outDir = path.join(dataDir, 'transcripts');
  const tmpDir = path.join(os.tmpdir(), 'showtrove-stt');
  const exe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
  const bin = () => [
    process.env.SHOWTROVE_WHISPER,
    process.resourcesPath && path.join(process.resourcesPath, 'whisper', exe),
    path.join(appRoot, 'vendor', 'whisper', exe),
    path.join(dataDir, 'whisper', exe)            // downloaded by the app itself when the build didn't include it
  ].find(p => p && fs.existsSync(p)) || null;

  const quality = () => (store.settings.aiQuality === 'best' ? 'best' : 'fast');
  const modelFile = q => path.join(modelsDir, MODELS[q].file);
  const hasModel = q => { try { return fs.statSync(modelFile(q)).size > MODELS[q].size * 0.95; } catch { return false; } };
  const keyOf = f => crypto.createHash('sha1').update(f).digest('hex').slice(0, 20);
  const transcriptFile = f => path.join(outDir, keyOf(f) + '.json');

  /* ---------- model download (the only step that needs internet) ---------- */
  let downloading = null;
  async function downloadModel(q = quality()) {
    if (hasModel(q)) return true;
    if (downloading) return downloading;
    downloading = (async () => {
      await fsp.mkdir(modelsDir, { recursive: true });
      const m = MODELS[q], part = modelFile(q) + '.part';
      const r = await fetchImpl(m.url);
      if (!r.ok) throw new Error(`Couldn't download the AI model (${r.status}). Check your internet and try again.`);
      const total = +r.headers.get('content-length') || m.size;
      const out = fs.createWriteStream(part);
      let got = 0, last = 0;
      for await (const c of r.body) {
        got += c.length;
        if (!out.write(c)) await new Promise(res => out.once('drain', res));
        if (Date.now() - last > 400) { last = Date.now(); send('stt', { type: 'model', quality: q, got, total }); }
      }
      await new Promise((res, rej) => out.end(e => (e ? rej(e) : res())));
      await fsp.rename(part, modelFile(q));
      send('stt', { type: 'model', quality: q, got: total, total, done: true });
      return true;
    })().finally(() => { downloading = null; });
    return downloading;
  }

  /* ---------- the speech engine: builds that don't bundle whisper.cpp fetch the official Windows build once ---------- */
  let engineDl = null;
  async function downloadEngine() {
    if (bin()) return true;
    if (process.platform !== 'win32') throw new Error('The offline AI engine is only downloaded automatically on Windows.');
    if (engineDl) return engineDl;
    engineDl = (async () => {
      send('stt', { type: 'engine', got: 0, total: 1 });
      const rels = await (await fetchImpl('https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=10', { headers: { 'User-Agent': 'Showtrove', Accept: 'application/vnd.github+json' } })).json();
      let asset = null;
      for (const r of Array.isArray(rels) ? rels : []) {
        asset = (r.assets || []).find(a => /\.zip$/.test(a.name) && /x64/.test(a.name) && /bin/.test(a.name) && !/cuda|cublas|vulkan|blas|sycl|arm|metal|xcframework|openvino|hip/.test(a.name));
        if (asset) break;
      }
      if (!asset) throw new Error('Couldn\'t find the offline AI engine to download. Check your internet and try again.');
      const root = path.join(dataDir, 'whisper'), zip = path.join(dataDir, 'whisper-engine.zip'), tmp = path.join(dataDir, 'whisper-x');
      await fsp.rm(tmp, { recursive: true, force: true }); await fsp.mkdir(tmp, { recursive: true });
      const r = await fetchImpl(asset.browser_download_url);
      if (!r.ok) throw new Error(`Couldn't download the offline AI engine (${r.status}).`);
      const total = +r.headers.get('content-length') || asset.size || 1;
      const out = fs.createWriteStream(zip); let got = 0, last = 0;
      for await (const c of r.body) { got += c.length; if (!out.write(c)) await new Promise(res => out.once('drain', res)); if (Date.now() - last > 400) { last = Date.now(); send('stt', { type: 'engine', got, total }); } }
      await new Promise((res, rej) => out.end(e => (e ? rej(e) : res())));
      await new Promise((res, rej) => { const p = spawn('tar', ['-xf', zip, '-C', tmp], { windowsHide: true }); p.on('error', rej); p.on('close', c => (c === 0 ? res() : rej(new Error('Couldn\'t unpack the AI engine.')))); });
      const find = async d => { for (const e of await fsp.readdir(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) { const x = await find(f); if (x) return x; } else if (e.name === exe) return d; } return null; };
      const dir = await find(tmp);
      if (!dir) throw new Error('The AI engine download was missing whisper-cli.');
      await fsp.rm(root, { recursive: true, force: true });
      await fsp.cp(dir, root, { recursive: true });
      await fsp.rm(tmp, { recursive: true, force: true }); await fsp.rm(zip, { force: true });
      send('stt', { type: 'engine', got: total, total, done: true });
      return true;
    })().finally(() => { engineDl = null; });
    return engineDl;
  }

  /* ---------- the queue ---------- */
  const jobs = []; // { id, kind: 'video'|'book', files, translate, lang, startAt, status, done, total, error }
  let running = null, proc = null, cancelled = new Set();
  const state = () => ({
    available: !!bin(), quality: quality(),
    models: Object.fromEntries(Object.entries(MODELS).map(([k, m]) => [k, { label: m.label, size: m.size, ready: hasModel(k) }])),
    jobs: jobs.map(j => ({ id: j.id, kind: j.kind, title: j.title, status: j.status, pct: j.pct || 0, error: j.error || null, translate: !!j.translate }))
  });
  const emit = j => send('stt', { type: 'job', job: { id: j.id, kind: j.kind, title: j.title, status: j.status, pct: j.pct || 0, error: j.error || null, files: j.files, section: j.section || null, doneFiles: j.doneFiles || [] }, state: state() });

  function enqueue(job) {
    const existing = jobs.find(j => j.id === job.id && (j.status === 'queued' || j.status === 'running'));
    if (existing) {
      if (job.startAt != null) existing.startAt = job.startAt;
      for (const f of (job.firstFile ? [job.firstFile] : [])) existing.priority = [f, ...(existing.priority || []).filter(x => x !== f)];
      for (const f of job.files || []) if (!existing.files.includes(f)) existing.files.push(f);
      return state();
    }
    for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].id === job.id) jobs.splice(i, 1);
    const j = { ...job, status: 'queued', pct: 0, priority: job.firstFile ? [job.firstFile] : [] };
    // what you're watching right now goes first
    if (job.urgent) jobs.unshift(j); else jobs.push(j);
    emit(j);
    pump();
    return state();
  }
  function cancel(id) {
    const j = jobs.find(x => x.id === id); if (!j) return state();
    cancelled.add(id);
    if (running === j && proc) { try { proc.kill(); } catch { /* gone */ } }
    j.status = 'cancelled'; emit(j);
    jobs.splice(jobs.indexOf(j), 1);
    return state();
  }

  async function pump() {
    if (running) return;
    const j = jobs.find(x => x.status === 'queued'); if (!j) return;
    running = j; j.status = 'running'; emit(j);
    try {
      if (!bin()) { j.status = 'downloading'; emit(j); await downloadEngine(); j.status = 'running'; emit(j); }
      if (!hasModel(quality())) { j.status = 'downloading'; emit(j); await downloadModel(quality()); j.status = 'running'; emit(j); }
      await runJob(j);
      if (!cancelled.has(j.id)) { j.status = 'done'; j.pct = 100; emit(j); }
    } catch (e) {
      if (!cancelled.has(j.id)) { j.status = 'error'; j.error = e.message; emit(j); }
    } finally {
      cancelled.delete(j.id);
      running = null; proc = null;
      const i = jobs.indexOf(j); if (i >= 0 && j.status === 'done') setTimeout(() => { const k = jobs.indexOf(j); if (k >= 0) jobs.splice(k, 1); }, 60000);
      pump();
    }
  }

  /* A job is a list of sections (an audiobook's files, or the one video). Sections are done one at a time,
     each one saved the moment it finishes: finished sections are skipped, the part you're listening to goes
     first, and a single section can be done on its own. */
  const nextSection = (j, doneFiles) => {
    const pri = (j.priority || []).find(f => j.files.includes(f) && !doneFiles.has(f));
    return pri || j.files.find(f => !doneFiles.has(f));
  };
  async function runJob(j) {
    await fsp.mkdir(tmpDir, { recursive: true });
    await fsp.mkdir(outDir, { recursive: true });
    const total = j.files.length, doneFiles = new Set();
    j.doneFiles = [];
    while (!cancelled.has(j.id)) {
      const f = nextSection(j, doneFiles); if (!f) break;
      j.section = { file: f, index: j.files.indexOf(f) + 1, total };
      emit(j);
      await doSection(f, j, doneFiles.size, total);
      if (cancelled.has(j.id)) return;
      doneFiles.add(f); j.doneFiles = [...doneFiles];
      j.pct = Math.round((doneFiles.size / total) * 100);
      send('stt', { type: 'section', id: j.id, kind: j.kind, file: f, done: doneFiles.size, total });
      emit(j);
    }
  }
  async function doSection(f, j, before, total) {
    const r = loadPartial(f, j);
    if (r.complete) return; // already transcribed: skip it without even probing
    const dur = (await tx.probe(f).catch(() => null))?.duration || 0;
    const n = Math.max(1, Math.ceil(dur / CHUNK));
    let order = [...Array(n).keys()];
    if (j.startAt && j.files.length === 1) { const st = Math.min(n - 1, Math.floor(j.startAt / CHUNK)); order = [...order.slice(st), ...order.slice(0, st)]; }
    const todo = order.filter(i => !r.done.has(i));
    let step = n - todo.length;
    for (const i of todo) {
      if (cancelled.has(j.id)) return;
      const segs = await transcribeChunk(f, i * CHUNK, j, frac => { j.pct = Math.round(((before + (step + frac) / n) / total) * 100); emitThrottled(j); });
      r.segments = r.segments.filter(x => x.s < i * CHUNK || x.s >= (i + 1) * CHUNK).concat(segs).sort((a, b) => a.s - b.s);
      r.done.add(i);
      step++;
      j.pct = Math.round(((before + step / n) / total) * 100);
      await save(f, j, r, n);
      emit(j);
    }
  }
  let lastEmit = 0;
  function emitThrottled(j) { if (Date.now() - lastEmit > 700) { lastEmit = Date.now(); emit(j); } }

  // Resume: chunks already finished in an earlier run aren't redone
  function loadPartial(f, j) {
    try {
      const d = JSON.parse(fs.readFileSync(transcriptFile(f), 'utf8'));
      if (d.translate === !!j.translate && d.model === quality()) return { segments: d.segments || [], done: new Set(d.chunks || []), complete: !!d.complete };
    } catch { /* none yet */ }
    return { segments: [], done: new Set(), complete: false };
  }
  async function save(f, j, r, totalChunks) {
    const complete = r.done.size >= totalChunks;
    const data = { file: f, translate: !!j.translate, model: quality(), lang: r.lang || null, chunks: [...r.done], complete, at: Date.now(), segments: r.segments };
    await fsp.writeFile(transcriptFile(f), JSON.stringify(data));
    if (j.kind === 'video') await writeSrt(f, j, r.segments);
  }
  async function writeSrt(f, j, segs) {
    const lang = j.translate ? 'en' : (j.lang && j.lang !== 'auto' ? j.lang : 'xx');
    const body = segs.map((s, i) => `${i + 1}\n${ts(s.s)} --> ${ts(Math.max(s.e, s.s + 0.6))}\n${s.t}\n`).join('\n');
    const next = path.join(path.dirname(f), `${path.parse(f).name}.${lang}.ai.srt`);
    try { await fsp.writeFile(next, body); store.data.aiSubs ||= {}; store.data.aiSubs[f] = next; }
    catch { // read-only folder: keep it in Showtrove's own folder
      const own = path.join(outDir, keyOf(f) + `.${lang}.ai.srt`);
      await fsp.writeFile(own, body); store.data.aiSubs ||= {}; store.data.aiSubs[f] = own;
    }
    store.save();
  }
  const ts = s => { const ms = Math.round(s * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, x = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };

  function run(cmd, args, onErr) {
    return new Promise((res, rej) => {
      const p = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      proc = p;
      try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed: fine */ }
      let err = '';
      p.stderr.on('data', d => { err += d; if (err.length > 20000) err = err.slice(-10000); onErr?.(String(d)); });
      p.on('error', rej);
      p.on('close', code => (code === 0 ? res() : rej(new Error(err.split('\n').filter(Boolean).slice(-2).join(' ') || `exit ${code}`))));
    });
  }
  async function transcribeChunk(file, start, j, onFrac) {
    const base = path.join(tmpDir, `${keyOf(file)}_${start}`);
    const wav = base + '.wav';
    await run(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-ss', String(start), '-t', String(CHUNK), '-i', file, '-map', '0:a:0?', '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
    const st = await fsp.stat(wav).catch(() => null);
    if (!st || st.size < 2000) { await fsp.rm(wav, { force: true }); return []; }
    const threads = Math.max(1, Math.min(8, os.cpus().length - 1));
    const args = ['-m', modelFile(quality()), '-f', wav, '-oj', '-of', base, '-t', String(threads), '-pp', '-l', j.translate ? (j.lang || 'auto') : (j.lang || 'auto')];
    if (j.translate) args.push('-tr');
    await run(bin(), args, s => { const m = /progress\s*=\s*(\d+)%/.exec(s); if (m) onFrac(+m[1] / 100); });
    let segs = [];
    try {
      const d = JSON.parse(await fsp.readFile(base + '.json', 'utf8'));
      segs = (d.transcription || []).map(x => ({ s: start + x.offsets.from / 1000, e: start + x.offsets.to / 1000, t: String(x.text || '').trim() }))
        .filter(x => x.t && !/^\[(BLANK_AUDIO|MUSIC|SOUND|NOISE|Music|music)\]$|^\((music|silence)\)$/i.test(x.t));
    } catch { /* nothing heard */ }
    await fsp.rm(wav, { force: true }); await fsp.rm(base + '.json', { force: true });
    return segs;
  }

  function transcript(f) { try { return JSON.parse(fs.readFileSync(transcriptFile(f), 'utf8')); } catch { return null; } }
  function aiSubFor(f) { const p = store.data.aiSubs?.[f]; return p && fs.existsSync(p) ? p : null; }

  return { state, enqueue, cancel, downloadModel, downloadEngine, transcript, aiSubFor, available: () => !!bin(), MODELS };
}

module.exports = { createTranscriber };

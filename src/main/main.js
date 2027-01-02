const { app, BrowserWindow, ipcMain, dialog, protocol, shell, net, screen, globalShortcut } = require('electron');
const path = require('path');
const { execFile } = require('child_process');
const fs = require('fs');
const { Readable } = require('stream');

const Store = require('./store');
const feat = require('./features');
const { scanLibrary, watchFolders } = require('./scanner');
const { runQueue, searchTmdb } = require('./metadata');
const { detectPlayers, launch } = require('./players');
const subs = require('./subtitles');
const tx = require('./transcode');

// Lets the built-in player switch audio tracks (e.g. Japanese / English dub)
app.commandLine.appendSwitch('enable-experimental-web-platform-features');
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport');
// Smoother scrolling and animations: wheel smoothing + GPU raster/compositing
app.commandLine.appendSwitch('enable-smooth-scrolling');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

protocol.registerSchemesAsPrivileged([{
  scheme: 'cv', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, bypassCSP: true, corsEnabled: true }
}]);

let win, store, stopWatching = () => {};
const enc = p => Buffer.from(p, 'utf8').toString('base64url');
const reader = require('./reader');
const dec = s => Buffer.from(s, 'base64url').toString('utf8');

const MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/webm', '.mov': 'video/mp4', '.ogv': 'video/ogg', '.jpg': 'image/jpeg', '.png': 'image/png',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.m4b': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.weba': 'audio/webm', '.alac': 'audio/mp4' };

// cv://img/<file>   cached poster/cast/backdrop images
// cv://media/<b64>  video streaming with seek (HTTP range) support
// cv://sub/<b64>    subtitle converted to WebVTT
function registerProtocol() {
  // Every cv:// answer may be read by the page (subtitles are fetched; the sound engine taps the video), so all allow it
  const cors = fn => async req => { const r = await fn(req); try { r.headers.set('Access-Control-Allow-Origin', '*'); } catch { /* read-only headers */ } return r; };
  protocol.handle('cv', cors(async (req) => {
    const u = new URL(req.url);
    const kind = u.hostname;
    const arg = decodeURIComponent(u.pathname.slice(1));
    try {
      if (kind === 'img') {
        const file = path.join(store.imagesDir, path.basename(arg));
        return new Response(fs.createReadStream(file), { headers: { 'Content-Type': MIME[path.extname(file)] || 'image/jpeg', 'Cache-Control': 'max-age=31536000', 'Access-Control-Allow-Origin': '*' } });
      }
      if (kind === 'thumb') {
        try {
          const buf = await tx.thumb(dec(arg), +u.searchParams.get('t') || 0, path.join(app.getPath('userData'), 'thumbcache'));
          return new Response(buf, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400' } });
        } catch { return new Response('', { status: 404 }); }
      }
      if (kind === 'rcover') {
        const file = path.join(app.getPath('userData'), 'readcovers', path.basename(arg));
        return new Response(fs.createReadStream(file), { headers: { 'Content-Type': MIME[path.extname(file)] || 'image/jpeg', 'Cache-Control': 'max-age=31536000' } });
      }
      if (kind === 'book') {
        // cv://book/<id>/<path inside the book>: pages of a comic, chapters / images / styles of an EPUB
        const i = arg.indexOf('/'), id = arg.slice(0, i), name = arg.slice(i + 1);
        const b = (store.data.readLib || []).find(x => x.id === id);
        const r = b && await reader.entry(b, name);
        if (!r) return new Response('Not found', { status: 404 });
        return new Response(r.buf, { headers: { 'Content-Type': r.type, 'Cache-Control': 'max-age=3600' } });
      }
      if (kind === 'emb') {
        // subtitle track built into the video file (MKV/MP4)
        const vtt = subs.tidyVtt(await tx.extractSub(dec(arg), +u.searchParams.get('s') || 0, path.join(app.getPath('userData'), 'subcache')));
        return new Response(vtt, { headers: { 'Content-Type': 'text/vtt; charset=utf-8' } });
      }
      if (kind === 'sub') {
        return new Response(await subs.loadAsVtt(dec(arg)), { headers: { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
      if (kind === 'tx') {
        // converted stream for files the built-in player can't decode
        const file = dec(arg);
        const q = u.searchParams, extArg = q.get('ext');
        const ss = +q.get('ss') || 0, audio = +q.get('a') || 0;
        // Auto sync: keep the sound exactly as far from the picture as the file itself has it
        const fullMode = q.get('m') === 'full';
        const auto = await tx.analyzeStart(file, ss, audio, { mode: fullMode ? 'full' : 'audio', ext: !!extArg });
        const s = tx.stream(file, { ss, audio, mode: q.get('m') === 'full' ? 'full' : 'audio',
          ext: extArg ? dec(extArg) : null, delay: Math.max(-10, Math.min(10, (+q.get('d') || 0) + auto.delta)), boost: false, multi: !extArg && /^[5-7]\.1/.test((await tx.probe(file).catch(() => null))?.audio?.[audio]?.channels || '') });
        req.signal?.addEventListener?.('abort', s.kill);
        return new Response(s.body, { headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' } });
      }
      if (kind === 'media') {
        const file = dec(arg);
        const { size } = await fs.promises.stat(file);
        const type = MIME[path.extname(file).toLowerCase()] || 'video/mp4';
        const range = req.headers.get('range');
        if (range) {
          const m = /bytes=(\d*)-(\d*)/.exec(range);
          const start = m[1] ? +m[1] : 0;
          const end = m[2] ? Math.min(+m[2], size - 1) : size - 1;
          return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
            status: 206,
            headers: { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' }
          });
        }
        return new Response(Readable.toWeb(fs.createReadStream(file)), { headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' } });
      }
    } catch (e) { return new Response(String(e.message), { status: 404 }); }
    return new Response('not found', { status: 404 });
  }));
}

function send(ch, data) { if (win && !win.isDestroyed()) win.webContents.send(ch, data); }
function stateForUi() {
  return {
    items: Object.values(store.data.items),
    folders: store.data.folders,
    progress: store.data.progress,
    settings: store.userSettings,
    builtIn: Object.keys(require('./builtin-keys')),
    scanReport: store.data.scanReport || null,
    dismissed: store.data.dismissed || {},
    intros: store.data.intros || {},
    profiles: store.data.profiles, activeProfile: store.data.activeProfile,
    drives: store.data.drives || {},
    tidyUndo: store.data.tidyLog ? { at: store.data.tidyLog.at, count: store.data.tidyLog.moves.length } : null,
    players: detectPlayers(store.settings).map(({ id, name }) => ({ id, name })),
    online: net.isOnline()
  };
}

async function fetchMeta(opts = {}) {
  await runQueue(store, {
    ...opts,
    onProgress: p => send('meta-progress', p),
    onItem: it => send('item-updated', it),
    onError: msg => { if (msg !== 'offline') send('toast', msg); }
  });
}

async function rescan() {
  send('scan-status', { scanning: true });
  await feat.syncDrives(store).catch(() => {});
  const r = await scanLibrary(store);
  send('library', stateForUi());
  send('scan-status', { scanning: false, ...r });
  fetchMeta();
  return r;
}

function restartWatchers() {
  stopWatching();
  stopWatching = watchFolders(store, rescan);
}

// ---------- Play ----------
function resolveTarget(item, season, episode) {
  if (item.type === 'tv') {
    const ep = item.episodes[`${season}x${episode}`];
    if (!ep) throw new Error('Episode not found on disk');
    const sorted = Object.values(item.episodes).sort((a, b) => a.season - b.season || a.episode - b.episode);
    const idx = sorted.findIndex(e => e.season === season && e.episode === episode);
    const next = sorted[idx + 1];
    const title = item.meta?.seasons?.[season]?.episodes?.[episode]?.title;
    return {
      file: ep.path,
      label: `${item.meta?.title || item.title} · S${season}E${String(episode).padStart(2, '0')}${title ? ' · ' + title : ''}`,
      ctx: { parentImdbId: item.meta?.imdbId, season, episode, title: item.meta?.title || item.title },
      next: next ? { season: next.season, episode: next.episode } : null
    };
  }
  return {
    file: item.files[0],
    label: item.meta?.title || item.title,
    ctx: { imdbId: item.meta?.imdbId, title: item.meta?.title || item.title, year: item.meta?.year || item.year },
    next: null
  };
}

ipcMain.handle('play', async (_e, { id, season, episode, playerId, skipSubs }) => {
  const item = store.data.items[id];
  if (!item) throw new Error('Not in library');
  const t = resolveTarget(item, season, episode);
  if (!fs.existsSync(t.file)) throw new Error('File not found. Is the drive connected?');
  const settings = store.settings;

  let found = { subs: await subs.findLocalSubs(t.file), downloaded: null };
  // Subtitles already inside the file count: no need to download when one is in a language you want
  const emb = await builtInSubs(t.file);
  const wantLangs = (settings.subtitleLanguages || 'en').split(',').map(s => s.trim().toLowerCase().slice(0, 2));
  const embGood = emb.some(s => !s.forced && (wantLangs.includes(s.lang) || !s.lang));
  if (settings.autoSubtitles && !skipSubs && !found.subs.length && !embGood && (settings.opensubtitlesKey || settings.subdlKey) && net.isOnline()) {
    send('toast', 'Looking for subtitles…');
    try { found = await subs.ensureSubtitles(t.file, t.ctx, settings, await subOpts(t.file)); }
    catch (e) { send('toast', e.message); }
    if (found.downloaded) send('toast', 'Subtitles downloaded ✓');
  }

  const prog = store.data.progress[t.file];
  const start = prog && prog.pos > 30 && prog.pos < prog.dur * 0.95 ? prog.pos : 0;
  // AI subtitles kept in Showtrove's own folder (when the video's folder was read-only)
  const aiOwn = stt().aiSubFor(t.file);
  if (aiOwn && !found.subs.some(s => s.path === aiOwn)) found.subs.push({ path: aiOwn, lang: 'en', ai: true, label: 'English · made by AI' });
  // Nothing anywhere: make subtitles from the audio, offline, starting where you are
  let aiStarted = false;
  if (settings.aiAutoSubs && !skipSubs && !found.subs.length && !embGood && stt().available()) {
    stt().enqueue({ id: 'v:' + t.file, kind: 'video', files: [t.file], title: t.label, translate: true, lang: 'auto', startAt: start, urgent: true });
    aiStarted = true;
  }
  store.data.lastPlayed = { ...(store.data.lastPlayed || {}), [id]: { season, episode, at: Date.now() } };
  store.save();

  if (playerId === 'builtin') {
    return {
      mode: 'builtin', file: t.file, src: `cv://media/${enc(t.file)}`, title: t.label, start, next: t.next, aiStarted,
      subs: (() => {
        const files = found.subs.map(s => ({ label: s.label, lang: s.lang, ai: !!s.ai, url: `cv://sub/${enc(s.path)}` }));
        const embSorted = [...emb].sort((a, b) => (a.forced - b.forced) || ((wantLangs.indexOf(a.lang) + 1 || 99) - (wantLangs.indexOf(b.lang) + 1 || 99)));
        return files.length ? [...files, ...embSorted] : [...embSorted, ...files];
      })()
    };
  }
  await launch(playerId, t.file, { sub: found.subs[0]?.path, start }, settings);
  return { mode: 'external' };
});

ipcMain.handle('discover', async (_e, force) => {
  try { return await require('./metadata').discover(store, { force: !!force }); }
  catch (e) { return store.data.discover ? { ...store.data.discover, offline: true } : { error: e.message }; }
});
ipcMain.handle('discover-extra', async (_e, { kind, id }) => {
  try { return await require('./metadata').discoverExtra(store, kind, id); } catch { return null; }
});
ipcMain.handle('probe', async (_e, file) => {
  const info = await tx.probe(file);
  return info ? { ...info, canConvert: tx.available(), txBase: `cv://tx/${enc(file)}` } : { canConvert: false };
});
ipcMain.handle('stop-convert', () => tx.stopAll());
// Where a converted stream starts after a seek (the keyframe) and how far the file's sound is offset from its picture
ipcMain.handle('tx-sync', async (_e, file, at, audio, mode, ext) => {
  const r = await tx.analyzeStart(file, Math.max(0, +at || 0), +audio || 0, { mode: mode === 'full' ? 'full' : 'audio', ext: !!ext });
  return { start: r.start, delta: r.delta };
});
// Extra audio for a video: dubs sitting next to it or in an "Audio" folder, or one the person picks
ipcMain.handle('audio-externals', (_e, file) => tx.findExternalAudio(file).map(x => ({ ...x, enc: enc(x.path) })));
ipcMain.handle('pick-audio-file', async (_e, file) => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose an audio file', defaultPath: path.dirname(file), filters: [{ name: 'Audio', extensions: [...tx.AUDIO_EXT].map(x => x.slice(1)).concat(['wav', 'ogg', 'mkv', 'mp4']) }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0]; return { path: p, label: path.basename(p), enc: enc(p) };
});

// Text subtitle tracks inside the video file (SRT/ASS in MKV, mov_text in MP4). Picture subs (PGS/VobSub) can't be drawn here.
async function builtInSubs(file) {
  const info = await tx.probe(file).catch(() => null);
  return (info?.subtitles || []).filter(s => s.text).map(s => ({
    label: [tx.langName(s.lang) || s.title || `Track ${s.index + 1}`, s.forced ? 'forced' : '', 'in file'].filter(Boolean).join(' · '),
    lang: (s.lang || '').slice(0, 2), url: `cv://emb/${enc(file)}?s=${s.index}`, builtIn: true, forced: s.forced
  }));
}
const subTried = file => (store.data.subTried ||= {})[file] ||= [];
const subOpts = async file => ({ duration: (await tx.probe(file).catch(() => null))?.duration || 0, tried: subTried(file), onTried: id => { subTried(file).push(id); store.save(); } });

// Lyrics for the song playing (a .lrc beside it, else LRCLIB), cached
let lyricsInst = null;
ipcMain.handle('lyrics', async (_e, song) => {
  lyricsInst ||= require('./lyrics').createLyrics({ dir: path.join(app.getPath('userData'), 'lyrics'), fetchImpl: (u, o) => net.fetch(u, o) });
  if (!song?.path) return null;
  return lyricsInst.get(song);
});

// Speech map for lining subtitles up with the dialogue (made once per video and sound track, then cached)
ipcMain.handle('speech-map', async (_e, file, audio, channels) => {
  const info = await tx.probe(file).catch(() => null);
  const r = await require('./speechmap').speechMap({ ffmpegPath: tx.ffmpegPath, file, audio: +audio || 0, channels: channels || '',
    cacheDir: path.join(app.getPath('userData'), 'speechcache'), duration: info?.duration || 0, onProgress: pct => send('speech-progress', pct) });
  return { step: r.step, data: new Uint8Array(r.data) };
});

ipcMain.handle('find-subtitles', async (_e, { id, season, episode }) => {
  const item = store.data.items[id];
  const t = resolveTarget(item, season, episode);
  const r = await subs.ensureSubtitles(t.file, t.ctx, store.settings, { force: true, ...(await subOpts(t.file)) });
  const emb = await builtInSubs(t.file);
  // the one just downloaded is marked so the player switches to it straight away
  return [...r.subs.map(s => ({ label: s.label, lang: s.lang, ai: !!s.ai, isNew: !!r.downloaded && s.path === r.downloaded, url: `cv://sub/${enc(s.path)}` })), ...emb];
});

ipcMain.handle('add-subtitle-file', async (_e, { file }) => {
  const r = await dialog.showOpenDialog(win, { title: 'Load subtitle', defaultPath: path.dirname(file), filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt', 'ass', 'ssa'] }], properties: ['openFile'] });
  if (r.canceled) return null;
  const p = r.filePaths[0];
  return { label: path.basename(p), lang: '', url: `cv://sub/${enc(p)}` };
});

// Remove a title from Continue watching (your resume spot is kept; playing it again brings it back)
ipcMain.handle('dismiss-continue', (_e, { id, undo }) => {
  store.data.dismissed ||= {};
  if (undo) delete store.data.dismissed[id]; else store.data.dismissed[id] = Date.now();
  store.save();
  return store.data.dismissed;
});
// Skip intro: where a show's opening ends (learned when you mark it once in the player)
ipcMain.handle('set-intro', (_e, { id, start, end }) => {
  store.data.intros ||= {};
  if (end == null) delete store.data.intros[id]; else store.data.intros[id] = { start: Math.max(0, start || 0), end };
  store.save();
  return store.data.intros;
});
ipcMain.handle('save-progress', (_e, { file, pos, dur }) => {
  if (!file || !dur) return;
  const now = Date.now(), prev = store.data.progress[file];
  // Watch log for Stats: only time that really played forward since the last save (seeks and old sessions don't count)
  if (prev?.at && pos > prev.pos) {
    const dt = (now - prev.at) / 1000, dp = pos - prev.pos;
    if (dt < 180 && dp <= dt * 2.2 + 2) {
      const log = store.data.watchLog ||= { since: now, days: {} };
      const d = new Date(now), key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const day = log.days[key] ||= { s: 0, f: {}, h: Array(24).fill(0) };
      day.s = Math.round(day.s + dp); day.f[file] = Math.round((day.f[file] || 0) + dp); day.h[d.getHours()] = Math.round(day.h[d.getHours()] + dp);
    }
  }
  store.data.progress[file] = { pos, dur, at: now };
  store.save();
});
ipcMain.handle('watch-log', () => store.data.watchLog || { since: Date.now(), days: {} });
// DJ library: look through drives and folders, or pick single songs
const djbrowse = require('./djbrowse');
ipcMain.handle('dj-places', async () => [
  ...['music', 'downloads', 'desktop'].map(k => { try { return { name: k[0].toUpperCase() + k.slice(1), path: app.getPath(k) }; } catch { return null; } }).filter(Boolean),
  ...await djbrowse.drives()
]);
ipcMain.handle('dj-browse', async (_e, dir) => { try { return await djbrowse.list(String(dir)); } catch (e) { return { dirs: [], files: [], more: 0, error: e.code === 'EPERM' || e.code === 'EACCES' ? 'Windows does not allow opening this folder.' : 'This folder could not be opened.' }; } });
ipcMain.handle('dj-open-songs', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Open songs', defaultPath: app.getPath('music'), filters: [{ name: 'Audio', extensions: ['mp3', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'wav', 'weba'] }], properties: ['openFile', 'multiSelections'] });
  return r.canceled ? [] : djbrowse.songs(r.filePaths);
});

// DJ set recording: 16-bit WAV streamed to disk as it plays, then (optionally) an MP3 copy and the tracklist
let rec = null;
ipcMain.handle('djrec-start', async (_e, { rate = 48000 } = {}) => {
  const dir = path.join(app.getPath('music'), 'Showtrove Sets');
  await fs.promises.mkdir(dir, { recursive: true });
  const d = new Date(), stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const base = path.join(dir, `Showtrove set ${stamp}`);
  const fd = await fs.promises.open(base + '.wav', 'w');
  await fd.write(Buffer.alloc(44));   // header written at the end, when the length is known
  rec = { fd, base, rate, bytes: 0, q: Promise.resolve() };
  return { file: base + '.wav' };
});
ipcMain.on('djrec-chunk', (_e, buf) => {
  if (!rec) return;
  const b = Buffer.from(buf); const r = rec;
  r.q = r.q.then(() => r.fd.write(b)).then(() => { r.bytes += b.length; }).catch(() => {});
});
ipcMain.handle('djrec-stop', async (_e, { tracks = [], mp3 = true, title = 'Showtrove set' } = {}) => {
  if (!rec) return null;
  const r = rec; rec = null;
  await r.q;
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + r.bytes, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(r.rate, 24); h.writeUInt32LE(r.rate * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(r.bytes, 40);
  await r.fd.write(h, 0, 44, 0); await r.fd.close();
  const name = path.basename(r.base);
  const t2 = s => { s = Math.max(0, Math.round(s)); const hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60; return (hh ? hh + ':' + String(mm).padStart(2, '0') : String(mm).padStart(2, '0')) + ':' + String(ss).padStart(2, '0'); };
  const q = s => String(s || '').replace(/"/g, "'");
  const txt = [`${title} — ${new Date().toLocaleString()}`, '', ...tracks.map((t, i) => `${String(i + 1).padStart(2, '0')}. ${t2(t.at)}  ${t.artist ? t.artist + ' - ' : ''}${t.title}${t.bpm ? `  (${t.bpm.toFixed(1)} BPM${t.key ? ', ' + t.key : ''})` : ''}`)].join('\r\n');
  const cueT = s => { const f = Math.round(s * 75); return `${String(Math.floor(f / 4500)).padStart(2, '0')}:${String(Math.floor(f / 75) % 60).padStart(2, '0')}:${String(f % 75).padStart(2, '0')}`; };
  const cue = [`PERFORMER "Showtrove DJ"`, `TITLE "${q(title)}"`, `FILE "${name}.wav" WAVE`, ...tracks.flatMap((t, i) => [`  TRACK ${String(i + 1).padStart(2, '0')} AUDIO`, `    TITLE "${q(t.title)}"`, `    PERFORMER "${q(t.artist)}"`, `    INDEX 01 ${cueT(t.at)}`])].join('\r\n');
  await fs.promises.writeFile(r.base + ' tracklist.txt', txt);
  await fs.promises.writeFile(r.base + '.cue', cue);
  let mp3File = null;
  if (mp3 && tx.ffmpegPath && r.bytes > 0) {
    mp3File = r.base + '.mp3';
    await new Promise(res => execFile(tx.ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-i', r.base + '.wav', '-c:a', 'libmp3lame', '-b:a', '320k', '-metadata', `title=${title}`, mp3File], { windowsHide: true, timeout: 600000 }, e => { if (e) mp3File = null; res(); }));
  }
  return { wav: r.base + '.wav', mp3: mp3File, txt: r.base + ' tracklist.txt', seconds: r.bytes / 4 / r.rate };
});
ipcMain.handle('show-in-folder', (_e, f) => { try { shell.showItemInFolder(f); } catch { /* ignore */ } });

// Save a picture the app made (the Stats card) where the user chooses
ipcMain.handle('save-image', async (_e, dataUrl, name) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('pictures'), name || 'Showtrove.png'), filters: [{ name: 'PNG image', extensions: ['png'] }] });
  if (r.canceled || !r.filePath) return null;
  await fs.promises.writeFile(r.filePath, Buffer.from(String(dataUrl).split(',')[1] || '', 'base64'));
  return r.filePath;
});

// ---------- Library ----------
ipcMain.handle('get-state', () => stateForUi());
// Profiles, storage, tidy files
// Phone remote + watch on other devices (local Wi-Fi only, off until turned on)
const remote = require('./remote').createRemote({
  get store() { return store; }, tx, subs, getState: () => stateForUi(),
  sendCmd: c => send('remote-cmd', c),
  onChange: () => send('remote-info', remote.info())
});
ipcMain.handle('remote-info', () => remote.info());
ipcMain.handle('remote-start', () => remote.start());
ipcMain.handle('remote-stop', () => remote.stop());
ipcMain.handle('remote-code', () => remote.newCode());
ipcMain.handle('remote-qr', async () => { const i = remote.info(); return i.url ? require('qrcode').toDataURL(i.url, { margin: 1, width: 360, color: { dark: '#0b0d12', light: '#ffffff' } }) : null; });
let nowPlaying = null;
ipcMain.on('remote-state', (_e, np) => {
  nowPlaying = np; remote.setNowPlaying(np);
  // keep the PC smooth while a video plays: music analysis waits
  analyzerInst?.pause(np?.kind === 'video' && !np.paused);
});
// Offline AI: audiobook transcripts and subtitles made from the audio
let sttInst = null;
const stt = () => (sttInst ||= require('./transcribe').createTranscriber({
  store, tx, ffmpegPath: tx.ffmpegPath, dataDir: path.dirname(store.file), appRoot: path.join(__dirname, '..', '..'),
  send: (ch, d) => send(ch, d), fetchImpl: (u, o) => net.fetch(u, o)
}));
ipcMain.handle('stt-state', () => stt().state());
ipcMain.handle('stt-model', (_e, q) => stt().downloadModel(q).then(() => stt().state()));
ipcMain.handle('stt-cancel', (_e, id) => stt().cancel(id));
ipcMain.handle('stt-start', (_e, o) => {
  if (o.kind === 'video') {
    const item = store.data.items[o.id]; if (!item) throw new Error('Not in library');
    const t = resolveTarget(item, o.s, o.e);
    return stt().enqueue({ id: 'v:' + t.file, kind: 'video', files: [t.file], title: t.label, translate: !!o.translate, lang: o.lang || 'auto', startAt: o.startAt || 0, urgent: !!o.urgent });
  }
  const all = (o.files || []).filter(f => store.data.audio?.files?.[f]);
  const files = o.only?.length ? all.filter(f => o.only.includes(f)) : all; // one section, or the whole book
  if (!files.length) throw new Error('Book not found');
  const one = o.only?.length === 1 ? ` · part ${all.indexOf(files[0]) + 1}` : '';
  return stt().enqueue({ id: 'b:' + o.id, kind: 'book', files, title: (o.title || 'Audiobook') + one, lang: o.lang || 'auto', firstFile: o.firstFile && files.includes(o.firstFile) ? o.firstFile : null, urgent: !!o.only?.length });
});
ipcMain.handle('stt-transcript', (_e, files) => Object.fromEntries((files || []).map(f => [f, stt().transcript(f)?.segments || null])));
ipcMain.handle('stt-has', (_e, files) => (files || []).map(f => { const t = stt().transcript(f); return t ? { complete: !!t.complete, n: t.segments.length } : null; }));
ipcMain.handle('ai-sub', async (_e, file) => {
  const p = stt().aiSubFor(file) || (await subs.findLocalSubs(file)).find(s => s.ai)?.path;
  return p ? { url: `cv://sub/${enc(p)}?v=${Date.now()}`, label: 'English · made by AI' } : null;
});
// Switch from Plex: copy what you've watched
const plex = require('./plex');
let plexServers = [];
ipcMain.handle('plex-login', async () => {
  const { id, url } = await plex.startLogin(store);
  shell.openExternal(url);
  const token = await plex.waitLogin(store, id);
  plexServers = await plex.servers(store, token);
  return plexServers.map((s, i) => ({ i, name: s.name, owned: s.owned }));
});
ipcMain.handle('plex-import', async (_e, i) => {
  const srv = plexServers[i]; if (!srv) throw new Error('Sign in with Plex again');
  const r = await plex.importWatched(store, srv, p => send('plex-progress', p));
  send('library', stateForUi());
  return r;
});
// Music and audiobooks
const audio = require('./audio');
const audioArt = require('./audioart').createArt({ get store() { return store; }, fetchImpl: (u, o) => net.fetch(u, o), keys: () => store.settings, onChange: () => send('audio', audio.audioState(store)) });
// Tempo, key, energy, intro/outro for every song, in a low-priority background process
let analyzerInst = null;
const analyzer = () => (analyzerInst ||= require('./analysis').createAnalyzer({
  getStore: () => store, ffmpegPath: tx.ffmpegPath, send: (c, d) => send(c, d),
  onBatch: () => send('audio', audio.audioState(store))
}));
ipcMain.handle('analysis-status', () => analyzer().status());
ipcMain.handle('reanalyze', (_e, f) => analyzer().reanalyze(f));
ipcMain.handle('like-track', (_e, { file, on }) => {
  store.data.likes ||= {};
  if (on) store.data.likes[file] = Date.now(); else delete store.data.likes[file];
  store.save(); return store.data.likes;
});
// Liked songs as a real folder: copies them (originals stay where they are)
ipcMain.handle('copy-likes', async () => {
  const files = Object.keys(store.data.likes || {}).filter(f => fs.existsSync(f));
  if (!files.length) return { copied: 0 };
  const r = await dialog.showOpenDialog(win, { title: 'Choose where to put your liked songs', defaultPath: app.getPath('music'), buttonLabel: 'Copy here', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const dir = path.join(r.filePaths[0], 'Showtrove Likes');
  await fs.promises.mkdir(dir, { recursive: true });
  let copied = 0, skipped = 0;
  for (const f of files) {
    const to = path.join(dir, path.basename(f));
    try { await fs.promises.copyFile(f, to, fs.constants.COPYFILE_EXCL); copied++; } catch { skipped++; }
  }
  return { copied, skipped, dir };
});
ipcMain.handle('rate-track', (_e, { file, stars }) => { store.data.ratings ||= {}; if (stars) store.data.ratings[file] = Math.max(1, Math.min(5, +stars)); else delete store.data.ratings[file]; store.save(); });
ipcMain.handle('save-set', (_e, set) => {
  const sets = (store.data.djSets ||= []);
  const i = sets.findIndex(s => s.id === set.id);
  const clean = { id: set.id, name: String(set.name || 'My set').slice(0, 80), tracks: (set.tracks || []).filter(f => store.data.audio?.files?.[f]), vibe: set.vibe, approved: !!set.approved, at: Date.now() };
  if (i >= 0) sets[i] = clean; else sets.unshift(clean);
  store.save(); return sets;
});
ipcMain.handle('delete-set', (_e, id) => { store.data.djSets = (store.data.djSets || []).filter(s => s.id !== id); store.save(); return store.data.djSets; });
ipcMain.handle('save-tracklist', async (_e, { name, text, m3u }) => {
  const safe = String(name || 'Showtrove mix').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'Showtrove mix';
  const r = await dialog.showSaveDialog(win, { title: 'Save tracklist', defaultPath: path.join(app.getPath('music'), `${safe} - tracklist.txt`), filters: [{ name: 'Text', extensions: ['txt'] }] });
  if (r.canceled || !r.filePath) return null;
  await fs.promises.writeFile(r.filePath, text.replace(/\n/g, '\r\n'), 'utf8');
  let m3uPath = null;
  if (m3u) { m3uPath = r.filePath.replace(/\.txt$/i, '') + '.m3u8'; await fs.promises.writeFile(m3uPath, m3u, 'utf8'); }
  return { file: r.filePath, m3u: m3uPath };
});
const scanAudioNow = () => audio.scanAudio(store, p => send('audio-progress', p)).then(st => {
  send('audio', st);
  setTimeout(() => analyzer().enqueueAll(), 1500);
  if (net.isOnline()) audioArt.run().catch(() => {}); // covers and artist photos for what's missing
  return st;
});
ipcMain.handle('audio-state', () => audio.audioState(store));
ipcMain.handle('rescan-audio', () => scanAudioNow());
ipcMain.handle('add-audio-folder', async (_e, kind) => {
  const r = await dialog.showOpenDialog(win, { title: kind === 'books' ? 'Choose your audiobooks folder' : 'Choose your music folder', properties: ['openDirectory', 'multiSelections'] });
  if (r.canceled) return audio.audioState(store);
  store.data.audioFolders ||= [];
  for (const f of r.filePaths) if (!store.data.audioFolders.some(x => x.path === f)) store.data.audioFolders.push({ path: f, kind: kind === 'books' ? 'books' : 'music' });
  store.save();
  return scanAudioNow();
});
ipcMain.handle('remove-audio-folder', (_e, p) => { store.data.audioFolders = (store.data.audioFolders || []).filter(f => f.path !== p); return scanAudioNow(); });
ipcMain.handle('book-progress', (_e, { id, file, pos, speed, done }) => {
  store.data.bookProgress ||= {};
  store.data.bookProgress[id] = { file, pos, speed, done: !!done, at: Date.now() };
  store.save();
});
ipcMain.handle('audio-played', (_e, key) => { store.data.audioRecent ||= {}; store.data.audioRecent[key] = Date.now(); store.save(); });
ipcMain.handle('chapters', async (_e, file) => (await tx.probe(file).catch(() => null))?.chapters || []);
ipcMain.handle('switch-profile', (_e, id) => { feat.switchProfile(store, id); return stateForUi(); });
ipcMain.handle('save-profile', (_e, p) => { feat.saveProfile(store, p); return stateForUi(); });
ipcMain.handle('remove-profile', (_e, id) => { feat.removeProfile(store, id); return stateForUi(); });
ipcMain.handle('storage-report', () => feat.storageReport(store));
ipcMain.handle('tidy-plan', (_e, ids) => feat.tidyPlan(store, ids));
ipcMain.handle('tidy-apply', async (_e, moves) => { stopWatching(); const r = await feat.tidyApply(store, moves); restartWatchers(); await rescan(); return { ...r, state: stateForUi() }; });
ipcMain.handle('tidy-undo', async () => { stopWatching(); const r = await feat.tidyUndo(store); restartWatchers(); await rescan(); return { ...r, state: stateForUi() }; });
ipcMain.handle('rescan', () => { scanAudioNow().catch(() => {}); return rescan(); });
ipcMain.handle('add-folder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a folder with movies or TV shows', properties: ['openDirectory', 'multiSelections'] });
  if (r.canceled) return stateForUi();
  for (const f of r.filePaths) if (!store.data.folders.includes(f)) store.data.folders.push(f);
  store.save();
  restartWatchers();
  await rescan();
  return stateForUi();
});
ipcMain.handle('remove-folder', async (_e, folder) => {
  store.data.folders = store.data.folders.filter(f => f !== folder);
  await rescan();
  restartWatchers();
  return stateForUi();
});
ipcMain.handle('save-settings', (_e, patch) => {
  const before = store.settings;
  store.setSettings(patch);
  if (patch.tmdbKey && patch.tmdbKey !== before.tmdbKey) {
    for (const it of Object.values(store.data.items)) if (it.metaStatus === 'error') it.metaStatus = 'pending';
    fetchMeta();
  }
  // New OMDb key: go back and add IMDb / Rotten Tomatoes scores to everything already in the library
  if (patch.omdbKey && patch.omdbKey !== before.omdbKey) {
    for (const it of Object.values(store.data.items)) if (it.metaStatus === 'ok' && !it.meta?.imdbRating) it.metaStatus = 'pending';
    fetchMeta();
  }
  // Different language for titles/plots: re-download details
  if (patch.metadataLanguage && patch.metadataLanguage !== before.metadataLanguage) {
    for (const it of Object.values(store.data.items)) if (it.metaStatus === 'ok') it.metaStatus = 'pending';
    fetchMeta();
  }
  // New fanart.tv key: fetch title logos for everything missing one
  if (patch.fanartKey && patch.fanartKey !== before.fanartKey) {
    for (const it of Object.values(store.data.items)) if (it.metaStatus === 'ok' && !it.meta?.logo) it.metaStatus = 'pending';
    fetchMeta();
  }
  return stateForUi();
});
ipcMain.handle('refresh-item', async (_e, id) => {
  const it = store.data.items[id];
  if (it) { it.metaStatus = 'pending'; if (it.meta?.seasons) for (const s of Object.values(it.meta.seasons)) s.checked = false; }
  await fetchMeta();
  return store.data.items[id];
});
ipcMain.handle('refresh-all', async () => {
  for (const it of Object.values(store.data.items)) it.metaStatus = 'pending';
  fetchMeta({ retryNotFound: true });
});
ipcMain.handle('search-tmdb', (_e, { query, type }) => searchTmdb(query, type, store.settings));
ipcMain.handle('fix-match', async (_e, { id, tmdbId, type }) => {
  const it = store.data.items[id];
  it.override = { tmdbId };
  if (type && type !== it.type) it.type = type;
  it.metaStatus = 'pending';
  await fetchMeta();
  return store.data.items[id];
});
// Flags: priority labels the user puts on titles (high / medium / low, or null to clear)
ipcMain.handle('set-flag', (_e, { id, level }) => {
  const it = store.data.items[id]; if (!it) return null;
  if (['high', 'medium', 'low'].includes(level)) it.flag = { level, at: it.flag?.level === level ? it.flag.at : Date.now() };
  else delete it.flag;
  store.save();
  return it;
});
ipcMain.handle('mark-watched', (_e, { file, watched }) => {
  if (watched) store.data.progress[file] = { pos: 1, dur: 1, at: Date.now(), watched: true };
  else delete store.data.progress[file];
  store.save();
  return store.data.progress;
});
ipcMain.handle('browse-exe', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose player .exe', filters: [{ name: 'Programs', extensions: ['exe'] }], properties: ['openFile'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('open-external', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });
ipcMain.handle('toggle-fullscreen', () => { win.setFullScreen(!win.isFullScreen()); return win.isFullScreen(); });
ipcMain.handle('set-fullscreen', (_e, v) => { win.setFullScreen(!!v); });

// Pop-out player: the window shrinks into a small video that floats over your other apps
let compact = null; // where the window was before, to put it back
// Pop-out window options you can change while it is open: how see-through it is, whether it stays in front, size, click-through
const popCfg = () => (store.data.popCtl ||= { opacity: 1, pinned: true, size: { video: 'M', audio: 'M' } });
const POP_W = { video: { S: 280, M: 400, L: 600 }, audio: { S: 300, M: 360, L: 460 } };
let ghostT = null, ghostOn = false;
// Click-through: clicks pass to the app behind, except on the top bar. The cursor is checked ten times a second,
// so the bar always wakes up when you move over it. Ctrl+Alt+G also turns it off from anywhere.
function setGhost(on) {
  ghostOn = on; clearInterval(ghostT); ghostT = null;
  try { globalShortcut.unregister('CommandOrControl+Alt+G'); } catch { /* ignore */ }
  if (!on || !win || win.isDestroyed()) { try { win?.setIgnoreMouseEvents(false); } catch { /* ignore */ } if (!on) send('ghost', false); return; }
  globalShortcut.register('CommandOrControl+Alt+G', () => setGhost(false));
  let last = null;
  ghostT = setInterval(() => {
    if (!win || win.isDestroyed()) return setGhost(false);
    const c = screen.getCursorScreenPoint(), b = win.getBounds();
    const overBar = c.x >= b.x && c.x <= b.x + b.width && c.y >= b.y && c.y <= b.y + 56;
    if (overBar !== last) { last = overBar; try { win.setIgnoreMouseEvents(!overBar, { forward: true }); } catch { /* ignore */ } }
  }, 100);
  send('ghost', true);
}
function applyPop(o = {}) {
  if (!win || win.isDestroyed()) return popCfg();
  const c = popCfg();
  if (o.opacity != null) c.opacity = Math.max(0.25, Math.min(1, +o.opacity || 1));
  if (o.pinned != null) c.pinned = !!o.pinned;
  if (compact) {
    try { win.setOpacity(c.opacity); } catch { /* not supported */ }
    if (o.pinned != null || o.fresh) { win.setAlwaysOnTop(c.pinned, 'screen-saver'); win.setVisibleOnAllWorkspaces?.(c.pinned, { visibleOnFullScreen: true }); }
    if (o.ghost != null) setGhost(!!o.ghost);
    if (o.size && POP_W[compact.kind || 'video'][o.size]) {
      const kind = compact.kind || 'video'; c.size[kind] = o.size;
      const b = win.getBounds(), wa = screen.getDisplayMatching(b).workArea;
      const w = Math.min(POP_W[kind][o.size], wa.width - 16);
      const h = kind === 'audio' ? Math.round(w * (o.size === 'L' ? 0.66 : 0.68)) : Math.round(w * 9 / 16);
      win.setBounds({ x: Math.max(wa.x, Math.min(b.x + b.width - w, wa.x + wa.width - w)), y: Math.max(wa.y, Math.min(b.y + b.height - h, wa.y + wa.height - h)), width: w, height: h });
    }
  }
  store.save();
  return { opacity: c.opacity, pinned: c.pinned, size: c.size[compact?.kind || 'video'] };
}
ipcMain.handle('compact-opts', (_e, o) => applyPop(o || {}));
function setCompact(on, kind = 'video') {
  if (!win || win.isDestroyed()) return false;
  if (on && !compact) {
    const audio = kind === 'audio';
    if (win.isFullScreen()) win.setFullScreen(false);
    compact = { bounds: win.getNormalBounds?.() || win.getBounds(), max: win.isMaximized() };
    if (win.isMinimized()) win.restore();
    if (win.isMaximized()) win.unmaximize();
    const saved = audio ? store.data.popoutAudio : store.data.popout;
    const wa = screen.getDisplayMatching(saved || win.getBounds()).workArea;
    const sw = saved?.width && saved.width <= (audio ? 480 : 640) ? saved.width : 0;       // a remembered size that is too big is ignored
    const w = Math.round(Math.min(sw || POP_W[audio ? 'audio' : 'video'][popCfg().size[audio ? 'audio' : 'video']] || (audio ? 360 : 400), wa.width * 0.5));
    const h = audio ? Math.round(Math.min(sw && saved.height <= 300 ? saved.height : 200, wa.height * 0.5)) : Math.round(w * 9 / 16);
    const x = saved ? Math.min(Math.max(saved.x, wa.x), wa.x + wa.width - w) : wa.x + wa.width - w - 24;
    const y = saved ? Math.min(Math.max(saved.y, wa.y), wa.y + wa.height - h) : wa.y + wa.height - h - 24;
    win.setMinimumSize(audio ? 280 : 240, audio ? 150 : 135);
    win.setBounds({ x, y, width: w, height: h });
    win.setAspectRatio(audio ? 0 : 16 / 9);
    compact.kind = kind;
    applyPop({ fresh: true });
    // Music pop-out: frosted glass you can see through, always in front
    if (audio && process.platform === 'win32') { try { win.setBackgroundColor('#00000000'); win.setBackgroundMaterial?.('acrylic'); } catch { /* older Windows */ } }
    win.setMaximizable(false);
    if (process.platform === 'win32') { try { win.setTitleBarOverlay({ color: '#00000000', symbolColor: '#00000000', height: 1 }); } catch { /* older Windows */ } }
    compact.kind = kind;
    send('compact', { on: true, kind, ...applyPop({}) });
  } else if (!on && compact) {
    try { store.data[compact.kind === 'audio' ? 'popoutAudio' : 'popout'] = win.getBounds(); store.save(); } catch { /* fine */ }
    const was = compact.kind;
    setGhost(false); try { win.setOpacity(1); } catch { /* ignore */ }
    win.setAlwaysOnTop(false);
    win.setVisibleOnAllWorkspaces?.(false);
    if (process.platform === 'win32') { try { win.setBackgroundMaterial?.('none'); win.setBackgroundColor('#0b0b0f'); } catch { /* older Windows */ } }
    win.setAspectRatio(0);
    win.setMaximizable(true);
    win.setMinimumSize(640, 480);
    if (process.platform === 'win32') { try { win.setTitleBarOverlay({ color: '#00000000', symbolColor: '#ffffff', height: 40 }); } catch { /* older Windows */ } }
    win.setBounds(compact.bounds);
    if (compact.max) win.maximize();
    compact = null;
    send('compact', { on: false, kind: was });
    win.focus();
  }
  return !!compact;
}
ipcMain.handle('set-compact', (_e, on, kind) => setCompact(!!on, kind === 'audio' ? 'audio' : 'video'));

// ---------- App ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 880, minWidth: 640, minHeight: 480,
    backgroundColor: '#0b0b0f',
    title: 'Showtrove',
    icon: path.join(__dirname, '..', 'renderer', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'win32' ? { color: '#00000000', symbolColor: '#ffffff', height: 40 } : undefined,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  // Big screens: scale the whole interface up (like a TV app) instead of leaving it tiny
  const fitZoom = () => {
    if (win.isDestroyed()) return;
    const [w, h] = win.getContentSize();
    const z = Math.max(1, Math.min(1.6, Math.min(w / 1600, h / 1000)));
    win.webContents.setZoomFactor(Math.round(z * 20) / 20);
  };
  win.on('resize', fitZoom);
  win.webContents.on('did-finish-load', fitZoom);
  win.on('enter-full-screen', () => send('fullscreen', true));
  // Minimising only pops the player out if you turned that on in Settings (off by default)
  win.on('minimize', () => {
    if (compact || store?.settings?.popOutOnMinimize !== true) return;
    if (nowPlaying?.kind === 'video' && !nowPlaying.paused) setImmediate(() => { win.restore(); setCompact(true); });
    else if ((nowPlaying?.kind === 'book' || nowPlaying?.kind === 'music') && !nowPlaying.paused) setImmediate(() => { win.restore(); setCompact(true, 'audio'); });
  });
  win.on('leave-full-screen', () => send('fullscreen', false));
}

app.whenReady().then(async () => {
  store = new Store(process.env.SHOWTROVE_DATA || app.getPath('userData'));
  feat.ensureProfiles(store);
  registerProtocol();
  setTimeout(() => scanAudioNow().catch(() => {}), 2500);
  setTimeout(() => { try { remote.autoStart(); } catch { /* port busy */ } }, 3000);
  createWindow();
  restartWatchers();
  win.webContents.once('did-finish-load', () => rescan());
  if (process.env.CV_HOOK) require(process.env.CV_HOOK)(win, app); // test automation only
  setupUpdates();

  // Safety net: rescan every 10 minutes and when you come back to the window
  let lastScan = Date.now();
  const softRescan = () => { if (Date.now() - lastScan > 60000) { lastScan = Date.now(); rescan(); } };
  setInterval(softRescan, 10 * 60 * 1000);
  win.on('focus', softRescan);

  // Came back online? Fetch whatever was waiting.
  let wasOnline = net.isOnline(), pending = wasOnline;
  setInterval(() => {
    const now = net.isOnline();
    // a blip is ignored: the state has to hold for two checks (30 s) before anything changes
    if (now !== wasOnline && now === pending) { send('online', now); if (now) fetchMeta(); wasOnline = now; }
    pending = now;
  }, 15000);
});

/* ---------- Auto-update from GitHub Releases ---------- */
function setupUpdates() {
  if (!app.isPackaged) return;
  // Microsoft Store version: the Store installs updates itself
  if (process.windowsStore) { ipcMain.handle('install-update', () => {}); ipcMain.handle('check-updates', () => null); return; }
  let autoUpdater;
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', i => send('update', { state: 'downloading', version: i.version }));
  autoUpdater.on('update-downloaded', i => send('update', { state: 'ready', version: i.version }));
  autoUpdater.on('error', e => console.log('update check failed:', e?.message));
  ipcMain.handle('install-update', () => autoUpdater.quitAndInstall(false, true));
  ipcMain.handle('check-updates', async () => {
    try { const r = await autoUpdater.checkForUpdates(); return r?.updateInfo?.version || null; } catch { return null; }
  });
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 8000);
  setInterval(check, 4 * 60 * 60 * 1000);
}
ipcMain.handle('app-version', () => app.getVersion());

/* ---------- Hidden titles + PIN ---------- */
const crypto = require('crypto');
const pinHash = pin => crypto.createHash('sha256').update('showtrove:' + String(pin)).digest('hex');
ipcMain.handle('set-hidden', (_e, { id, hidden }) => {
  const it = store.data.items[id]; if (!it) return stateForUi();
  it.hidden = !!hidden;
  if (!hidden && it.metaStatus === 'skipped') { it.metaStatus = 'pending'; fetchMeta(); }
  store.save();
  return stateForUi();
});
ipcMain.handle('pin-status', () => ({ set: !!store.data.pin }));
ipcMain.handle('pin-check', (_e, pin) => !!store.data.pin && store.data.pin === pinHash(pin));
ipcMain.handle('pin-set', (_e, { pin, old }) => {
  if (store.data.pin && store.data.pin !== pinHash(old)) return false;
  if (!/^\d{4,8}$/.test(String(pin))) return false;
  store.data.pin = pinHash(pin); store.save(); return true;
});

app.on('before-quit', () => { try { store.flush(); } catch { /* ignore */ } });
app.on('window-all-closed', () => app.quit());

// ---------- Reading: EPUB, comics, manga ----------
const readState = () => ({ folders: store.data.readFolders || [], books: store.data.readLib || [], progress: store.data.readProgress || {} });
async function readScan() {
  const lib = await reader.scan(store.data.readFolders || [], path.join(app.getPath('userData'), 'readcovers'), store.data.readLib || []);
  store.data.readLib = lib; store.save();
  return readState();
}
ipcMain.handle('read-state', async (_e, scan) => (scan ? readScan() : readState()));
ipcMain.handle('read-add-folder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a folder with books or comics', properties: ['openDirectory', 'multiSelections'] });
  if (r.canceled) return readState();
  store.data.readFolders ||= [];
  for (const f of r.filePaths) if (!store.data.readFolders.includes(f)) store.data.readFolders.push(f);
  store.save();
  return readScan();
});
ipcMain.handle('read-remove-folder', async (_e, f) => { store.data.readFolders = (store.data.readFolders || []).filter(x => x !== f); return readScan(); });
ipcMain.handle('read-open', async (_e, id) => {
  const b = (store.data.readLib || []).find(x => x.id === id);
  if (!b) throw new Error('That book is no longer in your library');
  if (b.kind === 'pdf') { shell.openPath(b.path); return { kind: 'external' }; }
  return { ...(await reader.describe(b)), book: { id: b.id, title: b.title, author: b.author, kind: b.kind } };
});
ipcMain.handle('read-progress', (_e, id, p) => { (store.data.readProgress ||= {})[id] = { ...p, at: Date.now() }; store.save(); return true; });

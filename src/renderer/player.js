/* Built-in player: KMPlayer-style shortcuts, subtitles (auto/online/file), sync, audio tracks, speed, resume, next episode. */
/* global $, $$, esc, icon, html, fmtTime, toast, api */

const Player = (() => {
  let L, v, ctx, data, hideT, saveT, subOffset = 0, subRatio = 1, subSize = 30, menu = null, nextT = 0, audioCheckT = 0;
  let curSub = -1, subs = [];
  // Converted playback (ffmpeg): txs = { mode: 'audio'|'full', offset, audio } ; info = probe result
  let txs = null, info = null, resumed = false, seekPending = null;
  // Sound choice for this video: which built-in track, or an extra audio file, plus sync delay and dialogue boost
  let aud = { track: 0, ext: null, delay: 0, boost: false }, extAudio = [];
  const LANG3 = { en: ['eng'], ja: ['jpn'], si: ['sin'], ta: ['tam'], hi: ['hin'], ko: ['kor'], zh: ['chi', 'zho'], es: ['spa'], fr: ['fre', 'fra'], de: ['ger', 'deu'], it: ['ita'], ru: ['rus'], pt: ['por'], ar: ['ara'], te: ['tel'], ml: ['mal'] };
  const audKey = () => 'st-aud:' + (data?.file || '');
  const saveAud = () => { try { localStorage.setItem(audKey(), JSON.stringify({ ...aud, v: 2 })); } catch { /* ignore */ } };
  // A delay saved before 1.7.3 was set to work around the old sync bug, so it's dropped once
const loadAud = () => { try { const a = JSON.parse(localStorage.getItem(audKey()) || 'null'); if (a && a.v !== 2) { a.delay = 0; } if (a) delete a.v; return a; } catch { return null; } };
  const audLabel = () => aud.ext ? (extAudio.find(x => x.enc === aud.ext)?.label || aud.extLabel || 'Extra audio') : (info?.audio?.[aud.track]?.label || `Track ${aud.track + 1}`);
  const T = () => (txs ? txs.offset : 0) + (v?.currentTime || 0);
  // Volume 0–250 %: up to 100 % is the player's own volume; above that the sound engine amplifies (its limiter stops clipping)
  let volX = 1;
  function setVol(x, quiet) {
    const max = window.SoundFX?.active ? 2.5 : 1;
    volX = Math.round(Math.max(0, Math.min(max, x)) * 100) / 100;
    if (!quiet) v.muted = false;
    v.volume = Math.min(1, volX); window.SoundFX?.setBoost(Math.max(1, volX));
    const sl = $('#plVol'); if (sl) { sl.max = String(max); sl.value = v.muted ? 0 : volX; sl.classList.toggle('boosted', volX > 1); }
    try { localStorage.setItem('cv-vol', volX); } catch { /* ignore */ }
  }
  // this video's own sync setting plus the delay saved for the speakers or headphones in use
  const AD = () => Math.round((aud.delay + (window.DevDelay ? DevDelay.get() : 0)) * 1000) / 1000;
  const D = () => txs ? (info?.duration || 0) : ((isFinite(v?.duration) && v.duration) || info?.duration || 0);
  function seekTo(t) {
    const d = D(); t = Math.max(0, d ? Math.min(d - 1, t) : t);
    if (txs) startTx(txs.mode, t, txs.audio); else v.currentTime = t;
  }
  let txToken = 0;
  function startTx(mode, at = T(), audio = txs ? txs.audio : 0) {
    if (!info?.canConvert) return false;
    const token = ++txToken;
    txs = { mode, offset: at, audio };
    aud.track = audio;
    spin(true);
    $('.pl-error')?.remove(); $('.pl-card')?.remove();
    const rate = v.playbackRate;
    // Ask the main process where the stream will really begin (it snaps back to a keyframe) so the clock,
    // the seek bar and the subtitles all line up with what is on screen.
    const go = (start) => {
      if (token !== txToken) return;               // a newer seek replaced this one
      txs.offset = start;
      v.addEventListener('loadedmetadata', () => { v.playbackRate = rate; }, { once: true });
      v.src = `${info.txBase}?m=${mode}&ss=${at.toFixed(2)}&a=${audio}${aud.ext ? `&ext=${aud.ext}` : ''}${AD() ? `&d=${AD()}` : ''}`;
      paintSub();
      v.play().catch(() => {});
    };
    if (!api?.txSync) { go(at); return true; }
    Promise.resolve(api.txSync(data.file, at, audio, mode, !!aud.ext)).then(r => go(r && isFinite(r.start) ? r.start : at), () => go(at));
    return true;
  }

  const isOpen = () => L && !L.hidden;

  function open(d, c) {
    data = d; ctx = c; subs = d.subs || []; subOffset = 0; subRatio = 1; curSub = subs.length ? 0 : -1;
    txs = null; info = null; resumed = false; seekPending = null; extAudio = [];
    aud = { track: 0, ext: null, delay: 0, boost: false };
    L = $('#playerLayer');
    L.innerHTML = `
      <video id="pv" preload="auto" crossorigin="anonymous"></video>
      <div class="pl-spinner" id="plSpin"></div>
      <div class="pl-flash" id="plFlash"></div>
      <div class="pl-cues" id="plCues" aria-live="off"></div>
      <div class="pl-osd" id="plOsd"></div>
      <button class="pl-skip" id="plSkip" hidden>${icon('skip')}<span>Skip intro</span></button>
      <div class="pl-top"><button class="icon-btn" id="plBack" aria-label="Close player">${icon('left', 'lg')}</button><h2>${esc(d.title)}</h2></div>
      <div class="pl-bottom">
        <div class="seek" id="plSeek"><div class="rail"><div class="buf" id="plBuf"></div><div class="done" id="plDone"></div><div class="chaps" id="plChaps"></div></div><div class="knob" id="plKnob"></div><div class="pl-thumb" id="plThumb" hidden><img alt=""><b></b></div><div class="tip" id="plTip">0:00</div></div>
        <div class="pl-controls">
          <button class="icon-btn" id="plPlay" aria-label="Play or pause (Space)">${icon('pause')}</button>
          <button class="icon-btn" id="plB10" aria-label="Back 10 seconds (Left)">${icon('back10')}</button>
          <button class="icon-btn" id="plF10" aria-label="Forward 10 seconds (Right)">${icon('fwd10')}</button>
          <div class="vol"><button class="icon-btn" id="plMute" aria-label="Mute (M)">${icon('vol')}</button><input type="range" id="plVol" min="0" max="2.5" step="0.05" aria-label="Volume (past 100% boosts)"></div>
          <span class="pl-time num" id="plTime">0:00 / 0:00</span>
          <span class="pl-spacer"></span>
          ${d.next ? `<button class="icon-btn" id="plNext" aria-label="Next episode (N)" title="Next episode">${icon('next')}</button>` : ''}
          <button class="icon-btn" id="plSubs" aria-label="Subtitles (S)" title="Subtitles">${icon('cc')}</button>
          <button class="icon-btn" id="plAudio" aria-label="Audio, speed and sync (A cycles tracks)" title="Audio, speed and sync (A cycles tracks)">${icon('audio')}</button>
 <button class="icon-btn" id="plTogether" aria-label="Watch together" title="Watch together with a friend on another PC">${icon('users')}</button>
          <button class="icon-btn" id="plPop" aria-label="Pop out (O)" title="Pop out: keep watching in a small window over your other apps (O)">${icon('popout')}</button>
          <button class="icon-btn" id="plMini" aria-label="Mini player (P)" title="Keep watching while you browse (P)">${icon('pip')}</button>
          <button class="icon-btn" id="plFull" aria-label="Full screen (F)">${icon('full')}</button>
        </div>
      </div>
      <div class="pl-pop-top">${PopCtl.html('video')}</div>
      <div class="pl-mini-bar"><button class="icon-btn pl-cmp" id="plMiniB10" aria-label="Back 10 seconds">${icon('back10')}</button><button class="icon-btn" id="plMiniPlay" aria-label="Play or pause">${icon('pause')}</button><button class="icon-btn pl-cmp" id="plMiniF10" aria-label="Forward 10 seconds">${icon('fwd10')}</button><span class="pl-mini-t">${esc(d.title)}</span><button class="icon-btn pl-lbl-btn" id="plMiniBig" aria-label="Back to Showtrove" title="Back to Showtrove">${icon('left')}<span class="pl-lbl">Back</span></button><button class="icon-btn pl-lbl-btn" id="plMiniX" aria-label="Close player" title="Close player">${icon('x')}<span class="pl-lbl">Close</span></button><div class="pl-mini-prog"><i></i></div></div>`;
    L.hidden = false; L.classList.remove('mini');
    document.body.style.overflow = 'hidden';
    v = $('#pv');
    try { volX = +(localStorage.getItem('cv-vol') ?? 1) || 1; subSize = +(localStorage.getItem('cv-subsize') ?? 30); } catch { /* storage unavailable */ }
    L.style.setProperty('--sub-size', subSize + 'px');
    // Showtrove's sound engine takes over the audio (needs the file served with permission to read it)
    const ownSound = String(d.src).startsWith('cv:') && !!window.SoundFX;
    if (ownSound) v.crossOrigin = 'anonymous';
    v.src = d.src;
    if (ownSound) SoundFX.attach(v).then(ok => { if (ok) setVol(volX, true); });
    setVol(volX, true);
    subHtml = ''; cues = []; selectSub(curSub);
    if (!subRaf) subRaf = requestAnimationFrame(subLoop);
    // Look inside the file: formats Chromium can't play get converted right away (no silent first seconds)
    api.audioExternals(d.file).then(x => { extAudio = x || []; }).catch(() => {});
    api.probe(d.file).then(async p => {
      info = p; setTimeout(paintChapters, 300);
      if (!p?.canConvert || txs || !isOpen()) return;
      // Remembered choice for this movie or show, else your preferred language
      const saved = loadAud();
      if (saved) aud = { track: 0, ext: null, delay: 0, boost: false, ...saved };
      else if (p.audio?.length > 1) {
        const prefs = String(S.settings?.audioLanguages || '').split(',').map(x => x.trim()).filter(Boolean);
        for (const pr of prefs) { const i = p.audio.findIndex(a => (LANG3[pr] || [pr]).includes(a.lang)); if (i >= 0) { aud.track = i; break; } }
      }
      if (aud.ext && !(await api.audioExternals(d.file).then(x => { extAudio = x || []; return extAudio; }).catch(() => [])).some(x => x.enc === aud.ext) && !aud.extPicked) aud.ext = null;
      if (aud.track || aud.ext || AD()) {
        if (aud.track >= (p.audio?.length || 1)) aud.track = 0;
        osd(`Audio: ${audLabel()}`, 2500);
        return startTx(p.video && !p.videoOk && p.video.codec !== 'hevc' ? 'full' : 'audio', resumed ? T() : d.start || 0, aud.track);
      }
      if (p.video && !p.videoOk && p.video.codec !== 'hevc') { osd('Converting this video so it plays here…', 3000); startTx('full', resumed ? T() : d.start || 0); }
      else if (!p.audioOk) { osd(`Converting ${p.audio[0]?.codec?.toUpperCase() || ''} sound…`, 2500); startTx('audio', resumed ? T() : d.start || 0); }
    }).catch(() => {});
    v.addEventListener('loadedmetadata', () => {
      paintChapters();
      if (d.start && !resumed && !txs) { v.currentTime = d.start; osd(`Resumed from ${fmtTime(d.start)}`); }
      resumed = true;
      v.play().catch(() => {});
      // HEVC/odd codecs: metadata loads but no picture
      const srcNow = v.src;
      setTimeout(() => { if (v.src === srcNow && v.videoWidth === 0 && !v.error && info?.video !== null) unsupported('video'); }, 2500);
    });
    v.addEventListener('playing', () => { spin(false); checkAudio(); });
    v.addEventListener('waiting', () => spin(true));
    v.addEventListener('play', () => setPlayIcon());
    v.addEventListener('pause', () => { setPlayIcon(); wake(); save(); });
    v.addEventListener('timeupdate', tick);
    v.addEventListener('progress', buffered);
    v.addEventListener('volumechange', () => { $('#plMute').innerHTML = icon(v.muted || v.volume === 0 ? 'mute' : 'vol'); $('#plVol').value = v.muted ? 0 : volX; });
    v.addEventListener('ended', ended);
    v.addEventListener('error', () => unsupported('file'));
    v.addEventListener('click', () => { if (menu) return closeMenu(); toggle(); });
    v.addEventListener('dblclick', () => api.toggleFullscreen());

    $('#plBack').onclick = close;
    $('#plPlay').onclick = toggle;
    $('#plB10').onclick = () => skip(-10);
    $('#plF10').onclick = () => skip(10);
    $('#plMute').onclick = () => { v.muted = !v.muted; };
    $('#plVol').oninput = e => setVol(+e.target.value);
    $('#plTogether').onclick = () => window.Together?.ask();
    $('#plFull').onclick = () => api.toggleFullscreen();
    $('#plSubs').onclick = e => { e.stopPropagation(); menu?.dataset.kind === 'subs' ? closeMenu() : subsMenu(); };
    $('#plAudio').onclick = e => { e.stopPropagation(); menu?.dataset.kind === 'audio' ? closeMenu() : audioMenu(); };
    $('#plNext') && ($('#plNext').onclick = playNext);
    bindSeek();
    L.addEventListener('mousemove', wake);
    addEventListener('keydown', keys, true);
    bindMini();
    aiJob = null; aiSeen = 0; watchAi();
    // Wireless headphones lag; say once per device where to fix it
    setTimeout(() => {
      if (!isOpen() || !window.DevDelay || DevDelay.get() || !DevDelay.wireless()) return;
      const k = 'st-ddhint:' + DevDelay.name; try { if (localStorage.getItem(k)) return; localStorage.setItem(k, '1'); } catch { return; }
      osd(`Using ${DevDelay.short()}. If the sound lags, sync it once in the Audio menu (A)`, 5000);
    }, 4000);
    if (d.aiStarted) { aiJob = { status: 'queued', pct: 0 }; setTimeout(() => osd('No subtitles found, so Showtrove is making them from the audio…', 4500), 1200); }
    wake();
  }

  /* ---------- Subtitles ----------
     Drawn by Showtrove, not by the browser: always at the bottom, never more than two lines, the delay applied live,
     and timed against the real position in the file (so converted streams and seeks can't knock them out). */
  const subCache = new Map();
  let cues = [], subTok = 0, subRaf = 0, subHtml = '';
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', lrm: '', rlm: '' };
  function cueText(raw) {
    return raw.split('\n').map(line => {
      const keep = line.replace(/<(\/?)(i|b|u)(?:\.[^>]*)?>/gi, '\u0001$1$2\u0002')   // italic, bold, underline survive
        .replace(/<[^>]*>/g, '')                                                   // voices, classes, karaoke times go
        .replace(/&(amp|lt|gt|quot|apos|nbsp|lrm|rlm);/g, (_, e) => ENT[e]);
      return esc(keep).replace(/\u0001(\/?)(i|b|u)\u0002/gi, '<$1$2>');
    }).filter(l => l.trim()).join('<br>');
  }
  function parseVtt(txt) {
    const sec = t => { const p = t.replace(',', '.').split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };
    const out = [];
    for (const block of String(txt).replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
      const lines = block.split('\n');
      const k = lines.findIndex(l => l.includes('-->'));
      if (k < 0) continue;
      const m = lines[k].match(/((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/);
      if (!m) continue;
      const html = cueText(lines.slice(k + 1).join('\n'));
      const st = sec(m[1]), en = sec(m[2]);
      if (html && en > st) out.push({ s: st, e: en, html });
    }
    return out.sort((x, y) => x.s - y.s);
  }
  const syncKey = s => 'st-subsync:' + s.url;
  const savedSync = s => { try { return JSON.parse(localStorage.getItem(syncKey(s)) || 'null'); } catch { return null; } };
  const saveSync = (s, o) => { try { localStorage.setItem(syncKey(s), JSON.stringify(o)); } catch { /* ignore */ } };
  async function loadSubs(force) {
    const s = subs[curSub];
    $('#plSubs')?.classList.toggle('on', !!s);
    const tok = ++subTok;
    if (!s) { cues = []; paintSub(); return; }
    let list = !force && !s.ai ? subCache.get(s.url) : null;
    if (!list) {
      try {
        const r = await fetch(s.url + (s.url.includes('?') ? '&' : '?') + 'v=' + Date.now(), { cache: 'no-store' });
        list = parseVtt(await r.text());
      } catch { list = []; }
      if (list.length && !s.ai) subCache.set(s.url, list);
    }
    if (tok !== subTok) return;                 // another track was picked meanwhile
    cues = list; paintSub();
    if (!list.length && !s.ai) osd('This subtitle file is empty or couldn\'t be read', 3000);
    // Downloaded or hand-picked files are often timed for another version: match them to the dialogue once
    else if (!s.ai && !s.builtIn && !savedSync(s) && S.settings?.subAutoSync !== false && (s.isNew || s.picked || /download/i.test(s.label))) syncToDialogue(true);
  }
  function selectSub(i, force) {
    curSub = i;
    const sv = subs[i] && savedSync(subs[i]);
    subOffset = sv?.offset || 0; subRatio = sv?.ratio || 1;
    loadSubs(force);
  }
  let syncing = false;
  async function syncToDialogue(auto) {
    closeMenu();
    const s = subs[curSub];
    if (!s || !cues.length) return auto || osd('Pick subtitles first', 2000);
    if (!info?.canConvert && !api.speechMap) return auto || osd('This needs the converter, which isn\'t available here', 3000);
    if (syncing) return;
    syncing = true;
    const tok = subTok, track = aud.ext ? 0 : aud.track;
    osd(auto ? 'Matching the subtitles to the dialogue…' : 'Listening for the dialogue… (the first time takes a little while)', 60000);
    const offProg = api.onSpeechProgress?.(p => { if (tok === subTok) osd(`Listening for the dialogue… ${p}%`, 60000); });
    try {
      const m = await api.speechMap(data.file, track, info?.audio?.[track]?.channels || '');
      if (tok !== subTok || !isOpen()) return;
      const r = SubSync.sync(cues, m.data, m.step);
      if (!r.confident) { osd(auto ? 'Couldn\'t match these subtitles to the dialogue. Use Delay if they\'re off.' : 'Couldn\'t match these subtitles to the dialogue. They may be for a different version of the video.', 4500); return; }
      if (r.ratio === 1 && Math.abs(r.offset) < 0.25) { subOffset = 0; subRatio = 1; saveSync(s, { offset: 0, ratio: 1 }); osd('Subtitles already match the dialogue ✓', 2500); return; }
      subOffset = r.offset; subRatio = r.ratio; saveSync(s, { offset: r.offset, ratio: r.ratio });
      paintSub();
      osd(`Subtitles synced to the dialogue (${r.offset > 0 ? '+' : ''}${r.offset.toFixed(1)} s${r.ratio !== 1 ? ', frame rate fixed' : ''}) ✓`, 3500);
      if (menu?.dataset.kind === 'subs') subsMenu();
    } catch (e) { osd(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 4000); }
    finally { syncing = false; offProg?.(); }
  }
  function paintSub() {
    const box = $('#plCues', L); if (!box) return;
    let html = '';
    if (cues.length && v) {
      const t = (T() - subOffset) / subRatio;
      let lo = 0, hi = cues.length;              // first cue starting after t
      while (lo < hi) { const mid = (lo + hi) >> 1; if (cues[mid].s <= t) lo = mid + 1; else hi = mid; }
      const on = [];
      for (let i = lo - 1; i >= 0 && i >= lo - 40 && on.length < 2; i--) if (cues[i].e > t) on.unshift(cues[i]);
      html = on.map(c => c.html).join('<br>');
    }
    if (html !== subHtml) { subHtml = html; box.innerHTML = html ? `<span>${html}</span>` : ''; }
  }
  function subLoop() { if (!isOpen()) { subRaf = 0; return; } paintSub(); subRaf = requestAnimationFrame(subLoop); }
  function shiftSubs(delta) {
    subOffset = Math.round((subOffset + delta) * 10) / 10;
    if (subs[curSub]) saveSync(subs[curSub], { offset: subOffset, ratio: subRatio });
    paintSub();
    osd(`Subtitle delay ${subOffset > 0 ? '+' : ''}${subOffset.toFixed(1)}s`);
    if (menu?.dataset.kind === 'subs') subsMenu();
  }
  function sizeSubs(delta) {
    subSize = Math.max(16, Math.min(64, subSize + delta));
    L.style.setProperty('--sub-size', subSize + 'px');
    try { localStorage.setItem('cv-subsize', subSize); } catch { /* ignore */ }
    osd(`Subtitle size ${subSize}`);
    if (menu?.dataset.kind === 'subs') subsMenu();
  }
  /* ---------- AI subtitles: made offline from the audio, appearing as each part is ready ---------- */
  let aiJob = null, aiOff = null, aiSeen = 0;
  async function startAi(translate) {
    closeMenu();
    try {
      const st = await api.sttStart({ kind: 'video', id: ctx.id, s: ctx.season, e: ctx.episode, translate, startAt: T(), urgent: true });
      if (!st.available) return osd('The offline AI isn\'t included in this version', 3000);
      aiJob = { status: 'queued', pct: 0 };
      osd(translate ? 'Translating the audio. English subtitles appear in a minute or two.' : 'Listening to the audio. Subtitles appear in a minute or two.', 4500);
    } catch (e) { osd(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 3500); }
  }
  function watchAi() {
    aiOff?.();
    aiOff = api.onStt(async m => {
      if (m.type !== 'job' || m.job.kind !== 'video' || !m.job.files?.includes(data.file)) return;
      aiJob = m.job;
      if (m.job.status === 'error') { osd(`AI subtitles stopped: ${m.job.error}`, 4000); return; }
      if (m.job.status === 'downloading') return;
      // a new part finished: reload the AI track
      if (m.job.pct > aiSeen || m.job.status === 'done') {
        aiSeen = m.job.pct;
        const s = await api.aiSub(data.file); if (!s || !isOpen()) return;
        const i = subs.findIndex(x => x.ai);
        const wasOn = curSub === i || curSub < 0;
        if (i >= 0) subs[i] = { ...subs[i], url: s.url }; else subs.push({ label: s.label, lang: 'en', ai: true, url: s.url });
        const k = subs.findIndex(x => x.ai);
        const keep = wasOn ? k : curSub;
        curSub = keep; loadSubs(true);
        if (m.job.status === 'done') osd('AI subtitles ready ✓', 2500);
      }
    });
  }

  async function findOnline() {
    closeMenu(); osd('Searching for subtitles online…', 6000);
    try {
      const found = await api.findSubtitles({ id: ctx.id, season: ctx.season, episode: ctx.episode });
      const fresh = found.find(x => x.isNew);
      // keep AI subtitles and files you loaded yourself; add whatever is new
      const extra = subs.filter(x => (x.ai || x.picked) && !found.some(f => f.url === x.url));
      subs = [...found, ...extra];
      if (fresh) { subCache.delete(fresh.url); selectSub(subs.findIndex(x => x.url === fresh.url), true); osd(`Downloaded and showing: ${fresh.label}`, 3000); }
      else { if (curSub >= subs.length) curSub = subs.length - 1; loadSubs(); osd('No other matching subtitles found. Try Delay to fix timing.', 3500); }
    } catch (e) { osd(String(e.message || e).replace(/^.*?Error: /, ''), 4000); }
  }
  async function loadFile() {
    closeMenu();
    const s = await api.addSubtitleFile(data.file);
    if (s) { s.picked = true; subCache.delete(s.url); subs.push(s); selectSub(subs.length - 1, true); osd(`Loaded ${s.label}`); }
  }

  /* ---------- Menus ---------- */
  function openMenu(kind, inner) {
    closeMenu();
    menu = html(`<div class="pl-menu" data-kind="${kind}">${inner}</div>`);
    menu.addEventListener('click', e => e.stopPropagation());
    L.append(menu);
    setTimeout(() => document.addEventListener('click', closeMenu, { once: true }), 0);
  }
  function closeMenu() { menu?.remove(); menu = null; }
  function subsMenu() {
    openMenu('subs', `<h4>Subtitles</h4>
      <button class="opt ${curSub < 0 ? 'sel' : ''}" data-s="-1">${icon('check')}Off</button>
      ${subs.map((s, i) => `<button class="opt ${i === curSub ? 'sel' : ''}" data-s="${i}">${icon('check')}<span>${esc(s.label)}</span></button>`).join('')}
      ${curSub >= 0 && !subs[curSub]?.ai ? `<button class="opt" data-a="sync">${icon('sparkle')}<span>Sync to dialogue${subRatio !== 1 || subOffset ? ` <small class="num">(${subOffset > 0 ? '+' : ''}${subOffset.toFixed(1)} s)</small>` : ''}</span></button>` : ''}
      <button class="opt" data-a="online">${icon('search')}${subs.some(s => /downloaded/i.test(s.label)) ? 'Wrong or out of sync? Try another download' : 'Find subtitles online'}</button>
      <button class="opt" data-a="file">${icon('folder')}Load from file…</button>
      <h4>Offline AI</h4>
      ${aiJob && aiJob.status !== 'done' && aiJob.status !== 'error' ? `<div class="ai-prog"><span class="pl-spinner on"></span><span>${aiJob.status === 'downloading' ? 'Downloading the AI model (one time)…' : `Making subtitles from the audio… ${aiJob.pct || 0}%`}</span><button class="opt-x" data-a="ai-stop">Stop</button></div>`
        : `<button class="opt" data-a="ai">${icon('sparkle')}Make subtitles from the audio</button>
      <button class="opt" data-a="ai-tr">${icon('sparkle')}Translate the audio to English subtitles</button>`}
      <h4>Sync and size</h4>
      <div class="stepper"><span>Delay</span><div><button data-d="-0.5" aria-label="Earlier">−</button><output class="num">${subOffset > 0 ? '+' : ''}${subOffset.toFixed(1)}s</output><button data-d="0.5" aria-label="Later">+</button></div></div>
      <div class="stepper"><span>Size</span><div><button data-z="-2" aria-label="Smaller">−</button><output class="num">${subSize}</output><button data-z="2" aria-label="Bigger">+</button></div></div>`);
    menu.onclick = e => {
      e.stopPropagation();
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.s !== undefined) { selectSub(+b.dataset.s); subsMenu(); }
      if (b.dataset.a === 'online') findOnline();
      if (b.dataset.a === 'sync') syncToDialogue(false);
      if (b.dataset.a === 'file') loadFile();
      if (b.dataset.a === 'ai' || b.dataset.a === 'ai-tr') startAi(b.dataset.a === 'ai-tr');
      if (b.dataset.a === 'ai-stop' && aiJob) { api.sttCancel(aiJob.id); aiJob = null; subsMenu(); }
      if (b.dataset.d) shiftSubs(+b.dataset.d);
      if (b.dataset.z) sizeSubs(+b.dataset.z);
    };
  }
  /* ---------- Audio: switch track, extra audio file, sync, dialogue boost ---------- */
  const canSwitch = () => !!info?.canConvert;
  const audioChoices = () => [
    ...(info?.audio || []).map(t => ({ key: 't' + t.index, track: t.index, label: t.label || `Track ${t.index + 1}`, on: !aud.ext && aud.track === t.index })),
    ...extAudio.map(x => ({ key: 'x' + x.enc, ext: x.enc, label: x.label, on: aud.ext === x.enc }))
  ];
  function setAudio(c) {
    if (!canSwitch()) return osd('Switching audio needs the converter, which isn\'t available here', 3000);
    const at = T();
    if (c.ext) { aud.ext = c.ext; aud.extPicked = !!c.picked; aud.extLabel = c.label; } else { aud.ext = null; aud.track = c.track; }
    saveAud(); osd(`Audio: ${c.label}`, 2200);
    startTx(txs ? txs.mode : 'audio', at, aud.track);
  }
  function cycleAudio() {
    const list = audioChoices();
    if (list.length < 2) return osd(canSwitch() ? 'Only one audio track in this file' : 'No other audio tracks', 2200);
    const i = list.findIndex(c => c.on);
    setAudio(list[(i + 1) % list.length]);
  }
  let audT = 0;
  function shiftAudio(d) {
    if (!canSwitch()) return osd('Audio sync needs the converter, which isn\'t available here', 2500);
    aud.delay = Math.max(-5, Math.min(5, Math.round((aud.delay + d) * 1000) / 1000)); saveAud();
    osd(`Audio ${aud.delay === 0 ? 'in sync' : (aud.delay > 0 ? 'delayed ' : 'earlier ') + Math.abs(Math.round(aud.delay * 1000)) + ' ms'}`, 1800);
    clearTimeout(audT); audT = setTimeout(() => startTx(txs ? txs.mode : 'audio', T(), aud.track), 450);
    if (menu?.dataset.kind === 'audio') { const o = $('[data-aout]', menu); if (o) o.textContent = fmtAd(); }
  }
  const fmtAd = () => `${aud.delay > 0 ? '+' : ''}${Math.round(aud.delay * 1000)} ms`;
  function toggleBoost() {
    if (!canSwitch()) return osd('Dialogue boost needs the converter, which isn\'t available here', 3000);
    aud.boost = !aud.boost; saveAud(); osd(`Dialogue boost ${aud.boost ? 'on' : 'off'}`, 1800);
    startTx(txs ? txs.mode : 'audio', T(), aud.track);
  }
  async function loadAudioFile() {
    closeMenu();
    const f = await api.pickAudioFile(data.file).catch(() => null); if (!f) return;
    if (!extAudio.some(x => x.enc === f.enc)) extAudio.push(f);
    setAudio({ ext: f.enc, label: f.label, picked: true });
  }
  let ddT = 0;
  function shiftDev(d) {
    if (!canSwitch()) return osd('Sound sync needs the converter, which isn\'t available here', 2500);
    const val = DevDelay.set(DevDelay.get() + d);
    osd(`${DevDelay.short()}: sound ${val === 0 ? 'in sync' : DevDelay.fmt(val)}`, 1800);
    clearTimeout(ddT); ddT = setTimeout(applyDev, 450);
    if (menu?.dataset.kind === 'audio') { const o = $('[data-ddout]', menu); if (o) o.textContent = DevDelay.fmt(val); }
  }
  // the speakers changed, or their delay did: restart the stream with the new total, or go back to plain playback
  function applyDev() {
    if (!isOpen() || !info) return;
    if (txs) return startTx(txs.mode, T(), txs.audio);
    if (AD() && info.canConvert) startTx(info.video && !info.videoOk && info.video.codec !== 'hevc' ? 'full' : 'audio', T(), aud.track);
  }
  window.DevDelay?.onChange(() => { if (!isOpen()) return; const dd = DevDelay.get(); osd(`Sound: ${DevDelay.short()}${dd ? ' · ' + DevDelay.fmt(dd) : ''}`, 2500); applyDev(); });
  function audioMenu() {
    const nativeOnly = !canSwitch();
    const native = nativeOnly && v.audioTracks && v.audioTracks.length > 1;
    const at = native ? [...v.audioTracks] : [];
    const list = nativeOnly ? [] : audioChoices();
    const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
    openMenu('audio', `
      <h4>Audio</h4>
      ${at.map((t, i) => `<button class="opt ${t.enabled ? 'sel' : ''}" data-at="${i}">${icon('check')}${esc(t.label || t.language || 'Track ' + (i + 1))}</button>`).join('')}
      ${list.map(c => `<button class="opt ${c.on ? 'sel' : ''}" data-c="${esc(c.key)}">${icon('check')}<span>${esc(c.label)}</span></button>`).join('')}
      ${(nativeOnly ? at.length : list.length) < 2 ? `<p class="opt-hint">Only one audio track in this file.</p>` : ''}
      ${nativeOnly ? '' : `<button class="opt" data-a="audfile">${icon('folder')}Load audio from file…</button>`}
      ${(nativeOnly ? at.length : list.length) < 2 ? `<p class="opt-hint">No dub? Make English subtitles from the original sound, or load an audio file above.</p><button class="opt" data-a="aisubs">${icon('sparkle')}Make English subtitles from the audio</button>` : ''}
      ${nativeOnly ? '' : `<div class="stepper"><span>This video (&lt; &gt;)</span><div><button data-ad="-0.05" aria-label="Sound earlier">−</button><output class="num" data-aout>${fmtAd()}</output><button data-ad="0.05" aria-label="Sound later">+</button></div></div>
      ${window.DevDelay ? `<div class="stepper" title="Saved for this device and used for every video"><span>${esc(DevDelay.short())}</span><div><button data-dd="-0.05" aria-label="Sound earlier on this device">−</button><output class="num" data-ddout>${DevDelay.fmt(DevDelay.get())}</output><button data-dd="0.05" aria-label="Sound later on this device">+</button></div></div>
      <button class="opt" data-a="calib">${icon('headphones')}<span>Sync sound for this device…</span></button>` : ''}
      `}
      ${window.SoundFX?.active ? `<h4>Sound</h4>${Object.entries(SoundFX.MODES).map(([k, m]) => `<button class="opt ${SoundFX.mode === k ? 'sel' : ''}" data-snd="${k}">${icon('check')}<span>${m.label} <small>(${m.hint})</small></span></button>`).join('')}` : ''}
      <h4>Speed</h4>${speeds.map(s => `<button class="opt ${v.playbackRate === s ? 'sel' : ''}" data-sp="${s}">${icon('check')}<span class="num">${s === 1 ? 'Normal' : s + '×'}</span></button>`).join('')}
      ${ctx?.item?.type === 'tv' ? `<h4>Skip intro for this show</h4>
        ${T() < 900 ? `<button class="opt" data-intro="end">${icon('skip')}The intro ends here (${fmtTime(T())})</button>` : ''}
        ${S.intros?.[ctx.id] ? `<button class="opt" data-intro="clear">${icon('x')}Forget intro (${fmtTime(S.intros[ctx.id].start)}–${fmtTime(S.intros[ctx.id].end)})</button>` : ''}
        ${T() >= 900 && !S.intros?.[ctx.id] ? '<p class="opt-hint">Open this menu right after the opening song ends to set it.</p>' : ''}` : ''}
      <h4>Something wrong?</h4><button class="opt" data-ext="1">${icon('external')}Open in another player</button>`);
    menu.onclick = e => {
      e.stopPropagation();
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.at) { at.forEach((t, i) => { t.enabled = i === +b.dataset.at; }); audioMenu(); }
      if (b.dataset.c) { const c = list.find(x => x.key === b.dataset.c); if (c) { closeMenu(); setAudio(c); } }
      if (b.dataset.snd) { SoundFX.setMode(b.dataset.snd); osd(`Sound: ${SoundFX.MODES[b.dataset.snd].label}`, 1500); audioMenu(); return; }
      if (b.dataset.ad) shiftAudio(+b.dataset.ad);
      if (b.dataset.dd) shiftDev(+b.dataset.dd);
      if (b.dataset.a === 'calib') { closeMenu(); const was = !v.paused; v.pause(); DevDelay.calibrate(() => { osd(`${DevDelay.short()}: sound ${DevDelay.fmt(DevDelay.get())}`, 2500); applyDev(); }); if (was) { const w = setInterval(() => { if (!document.querySelector('.dd-cal')) { clearInterval(w); v.play().catch(() => {}); } }, 300); } }
      if (b.dataset.a === 'audfile') loadAudioFile();
      if (b.dataset.a === 'dlg') { closeMenu(); toggleBoost(); }
      if (b.dataset.a === 'aisubs') { closeMenu(); startAi(true); }
      if (b.dataset.sp) { v.playbackRate = +b.dataset.sp; osd(`Speed ${v.playbackRate}×`); audioMenu(); }
      if (b.dataset.ext) { closeMenu(); handOff(); }
      if (b.dataset.intro === 'end') {
        const end = T();
        // Most openings are 60–110 s long: assume it started about 90 s before the end you marked (or at 0)
        const start = Math.max(0, end - 95);
        api.setIntro(ctx.id, start, end).then(m => { S.intros = m; skipW = null; });
        closeMenu(); osd(`Got it. Skip intro will jump to ${fmtTime(end)} on every episode`, 2600);
      }
      if (b.dataset.intro === 'clear') { api.setIntro(ctx.id, null, null).then(m => { S.intros = m; skipW = null; }); closeMenu(); osd('Intro forgotten'); }
    };
  }

  /* ---------- Transport ---------- */
  function toggle() { if (v.paused) v.play(); else v.pause(); flash(v.paused ? 'pause' : 'play'); }
  function skip(s) { const to = Math.max(0, T() + s); seekTo(to); osd(`${s > 0 ? '+' : '−'}${Math.abs(s)}s · ${fmtTime(to)}`); }
  function setPlayIcon() { const b = $('#plPlay'); if (b) b.innerHTML = icon(v.paused ? 'play' : 'pause'); }
  function spin(on) { const s = $('#plSpin'); if (s) s.hidden = !on; }
  function flash(name) { const f = $('#plFlash'); f.innerHTML = icon(name); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); }
  let osdT = 0;
  function osd(msg, ms = 1400) { const o = $('#plOsd'); if (!o) return; o.textContent = msg; o.classList.add('on'); clearTimeout(osdT); osdT = setTimeout(() => o.classList.remove('on'), ms); }
  function wake() {
    L.classList.remove('idle'); clearTimeout(hideT);
    hideT = setTimeout(() => { if (!v.paused && !menu) L.classList.add('idle'); }, 2600);
  }
  /* ---------- Skip intro / recap / credits ---------- */
  const RE_INTRO = /\b(op|opening|intro|introduction|title sequence|theme song|main titles?|opening credits)\b/i;
  const RE_RECAP = /\b(recap|previously)\b/i;
  const RE_CREDITS = /\b(ed|ending|end credits|credits|outro|closing)\b/i;
  function skipWindows() {
    const out = [];
    for (const c of info?.chapters || []) {
      if (c.end - c.start < 8 || c.end - c.start > 240 && !RE_CREDITS.test(c.title)) continue;
      if (RE_RECAP.test(c.title)) out.push({ kind: 'recap', start: c.start, end: c.end });
      else if (RE_INTRO.test(c.title)) out.push({ kind: 'intro', start: c.start, end: c.end });
      else if (RE_CREDITS.test(c.title) && c.start > (D() || c.end) * 0.6) out.push({ kind: 'credits', start: c.start, end: c.end });
    }
    const learned = ctx?.item?.type === 'tv' ? S.intros?.[ctx.id] : null;
    if (learned && !out.some(w => w.kind === 'intro')) out.push({ kind: 'intro', start: learned.start, end: learned.end, learned: true });
    return out;
  }
  let skipW = null;
  function updateSkip(t) {
    const btn = $('#plSkip'); if (!btn) return;
    const w = skipWindows().find(x => t >= x.start - 1 && t < x.end - 3);
    if (w && w.kind === 'credits') {
      // Credits rolling: offer the next episode early instead of a skip button
      if (data.next && !$('.pl-card')) upNext(S.settings?.autoNext !== false);
      if (!data.next) { showSkip(btn, w, 'Skip credits'); return; }
      btn.hidden = true; skipW = null; return;
    }
    if (w) showSkip(btn, w, w.kind === 'recap' ? 'Skip recap' : 'Skip intro');
    else if (!btn.hidden) { btn.hidden = true; skipW = null; }
  }
  function showSkip(btn, w, label) {
    if (skipW === w.start + ':' + w.kind) return;
    skipW = w.start + ':' + w.kind;
    btn.querySelector('span').textContent = label;
    btn.hidden = false; btn.classList.remove('in'); void btn.offsetWidth; btn.classList.add('in');
    btn.onclick = e => { e.stopPropagation(); seekTo(w.end); btn.hidden = true; osd(label.replace('Skip', 'Skipped')); };
  }
  function doSkip() { const b = $('#plSkip'); if (b && !b.hidden) b.click(); }

  function tick() {
    if (!isOpen() || !$('#plDone')) return;
    const d = D(), t = seekPending ?? T();
    $('#plDone').style.transform = `scaleX(${d ? t / d : 0})`;
    $('#plKnob').style.left = `${d ? (t / d) * 100 : 0}%`;
    $('#plTime').textContent = `${fmtTime(t)} / ${fmtTime(d)}`;
    if (!saveT) saveT = setTimeout(() => { saveT = 0; save(); }, 5000);
    if (data.next && d && d - t < 25 && d - t > 1 && !$('.pl-card')) upNext(false);
    updateSkip(t);
  }
  function buffered() {
    if (!isOpen() || !$('#plBuf')) return;
    const b = v.buffered, d = D(); if (!b.length || !d) return;
    $('#plBuf').style.transform = `scaleX(${Math.min(1, ((txs ? txs.offset : 0) + b.end(b.length - 1)) / d)})`;
  }
  function save() {
    const dur = v ? D() : 0;
    if (!dur) return;
    const p = { pos: T(), dur, at: Date.now() };
    api.saveProgress({ file: data.file, ...p });
    window.dispatchEvent(new CustomEvent('cv-progress', { detail: { file: data.file, p } }));
  }
  const chapterAt = t => (info?.chapters || []).find(c => t >= c.start && t < c.end) || null;
  function paintChapters() {
    const box = $('#plChaps'), d = D(); if (!box || !d) return;
    box.innerHTML = (info?.chapters || []).filter(c => c.start > 1 && c.start < d - 1).map(c => `<i style="left:${c.start / d * 100}%"></i>`).join('');
  }
  function jumpChapter(dir) {
    const ch = info?.chapters || []; if (ch.length < 2) return osd('No chapters in this video', 1500);
    const t = T(), i = ch.findIndex(c => t >= c.start && t < c.end);
    const to = dir > 0 ? ch[i + 1] : (t - (ch[i]?.start || 0) > 3 ? ch[i] : ch[i - 1]);
    if (!to) return;
    seekTo(to.start); osd(to.title && !/^chapter\s*\d+$/i.test(to.title) ? to.title : `Chapter ${ch.indexOf(to) + 1} of ${ch.length}`, 1800);
  }
  function bindSeek() {
    const el = $('#plSeek'), tip = $('#plTip');
    const at = x => { const r = el.getBoundingClientRect(); return Math.max(0, Math.min(1, (x - r.left) / r.width)); };
    // Hover: a picture from that moment (keyframes, made on the fly and kept) and the chapter name
    const th = $('#plThumb'), thImg = $('img', th), thName = $('b', th);
    let thT = -1, thTimer = 0;
    const thumbBase = data.src.startsWith('cv://media/') ? data.src.replace('cv://media/', 'cv://thumb/') : null;
    thImg.onload = () => th.classList.add('has');
    thImg.onerror = () => th.classList.remove('has');
    el.addEventListener('mousemove', e => {
      const f = at(e.clientX), t = f * D();
      tip.textContent = fmtTime(t); tip.style.left = f * 100 + '%';
      const ch = chapterAt(t);
      thName.textContent = ch?.title && !/^chapter\s*\d+$/i.test(ch.title) ? ch.title : '';
      if (!thumbBase || !info?.video) { th.hidden = !thName.textContent; th.style.left = f * 100 + '%'; return; }
      th.hidden = false; th.style.left = f * 100 + '%';
      const step = D() > 1800 ? 10 : 5, b = Math.round(t / step) * step;
      if (b !== thT) { thT = b; clearTimeout(thTimer); thTimer = setTimeout(() => { thImg.src = `${thumbBase}?t=${b}`; }, 60); }
    });
    el.addEventListener('mouseleave', () => { th.hidden = true; });
    el.addEventListener('pointerdown', e => {
      el.setPointerCapture(e.pointerId); el.classList.add('drag');
      // Converted files restart the converter on seek, so only jump when the drag ends
      const move = ev => { const t = at(ev.clientX) * D(); if (txs) { seekPending = t; tick(); } else { v.currentTime = t; tick(); } };
      move(e);
      el.onpointermove = move;
      el.onpointerup = () => { el.onpointermove = null; el.classList.remove('drag'); if (seekPending != null) { const t = seekPending; seekPending = null; seekTo(t); } };
    });
  }
  function keys(e) {
    if (!isOpen() || e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
    const compact = document.body.classList.contains('compact');
    if (L.classList.contains('mini') && !compact) return; // browsing: the app gets the keys
    if (compact && e.key === 'Escape') { e.preventDefault(); api.setCompact(false); return; }
    const k = e.key.toLowerCase();
    const map = {
      ' ': toggle, k: toggle, enter: () => api.toggleFullscreen(),
      arrowleft: () => skip(e.shiftKey ? -60 : e.ctrlKey ? -30 : -10), arrowright: () => skip(e.shiftKey ? 60 : e.ctrlKey ? 30 : 10),
      arrowup: () => { setVol(volX + 0.05); osd(`Volume ${Math.round(volX * 100)}%${volX > 1 ? ' (boosted)' : ''}`); },
      arrowdown: () => { setVol(volX - 0.05); osd(`Volume ${Math.round(volX * 100)}%`); },
      m: () => { v.muted = !v.muted; osd(v.muted ? 'Muted' : 'Sound on'); },
      f: () => api.toggleFullscreen(),
      p: () => setMini(true),
      o: () => api.setCompact(true),
      a: cycleAudio, '<': () => shiftAudio(-0.05), '>': () => shiftAudio(0.05),
      s: () => { const n = curSub + 1 >= subs.length ? -1 : curSub + 1; selectSub(n); osd(n < 0 ? 'Subtitles off' : subs[n].label); },
      ',': () => shiftSubs(-0.1), '.': () => shiftSubs(0.1),
      pageup: () => jumpChapter(-1), pagedown: () => jumpChapter(1),
      '[': () => { v.playbackRate = Math.max(0.25, +(v.playbackRate - 0.1).toFixed(2)); osd(`Speed ${v.playbackRate}×`); },
      ']': () => { v.playbackRate = Math.min(3, +(v.playbackRate + 0.1).toFixed(2)); osd(`Speed ${v.playbackRate}×`); },
      backspace: () => { v.playbackRate = 1; osd('Speed normal'); },
      '=': () => sizeSubs(2), '-': () => sizeSubs(-2),
      n: () => data.next && playNext(),
      i: doSkip,
      escape: () => { if (menu) return closeMenu(); if (document.body.classList.contains('fullscreen')) api.setFullscreen(false); else close(); }
    };
    if (map[k]) { e.preventDefault(); e.stopPropagation(); map[k](); wake(); }
  }

  /* ---------- Problems & hand-off ---------- */
  function checkAudio() {
    clearTimeout(audioCheckT);
    if (txs) return;
    // AC3 / DTS audio in MKV: picture plays, sound doesn't
    audioCheckT = setTimeout(() => {
      if (!v || v.paused || v.muted) return;
      const hasTracks = v.audioTracks ? v.audioTracks.length > 0 : true;
      if (hasTracks && v.webkitAudioDecodedByteCount === 0 && v.currentTime > 2) {
        if (!txs && info?.canConvert && info.audio?.length) { osd('Fixing the sound…', 2500); startTx('audio'); return; }
        card(`<b>No sound?</b><p>This file's audio format (often AC3 or DTS) isn't supported by the built-in player. KMPlayer or VLC will play it with sound.</p>
          <div class="row-btns"><button class="btn primary sm" data-h="1">${icon('external')}Continue in another player</button><button class="btn quiet sm" data-x>Keep watching</button></div>`);
      }
    }, 3500);
  }
  async function unsupported(what) {
    if ($('.pl-error')) return;
    if (!info) info = await api.probe(data.file).catch(() => null);
    if (info?.canConvert && (!txs || txs.mode !== 'full')) { osd('Converting this video so it plays here…', 3000); startTx('full'); return; }
    spin(false);
    const box = html(`<div class="pl-error"><div>
      <h2>This file needs a different player</h2>
      <p>The built-in player can't decode this ${what === 'video' ? 'video format (often HEVC/x265)' : 'file'}. It will play in KMPlayer or VLC, and your subtitles go with it.</p>
      <div class="row-btns" id="plAlt"></div></div></div>`);
    L.append(box);
    const players = (window.__players || []).filter(p => p.id !== 'builtin');
    $('#plAlt').innerHTML = players.map((p, i) => `<button class="btn ${i === 0 ? 'primary' : 'ghost'}" data-pl="${p.id}">${icon('external')}Open in ${esc(p.name)}</button>`).join('') + `<button class="btn quiet" data-close>Go back</button>`;
    box.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.close !== undefined) return close();
      launchExternal(b.dataset.pl);
    };
  }
  function handOff() {
    const players = (window.__players || []).filter(p => p.id !== 'builtin');
    card(`<b>Continue in…</b><p>Picks up at ${fmtTime(v.currentTime)}.</p><div class="row-btns">${players.map((p, i) => `<button class="btn ${i === 0 ? 'primary' : 'ghost'} sm" data-pl="${p.id}">${esc(p.name)}</button>`).join('')}</div>`);
  }
  async function launchExternal(pl) {
    save();
    try {
      await api.play({ id: ctx.id, season: ctx.season, episode: ctx.episode, playerId: pl, skipSubs: true });
      close();
    } catch (e) { toast(String(e.message || e).replace(/^.*?Error: /, '')); }
  }
  function card(inner) {
    $('.pl-card')?.remove();
    const c = html(`<div class="pl-card">${inner}</div>`);
    c.onclick = e => {
      e.stopPropagation();
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.x !== undefined) c.remove();
      if (b.dataset.h) { c.remove(); handOff(); }
      if (b.dataset.pl) launchExternal(b.dataset.pl);
      if (b.dataset.next !== undefined) playNext();
    };
    L.append(c);
    return c;
  }

  /* ---------- Next episode ---------- */
  function upNext(auto) {
    const n = data.next; if (!n) return;
    const m = ctx.item.meta?.seasons?.[n.season]?.episodes?.[n.episode];
    card(`<b>Up next · S${n.season} E${n.episode}</b>${m?.title ? `<p>${esc(m.title)}</p>` : ''}
      <div class="row-btns"><button class="btn primary sm ${auto && S.settings?.autoNext !== false ? 'count' : ''}" data-next>${icon('play')}Play next episode</button><button class="btn quiet sm" data-x>Not now</button></div>`);
    if (auto && S.settings?.autoNext !== false) { clearTimeout(nextT); nextT = setTimeout(playNext, 8000); }
  }
  function ended() {
    save();
    if (data.next) upNext(true);
    else { osd('The end', 2500); setTimeout(close, 2500); }
  }
  async function playNext() {
    clearTimeout(nextT);
    const n = data.next; save();
    try {
      const r = await api.play({ id: ctx.id, season: n.season, episode: n.episode, playerId: 'builtin' });
      teardown(false);
      open(r, { ...ctx, season: n.season, episode: n.episode });
    } catch (e) { toast(String(e.message || e)); }
  }

  /* ---------- Mini player: keep watching in the corner while you browse ---------- */
  function setMini(on) {
    if (!L) return;
    L.classList.toggle('mini', on);
    closeMenu();
    if (on) { api.setFullscreen(false); document.body.style.overflow = $('#detailLayer').hidden ? '' : 'hidden'; }
    else document.body.style.overflow = 'hidden';
    const syncIcon = () => { const b = $('#plMiniPlay use'); if (b) b.setAttribute('href', v.paused ? '#i-play' : '#i-pause'); };
    syncIcon(); v.onplay = v.onpause = syncIcon;
  }
  function bindMini() {
    $('#plMini').onclick = () => setMini(true);
    $('#plPop').onclick = () => api.setCompact(true);
    PopCtl.bind($('.pl-pop-top'), { onBack: () => api.setCompact(false), onClose: () => close() });
    $('#plMiniBig').onclick = e => { e.stopPropagation(); if (document.body.classList.contains('compact')) api.setCompact(false); else setMini(false); };
    $('#plMiniX').onclick = e => { e.stopPropagation(); close(); };
    $('#plMiniB10').onclick = e => { e.stopPropagation(); skip(-10); };
    $('#plMiniF10').onclick = e => { e.stopPropagation(); skip(10); };
    v.addEventListener('timeupdate', () => { const p = $('.pl-mini-prog i'); if (p && D()) p.style.transform = `scaleX(${T() / D()})`; });
    $('#plMiniPlay').onclick = e => { e.stopPropagation(); v.paused ? v.play() : v.pause(); };
    v.addEventListener('dblclick', () => { if (L.classList.contains('mini')) setMini(false); });
    v.addEventListener('click', e => {
      if (!L.classList.contains('mini')) return;
      e.stopImmediatePropagation();
      if (document.body.classList.contains('compact')) toggle(); // floating window: click = play/pause
      else setMini(false);
    }, true);
  }

  /* ---------- Close ---------- */
  function teardown(hide = true) {
    save();
    api.stopConvert?.(); txs = null; window.SoundFX?.detach();
    clearTimeout(hideT); clearTimeout(nextT); clearTimeout(audioCheckT); clearTimeout(saveT); saveT = 0;
    removeEventListener('keydown', keys, true);
    aiOff?.(); aiOff = null;
    if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
    closeMenu();
    if (hide) { L.hidden = true; L.innerHTML = ''; L.classList.remove('mini'); document.body.style.overflow = $('#detailLayer').hidden ? '' : 'hidden'; }
  }
  function close() {
    if (document.body.classList.contains('compact')) api.setCompact(false);
    teardown(true);
    api.setFullscreen(false);
    window.dispatchEvent(new Event('cv-player-closed'));
  }

  const isMini = () => isOpen() && L.classList.contains('mini');
  // Pop-out window on/off (from the button, the O key, or minimising while playing)
  api.onCompact(m => {
    if (m.kind === 'audio') return; // the music / audiobook pop-out handles itself
    const on = m.on;
    PopCtl.set(on ? m : null); if (!on) PopCtl.reset();
    document.body.classList.toggle('compact', on);
    if (!isOpen()) { if (on) api.setCompact(false); return; }
    if (on) setMini(true); else setMini(false);
  });
  // For the phone remote
  function state() {
    if (!isOpen() || !v) return null;
    const it = ctx?.item, m = it?.meta || {};
    return { kind: 'video', title: data.title, pos: T(), dur: D(), paused: v.paused, volume: v.volume, muted: v.muted,
      art: m.backdrop || m.poster || null, logo: m.logo || null, hasNext: !!data.next, subs: subs.map(s => s.label), sub: curSub, id: ctx?.id, audio: (info?.audio?.length || 0) + extAudio.length, audioLabel: audLabel() };
  }
  function remote(c) {
    if (!isOpen()) return;
    if (c.cmd === 'toggle') toggle();
    else if (c.cmd === 'play') { if (v.paused) v.play().catch(() => {}); }
    else if (c.cmd === 'pause') { if (!v.paused) v.pause(); }
    else if (c.cmd === 'rate') { v.playbackRate = Math.max(0.5, Math.min(2, +c.v || 1)); }
    else if (c.cmd === 'skip') skip(+c.by || 10);
    else if (c.cmd === 'seek') seekTo(+c.to || 0);
    else if (c.cmd === 'vol') { setVol(+c.v); osd(`Volume ${Math.round(volX * 100)}%`); }
    else if (c.cmd === 'mute') { v.muted = !v.muted; osd(v.muted ? 'Muted' : 'Sound on'); }
    else if (c.cmd === 'next' && data.next) playNext();
    else if (c.cmd === 'stop') close();
    else if (c.cmd === 'full') { if (isMini()) setMini(false); api.toggleFullscreen(); }
    else if (c.cmd === 'audio') cycleAudio();
    else if (c.cmd === 'sub') { selectSub(+c.i); osd(+c.i < 0 ? 'Subtitles off' : subs[+c.i]?.label || ''); }
  }
  return { open, close, isOpen, isMini, setMini, state, remote, context: () => ({ season: ctx?.season ?? null, episode: ctx?.episode ?? null }) };
})();

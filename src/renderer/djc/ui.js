/* Showtrove DJ console: CDJ-style decks, a DJM-style mixer, scrolling colour waveforms with beat grids, a library browser.
   Built for mouse and keyboard first (press ? for keys). */
/* global DJE, A, esc, icon, img, toast, api */
const DJC = (() => {
  let fxPaint = () => {}, L = null, raf = 0, off = null, list = [], sortK = 'title', sortDir = 1, filt = 'all', q = '';
  const E = DJE, D = E.decks, S = E.set;
  const $ = (s, r = L) => r.querySelector(s), $$ = (s, r = L) => [...r.querySelectorAll(s)];
  const fmt = (t, tenths) => { t = Math.max(0, t || 0); const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${(tenths ? s.toFixed(1) : Math.floor(s).toString()).padStart(tenths ? 4 : 2, '0')}`; };
  const COL = ['#ff3b5c', '#ff9f1c', '#ffe14d', '#6bff6b', '#3ec7ff', '#4d6bff', '#b84dff', '#ff4dd2'];
  const camelot = k => { const m = String(k || '').match(/^(\d{1,2})([AB])$/); return m ? { n: +m[1], l: m[2] } : null; };
  const keyOk = (a, b) => { const x = camelot(a), y = camelot(b); if (!x || !y) return null; if (x.n === y.n) return true; const d = Math.min((x.n - y.n + 12) % 12, (y.n - x.n + 12) % 12); return x.l === y.l && d === 1; };
  const shiftCamelot = (k, s) => { const c = camelot(k); if (!c || !s) return k; return `${((c.n - 1 + s * 7) % 12 + 12) % 12 + 1}${c.l}`; };

  /* ---------- markup ---------- */
  const knob = (k, label, min = -1, max = 1, def = 0, cls = '') => `<div class="dj-knob ${cls}" data-k="${k}" data-min="${min}" data-max="${max}" data-def="${def}" tabindex="0" role="slider" aria-label="${label}"><div class="dj-kn"><i></i></div><span>${label}</span></div>`;
  function deckHtml(i) {
    const d = 'AB'[i];
    return `<div class="dj-deck d${i}" data-d="${i}">
      <div class="dj-info" data-drop="${i}">
        <span class="dj-letter">${d}</span><div class="dj-art"></div>
        <div class="dj-title"><b>Empty deck</b><small>Drag a song here, or press ${d} in the list below</small></div>
        <div class="dj-readout"><div class="dj-bpm"><b class="num">--.--</b><small>BPM</small></div><div class="dj-key"><b>--</b><small>KEY</small></div></div>
      </div>
      <div class="dj-stats">
        <button class="dj-time num" data-a="time" title="Click: elapsed / remaining">-0:00.0</button>
        <span class="dj-beat num" title="Bar and beat, and how far through the 16-bar phrase">-.-</span>
        <span class="dj-phrase" title="16-bar phrase"><i></i></span>
        <span class="dj-phase" title="Beat phase against the master deck"><i></i></span>
        <span class="dj-pitchro num">0.00%</span>
        <button class="dj-gridbtn" data-a="grid" title="Fix the beat grid">GRID</button>
      </div>
      <div class="dj-overwrap"><canvas class="dj-over" title="Click to jump (needle search)"></canvas>
        <div class="dj-gridbar" hidden><span>Beat grid</span><button data-g="-10" title="Grid earlier">◀ 10 ms</button><button data-g="10" title="Grid later">10 ms ▶</button><button data-g="here" title="Beat 1 is where the track is now">1 here</button><button data-g="half" title="Half the BPM">BPM ½×</button><button data-g="double" title="Double the BPM">BPM 2×</button><button data-g="tap" title="Tap 4+ times on the beat">TAP</button><button data-a="grid" aria-label="Close grid">✕</button></div></div>
      <div class="dj-body">
        <div class="dj-jogcol">
          <div class="dj-jog" title="Centre: scratch (vinyl mode). Outer ring: nudge the tempo"><div class="dj-platter"><i class="dj-mark"></i></div><div class="dj-jogc"><b class="num dj-jt">0:00</b><small class="dj-jmode"></small></div></div>
        </div>
        <div class="dj-pads">
          <div class="dj-hot">${Array.from({ length: 8 }, (_, n) => `<button data-hot="${n}" style="--c:${COL[n]}" title="Hot cue ${n + 1} (right-click to delete)">${n + 1}</button>`).join('')}</div>
          <div class="dj-autoloop">${[0.25, 0.5, 1, 2, 4, 8, 16, 32].map(b => `<button data-loop="${b}" title="${b < 1 ? '1/' + 1 / b : b}-beat loop">${b < 1 ? '1/' + 1 / b : b}</button>`).join('')}</div>
          <div class="dj-looprow"><button data-a="lin">IN</button><button data-a="lout">OUT</button><button data-a="reloop">LOOP</button><button data-a="lhalf" title="Halve loop">½×</button><button data-a="ldouble" title="Double loop">2×</button><button data-a="jback" title="Beat jump back">◀<span data-jump>4</span></button><button data-a="jfwd" title="Beat jump forward"><span data-jump>4</span>▶</button></div>
        </div>
        <div class="dj-tempo">
          <div class="dj-tfader"><input type="range" class="dj-pitch" min="-100" max="100" step="0.5" value="0" aria-label="Tempo"></div>
          <button class="dj-range num" data-a="range" title="Tempo range (click to change)">±10%</button>
        </div>
      </div>
      <div class="dj-trans">
        <button class="dj-cue" data-hold="cue">CUE</button><button class="dj-play" data-a="play" aria-label="Play or pause"><span>▶</span><span>❚❚</span></button>
        <button data-a="sync" class="dj-sync">SYNC</button><button data-a="master" class="dj-mst">MASTER</button>
        <span class="dj-sp"></span>
        <button data-a="mt" title="Master Tempo: keep the key when the tempo changes">MT</button><button data-a="q" title="Quantize">Q</button><button data-a="slip">SLIP</button><button data-a="rev">REV</button>
        <span class="dj-keysh"><button data-a="kdown" title="Key down">♭</button><span class="num" data-keysh>0</span><button data-a="kup" title="Key up">♯</button></span>
      </div>
    </div>`;
  }
  const chHtml = i => `<div class="dj-ch c${i}" data-d="${i}">
      <div class="dj-knobs">${knob(`d${i}.trim`, 'TRIM')}${knob(`d${i}.hi`, 'HI')}${knob(`d${i}.mid`, 'MID')}${knob(`d${i}.low`, 'LOW')}${knob(`d${i}.filter`, 'COLOR', -1, 1, 0, 'filter')}</div>
      <div class="dj-strip"><div class="dj-chf"><div class="dj-vu"><i></i></div><input type="range" class="dj-fader" min="0" max="1" step="0.005" value="0.8" data-d="${i}" aria-label="Channel ${'AB'[i]} fader"></div>
        <button class="dj-chcue" data-a="chcue" data-d="${i}" title="Send to headphones">CUE</button></div>
    </div>`;
  const mixerHtml = () => `<div class="dj-mixer">
      ${chHtml(0)}
      <div class="dj-mc">
        ${knob('m.master', 'MASTER', -24, 6, -3)}
        <div class="dj-mvu"><div class="dj-vu"><i></i></div><div class="dj-vu"><i></i></div></div>
        <div class="dj-phl">HEADPHONES</div>
        ${knob('m.phonesMix', 'CUE ↔ MIX', 0, 1, 0.25)}${knob('m.phonesLevel', 'LEVEL', 0, 1, 0.8)}
      </div>
      ${chHtml(1)}
      <div class="dj-xf"><span>A</span><input type="range" id="djXf" min="0" max="1" step="0.002" value="0.5" aria-label="Crossfader"><span>B</span></div>
      <div class="dj-fx">
        <select data-fx="type" aria-label="Beat FX">${Object.entries(E.FXTYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
        <div class="dj-fxb"><button data-fxb="-1" aria-label="Shorter">◀</button><b class="num" data-fxbeats>1</b><button data-fxb="1" aria-label="Longer">▶</button></div>
        <div class="dj-fxt"><button data-fxt="0">A</button><button data-fxt="2">M</button><button data-fxt="1">B</button></div>
        ${knob('fx.level', 'LEVEL', 0, 1, 0.5)}
        <button class="dj-fxon" data-fxon title="Beat FX on/off (F)">FX</button>
      </div>
    </div>`;
  function layout() {
    return `<div class="dj" id="djLayer" tabindex="-1">
      <header class="dj-top">
        <button class="dj-tb dj-home" data-a="home" title="Leave DJ and go to the Home screen">← Home</button>
        <b class="dj-brand">showtrove <em>DJ</em></b>
        <label class="dj-out">${icon('vol')}<select data-out="masterOut" aria-label="Speakers output"></select></label>
        <label class="dj-out">${icon('headphones')}<select data-out="phonesOut" aria-label="Headphones output"></select></label>
        <span class="dj-phst"></span>
        <span style="flex:1"></span>
        <button class="dj-rec" data-a="rec" title="Record your set (WAV + MP3 + tracklist)"><i></i><span>REC</span><b class="num"></b></button>
        <span class="dj-clock num"></span>
        <button class="dj-tb dj-acad" data-a="academy">Academy</button><button class="dj-tb" data-a="keys">Keys</button><button class="dj-tb" data-a="settings">Settings</button><button class="dj-tb dj-x" data-a="close" aria-label="Close DJ">${icon('x')}</button>
      </header>
      <section class="dj-waves"><canvas class="w0"></canvas><canvas class="w1"></canvas><i class="dj-ph"></i></section>
      <section class="dj-main">${deckHtml(0)}${mixerHtml()}${deckHtml(1)}</section>
      <section class="dj-browser">
        <nav class="dj-tree" aria-label="Music library"></nav>
        <div class="dj-lib">
          <div class="dj-btools"><input class="dj-search" placeholder="Search this list…" aria-label="Search">
            <span class="dj-count"></span>
            <button class="dj-tb" data-a="opensongs">Open songs</button><button class="dj-tb" data-a="addfolder">${icon('folder')}Add music folder</button>
            <button class="dj-tb" data-a="refresh" title="Read the music folders again">Refresh</button><button class="dj-tb" data-a="biglib" title="Give the song list more room">Big list</button></div>
          <div class="dj-head"><span></span><button data-s="title">Title</button><button data-s="artist">Artist</button><button data-s="bpm">BPM</button><button data-s="key">Key</button><button data-s="energy">Energy</button><button data-s="dur">Time</button><span>Load</span></div>
          <div class="dj-list" role="listbox" aria-label="Songs"></div>
        </div>
      </section>
    </div>`;
  }

  /* ---------- open / close ---------- */
  async function open() {
    if (L) return;
    document.body.insertAdjacentHTML('beforeend', layout());
    L = $('#djLayer', document); document.body.classList.add('dj-open');
    try { await E.init(); } catch (e) { toast('The DJ engine couldn\'t start: ' + e.message); }
    E.start();
    off = E.on(onEvent);
    bind(); fillOutputs(); buildList(); paintAll(); window.DJA?.attach(L);
    buildTree();
    if (!places) api.djPlaces().then(p => { places = p; if (L) buildTree(); });
    if (filt.startsWith('disk:')) readDisk(filt.slice(5));
    if (!A.loaded) loadAudio();   // the library is otherwise only read when the Music tab is opened
    E.setXf(E.xf); ['master', 'phonesMix', 'phonesLevel'].forEach(k => E.setMixer(k, E.mixer[k]));
    raf = requestAnimationFrame(frame);
    L.focus();
    if (!localStorage.getItem('st-djc-seen')) { localStorage.setItem('st-djc-seen', '1'); setTimeout(keysHelp, 400); }
  }
  function close() {
    if (!L) return;
    if (D.some(d => d.playing) && !confirm('Music is still playing on the decks. Stop it and leave DJ?')) return false;
    E.stop(); off?.(); window.DJA?.detach(); document.querySelector('.dja')?.remove(); cancelAnimationFrame(raf); L.remove(); L = null; document.body.classList.remove('dj-open');
    removeEventListener('keydown', keys, true); removeEventListener('keyup', keysUp, true);
    return true;
  }
  function onEvent(ev, d) {
    if (!L) return;
    if (ev === 'error') toast(d);
    else if (ev === 'loaded' || ev === 'loading') paintDeck(d);
    else if (['state', 'tempo', 'cue', 'loop', 'mix', 'seek'].includes(ev)) D.forEach(paintDeck);
    else if (ev === 'route') paintPhones();
    else if (ev === 'history' && filt === 'hist') buildList();
    if (ev === 'loaded') buildList();
    else if (ev === 'end' && S.playMode === 'continue') { /* next track on the same deck */ const i = list.findIndex(t => t.path === d.track?.path); if (i >= 0 && list[i + 1]) d.load(list[i + 1]).then(ok => ok && d.play()); }
  }

  /* ---------- painting ---------- */
  function paintAll() { D.forEach(paintDeck); paintPhones(); }
  function libraryChanged() { if (L) { buildTree(); buildList(); } }
  function paintDeck(d) {
    const el = $(`.dj-deck[data-d="${d.i}"]`); if (!el) return;
    const t = d.track;
    $('.dj-title', el).innerHTML = d.loading ? '<b>Loading…</b><small>Reading the whole track into memory</small>' : t ? `<b>${esc(t.title || 'Untitled')}</b><small>${esc([t.artist, t.album].filter(Boolean).join(' · '))}</small>` : `<b>Empty deck</b><small>Drag a song here, or press ${d.id} in the list below</small>`;
    $('.dj-art', el).innerHTML = t?.cover ? `<img src="${img(t.cover)}" alt="">` : '';
    $('.dj-key b', el).textContent = t ? (S.keyNotation === 'musical' ? (d.keyShift ? `${t.keyName}${d.keyShift > 0 ? '+' : ''}${d.keyShift}` : t.keyName) : shiftCamelot(t.key, d.keyShift)) || '--' : '--';
    const other = D[1 - d.i].track;
    $('.dj-key', el).dataset.ok = t && other ? String(keyOk(shiftCamelot(t.key, d.keyShift), shiftCamelot(other.key, D[1 - d.i].keyShift))) : '';
    const tog = (a, on) => $(`[data-a="${a}"]`, el).classList.toggle('on', !!on);
    tog('play', d.playing); tog('sync', d.synced); tog('master', d.isMaster); tog('mt', d.keylock); tog('q', S.quantize); tog('slip', d.slip); tog('rev', d.rev); tog('reloop', d.loop?.on); tog('lin', d.loopA != null);
    $$('[data-loop]', el).forEach(b => b.classList.toggle('on', !!(d.loop?.on && t && Math.abs((d.loop.b - d.loop.a) - (+b.dataset.loop) * 60 / t.bpm) < 0.002)));
    $$('[data-hot]', el).forEach(b => b.classList.toggle('set', d.hot[+b.dataset.hot] != null));
    $('.dj-pitch', el).value = -d.pitch / (S.range === 100 ? 100 : S.range) * 100;
    $('.dj-range', el).textContent = S.range === 100 ? 'WIDE' : `±${S.range}%`;
    $('[data-keysh]', el).textContent = (d.keyShift > 0 ? '+' : '') + d.keyShift;
    $('.dj-jmode', el).textContent = S.jogMode === 'vinyl' ? 'VINYL' : 'CDJ';
    const ch = $(`.dj-ch[data-d="${d.i}"]`);
    if (ch) { $('.dj-chcue', ch).classList.toggle('on', d.cueOn); $('.dj-fader', ch).value = d.mix.fader; ['trim', 'hi', 'mid', 'low', 'filter'].forEach(k => setKnob($(`[data-k="d${d.i}.${k}"]`), d.mix[k])); }
    if (t && (!d._ov || d._ov.path !== t.path)) d._ov = overview(d);
  }
  function paintPhones() {
    const s = E.phonesState(), el = $('.dj-phst');
    if (el) { el.textContent = s === 'device' ? 'Headphones on their own output' : s === 'split' ? 'Split: left ear mix, right ear cue' : 'Pick a headphone output to pre-listen'; el.dataset.s = s; }
  }
  async function fillOutputs() {
    const outs = await E.outputs();
    $$('[data-out]').forEach(sel => {
      const k = sel.dataset.out, cur = S[k];
      sel.innerHTML = (k === 'phonesOut' ? '<option value="">Headphones: none</option>' : outs.some(o => o.id === '') ? '' : '<option value="">Speakers: system default</option>') + outs.map(o => `<option value="${esc(o.id)}" ${o.id === cur ? 'selected' : ''}>${esc(o.label.replace(/^Default - /, ''))}</option>`).join('');
    });
  }
  function overview(d) {
    const t = d.track, wf = t.wf, c = document.createElement('canvas'), W = 1200, H = 60; c.width = W; c.height = H;
    const g = c.getContext('2d'), per = wf.cols / W;
    for (let x = 0; x < W; x++) {
      let lo = 0, mi = 0, hi = 0; const a = Math.floor(x * per), b = Math.floor((x + 1) * per);
      for (let k = a; k < b; k++) { lo = Math.max(lo, wf.low[k]); mi = Math.max(mi, wf.mid[k]); hi = Math.max(hi, wf.high[k]); }
      const h = Math.max(lo, mi, hi) / 255 * H * 0.48;
      g.fillStyle = color(lo, mi, hi); g.fillRect(x, H / 2 - h, 1, h * 2);
    }
    return { path: t.path, c };
  }
  const color = (lo, mi, hi) => {
    if (S.waveStyle === 'blue') return `rgb(${40 + hi * 0.5},${110 + mi * 0.4},255)`;
    const m = Math.max(lo, mi, hi, 1);
    return `rgb(${Math.round(lo / m * 255)},${Math.round(mi / m * 200 + 40)},${Math.round(hi / m * 255)})`;
  };
  function frame() {
    if (!L) return;
    raf = requestAnimationFrame(frame);
    const now = new Date(); const ck = $('.dj-clock'); if (ck) ck.textContent = now.toTimeString().slice(0, 5);
    if (E.recording) { const rb = $('.dj-rec b'); if (rb) rb.textContent = fmt(E.recElapsed()); }
    D.forEach((d, i) => { drawZoom(d, $(`.dj-waves .w${i}`)); drawDeckLive(d); });
    const ml = E.masterLevel(); $$('.dj-mvu .dj-vu i').forEach((el, i) => el.style.setProperty('--v', Math.min(1, ml[i] || 0)));
    D.forEach(d => { const v = $(`.dj-ch[data-d="${d.i}"] .dj-vu i`); if (v) v.style.setProperty('--v', Math.min(1, d.level())); });
  }
  function sizeCanvas(c) { const r = c.getBoundingClientRect(), dpr = devicePixelRatio || 1; const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } return [w, h, dpr]; }
  function drawZoom(d, c) {
    if (!c) return;
    const [W, H] = sizeCanvas(c), g = c.getContext('2d');
    g.fillStyle = d.i ? '#130f0b' : '#0b1015'; g.fillRect(0, 0, W, H);
    const t = d.track; if (!t) return;
    const wf = t.wf, per = 60 / t.bpm, win = (S.zoom || 8) * per, pos = d.now(), t0 = pos - win / 2, spp = win / W;
    // loop region
    if (d.loop?.on) { g.fillStyle = 'rgba(166,255,0,.12)'; const x1 = (d.loop.a - t0) / spp, x2 = (d.loop.b - t0) / spp; g.fillRect(x1, 0, x2 - x1, H); }
    const mid = H / 2;
    for (let x = 0; x < W; x++) {
      const ta = t0 + x * spp; if (ta < 0 || ta > t.dur) continue;
      const a = Math.floor(ta * wf.fps), b = Math.max(a + 1, Math.floor((ta + spp) * wf.fps));
      let lo = 0, mi = 0, hi = 0;
      for (let k = a; k < b && k < wf.cols; k++) { if (wf.low[k] > lo) lo = wf.low[k]; if (wf.mid[k] > mi) mi = wf.mid[k]; if (wf.high[k] > hi) hi = wf.high[k]; }
      if (S.waveStyle === '3band') {
        g.fillStyle = '#1f6fff'; let h = lo / 255 * mid * 0.95; g.fillRect(x, mid - h, 1, h * 2);
        g.fillStyle = '#ff9a3c'; h = mi / 255 * mid * 0.75; g.fillRect(x, mid - h, 1, h * 2);
        g.fillStyle = '#ffffff'; h = hi / 255 * mid * 0.5; g.fillRect(x, mid - h, 1, h * 2);
      } else { const h = Math.max(lo, mi, hi) / 255 * mid * 0.95; g.fillStyle = color(lo, mi, hi); g.fillRect(x, mid - h, 1, h * 2); }
    }
    // beat grid: beats, bars, 16-bar phrases
    const first = Math.ceil((t0 - t.beat0) / per), last = Math.floor((t0 + win - t.beat0) / per);
    for (let k = first; k <= last; k++) {
      const x = Math.round((t.beat0 + k * per - t0) / spp);
      const phrase = k % 64 === 0, bar = k % 4 === 0;
      g.fillStyle = phrase ? 'rgba(166,255,0,.95)' : bar ? 'rgba(255,255,255,.55)' : 'rgba(255,255,255,.16)';
      g.fillRect(x, phrase ? 0 : bar ? 0 : H - 10, phrase ? 2 : 1, phrase || bar ? H : 10);
      if (bar) { g.fillStyle = 'rgba(255,255,255,.45)'; g.font = `${10 * (devicePixelRatio || 1)}px Inter, sans-serif`; g.fillText(String(Math.floor(k / 4) % 16 + 1), x + 3, 11 * (devicePixelRatio || 1)); }
    }
    const mark = (tt, col, tri) => { const x = (tt - t0) / spp; if (x < -10 || x > W + 10) return; g.fillStyle = col; g.fillRect(x, 0, 2, H); if (tri) { g.beginPath(); g.moveTo(x - 6, 0); g.lineTo(x + 8, 0); g.lineTo(x + 1, 9); g.fill(); } };
    mark(d.cue, '#ff8c1a', true);
    d.hot.forEach((h, n) => h != null && mark(h, COL[n], true));
  }
  function drawDeckLive(d) {
    const el = $(`.dj-deck[data-d="${d.i}"]`); if (!el) return;
    const t = d.track, pos = d.now();
    const oc = $('.dj-over', el), [W, H] = sizeCanvas(oc), g = oc.getContext('2d');
    g.clearRect(0, 0, W, H);
    if (t && d._ov) {
      g.drawImage(d._ov.c, 0, 0, W, H);
      const px = pos / t.dur * W;
      g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(0, 0, px, H);
      if (t.introEnd) { g.fillStyle = 'rgba(62,199,255,.18)'; g.fillRect(0, H - 4, t.introEnd / t.dur * W, 4); }
      if (t.outroStart < t.dur) { g.fillStyle = 'rgba(255,140,26,.25)'; g.fillRect(t.outroStart / t.dur * W, H - 4, W, 4); }
      const m = (tt, col) => { g.fillStyle = col; g.fillRect(tt / t.dur * W, 0, 2, H); };
      m(d.cue, '#ff8c1a'); d.hot.forEach((h, n) => h != null && m(h, COL[n]));
      if (d.loop?.on) { g.fillStyle = 'rgba(166,255,0,.3)'; g.fillRect(d.loop.a / t.dur * W, 0, Math.max(2, (d.loop.b - d.loop.a) / t.dur * W), H); }
      g.fillStyle = '#fff'; g.fillRect(px - 1, 0, 2, H);
    }
    if (!t) return;
    const remain = S.timeMode === 'remain';
    $('.dj-time', el).textContent = remain ? '-' + fmt(t.dur - pos, true) : fmt(pos, true);
    $('.dj-jt', el).textContent = fmt(pos);
    $('.dj-bpm b', el).textContent = d.bpm.toFixed(2);
    $('.dj-pitchro', el).textContent = `${d.pitch >= 0 ? '+' : ''}${d.pitch.toFixed(2)}%`;
    const per = 60 / t.bpm, bi = Math.floor((pos - t.beat0) / per + 0.001);
    if (bi >= 0) { $('.dj-beat', el).textContent = `${Math.floor(bi / 4) % 16 + 1}.${bi % 4 + 1}`; $('.dj-phrase i', el).style.width = ((bi % 64) + 1) / 64 * 100 + '%'; }
    const e = d.phaseErr(); $('.dj-phase i', el).style.transform = `translateX(${Math.max(-50, Math.min(50, e * 100))}%)`; $('.dj-phase', el).classList.toggle('ok', Math.abs(e) < 0.03);
    $('.dj-platter', el).style.transform = `rotate(${(pos / 1.8 * 360) % 360}deg)`;
    const warn = t.dur - pos < 30 && d.playing; el.classList.toggle('ending', warn);
  }

  /* ---------- browser ---------- */
  /* view: 'all' | 'm0' | 'm1' | 'recent' | 'hist' | 'opened' | 'lib:<folder>' (added to the library) | 'disk:<folder>' (anywhere on the computer) */
  let sel = 0, places = null, opened = [], disk = {}, openNodes = new Set(['mine', 'pc']);
  function trackOf(t) {
    const an = A.analysis || {}, gr = E.grids(), a = an[t.path] || {};
    const f = typeof window.DJ?.facts === 'function' ? window.DJ.facts()?.get?.(t.path) : null;
    return { path: t.path, title: t.title || t.path.split(/[\\/]/).pop(), artist: t.artist || '', album: t.album || '', dur: t.duration || a.dur || 0, bpm: gr[t.path]?.bpm || a.bpm || 0, key: a.camelot || '', keyName: a.key || '', energy: f?.energy || null, cover: t.cover || null, added: t.addedAt || 0 };
  }
  const tracks = () => (A.tracks || []).filter(t => t.kind !== 'books').map(trackOf);
  const inside = (p, dir) => p.startsWith(dir.replace(/[\\/]$/, '') + (dir.includes('\\') ? '\\' : '/'));
  const leaf = p => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
  // songs from anywhere on the computer borrow the library's details when the library knows them
  function fromDisk(files) { const known = new Map((A.tracks || []).map(t => [t.path, t])); return files.map(f => trackOf(known.get(f.path) || f)); }
  async function readDisk(dir) {
    if (disk[dir]) return;
    disk[dir] = { loading: true, dirs: [], files: [] };
    disk[dir] = await api.djBrowse(dir);
    if (L) { buildTree(); buildList(); }
  }
  function buildTree() {
    const row = (view, label, depth, node, n) => `<div class="dj-node${view === filt ? ' on' : ''}" style="--d:${depth}">
        ${node ? `<button class="dj-tw" data-tw="${esc(node)}" aria-label="${openNodes.has(node) ? 'Close' : 'Open'} ${esc(label)}">${openNodes.has(node) ? '▾' : '▸'}</button>` : '<span class="dj-tw"></span>'}
        <button class="dj-nl" ${view ? `data-view="${esc(view)}"` : `data-tw="${esc(node)}"`} title="${esc(label)}">${esc(label)}</button>${n != null ? `<small class="num">${n}</small>` : ''}</div>`;
    const mine = (A.tracks || []).filter(t => t.kind !== 'books');
    let html = row('all', 'All songs', 0, null, mine.length) + row('m0', 'Fits deck A', 0) + row('m1', 'Fits deck B', 0) + row('recent', 'Recently added', 0) + row('hist', 'Played history', 0) + (opened.length ? row('opened', 'Opened songs', 0, null, opened.length) : '');
    // the folders you added, with their sub-folders
    html += row(null, 'My music folders', 0, 'mine');
    if (openNodes.has('mine')) {
      const walk = (dir, label, depth) => {
        const under = mine.filter(t => inside(t.path, dir)), subs = new Map();
        const cut = dir.replace(/[\\/]$/, '').length + 1, sep = dir.includes('\\') ? '\\' : '/';
        under.forEach(t => { const rest = t.path.slice(cut).split(/[\\/]/); if (rest.length > 1) subs.set(rest[0], dir.replace(/[\\/]$/, '') + sep + rest[0]); });
        const id = 'L' + dir;
        html += row('lib:' + dir, label, depth, subs.size ? id : null, under.length);
        if (openNodes.has(id)) [...subs].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).forEach(([name, p]) => walk(p, name, depth + 1));
      };
      (A.folders || []).filter(f => f.kind !== 'books').forEach(f => walk(f.path, leaf(f.path), 1));
    }
    // drives and folders on this computer, read only when opened
    html += row(null, 'This computer', 0, 'pc');
    if (openNodes.has('pc')) {
      const walk = (p, label, depth) => {
        const id = 'D' + p, known = disk[p];
        html += row('disk:' + p, label, depth, !known || known.loading || known.dirs.length ? id : null);
        if (openNodes.has(id)) (known?.dirs || []).forEach(d => walk(d.path, d.name, depth + 1));
      };
      (places || []).forEach(p => walk(p.path, p.name, 1));
    }
    const tree = $('.dj-tree'), y = tree.scrollTop;
    tree.innerHTML = html; tree.scrollTop = y;
  }
  function show(view) {
    filt = view; sel = 0; q = ''; $('.dj-search').value = '';
    if (view.startsWith('disk:')) readDisk(view.slice(5));
    buildTree(); buildList(); $('.dj-list').scrollTop = 0;
  }
  function twist(node) {
    if (openNodes.has(node)) openNodes.delete(node);
    else { openNodes.add(node); if (node.startsWith('D')) readDisk(node.slice(1)); }
    buildTree();
  }
  function buildList() {
    let all, note = '', empty = 'Nothing matches.';
    const ref = D.find(d => d.playing)?.track || D[0].track || D[1].track;
    if (filt.startsWith('disk:')) {
      const k = disk[filt.slice(5)];
      all = fromDisk(k?.files || []);
      empty = !k || k.loading ? 'Reading this folder…' : k.error || 'No songs in this folder. Open a sub-folder on the left.';
      if (k?.more) note = ` · ${k.more} more not shown`;
    } else if (filt === 'opened') all = fromDisk(opened);
    else {
      all = tracks();
      if (!A.loaded) empty = 'Reading your music library…';
      else if (!A.tracks?.length) empty = 'No music yet. Press “Add music folder”, “Open songs”, or pick a drive under “This computer”.';
    }
    if (filt.startsWith('lib:')) all = all.filter(t => inside(t.path, filt.slice(4)));
    if (filt === 'm0' || filt === 'm1') {
      const d = D[+filt[1]].track;
      if (d) all = all.filter(t => t.bpm && Math.min(Math.abs(t.bpm - d.bpm), Math.abs(t.bpm * 2 - d.bpm), Math.abs(t.bpm / 2 - d.bpm)) / d.bpm < 0.06 && keyOk(t.key, d.key) !== false);
      else { all = []; empty = `Load a song on deck ${'AB'[+filt[1]]} first, then this shows what mixes well with it.`; }
    }
    if (filt === 'hist') { let h = []; try { h = JSON.parse(localStorage.getItem('st-djc-history') || '[]'); } catch { /* ignore */ } const byP = new Map(all.map(t => [t.path, t])); all = [...new Set(h.map(x => x.path).reverse())].map(p => byP.get(p)).filter(Boolean); empty = 'Nothing played yet.'; }
    else if (filt === 'recent') all = all.sort((a, b) => b.added - a.added).slice(0, 200);
    else all.sort((a, b) => { const x = a[sortK], y = b[sortK]; return (typeof x === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true })) * sortDir; });
    const qq = q.trim().toLowerCase();
    if (qq) { all = all.filter(t => (t.title + ' ' + t.artist + ' ' + t.album).toLowerCase().includes(qq)); empty = 'Nothing matches.'; }
    list = all.slice(0, 500);
    sel = Math.max(0, Math.min(sel, list.length - 1));
    $('.dj-count').textContent = `${all.length} song${all.length === 1 ? '' : 's'}${all.length > 500 ? ' · showing 500' : ''}${note}`;
    $('.dj-list').innerHTML = list.length ? list.map((t, i) => {
      const ok = ref ? keyOk(t.key, ref.key) : null;
      const on = D.map(d => d.track?.path === t.path ? d.id : '').join('');
      return `<div class="dj-row${i === sel ? ' sel' : ''}" role="option" aria-selected="${i === sel}" draggable="true" data-i="${i}" title="${esc(t.path)}">
        <span class="dj-rart">${t.cover ? `<img src="${img(t.cover)}" alt="" loading="lazy">` : ''}${on ? `<em>${on}</em>` : ''}</span>
        <b>${esc(t.title)}</b><span>${esc(t.artist)}</span><span class="num">${t.bpm ? t.bpm.toFixed(1) : '…'}</span>
        <span class="dj-rkey" data-ok="${ok}">${esc(S.keyNotation === 'musical' ? t.keyName : t.key) || '…'}</span>
        <span class="dj-en">${t.energy ? `<i style="--e:${t.energy}"></i>` : ''}</span><span class="num">${t.dur ? fmt(t.dur) : '…'}</span>
        <span class="dj-ld"><button data-load="0" title="Load on deck A">A</button><button data-load="1" title="Load on deck B">B</button></span></div>`;
    }).join('') : `<p class="dj-empty">${esc(empty)}</p>`;
  }
  function select(i, scroll) {
    if (!list.length) return;
    sel = Math.max(0, Math.min(list.length - 1, i));
    $$('.dj-row').forEach(r => { const on = +r.dataset.i === sel; r.classList.toggle('sel', on); r.setAttribute('aria-selected', on); if (on && scroll) r.scrollIntoView({ block: 'nearest' }); });
  }
  const freeDeck = () => D.find(x => !x.playing && !x.track) || D.find(x => !x.playing) || D[0];

  /* ---------- controls ---------- */
  function setKnob(el, v) { if (!el) return; const min = +el.dataset.min, max = +el.dataset.max; el.dataset.v = v; $('.dj-kn', el).style.setProperty('--r', ((v - min) / (max - min) * 270 - 135) + 'deg'); }
  function knobChange(el, v) {
    const [scope, k] = el.dataset.k.split('.');
    v = Math.max(+el.dataset.min, Math.min(+el.dataset.max, v)); setKnob(el, v);
    if (scope === 'm') E.setMixer(k, v); else if (scope === 'fx') E.setFx('level', v); else D[+scope[1]].setMix(k, v);
  }
  function bindKnobs() {
    $$('.dj-knob').forEach(el => {
      const get = () => +(el.dataset.v ?? el.dataset.def);
      setKnob(el, el.dataset.k.startsWith('m.') ? E.mixer[el.dataset.k.slice(2)] : el.dataset.k === 'fx.level' ? E.fx.level : +el.dataset.def);
      el.addEventListener('pointerdown', e => {
        el.setPointerCapture(e.pointerId); const y0 = e.clientY, v0 = get(), span = +el.dataset.max - +el.dataset.min;
        const mv = ev => { let v = v0 + (y0 - ev.clientY) / (ev.shiftKey ? 600 : 160) * span; const def = +el.dataset.def; if (Math.abs(v - def) < span * 0.02) v = def; knobChange(el, v); };
        const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); };
        el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
      });
      el.addEventListener('dblclick', () => knobChange(el, +el.dataset.def));
      el.addEventListener('wheel', e => { e.preventDefault(); knobChange(el, get() - Math.sign(e.deltaY) * (+el.dataset.max - +el.dataset.min) / 40); }, { passive: false });
    });
  }
  function bindJog(d, el) {
    const jog = $('.dj-jog', el); let last = null, vel = 0, mode = null, idle = 0;
    const ang = e => { const r = jog.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)); };
    const REV = 2 * Math.PI / 1.8;   // one turn = 1.8 s, like a 33⅓ rpm record
    jog.addEventListener('pointerdown', e => {
      if (!d.track) return;
      jog.setPointerCapture(e.pointerId);
      const r = jog.getBoundingClientRect(), dist = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) / (r.width / 2);
      mode = dist > 0.8 || (S.jogMode === 'cdj' && d.playing) ? 'bend' : 'scratch';
      last = { a: ang(e), t: performance.now() }; vel = 0;
      if (mode === 'scratch') d.scratch(0);
      jog.classList.add('touch');
    });
    jog.addEventListener('pointermove', e => {
      if (!last) return;
      const a = ang(e), now = performance.now(); let da = a - last.a; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
      const dt = Math.max(1, now - last.t) / 1000; vel = vel * 0.5 + (da / dt) * 0.5; last = { a, t: now };
      const r = vel / REV * (S.jogSens || 1);
      if (mode === 'scratch') d.scratch(Math.max(-4, Math.min(4, r)));
      else d.bend(Math.max(-0.15, Math.min(0.15, r * 0.35)));
      clearTimeout(idle); idle = setTimeout(() => { if (last) { if (mode === 'scratch') d.scratch(0); else d.bend(0); } }, 60);
    });
    const end = () => { if (!last) return; last = null; clearTimeout(idle); jog.classList.remove('touch'); if (mode === 'scratch') d.scratch(null); else d.bend(0); mode = null; };
    jog.addEventListener('pointerup', end); jog.addEventListener('pointercancel', end);
  }
  function deckAction(d, a, btn) {
    const J = () => +$(`.dj-deck[data-d="${d.i}"] [data-jump]`).textContent;
    switch (a) {
      case 'play': d.toggle(); break;
      case 'sync': d.synced ? d.syncOff() : d.syncOn(); break;
      case 'master': E.setMaster(d); break;
      case 'mt': d.setKeylock(!d.keylock); break;
      case 'q': E.setSetting('quantize', !S.quantize); D.forEach(paintDeck); break;
      case 'slip': d.setSlip(!d.slip); break;
      case 'rev': d.setRev(!d.rev); break;
      case 'kup': d.setKeyShift(d.keyShift + 1); break;
      case 'kdown': d.setKeyShift(d.keyShift - 1); break;
      case 'lin': d.loopIn(); paintDeck(d); break;
      case 'lout': d.loopOut(); break;
      case 'reloop': d.reloop(); break;
      case 'lhalf': d.loopScale(0.5); break;
      case 'ldouble': d.loopScale(2); break;
      case 'jback': d.jump(-J()); break;
      case 'jfwd': d.jump(J()); break;
      case 'grid': { const gb = $(`.dj-deck[data-d="${d.i}"] .dj-gridbar`); gb.hidden = !gb.hidden; break; }
      case 'time': E.setSetting('timeMode', S.timeMode === 'remain' ? 'elapsed' : 'remain'); break;
      case 'range': { const R = [6, 10, 16, 100]; E.setSetting('range', R[(R.indexOf(S.range) + 1) % R.length]); D.forEach(x => x.setPitch(x.pitch, true)); D.forEach(paintDeck); break; }
      case 'chcue': d.setCue(!d.cueOn); if (E.phonesState() === 'none') toast('Choose a headphone output at the top (or turn on Split in Settings) to hear the cue'); break;
    }
    void btn;
  }
  function bind() {
    bindKnobs();
    D.forEach(d => {
      const el = $(`.dj-deck[data-d="${d.i}"]`);
      bindJog(d, el);
      el.addEventListener('click', e => {
        const gb = e.target.closest('[data-g]');
        if (gb) { const g = gb.dataset.g; if (g === 'here') d.gridHere(); else if (g === 'half') d.gridScale(0.5); else if (g === 'double') d.gridScale(2); else if (g === 'tap') { const n = d.tap(); gb.textContent = n < 4 ? `TAP ${n}/4` : 'TAP'; } else d.gridShift(+g); return; }
        const b = e.target.closest('[data-a],[data-hot],[data-loop]'); if (!b) return;
        if (b.dataset.hot) return d.hotcue(+b.dataset.hot, e.shiftKey);
        if (b.dataset.loop) return d.loopBeats(+b.dataset.loop);
        deckAction(d, b.dataset.a, b);
      });
      el.addEventListener('contextmenu', e => { const b = e.target.closest('[data-hot]'); if (b) { e.preventDefault(); d.hotcue(+b.dataset.hot, true); } });
      const cue = $('[data-hold="cue"]', el);
      cue.addEventListener('pointerdown', () => d.cueDown()); cue.addEventListener('pointerup', () => d.cueUp()); cue.addEventListener('pointerleave', () => d.cueUp());
      $('.dj-pitch', el).addEventListener('input', e => d.setPitch(-(+e.target.value) / 100 * (S.range === 100 ? 100 : S.range)));
      $('.dj-pitch', el).addEventListener('dblclick', () => d.setPitch(0));
      $('.dj-over', el).addEventListener('pointerdown', e => {
        if (!d.track || (S.needleLock && d.playing)) return;
        const r = e.currentTarget.getBoundingClientRect(); d.seek((e.clientX - r.left) / r.width * d.track.dur);
      });
      // drag a song onto a deck (from the list below, or a file from Explorer)
      el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drop'); });
      el.addEventListener('dragleave', () => el.classList.remove('drop'));
      el.addEventListener('drop', e => {
        e.preventDefault(); el.classList.remove('drop');
        const i = e.dataTransfer.getData('text/st-track');
        if (i !== '') return load(d, list[+i]);
        const f = e.dataTransfer.files?.[0], p = f && api.pathOf?.(f);
        if (p) load(d, { path: p, title: f.name.replace(/\.[^.]+$/, ''), artist: '', dur: 0 });
      });
    });
    $$('.dj-fader').forEach(f => f.addEventListener('input', e => D[+f.dataset.d].setMix('fader', +e.target.value)));
    $('.dj-ch.c0 .dj-chcue').onclick = () => deckAction(D[0], 'chcue'); $('.dj-ch.c1 .dj-chcue').onclick = () => deckAction(D[1], 'chcue');
    $('#djXf').addEventListener('input', e => E.setXf(+e.target.value));
    const FXB = [0.125, 0.25, 0.5, 0.75, 1, 2, 4, 8];
    const fxEl = $('.dj-fx');
    const paintFx = () => { const f = E.fx; $('[data-fx="type"]', fxEl).value = f.type; $('[data-fxbeats]', fxEl).textContent = f.beats < 1 ? (f.beats === 0.75 ? '3/4' : '1/' + 1 / f.beats) : f.beats; $$('[data-fxt]', fxEl).forEach(b => b.classList.toggle('on', +b.dataset.fxt === f.target)); $('[data-fxon]', fxEl).classList.toggle('on', f.on); };
    fxEl.addEventListener('change', e => { if (e.target.dataset.fx) { E.setFx('type', e.target.value); paintFx(); } });
    fxEl.addEventListener('click', e => {
      const b = e.target.closest('[data-fxb],[data-fxt],[data-fxon]'); if (!b) return;
      if (b.dataset.fxb) E.setFx('beats', FXB[Math.max(0, Math.min(FXB.length - 1, FXB.indexOf(E.fx.beats) + +b.dataset.fxb))]);
      if (b.dataset.fxt) E.setFx('target', +b.dataset.fxt);
      if (b.hasAttribute('data-fxon')) E.setFx('on', !E.fx.on);
      paintFx();
    });
    paintFx(); fxPaint = paintFx;
    $('#djXf').addEventListener('dblclick', e => { e.target.value = 0.5; E.setXf(0.5); });
    $$('[data-out]').forEach(s => s.addEventListener('change', () => E.setSetting(s.dataset.out, s.value)));
    try { navigator.mediaDevices.addEventListener('devicechange', fillOutputs); } catch { /* ignore */ }
    $('.dj-top').addEventListener('click', e => { const a = e.target.closest('[data-a]')?.dataset.a; if (a === 'rec') toggleRec(); if (a === 'close') close(); if (a === 'home' && close()) go('home'); if (a === 'keys') keysHelp(); if (a === 'academy') DJA.open(); if (a === 'settings') settings(); });
    // browser
    $('.dj-search').addEventListener('input', e => { q = e.target.value; buildList(); });
    $('.dj-tree').addEventListener('click', e => { const v = e.target.closest('[data-view]'), t = e.target.closest('[data-tw]'); if (v) show(v.dataset.view); else if (t) twist(t.dataset.tw); });
    $('.dj-head').addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (!b) return; if (sortK === b.dataset.s) sortDir *= -1; else { sortK = b.dataset.s; sortDir = 1; } buildList(); });
    const lst = $('.dj-list');
    lst.addEventListener('click', e => {
      const r = e.target.closest('.dj-row'); if (!r) return;
      select(+r.dataset.i);
      const b = e.target.closest('[data-load]'); if (b) load(D[+b.dataset.load], list[sel]);
    });
    lst.addEventListener('dblclick', e => { const r = e.target.closest('.dj-row'); if (r && !e.target.closest('[data-load]')) load(freeDeck(), list[+r.dataset.i]); });
    lst.addEventListener('dragstart', e => { const r = e.target.closest('.dj-row'); if (r) e.dataTransfer.setData('text/st-track', r.dataset.i); });
    L.querySelector('[data-a="addfolder"]').onclick = async () => {
      const count = () => (A.tracks || []).filter(t => t.kind !== 'books').length, before = (A.folders || []).length;
      try { const st = await api.addAudioFolder('music'); if (!st) return; setAudio(st); if ((A.folders || []).length > before) toast(`Folder added. ${count()} songs in your library.`); } catch (e) { toast(String(e.message || e)); }
    };
    L.querySelector('[data-a="opensongs"]').onclick = async () => {
      try { const got = await api.djOpenSongs(); if (!got.length) return; opened = [...got, ...opened.filter(o => !got.some(g => g.path === o.path))]; show('opened'); } catch (e) { toast(String(e.message || e)); }
    };
    L.querySelector('[data-a="refresh"]').onclick = async () => {
      disk = {}; openNodes = new Set([...openNodes].filter(n => !n.startsWith('D')));
      try { toast('Reading your music folders again…'); setAudio(await api.rescanAudio()); if (filt.startsWith('disk:')) readDisk(filt.slice(5)); toast('Music library updated.'); } catch (e) { toast(String(e.message || e)); }
    };
    const big = on => { L.classList.toggle('biglib', on); $('[data-a="biglib"]').classList.toggle('on', on); };
    $('[data-a="biglib"]').onclick = () => { const on = !L.classList.contains('biglib'); localStorage.setItem('st-djc-biglib', on ? '1' : ''); big(on); };
    big(!!localStorage.getItem('st-djc-biglib'));
    addEventListener('keydown', keys, true); addEventListener('keyup', keysUp, true);
  }
  async function toggleRec() {
    const b = $('.dj-rec');
    if (E.recording) {
      b.classList.add('busy'); b.querySelector('span').textContent = 'SAVING';
      const out = await E.recStop();
      b.classList.remove('busy', 'on'); b.querySelector('span').textContent = 'REC'; b.querySelector('b').textContent = '';
      if (out) recDone(out);
    } else {
      try { await E.recStart(); b.classList.add('on'); toast('Recording. Everything you hear from the speakers is saved, with a tracklist.'); } catch (e) { toast('Couldn\'t start recording: ' + (e.message || e)); }
    }
  }
  function recDone(out) {
    document.querySelector('.djk')?.remove();
    const tl = E.history.filter(h => h.rec).sort((a, b) => a.at - b.at);
    const el = document.createElement('div'); el.className = 'djk';
    el.innerHTML = `<div class="djk-card"><h3>Set saved · ${fmt(out.seconds)}</h3>
      <p class="djk-tip">${esc(out.wav)}${out.mp3 ? '<br>+ MP3 copy' : ''}<br>+ tracklist (.txt) and .cue</p>
      <ol class="dj-tl">${tl.map(t => `<li><span class="num">${fmt(t.at)}</span> ${esc(t.artist ? t.artist + ' – ' : '')}${esc(t.title)}</li>`).join('') || '<li>No track played long enough to be listed.</li>'}</ol>
      <div style="display:flex;gap:8px;justify-content:flex-end"><button class="dj-tb" data-open>Show in folder</button><button class="btn primary" data-x>Done</button></div></div>`;
    document.body.append(el);
    el.onclick = e => { if (e.target.closest('[data-open]')) api.showInFolder(out.mp3 || out.wav); if (e.target === el || e.target.closest('[data-x]')) el.remove(); };
  }
  async function load(d, t) { if (!t) return; const ok = await d.load(t); if (ok) buildList(); }

  /* ---------- keyboard: laptop-friendly ---------- */
  const KEYS = [
    ['Z / M', 'Play / pause deck A / B'], ['X / N', 'Cue deck A / B (hold to preview)'], ['C / B', 'Sync deck A / B'],
    ['1–4 / 7–0', 'Hot cues A / B (Shift = delete)'], ['Q W / O P', 'Nudge A / B slower, faster'], ['E / I', '4-beat loop A / B'],
    ['R / U', 'Reloop / exit loop A / B'], ['[ / ]', 'Headphone cue A / B'], ['F', 'Beat FX on / off'], ['← →', 'Crossfader (Shift = all the way)'],
    ['↑ ↓', 'Move through the song list · Enter loads to the free deck'], ['Ctrl+F', 'Search songs'], ['Esc', 'Close a panel / leave DJ'],
  ];
  function keys(e) {
    if (!L || e.target.closest?.('input.dj-search, select, .djs-panel input') && !(e.target.matches('.dj-search') && ['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key)) || e.ctrlKey && e.key !== 'f' || e.altKey) return;
    if (window.DJA?.onKey(e)) { e.preventDefault(); e.stopPropagation(); return; }
    if (['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key) && !document.querySelector('.djs-panel, .djk, .dja:not(.peek)')) {
      if (e.key === 'Enter' && e.target.closest?.('button') && !e.target.closest('.dj-list, .dj-tree')) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Enter') { if (!e.repeat) load(freeDeck(), list[sel]); } else select(sel + (e.key === 'ArrowUp' ? -1 : 1), true);
      return;
    }
    const k = e.key.toLowerCase(), A_ = D[0], B_ = D[1];
    const map = {
      z: () => A_.toggle(), m: () => B_.toggle(), c: () => deckAction(A_, 'sync'), b: () => deckAction(B_, 'sync'),
      e: () => A_.loopBeats(4), i: () => B_.loopBeats(4), r: () => A_.reloop(), u: () => B_.reloop(),
      f: () => { E.setFx('on', !E.fx.on); fxPaint(); },
      '[': () => deckAction(A_, 'chcue'), ']': () => deckAction(B_, 'chcue'),
      arrowleft: () => { const v = e.shiftKey ? 0 : Math.max(0, E.xf - 0.05); $('#djXf').value = v; E.setXf(v); },
      arrowright: () => { const v = e.shiftKey ? 1 : Math.min(1, E.xf + 0.05); $('#djXf').value = v; E.setXf(v); },
      escape: () => { const pop = document.querySelector('.djs-panel, .djk, .dja'); if (pop) pop.remove(); else close(); },
    };
    if (e.ctrlKey && k === 'f') { e.preventDefault(); $('.dj-search').focus(); return; }
    if (e.repeat && !['q', 'w', 'o', 'p', 'arrowleft', 'arrowright'].includes(k)) { e.preventDefault(); return; }
    if (k === 'x') { A_.cueDown(); } else if (k === 'n') { B_.cueDown(); }
    else if ('1234'.includes(k) && k.length === 1) A_.hotcue(+k - 1, e.shiftKey);
    else if ('7890'.includes(k) && k.length === 1) B_.hotcue(k === '0' ? 3 : +k - 7, e.shiftKey);
    else if (/^Digit[1-4]$/.test(e.code)) A_.hotcue(+e.code.slice(5) - 1, true);
    else if (/^Digit[7-90]$/.test(e.code)) B_.hotcue(e.code === 'Digit0' ? 3 : +e.code.slice(5) - 7, true);
    else if (k === 'q') A_.bend(-0.04); else if (k === 'w') A_.bend(0.04); else if (k === 'o') B_.bend(-0.04); else if (k === 'p') B_.bend(0.04);
    else if (map[k]) map[k]();
    else return;
    e.preventDefault(); e.stopPropagation();
  }
  function keysUp(e) {
    if (!L) return; const k = e.key.toLowerCase();
    if (k === 'x') D[0].cueUp(); if (k === 'n') D[1].cueUp();
    if (k === 'q' || k === 'w') D[0].bend(0); if (k === 'o' || k === 'p') D[1].bend(0);
  }
  function keysHelp() {
    document.querySelector('.djk')?.remove();
    const el = document.createElement('div'); el.className = 'djk';
    el.innerHTML = `<div class="djk-card"><h3>Keyboard</h3><dl>${KEYS.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      <p class="djk-tip">Mouse: drag knobs up or down (Shift = fine), double-click to reset. Drag the jog centre to scratch, the outer ring to nudge. Click the small waveform to jump.</p><button class="btn primary" data-x>Got it</button></div>`;
    document.body.append(el); el.onclick = e => { if (e.target === el || e.target.closest('[data-x]')) el.remove(); };
  }

  /* ---------- settings ---------- */
  const SETS = [
    ['Playback', [
      ['range', 'Default tempo range', 'sel', [[6, '±6%'], [10, '±10%'], [16, '±16%'], [100, 'Wide (±100%)']], 'House is usually within ±6%; wider ranges make small moves harder'],
      ['keylock', 'Master Tempo on new decks', 'bool', null, 'Keeps the key when you change the tempo (MT button)'],
      ['quantize', 'Quantize', 'bool', null, 'Cues, loops and jumps snap to the beat'],
      ['syncMode', 'Sync lines up', 'sel', [['beat', 'Beats'], ['bar', 'Bars (beat 1 to beat 1)']], 'Bars keeps phrases together; beats is more forgiving'],
      ['autoCue', 'Auto cue', 'bool', null, 'New tracks wait on the first beat, not the silence before it'],
      ['loadLock', 'Load lock', 'bool', null, 'Stops you loading over a deck that is playing'],
      ['needleLock', 'Needle lock', 'bool', null, 'No jumping by clicking the small waveform while the deck plays'],
      ['playMode', 'When a track ends', 'sel', [['single', 'Stop'], ['continue', 'Load the next one in the list']]],
      ['jogMode', 'Jog mode', 'sel', [['vinyl', 'Vinyl: centre scratches'], ['cdj', 'CDJ: jog nudges while playing']]],
      ['jogSens', 'Jog sensitivity', 'sel', [[0.5, 'Low'], [1, 'Normal'], [1.6, 'High']]],
    ]],
    ['Mixer', [
      ['eqMode', 'EQ type', 'sel', [['eq', 'EQ (−26 to +6 dB)'], ['isolator', 'Isolator (full kill)']], 'Isolator cuts a band completely at the far left'],
      ['xfCurve', 'Crossfader curve', 'sel', [['smooth', 'Smooth blend'], ['dip', 'Linear (dips in the middle)'], ['sharp', 'Sharp cut (scratch)']]],
      ['chCurve', 'Channel fader curve', 'sel', [['smooth', 'Smooth'], ['linear', 'Linear'], ['sharp', 'Fast rise']]],
      ['resonance', 'Filter resonance', 'sel', [[0.9, 'Soft'], [1.4, 'Medium'], [3, 'Sharp'], [6, 'Screaming']]],
      ['autoGain', 'Auto gain', 'bool', null, 'Sets each track\'s trim so loud and quiet masters come out at the same level'],
      ['limiter', 'Master limiter', 'bool', null, 'Stops the mix from clipping when both decks are loud'],
      ['coach', 'Live coach', 'bool', null, 'Tips while you mix: tempo and beat drift, bass clashes, when to start the next track'],
      ['split', 'Split headphones', 'bool', null, 'One pair of headphones: left ear the mix, right ear the cue. Use this if you only have one output'],
    ]],
    ['Display and library', [
      ['waveStyle', 'Waveform colours', 'sel', [['rgb', 'RGB (bass red, mids green, highs blue)'], ['3band', '3-band (blue, orange, white)'], ['blue', 'Blue']]],
      ['zoom', 'Waveform zoom', 'sel', [[4, '4 beats'], [8, '8 beats'], [16, '16 beats'], [32, '32 beats']]],
      ['keyNotation', 'Key display', 'sel', [['camelot', 'Camelot (8A, 9B)'], ['musical', 'Musical (Am, C)']]],
      ['timeMode', 'Time display', 'sel', [['remain', 'Remaining'], ['elapsed', 'Elapsed']]],
      ['bpmLow', 'Slowest BPM to detect', 'sel', [[60, '60'], [70, '70'], [85, '85'], [100, '100']], 'House sits at 118–130. 85 stops it being read as 62'],
      ['historyAfter', 'Counts as played after', 'sel', [[10, '10 seconds'], [30, '30 seconds'], [60, '1 minute']], 'How long a track must be heard on the speakers to enter the history and the tracklist'],
      ['recMp3', 'Also save an MP3 of recordings', 'bool', null, '320 kbps, next to the WAV. Sets go in Music \\ Showtrove Sets'],
      ['bpmHigh', 'Fastest BPM to detect', 'sel', [[140, '140'], [160, '160'], [175, '175'], [200, '200']]],
    ]],
  ];
  function settings() {
    document.querySelector('.djs-panel')?.remove();
    const el = document.createElement('div'); el.className = 'djs-panel'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'DJ settings');
    el.innerHTML = `<div class="djs-card"><header><h3>DJ settings</h3><button class="dj-tb" data-x aria-label="Close">${icon('x')}</button></header><div class="djs-body">${SETS.map(([g, items]) => `<section><h4>${g}</h4>${items.map(([k, label, type, opts, hint]) => `<label class="djs-row"><span><b>${label}</b>${hint ? `<small>${hint}</small>` : ''}</span>${type === 'bool' ? `<input type="checkbox" data-s="${k}" ${S[k] ? 'checked' : ''}>` : `<select data-s="${k}">${opts.map(([v, t]) => `<option value="${v}" ${String(S[k]) === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select>`}</label>`).join('')}</section>`).join('')}
      <button class="dj-tb" data-reset>Reset DJ settings</button></div></div>`;
    document.body.append(el);
    el.addEventListener('change', e => { const i = e.target.closest('[data-s]'); if (!i) return; const k = i.dataset.s; const v = i.type === 'checkbox' ? i.checked : (isNaN(+i.value) ? i.value : +i.value); E.setSetting(k, v); if (k === 'range') D.forEach(d => d.setPitch(d.pitch, true)); paintAll(); D.forEach(d => { d._ov = null; }); paintAll(); buildList(); });
    el.addEventListener('click', e => { if (e.target === el || e.target.closest('[data-x]')) el.remove(); if (e.target.closest('[data-reset]')) { Object.keys(E.DEF).forEach(k => E.setSetting(k, E.DEF[k])); el.remove(); settings(); paintAll(); } });
  }
  return { open, close, libraryChanged, get isOpen() { return !!L; } };
})();
window.DJC = DJC;

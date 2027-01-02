/* Showtrove DJ engine: two decks, a DJM-style mixer, headphone cueing on its own output, sync with phase lock.
   Audio path per channel: deck (in-memory player) → key lock → trim → 3-band EQ → colour filter → fader → crossfader → master.
   The cue (headphone) feed is taken after the filter, before the fader, like a club mixer. */
/* global A, api */
const DJE = (() => {
  const DEF = {
    range: 10, keylock: true, quantize: true, syncMode: 'beat', eqMode: 'eq', xfCurve: 'smooth', chCurve: 'smooth', resonance: 1.4,
    masterOut: '', phonesOut: '', split: false, limiter: true, autoGain: true, autoCue: true, loadLock: true, needleLock: false,
    timeMode: 'remain', jogMode: 'vinyl', jogSens: 1, bpmLow: 85, bpmHigh: 175, waveStyle: 'rgb', zoom: 8, historyAfter: 30,
    keyNotation: 'camelot', recFormat: 'wav', recMp3: true, coach: true, playMode: 'single'
  };
  const set = Object.assign({}, DEF, (() => { try { return JSON.parse(localStorage.getItem('st-djc-set') || '{}'); } catch { return {}; } })());
  const saveSet = () => { try { localStorage.setItem('st-djc-set', JSON.stringify(set)); } catch { /* ignore */ } };
  let ctx = null, ready = null, stretch = false, masterIn, masterDry, masterGain, limiter, merger, cueBus, phonesMixC, phonesMixM, phonesGain, phonesDest, phonesEl, masterAn, recTap;
  const listeners = new Set();
  const emit = (ev, d) => listeners.forEach(f => { try { f(ev, d); } catch (e) { console.error(e); } });
  const db = v => Math.pow(10, v / 20);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const src = p => `cv://media/${btoa(unescape(encodeURIComponent(p))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;

  async function init() {
    if (ready) return ready;
    ready = (async () => {
      ctx = new AudioContext({ latencyHint: 'interactive' });
      await ctx.audioWorklet.addModule('djc/deck-worklet.js');
      try { await ctx.audioWorklet.addModule('djc/vendor/soundtouch-processor.js'); stretch = true; }
      catch (e) { console.error(e); emit('error', 'Key lock and key shift are unavailable, everything else works'); }
      masterIn = ctx.createGain(); masterDry = ctx.createGain();
      masterGain = ctx.createGain(); masterGain.gain.value = db(-3);
      limiter = new AudioWorkletNode(ctx, 'st-djlimit', { outputChannelCount: [2] });
      masterAn = [ctx.createAnalyser(), ctx.createAnalyser()];
      const spl = ctx.createChannelSplitter(2); masterAn.forEach(a => { a.fftSize = 1024; });
      masterIn.connect(masterDry).connect(masterGain).connect(limiter); limiter.connect(spl); spl.connect(masterAn[0], 0); spl.connect(masterAn[1], 1);
      recTap = ctx.createGain(); limiter.connect(recTap);
      cueBus = ctx.createGain();
      phonesMixC = ctx.createGain(); phonesMixM = ctx.createGain(); phonesGain = ctx.createGain();
      cueBus.connect(phonesMixC).connect(phonesGain); limiter.connect(phonesMixM).connect(phonesGain);
      phonesDest = ctx.createMediaStreamDestination();
      merger = ctx.createChannelMerger(2);
      decks.forEach(d => d.build());
      await route();
      return true;
    })();
    ready.catch(() => { ready = null; ctx?.close(); ctx = null; });   // let the next load try again
    return ready;
  }
  /* Outputs: master to the chosen device; headphones to their own device through a second player,
     or "split": one pair of headphones, left ear = mix, right ear = cue. */
  async function route() {
    try { limiter.disconnect(ctx.destination); } catch { /* not connected */ }
    try { merger.disconnect(); phonesGain.disconnect(); } catch { /* ignore */ }
    if (set.split) {
      const mono = n => { const g = ctx.createGain(); g.channelCount = 1; g.channelCountMode = 'explicit'; g.channelInterpretation = 'speakers'; n.connect(g); return g; };
      mono(limiter).connect(merger, 0, 0); mono(phonesGain).connect(merger, 0, 1); merger.connect(ctx.destination);
    } else limiter.connect(ctx.destination);
    if (ctx.setSinkId) { try { await ctx.setSinkId(set.masterOut || ''); } catch (e) { emit('error', 'Couldn\'t use that speaker output: ' + e.message); } }
    phonesEl?.pause(); phonesEl = null;
    if (!set.split && set.phonesOut && set.phonesOut !== set.masterOut) {
      phonesGain.connect(phonesDest);
      phonesEl = new Audio(); phonesEl.srcObject = phonesDest.stream;
      try { await phonesEl.setSinkId(set.phonesOut); await phonesEl.play(); } catch (e) { emit('error', 'Couldn\'t use the headphone output: ' + e.message); phonesEl = null; }
    }
    emit('route');
  }
  async function outputs() {
    try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput' && d.deviceId !== 'communications').map(d => ({ id: d.deviceId === 'default' ? '' : d.deviceId, label: d.label || 'Output' })); } catch { return []; }
  }
  const phonesState = () => set.split ? 'split' : (phonesEl ? 'device' : 'none');

  // beat grids found or fixed here, remembered per file
  let gridMem = null;
  const grids = () => gridMem ||= (() => { try { return JSON.parse(localStorage.getItem('st-djc-grids') || '{}'); } catch { return {}; } })();
  const saveGrid = (p, g) => { grids()[p] = g; try { localStorage.setItem('st-djc-grids', JSON.stringify(gridMem)); } catch { /* full */ } };

  /* ---------- quick beat finder for tracks the library hasn't analysed yet ---------- */
  function detectBeat(low, fps) {
    const n = low.length, env = new Float32Array(n);
    for (let i = 1; i < n; i++) env[i] = Math.max(0, low[i] - low[i - 1]);
    let best = 124, bs = -1;
    for (let bpm = set.bpmLow; bpm <= set.bpmHigh; bpm += 0.05) {
      const lag = fps * 60 / bpm; let s = 0;
      for (let i = 0; i + lag * 4 < n; i += 2) s += env[i] * (env[Math.round(i + lag)] + 0.5 * env[Math.round(i + lag * 2)] + 0.25 * env[Math.round(i + lag * 4)]);
      s *= Math.exp(-0.5 * (Math.log2(bpm / 124) / 0.6) ** 2);
      if (s > bs) { bs = s; best = bpm; }
    }
    let fine = best, fs = -1;
    for (let bpm = best - 0.3; bpm <= best + 0.3; bpm += 0.01) {
      const lag = fps * 60 / bpm; let s = 0;
      for (const m of [4, 8, 16, 32]) for (let i = 0; i + lag * m < n; i += 2) s += env[i] * env[Math.round(i + lag * m)];
      if (s > fs) { fs = s; fine = bpm; }
    }
    best = Math.abs(fine - Math.round(fine)) < 0.06 ? Math.round(fine) : fine;
    const P = fps * 60 / best; let ph = 0, pb = -1;
    for (let o = 0; o < P; o += 0.5) { let s = 0; for (let t = o; t < n; t += P) s += env[Math.round(t)] || 0; if (s > pb) { pb = s; ph = o; } }
    // Fit a straight line through the actual kicks (beat number → time): pins the tempo to ~0.01 BPM
    const ks = [], ts = [], w = Math.max(2, Math.round(P * 0.15));
    let mean = 0; for (let i = 0; i < n; i++) mean += env[i]; mean /= n || 1;
    for (let k = 0, c = ph; c < n - w; k++, c = ph + k * P) {
      const a = Math.max(1, Math.round(c) - w), b = Math.min(n - 2, Math.round(c) + w);
      let m = a; for (let i = a; i <= b; i++) if (env[i] > env[m]) m = i;
      if (env[m] < mean * 3) continue;
      const y0 = env[m - 1], y1 = env[m], y2 = env[m + 1], den = y0 - 2 * y1 + y2;
      ks.push(k); ts.push(m + (den ? 0.5 * (y0 - y2) / den : 0));
    }
    if (ks.length > 16) {
      const N = ks.length, sk = ks.reduce((x, y) => x + y, 0), st = ts.reduce((x, y) => x + y, 0);
      let skk = 0, skt = 0; for (let i = 0; i < N; i++) { skk += ks[i] * ks[i]; skt += ks[i] * ts[i]; }
      const slope = (N * skt - sk * st) / (N * skk - sk * sk), icpt = (st - slope * sk) / N;
      const bpm2 = 60 * fps / slope;
      if (Math.abs(bpm2 - best) < 0.5) { best = Math.abs(bpm2 - Math.round(bpm2)) < 0.03 ? Math.round(bpm2) : bpm2; ph = ((icpt % slope) + slope) % slope; }
    }
    return { bpm: Math.round(best * 100) / 100, beat0: ph / fps };
  }

  /* ---------- deck ---------- */
  const WF = 150;          // waveform columns per second
  class Deck {
    constructor(i) { this.i = i; this.id = 'AB'[i]; this.track = null; this.pitch = 0; this.pos = 0; this.posAt = 0; this.playing = false; this.cue = 0; this.hot = Array(8).fill(null); this.loop = null; this.synced = false; this.isMaster = false; this.keylock = set.keylock; this.keyShift = 0; this.slip = false; this.rev = false; this.cueOn = false; this.loading = false; this.previewing = false; }
    build() {
      const c = ctx;
      this.node = new AudioWorkletNode(c, 'st-djdeck', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      this.node.port.onmessage = e => this.onMsg(e.data);
      this.st = stretch ? new AudioWorkletNode(c, 'soundtouch-processor', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] }) : c.createGain();
      this.trim = c.createGain();
      this.eqL = c.createBiquadFilter(); this.eqL.type = 'lowshelf'; this.eqL.frequency.value = 70;
      this.eqM = c.createBiquadFilter(); this.eqM.type = 'peaking'; this.eqM.frequency.value = 1000; this.eqM.Q.value = 0.7;
      this.eqH = c.createBiquadFilter(); this.eqH.type = 'highshelf'; this.eqH.frequency.value = 13000;
      this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 22000; this.lp.Q.value = 0.7;
      this.hp = c.createBiquadFilter(); this.hp.type = 'highpass'; this.hp.frequency.value = 10; this.hp.Q.value = 0.7;
      this.fxIn = c.createGain(); this.fxOut = c.createGain();
      this.fader = c.createGain(); this.xf = c.createGain(); this.cueSend = c.createGain(); this.cueSend.gain.value = 0;
      this.meter = c.createAnalyser(); this.meter.fftSize = 512;
      this.node.connect(this.st).connect(this.trim).connect(this.eqL).connect(this.eqM).connect(this.eqH).connect(this.lp).connect(this.hp).connect(this.fxIn);
      this.fxIn.connect(this.fxOut);
      this.fxOut.connect(this.cueSend).connect(cueBus);
      this.fxOut.connect(this.fader).connect(this.xf).connect(masterIn);
      this.fader.connect(this.meter);
      this.mix = { trim: 0, hi: 0, mid: 0, low: 0, filter: 0, fader: 0.8 };
      this.applyMix(); this.applyRate();
    }
    get sr() { return ctx.sampleRate; }
    onMsg(m) {
      if (m.t === 'pos') { this.pos = m.pos / this.sr; this.posAt = performance.now(); this.playing = m.playing; this.slipPos = m.slip != null ? m.slip / this.sr : null; }
      else if (m.t === 'end') { this.playing = false; emit('end', this); }
    }
    get rate() { return 1 + this.pitch / 100; }
    get bpm() { return this.track?.bpm ? this.track.bpm * this.rate : 0; }
    now() { return this.playing ? Math.min(this.track?.dur || 0, this.pos + (performance.now() - this.posAt) / 1000 * this.rate * (this.rev ? -1 : 1)) : this.pos; }
    send(m, tr) { this.node.port.postMessage(m, tr || []); }
    async load(t) {
      await init();
      if (this.playing && set.loadLock) { emit('error', `Deck ${this.id} is playing. Stop it first (or turn off Load lock in DJ settings).`); return false; }
      this.loading = true; emit('loading', this);
      try {
        const buf = await (await fetch(src(t.path))).arrayBuffer();
        const ab = await ctx.decodeAudioData(buf);
        const L = ab.getChannelData(0), R = ab.numberOfChannels > 1 ? ab.getChannelData(1) : null;
        const wf = this.waveform(L, R, ab.sampleRate);
        const an = (A.analysis || {})[t.path];
        const mem = grids()[t.path];
        let bpm = mem?.bpm || an?.bpm, beat0 = mem?.beat0 ?? an?.beat0;
        if (!bpm) { const d = detectBeat(wf.lowEnv, WF); bpm = d.bpm; beat0 = d.beat0; saveGrid(t.path, { bpm, beat0, auto: true }); }
        while (bpm < set.bpmLow) bpm *= 2; while (bpm > set.bpmHigh) bpm /= 2;
        const gain = set.autoGain ? clamp(-14 - wf.rmsDb, -9, 9) : 0;
        this.track = { ...t, dur: ab.duration, bpm, beat0: beat0 || 0, key: an?.camelot || an?.key || '', keyName: an?.key || '', energy: t.energy || null, introEnd: an?.introEnd || 0, outroStart: an?.outroStart || ab.duration, wf, gain };
        const Lc = new Float32Array(L), Rc = R ? new Float32Array(R) : null;
        this.send({ t: 'load', L: Lc, R: Rc }, Rc ? [Lc.buffer, Rc.buffer] : [Lc.buffer]);
        this.pos = 0; this.loop = null; this.hot = this.savedHot(t.path); this.rev = false;
        this.cue = set.autoCue ? this.firstBeat() : 0;
        this.seek(this.cue);
        this.mix.trim = 0; this.applyMix();
        this.playedAt = null;
        emit('loaded', this);
        return true;
      } catch (e) { emit('error', `Couldn't load "${t.title || t.path}": ${e.message}`); return false; }
      finally { this.loading = false; emit('loading', this); }
    }
    firstBeat() { const b = this.track; if (!b) return 0; const per = 60 / b.bpm; let t = b.beat0; while (t - per >= 0) t -= per; return Math.max(0, t); }
    waveform(L, R, sr) {
      // 3 bands per column (low < 200 Hz, mid, high > 2.5 kHz) for the coloured waveform, plus a low-band envelope for beat finding
      const step = Math.round(sr / WF), cols = Math.ceil(L.length / step);
      const low = new Uint8Array(cols), mid = new Uint8Array(cols), high = new Uint8Array(cols), lowEnv = new Float32Array(cols);
      const aL = 1 - Math.exp(-2 * Math.PI * 200 / sr), aH = 1 - Math.exp(-2 * Math.PI * 2500 / sr);
      let l1 = 0, l2 = 0, sum2 = 0, pk = 1e-9;
      const tmp = new Float32Array(cols * 3);
      for (let c = 0; c < cols; c++) {
        let ml = 0, mm = 0, mh = 0, e = 0;
        const end = Math.min(L.length, (c + 1) * step);
        for (let i = c * step; i < end; i++) {
          const x = R ? (L[i] + R[i]) * 0.5 : L[i];
          l1 += aL * (x - l1); l2 += aH * (x - l2);
          const lo = Math.abs(l1), hi = Math.abs(x - l2), md = Math.abs(l2 - l1);
          if (lo > ml) ml = lo; if (md > mm) mm = md; if (hi > mh) mh = hi;
          e += l1 * l1; sum2 += x * x;
        }
        tmp[c * 3] = ml; tmp[c * 3 + 1] = mm; tmp[c * 3 + 2] = mh; lowEnv[c] = Math.sqrt(e / step);
        pk = Math.max(pk, ml + mm + mh);
      }
      const k = 255 / pk * 1.6;
      for (let c = 0; c < cols; c++) { low[c] = Math.min(255, tmp[c * 3] * k); mid[c] = Math.min(255, tmp[c * 3 + 1] * k); high[c] = Math.min(255, tmp[c * 3 + 2] * k * 1.4); }
      return { low, mid, high, lowEnv, cols, fps: WF, rmsDb: 10 * Math.log10(sum2 / L.length + 1e-12) };
    }
    savedHot(p) { try { return JSON.parse(localStorage.getItem('st-djc-hot:' + p) || 'null') || Array(8).fill(null); } catch { return Array(8).fill(null); } }
    saveHot() { if (this.track) try { localStorage.setItem('st-djc-hot:' + this.track.path, JSON.stringify(this.hot)); } catch { /* ignore */ } }

    /* transport */
    play() { if (!this.track) return; if (this.playing) return; this.send({ t: 'play' }); this.playing = true; this.posAt = performance.now(); this.previewing = false; this.playedAt ||= Date.now(); autoMaster(); emit('state', this); }
    pause() { if (!this.track) return; this.send({ t: 'pause' }); this.pos = this.now(); this.playing = false; autoMaster(); emit('state', this); }
    toggle() { if (this.playing) this.pause(); else this.play(); }
    seek(t) { if (!this.track) return; t = clamp(t, 0, this.track.dur - 0.01); this.pos = t; this.posAt = performance.now(); this.send({ t: 'seek', pos: t * this.sr }); emit('seek', this); }
    snap(t) { const b = this.track; if (!b || !set.quantize) return t; const per = 60 / b.bpm; return b.beat0 + Math.round((t - b.beat0) / per) * per; }
    // CDJ cue: playing → back to cue and stop. Stopped away from cue → set cue here. Stopped on cue → play while held.
    cueDown() {
      if (!this.track) return;
      if (this.playing && !this.previewing) { this.pause(); this.seek(this.cue); return; }
      const here = this.now();
      if (Math.abs(here - this.cue) > 0.02) { this.cue = this.snap(here); this.seek(this.cue); emit('cue', this); return; }
      this.previewing = true; this.send({ t: 'play' }); this.playing = true; this.posAt = performance.now(); emit('state', this);
    }
    cueUp() { if (this.previewing) { this.previewing = false; this.pause(); this.seek(this.cue); } }
    hotcue(n, del) {
      if (!this.track) return;
      if (del) { this.hot[n] = null; this.saveHot(); emit('cue', this); return; }
      if (this.hot[n] == null) { this.hot[n] = this.snap(this.now()); this.saveHot(); emit('cue', this); return; }
      const t = this.hot[n];
      if (set.quantize && this.playing) { const per = 60 / this.track.bpm, ph = ((this.now() - this.track.beat0) / per) % 1; this.seek(t + (ph > 0.5 ? ph - 1 : ph) * per); } else this.seek(t);
      if (!this.playing) this.play();
    }
    jump(beats) { if (!this.track) return; this.seek(this.now() + beats * 60 / this.track.bpm); }

    /* loops */
    loopBeats(n) {
      if (!this.track) return;
      if (this.loop && Math.abs((this.loop.b - this.loop.a) - n * 60 / this.track.bpm) < 0.001) return this.loopOff();
      const per = 60 / this.track.bpm, a = set.quantize ? this.track.beat0 + Math.floor((this.now() - this.track.beat0) / per + 0.02) * per : this.now();
      this.setLoop(a, a + n * per);
    }
    loopIn() { this.loopA = this.snap(this.now()); emit('loop', this); }
    loopOut() { if (this.loopA == null) return; const b = this.snap(this.now()); if (b > this.loopA + 0.05) this.setLoop(this.loopA, b); this.loopA = null; }
    setLoop(a, b) { this.loop = { a, b, on: true }; this.send({ t: 'loop', v: { a: a * this.sr, b: b * this.sr } }); if (this.now() > b || this.now() < a - 0.01) this.seek(a); emit('loop', this); }
    loopOff() { if (!this.loop) return; this.loop.on = false; this.send({ t: 'loop', v: null }); emit('loop', this); }
    reloop() { if (!this.loop) return; if (this.loop.on) this.loopOff(); else { this.setLoop(this.loop.a, this.loop.b); this.seek(this.loop.a); } }
    loopScale(f) { if (!this.loop) return; const len = (this.loop.b - this.loop.a) * f; if (len < 0.02 || len > 240) return; this.setLoop(this.loop.a, this.loop.a + len); }

    /* beat grid: fix it by ear if the analysis got it wrong */
    gridSave() { if (this.track) E_saveGrid(this.track.path, { bpm: this.track.bpm, beat0: this.track.beat0 }); emit('tempo', this); }
    gridShift(ms) { if (!this.track) return; this.track.beat0 += ms / 1000; this.gridSave(); }
    gridHere() { if (!this.track) return; this.track.beat0 = this.now(); this.gridSave(); }
    gridScale(f) { if (!this.track) return; const nb = this.track.bpm * f; if (nb < 50 || nb > 220) return; this.track.bpm = Math.round(nb * 100) / 100; this.gridSave(); }
    tap() {
      const now = performance.now(); this.taps = (this.taps || []).filter(t => now - t < 3000); this.taps.push(now);
      if (this.taps.length >= 4 && this.track) { const iv = (this.taps[this.taps.length - 1] - this.taps[0]) / (this.taps.length - 1); this.track.bpm = Math.round(60000 / iv / this.rate * 10) / 10; this.track.beat0 = this.now(); this.gridSave(); }
      return this.taps.length;
    }
    // beat roll: loop a slice while held, then drop back where the track would have been (slip)
    rollOn(beats) { if (!this.track) return; this._slipWas = this.slip; if (!this.slip) this.setSlip(true); this.loopBeats(beats); }
    rollOff() { this.loopOff(); if (!this._slipWas) this.setSlip(false); }

    /* tempo */
    setPitch(p, fromSync) {
      const wide = set.range === 100 ? 100 : set.range;
      this.pitch = clamp(p, -wide, wide);
      if (!fromSync && this.synced && !this.isMaster) this.synced = false;   // moving the fader yourself ends sync
      this.applyRate(); emit('tempo', this);
      if (this.isMaster) decks.forEach(d => { if (d !== this && d.synced) d.matchTempo(); });
    }
    applyRate() {
      if (!this.node) return;
      this.send({ t: 'rate', v: this.rate });
      const st = this.st.parameters;
      if (!st) return;
      st.get('playbackRate').setValueAtTime(this.keylock ? this.rate : 1, ctx.currentTime);
      st.get('pitchSemitones').setValueAtTime(this.keyShift, ctx.currentTime);
    }
    setKeylock(on) { this.keylock = on; this.applyRate(); emit('tempo', this); }
    setKeyShift(s) { this.keyShift = clamp(Math.round(s), -6, 6); this.applyRate(); emit('tempo', this); }
    bend(v) { this.send({ t: 'bend', v }); }
    scratch(v) { this.send({ t: 'scratch', v }); if (v == null) { this.posAt = performance.now(); } }
    setSlip(on) { this.slip = on; this.send({ t: 'slip', v: on }); emit('state', this); }
    setRev(on) { this.rev = on; this.send({ t: 'rev', v: on }); emit('state', this); }

    /* sync: match the master's tempo, then line the beats up and keep them there */
    matchTempo() { const m = master(); if (!m || m === this || !m.track || !this.track) return; this.setPitch((m.bpm / this.track.bpm - 1) * 100, true); }
    phaseErr() {
      const m = master(); if (!m || m === this || !m.track || !this.track) return 0;
      const beats = set.syncMode === 'bar' ? 4 : 1;
      const ph = d => { const per = 60 / d.track.bpm * beats; return ((d.now() - d.track.beat0) / per % 1 + 1) % 1; };
      let e = ph(this) - ph(m); if (e > 0.5) e -= 1; if (e < -0.5) e += 1;
      return e * beats;  // in beats
    }
    syncOn() {
      if (!this.track) return;
      const m = master();
      if (!m || m === this) { emit('error', 'Load and play a track on the other deck first, then press SYNC here'); return; }
      this.synced = true; this.matchTempo();
      const e = this.phaseErr(); if (Math.abs(e) > 0.01) this.seek(this.now() - e * 60 / this.track.bpm);
      emit('state', this);
    }
    syncOff() { this.synced = false; this.bend(0); emit('state', this); }
    follow() {   // called ~20× a second
      if (!this.synced || !this.playing || this.isMaster) return;
      const m = master(); if (!m?.playing) return;
      if (Math.abs(this.bpm - m.bpm) > 0.005) this.matchTempo();
      const e = this.phaseErr(), sec = e * 60 / this.track.bpm;
      if (Math.abs(sec) > 0.25) { this.seek(this.now() - sec); this.bend(0); }
      else this.bend(Math.abs(sec) > 0.004 ? clamp(-sec * 0.6, -0.02, 0.02) : 0);
    }

    /* mixer */
    setMix(k, v) { this.mix[k] = v; this.applyMix(); emit('mix', this); }
    applyMix() {
      if (!this.trim) return;
      const t = ctx.currentTime, m = this.mix, iso = set.eqMode === 'isolator';
      const eqDb = v => v < 0 ? (iso && v <= -0.98 ? -80 : v * (iso ? 40 : 26)) : v * 6;
      this.trim.gain.setTargetAtTime(db((this.track?.gain || 0) + m.trim * 12), t, 0.01);
      this.eqL.gain.setTargetAtTime(eqDb(m.low), t, 0.01); this.eqM.gain.setTargetAtTime(eqDb(m.mid), t, 0.01); this.eqH.gain.setTargetAtTime(eqDb(m.hi), t, 0.01);
      const f = m.filter, q = Math.abs(f) > 0.03 ? set.resonance : 0.7;
      this.lp.frequency.setTargetAtTime(f < -0.03 ? 20000 * Math.pow(60 / 20000, -f) : 22000, t, 0.015);
      this.hp.frequency.setTargetAtTime(f > 0.03 ? 20 * Math.pow(9000 / 20, f) : 10, t, 0.015);
      this.lp.Q.setTargetAtTime(f < -0.03 ? q : 0.7, t, 0.02); this.hp.Q.setTargetAtTime(f > 0.03 ? q : 0.7, t, 0.02);
      const fv = m.fader, fg = set.chCurve === 'linear' ? fv : set.chCurve === 'sharp' ? Math.min(1, fv * 3) ** 2 : fv * fv * (3 - 2 * fv);
      this.fader.gain.setTargetAtTime(fg, t, 0.008);
      this.cueSend.gain.setTargetAtTime(this.cueOn ? 1 : 0, t, 0.01);
    }
    setCue(on) { this.cueOn = on; this.applyMix(); emit('mix', this); }
    level() { const a = this.meter, buf = new Float32Array(a.fftSize); a.getFloatTimeDomainData(buf); let p = 0; for (const x of buf) p = Math.max(p, Math.abs(x)); return p; }
  }
  const E_saveGrid = (p, g) => saveGrid(p, g);
  const decks = [new Deck(0), new Deck(1)];
  const master = () => decks.find(d => d.isMaster) || null;
  function setMaster(d) { decks.forEach(x => { x.isMaster = x === d; if (x === d) x.synced = false; }); emit('state', d); }
  function autoMaster() {
    const m = master();
    if (m && m.playing) return;
    const p = decks.find(d => d.playing && !d.synced) || decks.find(d => d.playing);
    if (p) setMaster(p);
  }

  /* crossfader and master */
  let xfPos = 0.5;
  function setXf(v) {
    xfPos = clamp(v, 0, 1); const t = ctx?.currentTime || 0;
    let a, b;
    if (set.xfCurve === 'sharp') { a = xfPos < 0.95 ? 1 : (1 - xfPos) / 0.05; b = xfPos > 0.05 ? 1 : xfPos / 0.05; }
    else if (set.xfCurve === 'dip') { a = 1 - xfPos; b = xfPos; }
    else { a = Math.cos(xfPos * Math.PI / 2) * Math.SQRT2; b = Math.sin(xfPos * Math.PI / 2) * Math.SQRT2; a = Math.min(1, a); b = Math.min(1, b); }
    if (decks[0].xf) { decks[0].xf.gain.setTargetAtTime(a, t, 0.006); decks[1].xf.gain.setTargetAtTime(b, t, 0.006); }
    emit('xf', xfPos);
  }
  const mixer = { master: -3, phonesMix: 0.25, phonesLevel: 0.8 };
  function setMixer(k, v) {
    mixer[k] = v; if (!ctx) return; const t = ctx.currentTime;
    masterGain.gain.setTargetAtTime(db(mixer.master), t, 0.01);
    phonesMixC.gain.setTargetAtTime(Math.cos(mixer.phonesMix * Math.PI / 2), t, 0.01);
    phonesMixM.gain.setTargetAtTime(Math.sin(mixer.phonesMix * Math.PI / 2), t, 0.01);
    phonesGain.gain.setTargetAtTime(mixer.phonesLevel ** 2 * 1.5, t, 0.01);
    emit('mixer', mixer);
  }
  function masterLevel() { if (!masterAn) return [0, 0]; return masterAn.map(a => { const b = new Float32Array(a.fftSize); a.getFloatTimeDomainData(b); let p = 0; for (const x of b) p = Math.max(p, Math.abs(x)); return p; }); }
  function setSetting(k, v) {
    set[k] = v; saveSet();
    if (['masterOut', 'phonesOut', 'split'].includes(k) && ctx) route();
    if (['eqMode', 'chCurve', 'resonance'].includes(k)) decks.forEach(d => d.applyMix());
    if (k === 'xfCurve') setXf(xfPos);
    if (k === 'limiter' && limiter) limiter.port.postMessage({ on: v });
    emit('settings', set);
  }
  /* ---------- Beat FX: one unit, sent to channel A, B or the master, timed to the beat ---------- */
  const FXTYPES = { echo: 'Echo', delay: 'Delay', reverb: 'Reverb', flanger: 'Flanger', lpf: 'Filter sweep', trans: 'Trans (gate)', roll: 'Roll' };
  const fx = { type: 'echo', beats: 1, target: 0, level: 0.5, on: false, nodes: null };
  function reverbIR(sec = 2.8) {
    const n = Math.round(ctx.sampleRate * sec), ir = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2); }
    return ir;
  }
  function fxBpm() { const t = fx.target < 2 ? decks[fx.target] : master(); return t?.bpm || master()?.bpm || 124; }
  function fxBuild() {
    fxTear();
    if (!fx.on || !ctx) return;
    const c = ctx, t = c.currentTime, per = 60 / fxBpm() * fx.beats;
    if (fx.type === 'roll') { const d = decks[fx.target < 2 ? fx.target : (master()?.i ?? 0)]; d.rollOn(fx.beats); fx.nodes = { roll: d }; return; }
    // dry path that gets turned down for replacing effects; the effect returns after it, so it isn't turned down too
    const dk = fx.target < 2 ? decks[fx.target] : null;
    const src = dk ? dk.fxIn : masterIn, ret = dk ? dk.fxOut : masterDry, outs = dk ? [dk.fader, dk.cueSend] : [masterGain];
    const input = c.createGain(), wet = c.createGain(); wet.gain.value = 0; wet.gain.setTargetAtTime(fx.level, t, 0.02);
    const n = { input, wet, src, ret, parts: [] };
    src.connect(input);
    if (fx.type === 'echo' || fx.type === 'delay') {
      const dl = c.createDelay(8), fb = c.createGain(), hp = c.createBiquadFilter();
      dl.delayTime.value = Math.min(7.9, per); fb.gain.value = fx.type === 'echo' ? 0.55 : 0.25; hp.type = 'highpass'; hp.frequency.value = 250;
      input.connect(dl); dl.connect(hp).connect(fb).connect(dl); hp.connect(wet); n.parts.push(dl, fb, hp);
    } else if (fx.type === 'reverb') {
      const cv = c.createConvolver(); cv.buffer = reverbIR(1.5 + fx.beats * 0.6); const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 300;
      input.connect(hp).connect(cv).connect(wet); n.parts.push(cv, hp);
    } else if (fx.type === 'flanger') {
      const dl = c.createDelay(0.05), lfo = c.createOscillator(), depth = c.createGain(), fb = c.createGain();
      dl.delayTime.value = 0.004; lfo.frequency.value = 1 / (per * 4); depth.gain.value = 0.003; fb.gain.value = 0.6;
      lfo.connect(depth).connect(dl.delayTime); input.connect(dl); dl.connect(fb).connect(dl); dl.connect(wet); lfo.start(); n.parts.push(dl, lfo, depth, fb); n.osc = lfo;
    } else if (fx.type === 'lpf') {
      const f = c.createBiquadFilter(), lfo = c.createOscillator(), depth = c.createGain();
      f.type = 'lowpass'; f.Q.value = 6; f.frequency.value = 1500; lfo.frequency.value = 1 / per; depth.gain.value = 1300;
      lfo.connect(depth).connect(f.frequency); input.connect(f).connect(wet); lfo.start(); n.parts.push(f, lfo, depth); n.osc = lfo;
      // the dry signal is replaced, not doubled
      n.duck = ret.gain; ret.gain.setTargetAtTime(1 - fx.level, t, 0.02);
    } else if (fx.type === 'trans') {
      const g = c.createGain(), lfo = c.createOscillator(), sh = c.createWaveShaper(), dc = c.createConstantSource();
      const curve = new Float32Array(256); for (let i = 0; i < 256; i++) curve[i] = i < 128 ? -1 : 1; sh.curve = curve;
      lfo.type = 'square'; lfo.frequency.value = 1 / per * 2; g.gain.value = 0;
      lfo.connect(sh); const half = c.createGain(); half.gain.value = 0.5; sh.connect(half).connect(g.gain); dc.offset.value = 0.5; dc.connect(g.gain);
      input.connect(g).connect(wet); lfo.start(); dc.start(); n.parts.push(g, lfo, sh, dc, half); n.osc = lfo;
      n.duck = ret.gain; ret.gain.setTargetAtTime(1 - fx.level, t, 0.02);
    }
    outs.forEach(o => wet.connect(o));
    fx.nodes = n;
  }
  function fxTear() {
    const n = fx.nodes; fx.nodes = null; if (!n) return;
    if (n.roll) { n.roll.rollOff(); return; }
    const t = ctx.currentTime;
    n.wet.gain.setTargetAtTime(0, t, fx.type === 'echo' || fx.type === 'reverb' ? 0.6 : 0.02);   // echoes and reverb tail off
    if (n.duck) n.duck.setTargetAtTime(1, t, 0.02);
    try { n.src.disconnect(n.input); } catch { /* ignore */ }
    setTimeout(() => { try { n.wet.disconnect(); n.osc?.stop(); n.parts.forEach(p => p.disconnect?.()); } catch { /* ignore */ } }, 4000);
  }
  function setFx(k, v) {
    fx[k] = v;
    if (k === 'level' && fx.nodes && !fx.nodes.roll) { const t = ctx.currentTime; fx.nodes.wet.gain.setTargetAtTime(v, t, 0.02); if (fx.nodes.duck) fx.nodes.duck.setTargetAtTime(1 - v, t, 0.02); }
    else if (fx.on) fxBuild(); else fxTear();
    emit('fx', fx);
  }

  /* ---------- recording and the tracklist ---------- */
  let recNode = null, recOn = false, recStart = 0, recT0 = 0;
  const history = [];       // [{ at (s into the set or session), title, artist, bpm, key, path }]
  const hist = { audibleSince: [null, null], logged: [null, null], t0: Date.now() };
  function xfGain(d) { const x = xfPos; if (set.xfCurve === 'sharp') return d.i ? (x > 0.05 ? 1 : x / 0.05) : (x < 0.95 ? 1 : (1 - x) / 0.05); return d.i ? Math.min(1, Math.sin(x * Math.PI / 2) * Math.SQRT2) : Math.min(1, Math.cos(x * Math.PI / 2) * Math.SQRT2); }
  function audible(d) { return d.playing && !d.previewing && d.track && d.mix.fader > 0.05 && xfGain(d) > 0.1; }
  function trackHistory() {
    const now = Date.now();
    decks.forEach(d => {
      const k = d.i, path = d.track?.path;
      if (!audible(d)) { hist.audibleSince[k] = null; return; }
      if (hist.audibleSince[k] == null) hist.audibleSince[k] = { t: now, path };
      if (hist.logged[k] === path) return;
      if (now - hist.audibleSince[k].t >= set.historyAfter * 1000) {
        hist.logged[k] = path;
        const at = recOn ? (hist.audibleSince[k].t - recT0) / 1000 : (hist.audibleSince[k].t - hist.t0) / 1000;
        const e = { at: Math.max(0, at), title: d.track.title || '', artist: d.track.artist || '', bpm: d.track.bpm, key: d.track.key, path, rec: recOn };
        history.push(e); emit('history', e);
        try { const all = JSON.parse(localStorage.getItem('st-djc-history') || '[]'); all.push({ ...e, when: now }); localStorage.setItem('st-djc-history', JSON.stringify(all.slice(-500))); } catch { /* ignore */ }
      }
    });
  }
  async function recStartFn() {
    await init();
    if (recOn) return;
    if (!recNode) { recNode = new AudioWorkletNode(ctx, 'st-djrec', { numberOfOutputs: 0 }); recTap.connect(recNode); recNode.port.onmessage = e => { if (e.data.t === 'pcm') api.djRecChunk(e.data.b); else if (e.data.t === 'stopped') recNode._stopped?.(); }; }
    const r = await api.djRecStart({ rate: ctx.sampleRate });
    recOn = true; recStart = performance.now(); recT0 = Date.now();
    // whatever is already playing counts from the first second
    decks.forEach(d => { hist.logged[d.i] = null; if (audible(d)) hist.audibleSince[d.i] = { t: recT0, path: d.track.path }; });
    history.length = 0;
    recNode.port.postMessage('start'); emit('rec', { on: true, file: r.file });
  }
  async function recStopFn() {
    if (!recOn) return null;
    trackHistory();
    // a track that was playing when you stopped counts even if it was on for less than the threshold
    decks.forEach(d => { const a = hist.audibleSince[d.i]; if (a && hist.logged[d.i] !== a.path && d.track) history.push({ at: (a.t - recT0) / 1000, title: d.track.title, artist: d.track.artist, bpm: d.track.bpm, key: d.track.key, path: d.track.path, rec: true }); });
    await new Promise(res => { recNode._stopped = res; recNode.port.postMessage('stop'); setTimeout(res, 1500); });
    recOn = false;
    const tracks = history.filter(h => h.rec).sort((a, b) => a.at - b.at);
    const out = await api.djRecStop({ tracks, mp3: set.recMp3, title: `Showtrove set ${new Date().toLocaleDateString()}` });
    emit('rec', { on: false, out, tracks });
    return out;
  }
  const recElapsed = () => recOn ? (performance.now() - recStart) / 1000 : 0;

  let followT = 0, histT = 0;
  function start() { ctx?.resume(); clearInterval(followT); followT = setInterval(() => decks.forEach(d => d.follow()), 50); clearInterval(histT); histT = setInterval(trackHistory, 500); }
  function stop() { clearInterval(followT); clearInterval(histT); if (recOn) recStopFn(); fx.on = false; fxTear(); decks.forEach(d => d.playing && d.pause()); }
  return {
    init, decks, master, setMaster, setXf, get xf() { return xfPos; }, mixer, setMixer, masterLevel, set, setSetting, DEF, outputs, route, phonesState,
    on: f => { listeners.add(f); return () => listeners.delete(f); }, grids, saveGrid, start, fx, FXTYPES, setFx, recStart: recStartFn, recStop: recStopFn, get recording() { return recOn; }, recElapsed, history, stop, get ctx() { return ctx; }, get recTap() { return recTap; }, detectBeat
  };
})();
window.DJE = DJE;

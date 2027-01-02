/* One DJ deck on the audio thread: the whole track sits in memory, so it can play at any speed, backwards,
   be scratched, loop to the exact sample, and keep a hidden "slip" position running underneath. */
class Deck extends AudioWorkletProcessor {
  constructor() {
    super();
    this.L = null; this.R = null; this.n = 0;
    this.pos = 0; this.slip = 0; this.slipOn = false; this.slipping = false;
    this.rate = 1; this.playing = false; this.rev = false;
    this.scratch = null;            // rate set by the jog while it's held (vinyl mode)
    this.bend = 0;                  // temporary nudge from the jog edge or pitch-bend keys
    this.loop = null;               // { a, b } in samples
    this.gain = 0; this.tick = 0;
    this.port.onmessage = e => this.msg(e.data);
  }
  msg(m) {
    switch (m.t) {
      case 'load': this.L = m.L; this.R = m.R || m.L; this.n = this.L.length; this.pos = this.slip = 0; this.playing = false; this.loop = null; break;
      case 'play': this.playing = true; break;
      case 'pause': this.playing = false; break;
      case 'seek': this.pos = Math.max(0, Math.min(this.n - 1, m.pos)); if (!this.slipping) this.slip = this.pos; break;
      case 'rate': this.rate = m.v; break;
      case 'bend': this.bend = m.v; break;
      case 'rev': this.rev = m.v; break;
      case 'scratch': if (m.v == null) { this.scratch = null; this.endSlip(); } else { if (this.scratch == null && this.slipOn) { this.slipping = true; this.slip = this.pos; } this.scratch = m.v; } break;
      case 'loop': this.loop = m.v ? { a: m.v.a, b: m.v.b } : null; if (!m.v) this.endSlip(); else if (this.slipOn && !this.slipping) { this.slipping = true; this.slip = this.pos; } break;
      case 'slip': this.slipOn = m.v; if (!m.v) this.endSlip(); break;
      case 'unload': this.L = this.R = null; this.n = 0; this.playing = false; break;
    }
  }
  endSlip() { if (this.slipping) { this.slipping = false; this.pos = this.slip; } }
  process(_in, outputs) {
    const out = outputs[0], oL = out[0], oR = out[1] || out[0], len = oL.length;
    const L = this.L, R = this.R, n = this.n;
    if (!L || !n) { oL.fill(0); if (oR !== oL) oR.fill(0); return true; }
    const moving = this.scratch != null || this.playing;
    const base = this.scratch != null ? this.scratch : (this.playing ? (this.rev ? -1 : 1) * (this.rate + this.bend) : 0);
    const want = moving ? 1 : 0;
    const slipRate = this.playing ? this.rate : 0;
    for (let i = 0; i < len; i++) {
      this.gain += (want - this.gain) * 0.01;               // ~2 ms fade on start/stop: no clicks
      let p = this.pos;
      if (p < 0) p = 0; else if (p > n - 2) p = n - 2;
      const i0 = p | 0, f = p - i0, im = i0 > 0 ? i0 - 1 : 0, i2 = i0 + 1, i3 = i0 + 2 < n ? i0 + 2 : i2;
      // cubic (Catmull-Rom) interpolation
      const cl = L[i0] + 0.5 * f * (L[i2] - L[im] + f * (2 * L[im] - 5 * L[i0] + 4 * L[i2] - L[i3] + f * (3 * (L[i0] - L[i2]) + L[i3] - L[im])));
      const cr = R === L ? cl : R[i0] + 0.5 * f * (R[i2] - R[im] + f * (2 * R[im] - 5 * R[i0] + 4 * R[i2] - R[i3] + f * (3 * (R[i0] - R[i2]) + R[i3] - R[im])));
      oL[i] = cl * this.gain; oR[i] = cr * this.gain;
      if (moving) {
        this.pos += base;
        if (this.loop && this.scratch == null && base > 0 && this.pos >= this.loop.b) this.pos = this.loop.a + (this.pos - this.loop.b);
        if (this.pos >= n - 1) { this.pos = n - 1; if (this.playing && base > 0) { this.playing = false; this.port.postMessage({ t: 'end' }); } }
        if (this.pos < 0) this.pos = 0;
      }
      if (this.slipping) this.slip = Math.min(n - 1, this.slip + slipRate);
    }
    if (++this.tick % 6 === 0) this.port.postMessage({ t: 'pos', pos: this.pos, slip: this.slipping ? this.slip : null, playing: this.playing, time: currentTime });
    return true;
  }
}
registerProcessor('st-djdeck', Deck);

/* Master output: a look-ahead limiter so the mix never clips, plus level meters for master */
class Limit extends AudioWorkletProcessor {
  constructor() { super(); this.prev = [new Float32Array(128), new Float32Array(128)]; this.g = 1; this.ceil = 0.97; this.on = true; this.port.onmessage = e => { this.on = e.data.on; }; }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    if (!inp || !inp.length) return true;
    const a = inp[0], b = inp[1] || inp[0], pa = this.prev[0], pb = this.prev[1], len = a.length, L = out[0], R = out[1];
    let pk = 0, pk2 = 0;
    for (let i = 0; i < len; i++) { pk = Math.max(pk, Math.abs(pa[i]), Math.abs(pb[i])); pk2 = Math.max(pk2, Math.abs(a[i]), Math.abs(b[i])); }
    const need = this.on ? Math.min(1, this.ceil / (pk || 1e-9), this.ceil / (pk2 || 1e-9)) : 1;
    const g0 = this.g, g1 = need < g0 ? need : g0 + (need - g0) * 0.02, c = this.on ? this.ceil : 4;
    for (let i = 0; i < len; i++) {
      const g = g0 + (g1 - g0) * (i + 1) / len;
      let x = pa[i] * g, y = pb[i] * g;
      x = x > c ? c : x < -c ? -c : x; y = y > c ? c : y < -c ? -c : y;
      L[i] = x; if (R) R[i] = y;
    }
    this.g = g1; pa.set(a); pb.set(b);
    return true;
  }
}
registerProcessor('st-djlimit', Limit);

/* Set recorder: master output → 16-bit stereo, sent to the main thread about every half second */
class Rec extends AudioWorkletProcessor {
  constructor() { super(); this.on = false; this.buf = new Int16Array(sampleRate); this.n = 0; this.port.onmessage = e => { if (e.data === 'start') { this.on = true; this.n = 0; } else if (e.data === 'stop') { this.flush(); this.on = false; this.port.postMessage({ t: 'stopped' }); } }; }
  flush() { if (!this.n) return; const out = this.buf.slice(0, this.n); this.port.postMessage({ t: 'pcm', b: out.buffer }, [out.buffer]); this.n = 0; }
  process(inputs) {
    const inp = inputs[0]; if (!this.on || !inp || !inp.length) return true;
    const a = inp[0], b = inp[1] || inp[0];
    for (let i = 0; i < a.length; i++) {
      const l = Math.max(-1, Math.min(1, a[i])), r = Math.max(-1, Math.min(1, b[i]));
      this.buf[this.n++] = l < 0 ? l * 32768 : l * 32767; this.buf[this.n++] = r < 0 ? r * 32768 : r * 32767;
      if (this.n >= this.buf.length) this.flush();
    }
    return true;
  }
}
registerProcessor('st-djrec', Rec);

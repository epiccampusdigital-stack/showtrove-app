/* Showtrove's own downmix: any channel layout → stereo, with the centre (dialogue) channel weighted by `center`,
   surrounds by `surround` and the subwoofer by `lfe`. For plain stereo, `voice` adds back the middle (where speech sits).
   Web Audio order for 5.1 is L R C LFE SL SR, and 7.1 adds BL BR. */
class Downmix extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'center', defaultValue: 1, minValue: 0, maxValue: 4 },
      { name: 'surround', defaultValue: 0.7, minValue: 0, maxValue: 2 },
      { name: 'lfe', defaultValue: 0.3, minValue: 0, maxValue: 2 },
      { name: 'voice', defaultValue: 0, minValue: 0, maxValue: 2 },
    ];
  }
  process(inputs, outputs, p) {
    const inp = inputs[0], out = outputs[0], L = out[0], R = out[1];
    if (!inp || !inp.length) return true;
    const n = inp.length, len = L.length;
    const c = 0.7071 * p.center[0], s = p.surround[0], lf = 0.5 * p.lfe[0], vo = p.voice[0];
    if (n === 1) { const m = inp[0]; for (let i = 0; i < len; i++) { L[i] = m[i]; R[i] = m[i]; } }
    else if (n === 2) {
      const a = inp[0], b = inp[1];
      for (let i = 0; i < len; i++) { const m = (a[i] + b[i]) * 0.5 * vo; L[i] = a[i] + m; R[i] = b[i] + m; }
    } else {
      const fl = inp[0], fr = inp[1], fc = inp[2], lo = inp[3], sl = inp[4], sr = inp[5], bl = inp[6], br = inp[7];
      for (let i = 0; i < len; i++) {
        const ctr = fc ? fc[i] * c : 0, sub = lo ? lo[i] * lf : 0;
        L[i] = fl[i] + ctr + sub + (sl ? sl[i] * s : 0) + (bl ? bl[i] * s * 0.8 : 0);
        R[i] = fr[i] + ctr + sub + (sr ? sr[i] * s : 0) + (br ? br[i] * s * 0.8 : 0);
      }
    }
    return true;
  }
}
registerProcessor('st-downmix', Downmix);

/* Look-ahead limiter: the output runs one block (128 samples, ~3 ms) behind, so the gain is already down before a peak
   arrives. Fast to duck, slow to recover (~150 ms), and a final per-sample guard so nothing can pass the ceiling. */
class Limiter extends AudioWorkletProcessor {
  constructor() { super(); this.prev = [new Float32Array(128), new Float32Array(128)]; this.g = 1; this.ceil = 0.95; }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    if (!inp || inp.length < 1) return true;
    const a = inp[0], b = inp[1] || inp[0], len = a.length, pa = this.prev[0], pb = this.prev[1];
    let pkPrev = 0, pkCur = 0;
    for (let i = 0; i < len; i++) { pkPrev = Math.max(pkPrev, Math.abs(pa[i]), Math.abs(pb[i])); pkCur = Math.max(pkCur, Math.abs(a[i]), Math.abs(b[i])); }
    const need = Math.min(1, this.ceil / (pkPrev || 1e-9), this.ceil / (pkCur || 1e-9) * 1.02);
    const g0 = this.g, g1 = need < g0 ? need : g0 + (need - g0) * 0.018;
    const L = out[0], R = out[1], c = this.ceil;
    for (let i = 0; i < len; i++) {
      const g = g0 + (g1 - g0) * (i + 1) / len;
      let x = pa[i] * g, y = pb[i] * g;
      if (x > c) x = c; else if (x < -c) x = -c;
      if (y > c) y = c; else if (y < -c) y = -c;
      L[i] = x; if (R) R[i] = y;
    }
    this.g = g1;
    pa.set(a); pb.set(b);
    return true;
  }
}
registerProcessor('st-limiter', Limiter);

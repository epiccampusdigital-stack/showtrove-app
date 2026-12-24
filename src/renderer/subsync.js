/* Line subtitles up with the dialogue. cues: [{s, e}] in seconds; map: speech values (0–255) every `step` seconds.
   Tries every shift up to ±3 minutes and the usual frame-rate mix-ups (23.976 vs 24 vs 25), and keeps the best,
   but only when it clearly beats the rest. Returns { offset, ratio, confident, gain }: show a cue at s × ratio + offset. */
(function (root) {
  const RATIOS = [1, 25 / 23.976, 23.976 / 25, 24 / 23.976, 23.976 / 24, 25 / 24, 24 / 25];
  function sync(cues, map, step = 0.1, maxShift = 180) {
    const n = map.length;
    if (!n || cues.length < 8) return { offset: 0, ratio: 1, confident: false, gain: 0 };
    let mean = 0; for (let i = 0; i < n; i++) mean += map[i]; mean /= n;
    const P = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) P[i + 1] = P[i] + (map[i] - mean) / 255;
    const at = i => P[i < 0 ? 0 : i > n ? n : i];
    const K = Math.round(maxShift / step);
    let best = { score: -Infinity }, baseline = 0;
    for (const r of RATIOS) {
      const S = cues.map(c => Math.round(c.s * r / step)), E = cues.map(c => Math.round(c.e * r / step));
      const scores = new Float64Array(2 * K + 1);
      for (let k = -K; k <= K; k++) {
        let sc = 0;
        for (let j = 0; j < S.length; j++) sc += at(E[j] + k) - at(S[j] + k);
        scores[k + K] = sc;
      }
      if (r === 1) baseline = scores[K];
      let bi = 0; for (let i = 1; i < scores.length; i++) if (scores[i] > scores[bi]) bi = i;
      // how far the peak stands out from all other shifts
      let m = 0; for (const x of scores) m += x; m /= scores.length;
      let v = 0; for (const x of scores) v += (x - m) ** 2; const sd = Math.sqrt(v / scores.length) || 1;
      if (scores[bi] > best.score) best = { score: scores[bi], k: bi - K, ratio: r, z: (scores[bi] - m) / sd };
    }
    const total = cues.reduce((a, c) => a + (c.e - c.s), 0) / step || 1;
    return { offset: Math.round(best.k * step * 100) / 100, ratio: best.ratio, confident: best.z > 4 && best.score > baseline, gain: (best.score - baseline) / total, z: best.z };
  }
  const api = { sync, RATIOS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SubSync = api;
})(typeof window !== 'undefined' ? window : globalThis);

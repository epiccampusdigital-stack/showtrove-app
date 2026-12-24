/* Read along: line an audiobook's transcript up with the same book's EPUB text.
   The transcript comes from the offline speech-to-text, so words can be wrong or missing. We find runs of three words
   that appear in both, vote on where each spoken sentence sits in the book, and keep only places that move forward.
   Result per audio file: [{ s: seconds, w: word index in the book }] — enough to go from a time to a paragraph and back. */
(function (root) {
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[’‘`]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/'/g, '').split(/\s+/).filter(Boolean);

  // blocks: [{ id, text }] in reading order → words with the block each belongs to
  function bookWords(blocks) {
    const words = [], blockOf = [], start = new Map();
    blocks.forEach((b, i) => { start.set(b.id, words.length); for (const w of norm(b.text)) { words.push(w); blockOf.push(i); } });
    return { words, blockOf, start, ids: blocks.map(b => b.id) };
  }

  function align(book, parts) {
    const W = book.words, idx = new Map();
    for (let i = 0; i + 2 < W.length; i++) {
      const k = W[i] + ' ' + W[i + 1] + ' ' + W[i + 2];
      const a = idx.get(k); if (!a) idx.set(k, [i]); else if (a.length < 12) a.push(i);
    }
    const out = {};
    let c = 0, anchored = false;
    for (const part of parts) {
      const rows = out[part.path] = [];
      for (const seg of part.segs || []) {
        const T = norm(seg.t); if (T.length < 3) continue;
        const ests = [];
        for (let j = 0; j + 2 < T.length; j++) {
          const hits = idx.get(T[j] + ' ' + T[j + 1] + ' ' + T[j + 2]); if (!hits) continue;
          for (const p of hits) { const e = p - j; if (!anchored || (e >= c - 400 && e <= c + 25000)) ests.push(e); }
        }
        if (!ests.length) continue;
        ests.sort((a, b) => a - b);
        // the estimate with the most other estimates within ±4 words
        let best = null, bestN = 0;
        for (let i = 0, lo = 0; i < ests.length; i++) {
          while (ests[i] - ests[lo] > 8) lo++;
          if (i - lo + 1 > bestN) { bestN = i - lo + 1; best = ests[Math.floor((lo + i) / 2)]; }
        }
        const need = anchored ? (T.length < 8 ? 1 : 2) : 3;
        if (bestN < need) continue;
        if (anchored && best < c - 400) continue;
        rows.push({ s: seg.s, w: Math.max(0, best) });
        c = Math.max(c, best + Math.floor(T.length * 0.8)); anchored = true;
      }
    }
    return out;
  }

  // time in one audio file → word index (between two known points it moves at an even pace)
  function wordAt(map, path, t) {
    const r = map[path]; if (!r?.length) return -1;
    let lo = 0, hi = r.length - 1, i = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (r[m].s <= t) { i = m; lo = m + 1; } else hi = m - 1; }
    if (i < 0) return -1;
    const a = r[i], b = r[i + 1];
    if (b && b.w > a.w && b.s > a.s && b.s - a.s < 90) return a.w + (Math.min(t, b.s) - a.s) / (b.s - a.s) * (b.w - a.w);
    return a.w;
  }
  // word index → { path, t }: the last known point at or before it, moved on at that stretch's pace
  function timeAt(map, order, w) {
    let best = null;
    for (const path of order) {
      const r = map[path] || [];
      for (let i = 0; i < r.length; i++) {
        if (r[i].w > w) break;
        best = { path, a: r[i], b: r[i + 1] };
      }
    }
    if (!best) return null;
    const { a, b } = best;
    const rate = b && b.w > a.w && b.s - a.s < 90 ? (b.s - a.s) / (b.w - a.w) : 0.4;
    return { path: best.path, t: Math.max(0, a.s + (w - a.w) * rate) };
  }

  // does this audiobook look like the same book as this EPUB?
  function sameBook(a, b) {
    const t = s => norm(String(s || '').replace(/\(.*?\)|\[.*?\]/g, '').replace(/\b(unabridged|abridged|audiobook|a novel|narrated by.*)$/i, ''))
      .filter(w => !['the', 'a', 'an', 'of', 'and', 'book', 'vol', 'volume'].includes(w));
    const A = new Set(t(a.title)), B = new Set(t(b.title));
    if (!A.size || !B.size) return 0;
    let n = 0; for (const x of A) if (B.has(x)) n++;
    const title = n / Math.min(A.size, B.size);
    const au = a.author && b.author ? (norm(a.author).some(x => x.length > 2 && norm(b.author).includes(x)) ? 1 : 0) : 0.5;
    return title * (0.7 + 0.3 * au);
  }

  const api = { norm, bookWords, align, wordAt, timeAt, sameBook };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ReadAlong = api;
})(typeof window !== 'undefined' ? window : globalThis);

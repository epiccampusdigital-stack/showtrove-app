/* Your year in review: hours watched, what you watched most, your genres, your biggest binge day,
   your longest streak and when you like to watch — plus a card to share.
   Counts come from the watch log (from version 1.9.1 on). Earlier viewing is estimated from where you stopped. */
/* global $, esc, icon, img, toast, api, S, openDetail */
const Stats = (() => {
  const DAY = 864e5;
  const dkey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function fileMap() {
    const m = new Map();
    for (const it of S.allItems || S.items) {
      if (it.type === 'tv') for (const ep of Object.values(it.episodes || {})) m.set(ep.path, { it, ep });
      else for (const f of it.files || []) m.set(f, { it });
    }
    return m;
  }
  function gather(log) {
    // { 'YYYY-MM-DD': { s, f: {file: sec}, h: [24], est } }
    const days = {};
    for (const [k, d] of Object.entries(log.days || {})) days[k] = { s: d.s, f: { ...d.f }, h: d.h.slice(), est: false };
    // Before the log existed: count what you got through in each file, on the day you last watched it
    for (const [file, p] of Object.entries(S.progress || {})) {
      if (!p?.at || p.at >= (log.since || Date.now()) || !p.dur) continue;
      const sec = p.pos / p.dur > 0.9 ? p.dur : p.pos; if (sec < 120) continue;
      const k = dkey(new Date(p.at)), d = days[k] ||= { s: 0, f: {}, h: Array(24).fill(0), est: true };
      d.s += sec; d.f[file] = (d.f[file] || 0) + sec; d.h[new Date(p.at).getHours()] += sec;
    }
    return days;
  }
  function compute(days, year) {
    const fm = fileMap(), keys = Object.keys(days).filter(k => k.startsWith(year + '-')).sort();
    const r = { year, total: 0, activeDays: 0, months: Array(12).fill(0), hours: Array(24).fill(0), titles: new Map(), genres: new Map(), movies: new Set(), eps: new Set(), best: null, streak: { n: 0, from: null, to: null }, est: false };
    let run = 0, runFrom = null, prev = null;
    for (const k of keys) {
      const d = days[k]; if (d.s < 60) continue;
      r.total += d.s; r.activeDays++; r.months[+k.slice(5, 7) - 1] += d.s; d.h.forEach((x, i) => { r.hours[i] += x; }); if (d.est) r.est = true;
      const onDay = new Map();
      for (const [file, sec] of Object.entries(d.f)) {
        const hit = fm.get(file); if (!hit) continue;
        const it = hit.it, t = r.titles.get(it.id) || { it, sec: 0, eps: new Set() };
        t.sec += sec; if (hit.ep) { t.eps.add(file); if (sec > 600) r.eps.add(file); } else if (sec > 1200) r.movies.add(it.id);
        r.titles.set(it.id, t);
        const gs = it.meta?.genres || []; for (const g of gs) r.genres.set(g, (r.genres.get(g) || 0) + sec / gs.length);
        const o = onDay.get(it.id) || { it, sec: 0, n: 0 }; o.sec += sec; if (hit.ep && sec > 600) o.n++; onDay.set(it.id, o);
      }
      if (!r.best || d.s > r.best.s) { const top = [...onDay.values()].sort((a, b) => b.sec - a.sec)[0]; r.best = { day: k, s: d.s, top }; }
      const dt = prev ? Math.round((new Date(k + 'T12:00') - new Date(prev + 'T12:00')) / DAY) : 0;
      run = dt === 1 ? run + 1 : 1; if (run === 1) runFrom = k;
      if (run > r.streak.n) r.streak = { n: run, from: runFrom, to: k };
      prev = k;
    }
    r.top = [...r.titles.values()].sort((a, b) => b.sec - a.sec).slice(0, 5);
    r.topGenres = [...r.genres.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const ph = r.hours.indexOf(Math.max(...r.hours));
    r.persona = !r.total ? '' : ph >= 22 || ph < 4 ? ['Night owl', 'Most of your watching happens after 10 pm'] : ph >= 18 ? ['Evening regular', 'You settle in between 6 and 10 pm'] : ph >= 12 ? ['Afternoon watcher', 'You like an afternoon film'] : ['Early bird', 'You watch before noon — rare'];
    r.peakMonth = r.months.indexOf(Math.max(...r.months));
    return r;
  }
  const H = s => s / 3600;
  const hrs = s => { const h = H(s); return h >= 10 ? Math.round(h).toLocaleString() : h.toFixed(1); };
  const MON = i => new Date(2000, i, 1).toLocaleDateString(undefined, { month: 'short' });
  const niceDay = k => new Date(k + 'T12:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  let el = null, days = null, year = new Date().getFullYear(), R = null;
  async function open(y) {
    const log = await api.watchLog().catch(() => ({ days: {} }));
    days = gather(log);
    const years = [...new Set(Object.keys(days).map(k => +k.slice(0, 4)))].sort((a, b) => b - a);
    if (!years.length) years.push(new Date().getFullYear());
    year = y || (years.includes(year) ? year : years[0]);
    R = compute(days, year);
    el?.remove();
    el = document.createElement('div'); el.className = 'stats-layer'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', `Your ${year} in Showtrove`);
    el.innerHTML = page(R, years, log);
    document.body.append(el);
    el.addEventListener('click', e => {
      if (e.target.closest('[data-sx]')) return close();
      const y2 = e.target.closest('[data-sy]'); if (y2) return open(+y2.dataset.sy);
      if (e.target.closest('[data-share]')) return share();
      const t = e.target.closest('[data-sid]'); if (t) { close(); openDetail(t.dataset.sid); }
    });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    el.tabIndex = -1; el.focus();
  }
  function close() { el?.remove(); el = null; }
  function page(r, years, log) {
    const maxM = Math.max(1, ...r.months), maxG = Math.max(1, ...r.topGenres.map(g => g[1]));
    const poster = it => it.meta?.poster ? `<img src="${img(it.meta.poster)}" alt="" loading="lazy">` : `<span class="st-noart">${esc((it.meta?.title || it.title)[0])}</span>`;
    const empty = !r.total;
    return `<div class="st-wrap">
      <header class="st-top"><div class="st-years" role="tablist">${years.map(y => `<button role="tab" data-sy="${y}" aria-selected="${y === r.year}" class="${y === r.year ? 'on' : ''}">${y}</button>`).join('')}</div>
        <span style="flex:1"></span>${empty ? '' : `<button class="btn primary sm" data-share>${icon('external')}Share card</button>`}<button class="icon-btn" data-sx aria-label="Close">${icon('x')}</button></header>
      <section class="st-hero"><p class="st-eyebrow">Your ${r.year} in Showtrove</p>
        ${empty ? `<h1>Nothing yet</h1><p class="st-lead">Watch something and it shows up here. Counting started ${new Date(log.since || Date.now()).toLocaleDateString()}.</p>` : `
        <h1><span class="num">${hrs(r.total)}</span> hours</h1>
        <p class="st-lead">That's ${(H(r.total) / 24).toFixed(1)} days of screen time across ${r.activeDays} days, ${r.movies.size} movie${r.movies.size === 1 ? '' : 's'} and ${r.eps.size} episode${r.eps.size === 1 ? '' : 's'}.${r.est ? ' Part of this is estimated from where you stopped, from before counting began.' : ''}</p>`}
      </section>
      ${empty ? '' : `<div class="st-grid">
        <section class="st-card st-wide"><h3>What you watched most</h3><div class="st-top5">${r.top.map((t, i) => `<button class="st-t" data-sid="${esc(t.it.id)}"><span class="st-rank num">${i + 1}</span><span class="st-pos">${poster(t.it)}</span><span class="st-tt"><b>${esc(t.it.meta?.title || t.it.title)}</b><small>${hrs(t.sec)} h${t.eps.size ? ` · ${t.eps.size} episode${t.eps.size === 1 ? '' : 's'}` : ''}</small></span></button>`).join('')}</div></section>
        <section class="st-card"><h3>Your genres</h3>${r.topGenres.map(([g, s]) => `<div class="stg-bar"><span>${esc(g)}</span><i style="--w:${(s / maxG * 100).toFixed(1)}%"></i><em class="num">${hrs(s)} h</em></div>`).join('') || '<p class="hint">Genres appear once titles have details.</p>'}</section>
        <section class="st-card st-binge"><h3>Biggest binge</h3>${r.best ? `<p class="st-big"><span class="num">${hrs(r.best.s)}</span> hours</p><p>${esc(niceDay(r.best.day))}${r.best.top ? ` — mostly ${esc(r.best.top.it.meta?.title || r.best.top.it.title)}${r.best.top.n > 1 ? `, ${r.best.top.n} episodes` : ''}` : ''}</p>` : ''}</section>
        <section class="st-card"><h3>Longest streak</h3><p class="st-big"><span class="num">${r.streak.n}</span> day${r.streak.n === 1 ? '' : 's'} in a row</p>${r.streak.n > 1 ? `<p>${esc(new Date(r.streak.from + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }))} – ${esc(new Date(r.streak.to + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }))}</p>` : ''}</section>
        <section class="st-card"><h3>${esc(r.persona[0])}</h3><p>${esc(r.persona[1])}</p><div class="st-clock">${r.hours.map((x, i) => `<i style="--h:${(x / Math.max(1, ...r.hours) * 100).toFixed(0)}%" title="${i}:00"></i>`).join('')}</div><div class="st-clock-l"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div></section>
        <section class="st-card st-two"><h3>Month by month</h3><div class="st-months">${r.months.map((x, i) => `<div class="st-m ${i === r.peakMonth && x ? 'peak' : ''}"><i style="--h:${(x / maxM * 100).toFixed(1)}%"></i><span>${MON(i)}</span><em class="num">${x ? hrs(x) : ''}</em></div>`).join('')}</div></section>
      </div>`}
    </div>`;
  }

  /* ---------- the share card: 1080 × 1350, drawn on a canvas ---------- */
  async function share() {
    const r = R, W = 1080, Hh = 1350, c = document.createElement('canvas'); c.width = W; c.height = Hh;
    const g = c.getContext('2d');
    const bg = g.createLinearGradient(0, 0, W, Hh); bg.addColorStop(0, '#15131a'); bg.addColorStop(1, '#0b0b0b'); g.fillStyle = bg; g.fillRect(0, 0, W, Hh);
    const load = src => new Promise(res => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
    const posters = await Promise.all(r.top.slice(0, 5).map(t => t.it.meta?.poster ? load(img(t.it.meta.poster)) : null));
    // poster fan across the top
    const pw = 250, ph = 375;
    const mid = (posters.length - 1) / 2;
    posters.forEach((im, i) => {
      if (!im) return;
      const o = i - mid;
      g.save(); g.translate(W / 2 + o * 170, 330 + Math.abs(o) * 24); g.rotate(o * 0.09);
      g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 40; g.shadowOffsetY = 16;
      const rr = (x, y, w, h, rad) => { g.beginPath(); g.roundRect(x, y, w, h, rad); };
      rr(-pw / 2, -ph / 2, pw, ph, 22); g.fillStyle = '#222'; g.fill(); g.shadowColor = 'transparent'; g.clip(); g.drawImage(im, -pw / 2, -ph / 2, pw, ph); g.restore();
    });
    const font = (w, s) => `${w} ${s}px Inter, "Segoe UI", system-ui, sans-serif`;
    g.fillStyle = 'rgba(255,255,255,.6)'; g.font = font(600, 34); g.textAlign = 'left'; g.fillText(`MY ${r.year} IN SHOWTROVE`, 80, 640);
    g.fillStyle = '#fff'; g.font = font(800, 150); g.fillText(`${hrs(r.total)} h`, 72, 790);
    g.font = font(500, 36); g.fillStyle = 'rgba(255,255,255,.75)';
    g.fillText(`${r.movies.size} movies · ${r.eps.size} episodes · ${r.activeDays} days`, 80, 850);
    const row = (y, label, value) => { g.font = font(600, 30); g.fillStyle = 'rgba(255,255,255,.55)'; g.fillText(label, 80, y); g.font = font(700, 44); g.fillStyle = '#fff'; g.fillText(value.length > 34 ? value.slice(0, 33) + '…' : value, 80, y + 54); };
    row(950, 'MOST WATCHED', r.top[0] ? (r.top[0].it.meta?.title || r.top[0].it.title) : '—');
    row(1070, 'TOP GENRE', r.topGenres[0]?.[0] || '—');
    g.textAlign = 'right';
    g.font = font(600, 30); g.fillStyle = 'rgba(255,255,255,.55)'; g.fillText('LONGEST STREAK', W - 80, 950); g.fillText('I AM A', W - 80, 1070);
    g.font = font(700, 44); g.fillStyle = '#fff'; g.fillText(`${r.streak.n} days`, W - 80, 1004); g.fillText(r.persona[0] || '', W - 80, 1124);
    g.textAlign = 'left'; g.font = font(700, 32); g.fillStyle = '#A6FF00'; g.fillText('showtrove', 80, 1270);
    const url = c.toDataURL('image/png');
    const pv = document.createElement('div'); pv.className = 'st-share'; pv.innerHTML = `<div class="st-share-card"><img src="${url}" alt="Your ${r.year} card"><div class="st-share-btns"><button class="btn quiet" data-c="close">Close</button><button class="btn" data-c="copy">Copy</button><button class="btn primary" data-c="save">Save image</button></div></div>`;
    document.body.append(pv);
    pv.addEventListener('click', async e => {
      const b = e.target.closest('[data-c]'); if (!b && e.target !== pv) return;
      const k = b?.dataset.c || 'close';
      if (k === 'close') pv.remove();
      if (k === 'copy') { try { const bin = atob(url.split(',')[1]), blob = new Blob([Uint8Array.from(bin, ch => ch.charCodeAt(0))], { type: 'image/png' }); await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); toast('Card copied. Paste it into WhatsApp or Instagram'); } catch { toast('Couldn\'t copy the picture. Use Save image instead'); } }
      if (k === 'save') { const f = await api.saveImage(url, `Showtrove ${r.year}.png`).catch(() => null); if (f) toast('Saved'); }
    });
  }
  return { open, close, compute, gather };
})();
window.Stats = Stats;

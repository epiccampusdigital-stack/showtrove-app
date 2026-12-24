/* Books: EPUB, comics and manga. A bookshelf or gallery of covers, and a reader with real page turns. */
/* global api, $, $$, esc, icon, toast, S, A, artHtml, rerender */

const RD = { view: (() => { try { return localStorage.getItem('st-rd-view') || 'shelf'; } catch { return 'shelf'; } })(), filter: 'all', q: '', books: [], folders: [], progress: {}, loaded: false, loading: false };
const rdKind = b => (b.kind === 'epub' ? 'book' : 'comic');
const rdPct = b => { const p = RD.progress[b.id]; return p && p.frac ? Math.min(1, p.frac) : 0; };

async function rdLoad(scan = false) {
  if (RD.loading) return;
  RD.loading = true;
  try { Object.assign(RD, await api.readState(scan), { loaded: true }); } catch { RD.loaded = true; }
  RD.loading = false;
  if (S.view === 'books' && A.booksTab === 'read' && !Reader.open) rerender();
}
const rdNorm = x => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/* ================= Library ================= */
function booksTabs() {
  return `<div class="chips books-tabs" role="tablist"><button class="chip" data-btab="listen" aria-pressed="${A.booksTab !== 'read'}">${icon('headphones') || ''}Audiobooks</button><button class="chip" data-btab="read" aria-pressed="${A.booksTab === 'read'}">${icon('book')}Books</button></div>`;
}
function rdCover(b, cls = '') {
  return b.cover ? `<img class="${cls}" src="cv://rcover/${encodeURIComponent(b.cover)}" alt="" loading="lazy" decoding="async">`
    : `<span class="rd-nocover" style="--h:${(b.title.length * 37) % 360}"><b>${esc(b.title)}</b><small>${esc(b.author || '')}</small></span>`;
}
function rdBookBtn(b, i, shelf) {
  const p = rdPct(b);
  const tag = b.kind === 'cbr' || b.kind === 'pdf' ? `<span class="rd-tag">${b.kind.toUpperCase()}</span>` : '';
  return `<button class="${shelf ? 'bshelf-book' : 'acard rd-card'}" data-rbook="${esc(b.id)}" style="--i:${Math.min(i, 24)}" aria-label="${esc(b.title)}${b.author ? ' by ' + esc(b.author) : ''}">
    <span class="${shelf ? 'sb-cover' : 'aart rd-art'}">${rdCover(b)}${tag}${p > 0 ? `<span class="rd-prog"><i style="transform:scaleX(${p})"></i></span>` : ''}</span>
    ${shelf ? '' : `<b>${esc(b.title)}</b><small>${esc(b.author || (b.pages ? b.pages + (rdKind(b) === 'comic' ? ' pages' : ' chapters') : ''))}</small>`}</button>`;
}
function readHtml() {
  if (!RD.loaded) { rdLoad(true); return `<div class="page audio-page"><div class="page-head"><h1>Books</h1>${booksTabs()}</div><div class="scan-note"><span class="pl-spinner on"></span>Opening your library…</div></div>`; }
  const head = `<div class="page-head"><h1>Books</h1><span class="count">${RD.books.length ? `${RD.books.length} title${RD.books.length > 1 ? 's' : ''}` : ''}</span>
    <span class="ph-actions"><button class="btn ghost sm" data-radd>${icon('folder')}Add folder</button>${RD.books.length ? `<button class="btn ghost sm" data-rrescan title="Look for new files">${icon('refresh') || ''}Refresh</button>` : ''}</span></div>`;
  if (!RD.books.length) {
    return `<div class="page audio-page">${head}${booksTabs()}<div class="audio-empty"><div class="ae-art">${icon('book')}</div><h1>Your reading shelf</h1>
      <p>Add a folder with EPUB books, comics (.cbz) or manga as folders of pages. Showtrove shows the covers on a bookshelf, remembers your page, and turns pages like a real book.</p>
      <button class="btn primary" data-radd>${icon('folder')}Add a books folder</button></div></div>`;
  }
  const q = rdNorm(RD.q).split(' ').filter(Boolean);
  const list = RD.books.filter(b => (RD.filter === 'all' || rdKind(b) === RD.filter) && q.every(w => rdNorm(b.title + ' ' + b.author).includes(w)));
  const going = RD.books.filter(b => RD.progress[b.id]?.frac > 0 && RD.progress[b.id].frac < 0.98).sort((a, b) => RD.progress[b.id].at - RD.progress[a.id].at).slice(0, 8);
  const chip = (k, l) => `<button class="chip" data-rfilter="${k}" aria-pressed="${RD.filter === k}">${l}</button>`;
  return `<div class="page audio-page reading-page">${head}
    <div class="toolbar">${booksTabs()}<div class="chips">${chip('all', 'All')}${chip('book', 'Books')}${chip('comic', 'Comics and manga')}</div>
      <div class="rd-viewtoggle" role="group" aria-label="View"><button class="chip" data-rview="shelf" aria-pressed="${RD.view === 'shelf'}">${icon('book')}Bookshelf</button><button class="chip" data-rview="grid" aria-pressed="${RD.view === 'grid'}">${icon('grid') || ''}Gallery</button></div></div>
    <label class="music-search">${icon('search')}<input type="search" id="rQ" placeholder="Search your books" value="${esc(RD.q)}" spellcheck="false" autocomplete="off"></label>
    ${going.length && !RD.q ? `<h2 class="row-title grid-title">Continue reading</h2><div class="bshelf-wrap"><div class="bshelf">${going.map((b, i) => rdBookBtn(b, i, true)).join('')}</div></div>` : ''}
    <h2 class="row-title grid-title">Library</h2>
    <div id="rBody">${rdBody(list)}</div></div>`;
}
function rdBody(list) {
  if (!list.length) return `<div class="inline-empty"><h2>Nothing matches</h2><p>Try another word, or switch the filter.</p></div>`;
  return RD.view === 'grid' ? `<div class="agrid">${list.map((b, i) => rdBookBtn(b, i, false)).join('')}</div>`
    : `<div class="bshelf-wrap"><div class="bshelf">${list.map((b, i) => rdBookBtn(b, i, true)).join('')}</div></div>`;
}
function bindRead(main) {
  $$('[data-btab]', main).forEach(b => b.onclick = () => { A.booksTab = b.dataset.btab; A.book = null; rerender(true); });
  $$('[data-radd]', main).forEach(b => b.onclick = async () => { const st = await api.readAddFolder(); Object.assign(RD, st, { loaded: true }); rerender(); });
  $$('[data-rrescan]', main).forEach(b => b.onclick = async () => { b.disabled = true; await rdLoad(true); rerender(); toast('Library updated'); });
  $$('[data-rfilter]', main).forEach(b => b.onclick = () => { RD.filter = b.dataset.rfilter; rerender(); });
  $$('[data-rview]', main).forEach(b => b.onclick = () => { RD.view = b.dataset.rview; try { localStorage.setItem('st-rd-view', RD.view); } catch { /* ignore */ } rerender(); });
  const q = $('#rQ', main);
  if (q) { let t = 0; q.oninput = () => { RD.q = q.value; clearTimeout(t); t = setTimeout(() => { rerender(); const n = $('#rQ'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 120); }; }
  $$('[data-rbook]', main).forEach(b => b.onclick = () => Reader.openBook(b.dataset.rbook));
}

/* ================= Reader ================= */
const Reader = (() => {
  const SET_KEY = 'st-read-set';
  const conf = Object.assign({ theme: 'paper', fs: 19, mode: 'spread' }, (() => { try { return JSON.parse(localStorage.getItem(SET_KEY) || '{}'); } catch { return {}; } })());
  const saveConf = () => { try { localStorage.setItem(SET_KEY, JSON.stringify(conf)); } catch { /* ignore */ } };
  const THEMES = ['paper', 'sepia', 'night'];
  const enc = p => p.split('/').map(encodeURIComponent).join('/');
  let L = null, R = null;              // the open reader and its state
  const api_ = { open: false };

  async function openBook(id, opts = {}) {
    const meta = RD.books.find(b => b.id === id); if (!meta) return;
    if (meta.kind === 'cbr' || meta.kind === 'pdf') { try { const r = await api.readOpen(id); if (r?.kind === 'external') toast('Opened in your PDF viewer'); } catch (e) { toast(clean(e)); } return; }
    let d; try { d = await api.readOpen(id); } catch (e) { return toast(clean(e)); }
    close(true);
    const saved = RD.progress[id] || {};
    R = { id, meta, d, opts, img: d.kind === 'pages', rtl: saved.rtl ?? /manga|\brtl\b/i.test(meta.title + ' ' + meta.path), busy: false, spreadEff: false, state: null, chHtml: new Map(), cols: new Map(), ratio: 0.7, token: 0, saved, ui: true };
    document.body.classList.add('reading-open');
    L = document.createElement('div'); L.id = 'readerLayer'; L.className = `reader theme-${conf.theme}`;
    L.innerHTML = `
      <header class="rd-top"><button class="rd-btn rd-back" data-rd="close" title="Back to your library (Esc)">${icon('left')}<span>Library</span></button>
        <h2 class="rd-title">${esc(meta.title)}</h2>
        <div class="rd-tools">
          ${R.img ? '' : `<button class="rd-btn rd-ico" data-rd="toc" title="Contents (C)">${icon('list') || 'Contents'}<span>Contents</span></button><button class="rd-btn rd-ico" data-rd="fsm" title="Smaller text (-)">A−</button><button class="rd-btn rd-ico" data-rd="fsp" title="Larger text (+)">A+</button>`}
          <button class="rd-btn rd-ico" data-rd="theme" title="Page colour (T)">${icon('sun') || 'Theme'}<span data-rd-theme>${conf.theme}</span></button>
          <button class="rd-btn rd-ico" data-rd="mode" title="One page or two (M)"><span data-rd-mode></span></button>
          ${R.img ? `<button class="rd-btn rd-ico" data-rd="rtl" title="Reading direction (D)"><span data-rd-rtl></span></button>` : ''}
          ${R.img ? '' : `<button class="rd-btn rd-ico rd-listen" data-rd="listen" hidden title="Read along with the audiobook (L)">${icon('headphones')}<span>Listen</span></button>`}
          <button class="rd-btn rd-ico" data-rd="full" title="Full screen (F)">${icon('full')}</button>
        </div></header>
      <main class="rd-stage"><button class="rd-nav rd-prev" data-rd="L" aria-label="Previous page"></button>
        <div class="rd-book"><div class="rd-spread"><div class="rd-page rd-L"></div><div class="rd-page rd-R"></div><div class="rd-gutter"></div></div></div>
        <button class="rd-nav rd-next" data-rd="R" aria-label="Next page"></button></main>
      <footer class="rd-bottom"><span class="num rd-pos" id="rdPos"></span><input type="range" id="rdSlider" min="0" max="1000" value="0" aria-label="Where you are in the book"><span class="rd-where" id="rdWhere"></span></footer>
      <aside class="rd-toc" hidden><h3>Contents</h3><div class="rd-toc-list"></div></aside>
      <div class="rd-measure" aria-hidden="true"></div>`;
    document.body.append(L);
    api_.open = true; Reader.open = true;
    L.addEventListener('click', onClick);
    const sl = $('#rdSlider', L);
    sl.oninput = () => { $('#rdWhere', L).textContent = ''; };
    sl.onchange = () => seekFrac(+sl.value / 1000);
    L.addEventListener('wheel', onWheel, { passive: true });
    let sx = 0; L.addEventListener('pointerdown', e => { sx = e.clientX; }); L.addEventListener('pointerup', e => { const dx = e.clientX - sx; if (Math.abs(dx) > 70 && e.target.closest('.rd-book')) go((dx < 0) !== R.rtl ? 1 : -1); });
    R.ro = new ResizeObserver(() => { clearTimeout(R.rt); R.rt = setTimeout(relayout, 140); }); R.ro.observe($('.rd-stage', L));
    setUi();
    if (R.img) { const im = new Image(); im.onload = () => { R.ratio = Math.max(.45, Math.min(1.1, im.naturalWidth / im.naturalHeight)); start(); }; im.onerror = start; im.src = pageUrl(d.pages[0]); }
    else start();
  }
  const clean = e => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  const pageUrl = name => `cv://book/${R.id}/${enc(name)}`;

  /* ----- sizes ----- */
  function sizes() {
    const st = $('.rd-stage', L), cs = getComputedStyle(st);
    const W = st.clientWidth - 120, H = st.clientHeight - 24;
    const spread = conf.mode === 'spread' && W >= 700;
    const ratio = R.img ? R.ratio : 0.72;
    let h = Math.min(H, (spread ? W / 2 : W) / ratio), w = h * ratio;
    if (!R.img && w > 620) { w = 620; h = Math.min(H, w / ratio); }
    R.spreadEff = spread; R.pw = Math.floor(w); R.ph = Math.floor(h);
    const sp = $('.rd-spread', L);
    sp.style.setProperty('--pw', R.pw + 'px'); sp.style.setProperty('--ph', R.ph + 'px');
    sp.style.width = (spread ? R.pw * 2 : R.pw) + 'px'; sp.style.height = R.ph + 'px';
    sp.classList.toggle('single', !spread);
    void cs;
  }
  const PAD = () => Math.max(20, Math.round(R.pw * 0.085));

  /* ----- state: image comics: s = spread index. EPUB: {ch, col} ----- */
  function spreads() {
    const n = R.d.pages.length;
    if (!R.spreadEff) return R.d.pages.map((_, i) => [i]);
    const out = [[0]]; for (let i = 1; i < n; i += 2) out.push(i + 1 < n ? [i, i + 1] : [i]);
    return out;
  }
  function view(st) {
    if (R.img) {
      const g = R.sp[st.s] || [0], P = i => ({ img: R.d.pages[i], i });
      if (!R.spreadEff) return { L: null, R: P(g[0]) };
      if (g.length === 2) return R.rtl ? { R: P(g[0]), L: P(g[1]) } : { L: P(g[0]), R: P(g[1]) };
      return g[0] === 0 || R.rtl ? { L: null, R: P(g[0]) } : { L: P(g[0]), R: null };
    }
    const cols = R.cols.get(st.ch) || 1;
    if (!R.spreadEff) return { L: null, R: { ch: st.ch, col: st.col } };
    return { L: { ch: st.ch, col: st.col }, R: st.col + 1 < cols ? { ch: st.ch, col: st.col + 1 } : null };
  }
  async function nextState(st, dir) {
    if (R.img) { const s = st.s + dir; return s >= 0 && s < R.sp.length ? { s } : null; }
    const step = R.spreadEff ? 2 : 1, cols = await measure(st.ch);
    if (dir > 0) { if (st.col + step < cols) return { ch: st.ch, col: st.col + step }; return st.ch + 1 < R.d.spine.length ? { ch: st.ch + 1, col: 0 } : null; }
    if (st.col - step >= 0) return { ch: st.ch, col: st.col - step };
    if (st.ch === 0) return null;
    const pc = await measure(st.ch - 1);
    return { ch: st.ch - 1, col: Math.floor((pc - 1) / step) * step };
  }

  /* ----- EPUB chapters: fetch, clean, lay out in columns ----- */
  async function chapter(ch) {
    if (R.chHtml.has(ch)) return R.chHtml.get(ch);
    const p = R.d.spine[ch].path;
    const txt = await (await fetch(`cv://book/${R.id}/${enc(p)}`)).text();
    let doc = new DOMParser().parseFromString(txt, 'application/xhtml+xml');
    if (doc.querySelector('parsererror')) doc = new DOMParser().parseFromString(txt, 'text/html');
    doc.querySelectorAll('script, style, link, meta, title, iframe, object').forEach(n => n.remove());
    const base = p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';
    const resolve = rel => { if (!rel || /^(https?:|data:|cv:|#)/i.test(rel)) return null; const out = []; for (const x of (base + decodeURIComponent(rel.split('#')[0])).split('/')) { if (x === '..') out.pop(); else if (x && x !== '.') out.push(x); } return `cv://book/${R.id}/${enc(out.join('/'))}`; };
    doc.querySelectorAll('img, image').forEach(im => { const a = im.hasAttribute('src') ? 'src' : 'xlink:href'; const u = resolve(im.getAttribute(a) || im.getAttribute('href')); if (u) { im.setAttribute('src', u); im.removeAttribute('width'); im.removeAttribute('height'); } });
    doc.querySelectorAll('svg').forEach(sv => { const im = sv.querySelector('image'); if (im) { const u = resolve(im.getAttribute('xlink:href') || im.getAttribute('href')); const el = document.createElement('img'); if (u) el.src = u; sv.replaceWith(el); } });
    doc.querySelectorAll('[style]').forEach(n => n.removeAttribute('style'));
    doc.querySelectorAll('a[href]').forEach(a => { const h = a.getAttribute('href'); if (!/^https?:/i.test(h)) { a.dataset.rlink = (resolve(h) || '').replace(`cv://book/${R.id}/`, ''); a.removeAttribute('href'); } else a.removeAttribute('href'); });
    // number every paragraph-like block so read-along can find and light it up
    let nb = 0;
    const root_ = doc.body || doc.documentElement;
    root_.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote, dd, dt, figcaption, pre, td, div').forEach(el => {
      if (el.closest('[data-rb]') || !el.textContent.trim()) return;
      if (el.localName === 'div' && el.querySelector('p, div, li, h1, h2, h3, h4, h5, h6, blockquote, table, pre')) return;
      el.setAttribute('data-rb', `${ch}.${nb++}`);
    });
    const html = root_.innerHTML;
    R.chHtml.set(ch, html);
    return html;
  }
  function flowEl(html) {
    const f = document.createElement('div'); f.className = 'rd-flow';
    const pad = PAD(), vw = R.pw - 2 * pad, vh = R.ph - 2 * pad;
    f.style.cssText = `width:${vw}px;height:${vh}px;column-width:${vw}px;column-gap:${2 * pad}px;font-size:${conf.fs}px`;
    f.innerHTML = html; return f;
  }
  async function measure(ch) {
    const key = ch;
    if (R.cols.has(key)) return R.cols.get(key);
    const html = await chapter(ch);
    const m = $('.rd-measure', L); m.innerHTML = '';
    m.style.setProperty('--pw', R.pw + 'px');
    const f = flowEl(html); m.append(f);
    await Promise.all([...f.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; setTimeout(r, 1500); })));
    const pad = PAD(), vw = R.pw - 2 * pad;
    const cols = Math.max(1, Math.round((f.scrollWidth + 2 * pad) / (vw + 2 * pad)));
    // which page column each paragraph starts and ends on (read-along turns to it)
    const fr = f.getBoundingClientRect(), stepW = vw + 2 * pad, bc = new Map();
    f.querySelectorAll('[data-rb]').forEach(el => {
      const rs = el.getClientRects(); if (!rs.length) return;
      const c = r => Math.max(0, Math.min(cols - 1, Math.floor((r.left - fr.left + 2) / stepW)));
      bc.set(el.dataset.rb, [c(rs[0]), c(rs[rs.length - 1])]);
    });
    (R.bcol ||= new Map()).set(key, bc);
    m.innerHTML = '';
    R.cols.set(key, cols);
    return cols;
  }
  function fillBox(box, d) {
    box.innerHTML = ''; box.style.padding = ''; box.classList.toggle('blank', !d);
    if (!d) return;
    if (d.img) { const im = new Image(); im.alt = ''; im.draggable = false; im.src = pageUrl(d.img); box.append(im); return; }
    const pad = PAD(), vw = R.pw - 2 * pad;
    box.style.padding = pad + 'px';
    const f = flowEl(R.chHtml.get(d.ch) || '');
    f.style.transform = `translateX(${-d.col * (vw + 2 * pad)}px)`;
    box.append(f);
  }
  async function prepare(st) { if (!R.img) { await measure(st.ch); if (R.spreadEff) await chapter(st.ch); } }

  /* ----- painting and turning ----- */
  const box = side => $(`.rd-${side}`, L);
  function paint(st, hideEmpty = true) {
    const v = view(st);
    fillBox(box('L'), v.L); fillBox(box('R'), v.R);
    box('L').style.display = R.spreadEff ? '' : 'none';
    R.state = st; info(); preload(st); save(); markHl();
    void hideEmpty;
  }
  function preload(st) {
    if (!R.img) return;
    for (const d of [1, 2, -1]) { const s = R.sp[st.s + d]; if (s) for (const i of s) { const im = new Image(); im.src = pageUrl(R.d.pages[i]); } }
  }
  async function go(dir, auto) {
    if (!R || R.busy) return;
    if (!auto) R.manualT = Date.now();
    const to = await nextState(R.state, dir);
    if (!to) { toast(dir > 0 ? 'The end' : 'The first page'); return; }
    R.busy = true;
    try { await prepare(to); await turn(R.state, to, dir > 0); } finally { R.busy = false; }
  }
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function leafFace(cls, node) { const f = document.createElement('div'); f.className = `rd-face ${cls}`; if (node) { f.append(node); } const sh = document.createElement('i'); sh.className = 'rd-shade'; f.append(sh); return f; }
  async function turn(from, to, forward) {
    const sp = $('.rd-spread', L), ov = view(from), nv = view(to);
    if (reduce()) { paint(to); return; }
    const dur = 780, ease = 'cubic-bezier(.5,.04,.2,1)';
    const mk = (side, d) => { const b = document.createElement('div'); b.className = `rd-page rd-${side}`; b.style.cssText = `position:absolute;inset:0;width:100%;height:100%`; fillBox(b, d); return b; };
    const leaf = document.createElement('div'); leaf.className = 'rd-leaf';
    let leafSide, frontNode, backNode, finish, anim;
    if (R.spreadEff) {
      leafSide = (forward === !R.rtl) ? 'R' : 'L';
      const opp = leafSide === 'R' ? 'L' : 'R';
      frontNode = mk(leafSide, ov[leafSide]); backNode = mk(opp, nv[opp]);
      fillBox(box(leafSide), nv[leafSide]);                       // revealed beneath the turning leaf
      finish = () => fillBox(box(opp), nv[opp]);
      leaf.style.cssText = leafSide === 'R' ? `left:50%;transform-origin:left center` : `right:50%;transform-origin:right center`;
      anim = leafSide === 'R' ? [0, -180] : [0, 180];
    } else {
      const right = !R.rtl;                                         // spine on the left, page turns like a book
      leaf.style.cssText = right ? `left:0;transform-origin:left center` : `right:0;transform-origin:right center`;
      const sign = right ? -1 : 1;
      if (forward) { frontNode = mk('R', ov.R); backNode = null; fillBox(box('R'), nv.R); finish = () => {}; anim = [0, 180 * sign]; }
      else { frontNode = mk('R', nv.R); backNode = null; finish = () => fillBox(box('R'), nv.R); anim = [180 * sign, 0]; }
    }
    const front = leafFace('front', frontNode), back = leafFace('back', backNode);
    leaf.append(front, back); sp.append(leaf);
    sp.classList.add('turning');
    const a = leaf.animate([{ transform: `rotateY(${anim[0]}deg)` }, { transform: `rotateY(${anim[1]}deg)` }], { duration: dur, easing: ease, fill: 'forwards' });
    const fwdLike = anim[0] === 0;                                  // 0→±180 (page lifts) or reverse (page lands)
    const shade = (el, from_, to_) => el.animate([{ opacity: from_ }, { opacity: to_ }], { duration: dur, easing: ease, fill: 'forwards' });
    shade($('.rd-shade', front), fwdLike ? 0 : .55, fwdLike ? .55 : 0); shade($('.rd-shade', back), fwdLike ? .55 : 0, fwdLike ? 0 : .55);
    const cast = document.createElement('i'); cast.className = 'rd-cast ' + (R.spreadEff ? (leafSide === 'R' ? 'on-R' : 'on-L') : (R.rtl ? 'on-L' : 'on-R'));
    sp.append(cast); cast.animate([{ opacity: 0 }, { opacity: .55, offset: .5 }, { opacity: 0 }], { duration: dur, easing: 'ease-in-out' });
    await a.finished.catch(() => {});
    finish(); R.state = to; paint(to);
    leaf.remove(); cast.remove(); sp.classList.remove('turning');
  }

  /* ----- info, saving, seeking ----- */
  function frac() {
    if (R.img) return R.sp.length > 1 ? R.state.s / (R.sp.length - 1) : 0;
    const n = R.d.spine.length, cols = R.cols.get(R.state.ch) || 1;
    return Math.min(1, (R.state.ch + (R.state.col + (R.spreadEff ? 1 : 0.5)) / cols) / n);
  }
  function info() {
    const f = frac();
    $('#rdSlider', L).value = Math.round(f * 1000);
    if (R.img) {
      const g = R.sp[R.state.s], n = R.d.pages.length;
      $('#rdPos', L).textContent = g.length === 2 ? `${g[0] + 1}–${g[1] + 1} / ${n}` : `${g[0] + 1} / ${n}`;
      $('#rdWhere', L).textContent = `${Math.round(f * 100)}%`;
    } else {
      const t = chTitle(R.state.ch), cols = R.cols.get(R.state.ch) || 1;
      $('#rdPos', L).textContent = `${R.state.col + 1}${R.spreadEff && R.state.col + 2 <= cols ? '–' + (R.state.col + 2) : ''} / ${cols}`;
      $('#rdWhere', L).textContent = t || `Chapter ${R.state.ch + 1} of ${R.d.spine.length}`;
    }
    $('[data-rd-theme]', L).textContent = conf.theme[0].toUpperCase() + conf.theme.slice(1);
    $('[data-rd-mode]', L).textContent = R.spreadEff ? 'Two pages' : 'One page';
    const rt = $('[data-rd-rtl]', L); if (rt) rt.textContent = R.rtl ? 'Right to left' : 'Left to right';
    $('.rd-prev', L).dataset.side = 'L'; $('.rd-next', L).dataset.side = 'R';
  }
  const chTitle = ch => { const p = R.d.spine[ch]?.path; return (R.d.toc || []).find(t => t.path.split('#')[0] === p)?.title || ''; };
  let saveT = 0;
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      if (!R) return;
      const f = frac(), pr = { frac: R.img && R.d.pages.length - 1 === (R.sp[R.state.s] || []).slice(-1)[0] ? 1 : f, rtl: R.rtl, ...(R.img ? { page: (R.sp[R.state.s] || [0])[0] } : { ch: R.state.ch, colFrac: (R.state.col || 0) / (R.cols.get(R.state.ch) || 1) }) };
      (RD.progress ||= {})[R.id] = { ...pr, at: Date.now() };
      api.readProgress(R.id, pr);
    }, 500);
  }
  async function seekFrac(f) {
    if (R.busy) return; R.busy = true;
    try {
      let st;
      if (R.img) st = { s: Math.round(f * (R.sp.length - 1)) };
      else { const n = R.d.spine.length, x = Math.min(n - 0.0001, f * n), ch = Math.floor(x), cols = await measure(ch), step = R.spreadEff ? 2 : 1; st = { ch, col: Math.floor(((x - ch) * cols) / step) * step }; }
      await prepare(st); paint(st);
    } finally { R.busy = false; }
  }
  async function gotoChapterPath(path) {
    const base = path.split('#')[0], ch = R.d.spine.findIndex(s => s.path === base);
    if (ch < 0 || R.busy) return;
    R.busy = true; try { const st = { ch, col: 0 }; await prepare(st); paint(st); } finally { R.busy = false; }
    $('.rd-toc', L).hidden = true;
  }

  /* ----- start, layout ----- */
  async function start() {
    sizes();
    if (R.img) {
      R.sp = spreads();
      const page = Math.min(R.d.pages.length - 1, R.saved.page || 0);
      let s = R.sp.findIndex(g => g.includes(page)); if (s < 0) s = 0;
      R.state = { s };
    } else {
      const ch = Math.min(R.d.spine.length - 1, R.saved.ch || 0), cols = await measure(ch), step = R.spreadEff ? 2 : 1;
      R.state = { ch, col: Math.min(cols - 1, Math.floor(((R.saved.colFrac || 0) * cols) / step) * step) };
      await prepare(R.state);
      buildToc();
    }
    paint(R.state);
    L.classList.add('in');
    setupListen();
  }
  async function relayout() {
    if (!R || R.busy || !R.state) return;
    R.busy = true;
    try {
      if (R.img) { const page = R.sp[R.state.s][0]; sizes(); R.sp = spreads(); R.state = { s: Math.max(0, R.sp.findIndex(g => g.includes(page))) }; }
      else { const old = R.state, f = old.col / (R.cols.get(old.ch) || 1); R.cols.clear(); R.bcol?.clear(); sizes(); const cols = await measure(old.ch), step = R.spreadEff ? 2 : 1; R.state = { ch: old.ch, col: Math.min(cols - 1, Math.floor((f * cols) / step) * step) }; await prepare(R.state); }
      paint(R.state);
    } finally { R.busy = false; }
  }
  function buildToc() {
    const list = (R.d.toc && R.d.toc.length ? R.d.toc : R.d.spine.map((s, i) => ({ title: `Section ${i + 1}`, path: s.path })));
    $('.rd-toc-list', L).innerHTML = list.map(t => `<button data-rd-ch="${esc(t.path)}">${esc(t.title || 'Untitled')}</button>`).join('');
  }

  /* ----- input ----- */
  function onClick(e) {
    const a = e.target.closest('[data-rd]');
    if (a) {
      const k = a.dataset.rd;
      if (k === 'close') return close();
      if (k === 'L' || k === 'R') return go((k === 'R') !== R.rtl ? 1 : -1);
      if (k === 'toc') { const t = $('.rd-toc', L); t.hidden = !t.hidden; return; }
      if (k === 'theme') { conf.theme = THEMES[(THEMES.indexOf(conf.theme) + 1) % THEMES.length]; L.className = `reader in theme-${conf.theme}`; saveConf(); info(); return; }
      if (k === 'mode') { conf.mode = conf.mode === 'spread' ? 'single' : 'spread'; saveConf(); return relayout(); }
      if (k === 'rtl') { R.rtl = !R.rtl; return relayout(); }
      if (k === 'fsm' || k === 'fsp') { conf.fs = Math.max(13, Math.min(32, conf.fs + (k === 'fsp' ? 1 : -1))); saveConf(); R.cols.clear(); R.bcol?.clear(); return relayout(); }
      if (k === 'full') return api.toggleFullscreen();
      if (k === 'listen') return R.listen ? stopListen(true) : startListen(true);
    }
    const ch = e.target.closest('[data-rd-ch]'); if (ch) return gotoChapterPath(ch.dataset.rdCh);
    const lk = e.target.closest('[data-rlink]'); if (lk && lk.dataset.rlink) return gotoChapterPath(lk.dataset.rlink);
    if (e.target.closest('.rd-top, .rd-bottom, .rd-toc')) return;
    const para = R.listen && e.target.closest('.rd-page [data-rb]');
    if (para) { seekToBlock(para.dataset.rb); return; }
    const bk = e.target.closest('.rd-book'); if (!bk) return;
    const r = $('.rd-stage', L).getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
    if (x < 0.34) go(R.rtl ? 1 : -1); else if (x > 0.66) go(R.rtl ? -1 : 1); else { R.ui = !R.ui; setUi(); }
  }
  const setUi = () => L.classList.toggle('chrome-off', !R.ui);
  let wheelT = 0;
  function onWheel(e) { if (R.busy || Date.now() - wheelT < 600 || Math.abs(e.deltaY) < 20 || e.target.closest('.rd-toc')) return; wheelT = Date.now(); go(e.deltaY > 0 ? 1 : -1); }
  addEventListener('keydown', e => {
    if (!L || e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
    const k = e.key;
    if (k === 'Escape') { if (!$('.rd-toc', L).hidden) $('.rd-toc', L).hidden = true; else close(); }
    else if (k === 'ArrowRight') go(R.rtl ? -1 : 1);
    else if (k === 'ArrowLeft') go(R.rtl ? 1 : -1);
    else if (k === ' ' || k === 'PageDown' || k === 'ArrowDown') go(e.shiftKey ? -1 : 1);
    else if (k === 'PageUp' || k === 'ArrowUp') go(-1);
    else if (k === 'Home') seekFrac(0); else if (k === 'End') seekFrac(1);
    else if (k.toLowerCase() === 'f') api.toggleFullscreen();
    else if (k.toLowerCase() === 't') $('[data-rd="theme"]', L).click();
    else if (k.toLowerCase() === 'm') $('[data-rd="mode"]', L).click();
    else if (k.toLowerCase() === 'd') $('[data-rd="rtl"]', L)?.click();
    else if (k.toLowerCase() === 'c') $('[data-rd="toc"]', L)?.click();
    else if (k.toLowerCase() === 'l') { const b = $('[data-rd="listen"]', L); if (b && !b.hidden) b.click(); else return; }
    else if (k === '+' || k === '=') $('[data-rd="fsp"]', L)?.click(); else if (k === '-') $('[data-rd="fsm"]', L)?.click();
    else return;
    e.preventDefault(); e.stopPropagation();
  }, true);

  /* ----- read along with the audiobook ----- */
  function matchAudiobook() {
    if (typeof model !== 'function') return null;
    let best = null, sc = 0;
    for (const b of model().books || []) { const x = ReadAlong.sameBook(b, R.meta); if (x > sc) { sc = x; best = b; } }
    return sc >= 0.75 ? best : null;
  }
  function setupListen() {
    if (R.img || !window.ReadAlong || !window.AP) return;
    R.ab = matchAudiobook(); if (!R.ab) return;
    const b = $('[data-rd="listen"]', L); if (b) b.hidden = false;
    if (R.opts.listen || (AP.bookId === R.ab.id && AP.playing)) startListen(false);
  }
  async function allBlocks() {
    const out = [];
    for (let ch = 0; ch < R.d.spine.length; ch++) {
      const t = document.createElement('template'); t.innerHTML = await chapter(ch);
      t.content.querySelectorAll('[data-rb]').forEach(el => out.push({ id: el.dataset.rb, text: el.textContent }));
    }
    return out;
  }
  async function startListen(fromPage) {
    const b = R.ab; if (!b) return;
    const id = R.id, btn = $('[data-rd="listen"]', L);
    const has = await api.sttHas(b.files.map(f => f.path)).catch(() => []);
    if (!R || R.id !== id) return;
    if (!has.some(x => x && x.n)) {
      try {
        const st = await api.sttStart({ kind: 'book', id: b.id, files: b.files.map(f => f.path), title: b.title });
        if (st && st.available === false) return toast('The offline speech engine isn\'t included in this version');
      } catch (e) { return toast(clean(e)); }
      toast('Showtrove first turns the audiobook into text on this PC. Read-along starts by itself when the first part is ready.');
      btn?.classList.add('wait');
      clearInterval(R.waitTr);
      R.waitTr = setInterval(async () => {
        const h = await api.sttHas(b.files.map(f => f.path)).catch(() => []);
        if (R && R.id === id && h.some(x => x && x.n)) { clearInterval(R.waitTr); btn?.classList.remove('wait'); startListen(fromPage); }
      }, 20000);
      return;
    }
    btn?.classList.add('wait');
    try {
      if (window.A?.tr) delete A.tr[b.id];                          // the text may have grown since last time
      const tr = await loadTranscript(b);
      const blocks = await allBlocks();
      if (!R || R.id !== id) return;
      R.bk = ReadAlong.bookWords(blocks);
      R.map = ReadAlong.align(R.bk, b.files.map(f => ({ path: f.path, segs: tr[f.path] || [] })));
      R.order = b.files.map(f => f.path);
    } finally { btn?.classList.remove('wait'); }
    if (!Object.values(R.map).some(r => r.length)) return toast('Couldn\'t match the audiobook to this book\'s text. They may be different editions.');
    R.listen = true; btn?.classList.add('on'); L.classList.add('listening');
    if (AP.bookId !== b.id) {
      let from = null;
      if (fromPage) { const w = firstWordOnPage(); const ta = w >= 0 ? ReadAlong.timeAt(R.map, R.order, w) : null; if (ta) from = { file: ta.path, pos: ta.t }; }
      AP.playBook(b, from);
    } else if (!AP.playing) AP.toggle();
    R.manualT = 0;
    clearInterval(R.followT); R.followT = setInterval(follow, 300);
    const done = Object.values(R.map).filter(r => r.length).length;
    if (done < b.files.length) toast(`Reading along. ${done} of ${b.files.length} parts have their text so far.`);
  }
  function stopListen(pause) {
    if (!R) return;
    clearInterval(R.followT); R.listen = false; R.hl = null; markHl();
    $('[data-rd="listen"]', L)?.classList.remove('on'); L.classList.remove('listening');
    if (pause && AP.playing && AP.bookId === R.ab?.id) AP.toggle();
  }
  function firstWordOnPage() {
    const st = R.state, bc = R.bcol?.get(st.ch); if (!bc) return -1;
    for (const id of R.bk.ids) {
      if (!id.startsWith(st.ch + '.')) continue;
      const c = bc.get(id); if (c && c[1] >= st.col) return R.bk.start.get(id);
    }
    return -1;
  }
  function markHl() {
    if (!L) return;
    $$('.rd-hl', L).forEach(e => e.classList.remove('rd-hl'));
    if (R?.hl) $$(`.rd-page [data-rb="${R.hl}"]`, L).forEach(e => e.classList.add('rd-hl'));
  }
  async function follow() {
    if (!R || !R.listen) return;
    if (AP.bookId !== R.ab.id) return stopListen(false);
    const w = ReadAlong.wordAt(R.map, AP.current?.path, AP.time); if (w < 0) return;
    const bi = R.bk.blockOf[Math.floor(w)], id = R.bk.ids[bi]; if (!id) return;
    if (id !== R.hl) { R.hl = id; markHl(); }
    if (R.busy || Date.now() - (R.manualT || 0) < 10000 || !AP.playing) return;
    const ch = +id.split('.')[0];
    await measure(ch);
    const [c0, c1] = R.bcol.get(ch)?.get(id) || [0, 0];
    // how far into the paragraph the narrator is decides which of its pages to show
    const start = R.bk.start.get(id), next = R.bk.ids[bi + 1] !== undefined ? R.bk.start.get(R.bk.ids[bi + 1]) : R.bk.words.length;
    const f = next > start ? (w - start) / (next - start) : 0;
    const col = Math.min(c1, c0 + Math.floor(f * (c1 - c0 + 1)));
    const step = R.spreadEff ? 2 : 1, target = { ch, col: Math.floor(col / step) * step };
    if (target.ch === R.state.ch && target.col === R.state.col) return;
    const ahead = await nextState(R.state, 1);
    if (ahead && ahead.ch === target.ch && ahead.col === target.col) return go(1, true);
    R.busy = true; try { await prepare(target); paint(target); } finally { R.busy = false; }
  }
  function seekToBlock(id) {
    const w = R.bk.start.get(id); if (w === undefined) return;
    const ta = ReadAlong.timeAt(R.map, R.order, w);
    if (!ta) return toast('This part of the book isn\'t in the audiobook\'s text yet');
    R.hl = id; markHl(); R.manualT = 0;
    AP.seekTo(ta.path, ta.t);
  }

  function close(silent) {
    if (!L) return;
    clearTimeout(saveT);
    if (R && R.state && !silent) { const f = frac(); const pr = { frac: f, rtl: R.rtl, ...(R.img ? { page: (R.sp[R.state.s] || [0])[0] } : { ch: R.state.ch, colFrac: (R.state.col || 0) / (R.cols.get(R.state.ch) || 1) }) }; (RD.progress ||= {})[R.id] = { ...pr, at: Date.now() }; api.readProgress(R.id, pr); }
    if (R) { clearInterval(R.followT); clearInterval(R.waitTr); }
    R?.ro?.disconnect(); L.remove(); L = null; R = null; Reader.open = false;
    document.body.classList.remove('reading-open');
    if (!silent && S.view === 'books') rerender();
  }
  return { openBook, close, open: false };
})();
window.Reader = Reader; window.readHtml = readHtml; window.bindRead = bindRead; window.RD = RD; window.booksTabs = booksTabs;
// Know which ebooks exist from the start, so an audiobook playing can offer "Read along in the book"
setTimeout(() => { if (!RD.loaded && !RD.loading) rdLoad(false); }, 5000);

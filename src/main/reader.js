// Reading library: EPUB books, comics and manga (CBZ archives or folders of page images).
// Files are read straight from disk. Zip archives are indexed once and entries are inflated on demand,
// so a 1 GB comic never has to sit in memory.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const IMG = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
  '.xhtml': 'application/xhtml+xml', '.html': 'text/html', '.htm': 'text/html', '.css': 'text/css', '.xml': 'application/xml', '.ncx': 'application/xml', '.opf': 'application/xml',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2' };
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const idOf = p => crypto.createHash('sha1').update(p).digest('hex').slice(0, 16);

/* ---------- zip (central directory + ranged reads; zip64 not needed for books) ---------- */
async function zipOpen(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const tailLen = Math.min(size, 65557), tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    let e = -1;
    for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('Not a zip file');
    const count = tail.readUInt16LE(e + 10), cdSize = tail.readUInt32LE(e + 12), cdOff = tail.readUInt32LE(e + 16);
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdOff);
    const entries = new Map();
    let p = 0;
    for (let n = 0; n < count && p + 46 <= cd.length; n++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break;
      const flags = cd.readUInt16LE(p + 8), method = cd.readUInt16LE(p + 10), csize = cd.readUInt32LE(p + 20), usize = cd.readUInt32LE(p + 24);
      const nl = cd.readUInt16LE(p + 28), el = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32), local = cd.readUInt32LE(p + 42);
      const name = cd.slice(p + 46, p + 46 + nl).toString(flags & 0x800 ? 'utf8' : 'utf8');
      p += 46 + nl + el + cl;
      if (!name.endsWith('/')) entries.set(name, { name, method, csize, usize, local });
    }
    return { entries, size };
  } finally { await fh.close(); }
}
async function zipRead(file, ent) {
  const fh = await fsp.open(file, 'r');
  try {
    const head = Buffer.alloc(30);
    await fh.read(head, 0, 30, ent.local);
    const start = ent.local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
    const buf = Buffer.alloc(ent.csize);
    await fh.read(buf, 0, ent.csize, start);
    return ent.method === 8 ? zlib.inflateRawSync(buf) : buf;
  } finally { await fh.close(); }
}

/* ---------- opened books (small cache) ---------- */
const open = new Map();
async function load(book) {
  let o = open.get(book.id);
  if (o) return o;
  if (book.kind === 'epub' || book.kind === 'cbz') {
    const z = await zipOpen(book.path);
    o = { book, z, async get(name) { const e = z.entries.get(name) || [...z.entries.values()].find(x => x.name.toLowerCase() === String(name).toLowerCase()); return e ? zipRead(book.path, e) : null; } };
  } else {
    o = { book, async get(name) { const f = path.join(book.path, name); if (!path.resolve(f).startsWith(path.resolve(book.path))) return null; return fsp.readFile(f).catch(() => null); } };
  }
  open.set(book.id, o);
  if (open.size > 4) open.delete(open.keys().next().value);
  return o;
}

/* ---------- EPUB structure ---------- */
const attr = (tag, k) => { const m = new RegExp(`${k}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag); return m ? (m[2] ?? m[3]) : null; };
const unent = s => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
const text = s => unent(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const dirOf = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
function joinPath(base, rel) {
  const parts = (base + decodeURIComponent(rel.split('#')[0])).split('/'), out = [];
  for (const x of parts) { if (x === '..') out.pop(); else if (x && x !== '.') out.push(x); }
  return out.join('/');
}
async function epubInfo(o) {
  const container = (await o.get('META-INF/container.xml'))?.toString('utf8') || '';
  const opfPath = attr(/<rootfile\b[^>]*>/i.exec(container)?.[0] || '', 'full-path');
  if (!opfPath) throw new Error('Not a valid EPUB');
  const opf = (await o.get(opfPath)).toString('utf8'), base = dirOf(opfPath);
  const items = {};
  for (const m of opf.matchAll(/<item\b[^>]*>/gi)) { const id = attr(m[0], 'id'); if (id) items[id] = { href: attr(m[0], 'href'), type: attr(m[0], 'media-type'), props: attr(m[0], 'properties') || '' }; }
  const spine = [...opf.matchAll(/<itemref\b[^>]*>/gi)].map(m => items[attr(m[0], 'idref')]).filter(i => i && i.href && /html|xml/.test(i.type || '')).map(i => ({ path: joinPath(base, i.href) }));
  const title = text(/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opf)?.[1]);
  const author = text(/<dc:creator\b[^>]*>([\s\S]*?)<\/dc:creator>/i.exec(opf)?.[1]);
  let cover = Object.values(items).find(i => /cover-image/.test(i.props));
  if (!cover) { const meta = [...opf.matchAll(/<meta\b[^>]*>/gi)].find(m => attr(m[0], 'name') === 'cover'); if (meta) cover = items[attr(meta[0], 'content')]; }
  if (!cover) cover = Object.values(items).find(i => /^image\//.test(i.type || '') && /cover/i.test(i.href));
  // table of contents: nav document (EPUB 3) or NCX (EPUB 2)
  const toc = [];
  const nav = Object.values(items).find(i => /\bnav\b/.test(i.props));
  const ncx = Object.values(items).find(i => /ncx/.test(i.type || '') || /\.ncx$/i.test(i.href || ''));
  try {
    if (nav) {
      const navPath = joinPath(base, nav.href), html = (await o.get(navPath)).toString('utf8');
      const block = /<nav\b[^>]*epub:type\s*=\s*["']toc["'][\s\S]*?<\/nav>/i.exec(html)?.[0] || html;
      for (const m of block.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) { const h = attr(m[1], 'href'); if (h) toc.push({ title: text(m[2]), path: joinPath(dirOf(navPath), h) }); }
    } else if (ncx) {
      const ncxPath = joinPath(base, ncx.href), xml = (await o.get(ncxPath)).toString('utf8');
      for (const m of xml.matchAll(/<navPoint\b[\s\S]*?<text>([\s\S]*?)<\/text>[\s\S]*?<content\b([^>]*)\/?>/gi)) { const h = attr(m[2], 'src'); if (h) toc.push({ title: text(m[1]), path: joinPath(dirOf(ncxPath), h) }); }
    }
  } catch { /* a book without a usable contents list still reads fine */ }
  return { title, author, spine, toc, cover: cover ? joinPath(base, cover.href) : null };
}

/* ---------- scanning ---------- */
async function walk(dir, depth, out) {
  let list = [];
  try { list = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  const imgs = list.filter(e => e.isFile() && IMG.test(e.name));
  if (imgs.length >= 3) out.push({ path: dir, kind: 'folder' });          // a folder of page images is one comic
  for (const e of list) {
    const f = path.join(dir, e.name);
    if (e.isDirectory() && depth > 0 && !/^\.|^(node_modules|\$RECYCLE\.BIN|System Volume Information)$/i.test(e.name)) await walk(f, depth - 1, out);
    else if (e.isFile()) { const x = path.extname(e.name).toLowerCase(); if (x === '.epub') out.push({ path: f, kind: 'epub' }); else if (x === '.cbz') out.push({ path: f, kind: 'cbz' }); else if (x === '.cbr' || x === '.pdf') out.push({ path: f, kind: x.slice(1) }); }
  }
}
const prettify = n => n.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_]+/g, ' ').replace(/\s*[\[(][^\])]*[\])]\s*/g, ' ').replace(/\s+/g, ' ').trim();

async function scan(folders, coversDir, known = []) {
  await fsp.mkdir(coversDir, { recursive: true });
  const found = [];
  for (const f of folders) await walk(f, 4, found);
  const have = new Map(known.map(b => [b.id, b]));
  const out = [];
  for (const r of found) {
    const id = idOf(r.path);
    const old = have.get(id);
    if (old && old.cover !== undefined && old.size === (await fsp.stat(r.path).then(s => s.size).catch(() => 0))) { out.push(old); continue; }
    const st = await fsp.stat(r.path).catch(() => null); if (!st) continue;
    const b = { id, path: r.path, kind: r.kind, title: prettify(path.basename(r.path)), author: '', pages: 0, size: st.size, addedAt: Math.round(st.mtimeMs), cover: null };
    try {
      if (r.kind === 'epub') {
        const o = await load(b), info = await epubInfo(o);
        b.title = info.title || b.title; b.author = info.author; b.pages = info.spine.length;
        if (info.cover) { const buf = await o.get(info.cover); if (buf) { const f = path.join(coversDir, id + (path.extname(info.cover).toLowerCase() || '.jpg')); await fsp.writeFile(f, buf); b.cover = path.basename(f); } }
      } else if (r.kind === 'cbz') {
        const o = await load(b), names = [...o.z.entries.keys()].filter(n => IMG.test(n) && !/__MACOSX/.test(n)).sort(natural);
        b.pages = names.length;
        if (names[0]) { const buf = await o.get(names[0]); const f = path.join(coversDir, id + path.extname(names[0]).toLowerCase()); await fsp.writeFile(f, buf); b.cover = path.basename(f); }
      } else if (r.kind === 'folder') {
        const names = (await fsp.readdir(r.path)).filter(n => IMG.test(n)).sort(natural);
        b.pages = names.length;
        if (names[0]) { const f = path.join(coversDir, id + path.extname(names[0]).toLowerCase()); await fsp.copyFile(path.join(r.path, names[0]), f); b.cover = path.basename(f); }
      }
    } catch (e) { b.error = String(e.message || e); }
    open.delete(id);
    out.push(b);
  }
  return out.sort((a, b) => natural(a.title, b.title));
}

/* ---------- what the reader needs to open one book ---------- */
async function describe(book) {
  const o = await load(book);
  if (book.kind === 'cbz') return { kind: 'pages', pages: [...o.z.entries.keys()].filter(n => IMG.test(n) && !/__MACOSX/.test(n)).sort(natural) };
  if (book.kind === 'folder') return { kind: 'pages', pages: (await fsp.readdir(book.path)).filter(n => IMG.test(n)).sort(natural) };
  if (book.kind === 'epub') { const i = await epubInfo(o); return { kind: 'epub', spine: i.spine, toc: i.toc, title: i.title, author: i.author }; }
  throw new Error(book.kind === 'cbr' ? 'RAR comics (.cbr) can’t be opened yet. Re-save it as .cbz and it will work.' : 'PDF files open in your PDF viewer.');
}
async function entry(book, name) {
  const buf = await (await load(book)).get(name);
  return buf ? { buf, type: MIME[path.extname(name).toLowerCase()] || 'application/octet-stream' } : null;
}

module.exports = { scan, describe, entry, idOf };

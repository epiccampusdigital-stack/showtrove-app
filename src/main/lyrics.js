/* Lyrics for a song: a .lrc file next to it first, then LRCLIB (free, no key). Kept on disk, misses too, so each song is asked about once a week at most. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const UA = 'Showtrove (https://github.com/epiccampusdigital-stack/showtrove-app)';
const WEEK = 7 * 864e5;

// "[01:23.45]words" (several stamps per line allowed) → [{ t, text }]
function parseLrc(txt) {
  const out = [];
  let offset = 0;
  for (const raw of String(txt).replace(/\r\n?/g, '\n').split('\n')) {
    const off = raw.match(/^\[offset:\s*([+-]?\d+)\]/i); if (off) { offset = +off[1] / 1000; continue; }
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').replace(/<\d{1,2}:\d{2}(?:\.\d+)?>/g, '').trim();
    for (const m of stamps) out.push({ t: Math.max(0, +m[1] * 60 + +m[2] + (m[3] ? +('0.' + m[3].padEnd(3, '0')) : 0) - offset), text });
  }
  return out.sort((a, b) => a.t - b.t);
}

const clean = s => String(s || '').replace(/\s*[([](feat\.?|ft\.?|with|remaster|live|explicit|official)[^)\]]*[)\]]/gi, '').trim();

function createLyrics({ dir, fetchImpl }) {
  const file = p => path.join(dir, crypto.createHash('sha1').update(p).digest('hex').slice(0, 24) + '.json');
  async function online({ artist, title, album, duration }) {
    const q = new URLSearchParams({ artist_name: clean(artist), track_name: clean(title) });
    if (album) q.set('album_name', album);
    if (duration) q.set('duration', String(Math.round(duration)));
    let r = await fetchImpl('https://lrclib.net/api/get?' + q, { headers: { 'User-Agent': UA } });
    if (r.ok) return r.json();
    if (r.status !== 404) throw new Error('lrclib ' + r.status);
    // no exact match: search and take the closest length
    r = await fetchImpl('https://lrclib.net/api/search?' + new URLSearchParams({ track_name: clean(title), artist_name: clean(artist) }), { headers: { 'User-Agent': UA } });
    if (!r.ok) return null;
    const list = (await r.json()) || [];
    const good = list.filter(x => !duration || !x.duration || Math.abs(x.duration - duration) < 4).sort((a, b) => (!!b.syncedLyrics - !!a.syncedLyrics));
    return good[0] || null;
  }
  async function get(song) {
    // 1) a .lrc beside the song
    const base = song.path.replace(/\.[^.\\/]+$/, '');
    for (const p of [base + '.lrc', base + '.LRC']) {
      try { const synced = parseLrc(await fs.promises.readFile(p, 'utf8')); if (synced.length) return { synced, source: 'file' }; } catch { /* none */ }
    }
    // 2) what we saved before
    const cf = file(song.path);
    try {
      const c = JSON.parse(await fs.promises.readFile(cf, 'utf8'));
      if (c.found || Date.now() - c.at < WEEK) return c.found ? c.data : null;
    } catch { /* ask */ }
    if (!song.title) return null;
    let data = null;
    try {
      const x = await online(song);
      if (x && !x.instrumental && (x.syncedLyrics || x.plainLyrics)) data = { synced: x.syncedLyrics ? parseLrc(x.syncedLyrics) : null, plain: x.plainLyrics || null, source: 'lrclib' };
      else if (x?.instrumental) data = { instrumental: true, source: 'lrclib' };
    } catch { return null; } // offline: try again next time
    await fs.promises.mkdir(dir, { recursive: true }).catch(() => {});
    await fs.promises.writeFile(cf, JSON.stringify({ at: Date.now(), found: !!data, data })).catch(() => {});
    return data;
  }
  return { get };
}

module.exports = { createLyrics, parseLrc };

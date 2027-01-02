// The DJ library's "This computer" browser: drives, folders and the songs inside one folder.
const fs = require('fs');
const path = require('path');
const { isAudio } = require('./audio');

const MAX = 1000;   // songs shown from one folder
const HIDDEN = /^[.$]|^(System Volume Information|Recovery|Config\.Msi)$/i;

async function drives() {
  if (process.platform !== 'win32') return [{ name: 'Computer', path: '/' }];
  const found = await Promise.all('CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(l =>
    fs.promises.access(`${l}:\\`).then(() => ({ name: `${l}: drive`, path: `${l}:\\` }), () => null)));
  return found.filter(Boolean);
}

async function songs(files) {
  const mm = require('music-metadata');
  const out = new Array(files.length);
  let next = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < files.length) {
      const i = next++, p = files[i];
      let m = null;
      try { m = await mm.parseFile(p, { duration: false, skipCovers: true }); } catch { /* unreadable tags: the file name is enough */ }
      out[i] = { path: p, title: m?.common.title || path.basename(p, path.extname(p)), artist: m?.common.artist || '', album: m?.common.album || '', duration: m?.format.duration || 0 };
    }
  }));
  return out;
}

async function list(dir) {
  const ents = await fs.promises.readdir(dir, { withFileTypes: true });
  const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  const dirs = ents.filter(e => e.isDirectory() && !HIDDEN.test(e.name)).map(e => e.name).sort(byName);
  const files = ents.filter(e => e.isFile() && !e.name.startsWith('._') && isAudio(e.name)).map(e => e.name).sort(byName);
  return {
    dirs: dirs.map(name => ({ name, path: path.join(dir, name) })),
    files: await songs(files.slice(0, MAX).map(n => path.join(dir, n))),
    more: Math.max(0, files.length - MAX)
  };
}

module.exports = { drives, list, songs };

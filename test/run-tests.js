// Plain-node tests: `npm test`
const assert = require('assert');
const path = require('path');
const { parseFile } = require('../src/main/parser');
const { srtToVtt, tidyVtt } = require('../src/main/subtitles');

const root = path.join(path.sep, 'lib');
const P = (...p) => path.join(root, ...p);
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; } catch (e) { fail++; console.log('FAIL', name, '\n  ', e.message); } }
function eq(file, exp) {
  t(file, () => {
    const got = parseFile(P(...file.split('/')), root);
    for (const k of Object.keys(exp)) assert.deepStrictEqual(got[k], exp[k], `${file} -> ${k}: got ${JSON.stringify(got[k])}`);
  });
}

// Movies
eq('The.Dark.Knight.2008.1080p.BluRay.x264-YIFY.mkv', { type: 'movie', title: 'The Dark Knight', year: 2008 });
eq('Inception (2010) [1080p] [YTS.MX]/Inception.2010.1080p.BluRay.x264.mp4', { type: 'movie', title: 'Inception', year: 2010 });
eq('2001.A.Space.Odyssey.1968.REMASTERED.1080p.mkv', { type: 'movie', title: '2001 A Space Odyssey', year: 1968 });
eq('Blade Runner 2049 (2017)/movie.mkv', { type: 'movie', title: 'Blade Runner 2049', year: 2017 });
eq('Parasite (2019)/Parasite.mkv', { type: 'movie', title: 'Parasite', year: 2019 });
eq('interstellar.mp4', { type: 'movie', title: 'Interstellar', year: null });
eq('Spirited_Away_720p_x264.avi', { type: 'movie', title: 'Spirited Away', year: null });
eq('[YTS.AM] Joker (2019) [WEBRip].mp4', { type: 'movie', title: 'Joker', year: 2019 });
// TV
eq('Breaking.Bad.S02E05.720p.HDTV.mkv', { type: 'tv', title: 'Breaking Bad', season: 2, episode: 5 });
eq('Breaking Bad/Season 1/Breaking Bad - S01E01 - Pilot.mkv', { type: 'tv', title: 'Breaking Bad', season: 1, episode: 1 });
eq('The Office (US)/Season 3/03x07 - Branch Wars.mkv', { type: 'tv', title: 'The Office (US)', season: 3, episode: 7 });
eq('Dark.S01.1080p.NF/Dark.S01E03.1080p.mkv', { type: 'tv', title: 'Dark', season: 1, episode: 3 });
eq('Friends/Season 2/05.mkv', { type: 'tv', title: 'Friends', season: 2, episode: 5 });
eq('Show.Name.1x02.mkv', { type: 'tv', title: 'Show Name', season: 1, episode: 2 });
eq('Doctor.Who.2005.S01E01.mkv', { type: 'tv', title: 'Doctor Who', year: 2005, season: 1, episode: 1 });

// Subtitles
t('srt->vtt', () => {
  const v = srtToVtt('1\r\n00:00:01,500 --> 00:00:03,000\r\nHello\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,250\r\n<i>World</i>\r\n');
  assert.ok(v.startsWith('WEBVTT'));
  assert.ok(v.includes('00:00:01.500 --> 00:00:03.000'));
  assert.ok(v.includes('<i>World</i>'));
});

t('subtitles: no positioning, no duplicates, max two lines at once', () => {
  const v = tidyVtt('WEBVTT\n\n00:00:01.000 --> 00:00:04.000 line:10% position:50% align:start\nHello\n\n00:00:01.000 --> 00:00:04.000\nHello\n\n00:00:02.000 --> 00:00:05.000\nB\n\n00:00:02.500 --> 00:00:06.000\nC\n\n00:00:02.600 --> 00:00:06.000\nD\n');
  assert.ok(!/line:|position:|align:/.test(v));
  assert.strictEqual((v.match(/Hello/g) || []).length, 1);
  const cues = v.split('\n\n').filter(x => x.includes('-->')).map(x => { const m = x.match(/([\d:.]+) --> ([\d:.]+)/); const f = z => { const p = z.split(':'); return +p[0] * 3600 + +p[1] * 60 + +p[2]; }; return [f(m[1]), f(m[2])]; });
  for (let x = 0; x < 6; x += 0.1) assert.ok(cues.filter(c => c[0] <= x && x < c[1]).length <= 2, 'more than 2 lines at ' + x);
});
t('subtitles: ASS drawings are dropped', () => {
  const { assToVtt } = require('../src/main/subtitles');
  const v = tidyVtt(assToVtt('[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Real words\nDialogue: 1,0:00:01.00,0:00:03.00,Sign,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100{\\p0}\n'));
  assert.ok(v.includes('Real words') && !v.includes('m 0 0'));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

/* DJ Academy and the live coach. The lessons teach house and progressive house mixing step by step;
   the drills run on the real decks and score you; the coach watches while you mix and says one useful thing at a time. */
/* global DJE, esc, toast */
const DJA = (() => {
  const E = DJE, D = E.decks;
  const LESSONS = [
    { id: 'build', t: 'How house music is built', body: `
      <p><b>Four to the floor.</b> A kick drum on every beat, 4 beats to a bar. House sits around <b>118–128 BPM</b>; deep house is slower (118–122), progressive house usually <b>122–128</b>.</p>
      <p><b>Everything comes in blocks of 8.</b> Producers add or remove something every <b>8, 16 or 32 bars</b> — a hi-hat, the bassline, a vocal. One block is a <b>phrase</b>. Learn to feel them and mixing becomes predictable.</p>
      <p><b>The usual shape:</b> intro (16–32 bars of mostly drums, made for DJs) → groove → breakdown (drums drop out, melody and tension) → build → drop → outro (drums again, 16–32 bars).</p>
      <p><b>Progressive house</b> builds slowly: layers arrive every 8–16 bars, breakdowns are long and emotional, and DJs blend for <b>32–64 bars</b> instead of cutting quickly.</p>
      <p class="tip">On the decks: the green number (e.g. <b>5.3</b>) is bar 5, beat 3 of the current 16-bar phrase. The bar under it fills up across the phrase, and the lime lines in the waveform mark phrase starts.</p>`, drill: 'count' },
    { id: 'count', t: 'Counting bars (tap drill)', body: `
      <p>Before mixing, you need to hear <b>beat 1</b> of every bar without looking.</p>
      <p>Press <b>Start drill</b>: deck A plays. Tap <b>T</b> on the <b>first beat of each bar</b> (every 4th kick) for 8 bars. You're scored on how close you land.</p>
      <p class="tip">Tips: count "1-2-3-4" out loud. Beat 1 is often where a crash cymbal or a new sound lands. Under 40 ms is excellent, under 80 ms is good.</p>`, drill: 'tap' },
    { id: 'match', t: 'Beatmatching by ear', body: `
      <p>SYNC is great, but knowing how to match by ear means you can fix anything. Two steps: <b>match the tempo</b> (the tempo fader), then <b>line up the kicks</b> (nudge with the jog's outer ring, or Q/W and O/P).</p>
      <p>In the drill, deck B starts slightly off. Put B in your headphones (CUE), listen to both, and ask: are the kicks "galloping" apart? If B's kick lands after A's, B is <b>behind</b>: nudge it forward. If they keep drifting apart, the tempo is off: move the fader.</p>
      <p class="tip">Move the tempo fader in small steps and wait 4 bars between moves. Success = kicks locked for 8 seconds.</p>`, drill: 'match' },
    { id: 'eq', t: 'EQ and the bass swap', body: `
      <p><b>Never play two basslines at once.</b> Two kicks and bass notes on top of each other sound muddy and can distort.</p>
      <p>The classic move: bring in track B with its <b>LOW turned all the way down</b>. When a new phrase starts, <b>swap</b>: B's LOW up, A's LOW down, in one smooth move. Then fade A out over the next phrase.</p>
      <p>Use HI and MID gently to make room: cut a little of A's hi-hats when B's come in.</p>
      <p class="tip">The coach warns you when both LOW knobs are up during a blend.</p>` },
    { id: 'phrase', t: 'Phrase mixing', body: `
      <p>Start the new track so its phrases line up with the old one's. The easiest version: when track A reaches the start of its <b>outro</b> (the blue/orange strip at the bottom of the small waveform), start track B from its first beat on <b>beat 1 of a new phrase</b>.</p>
      <p>Because both intros and outros are 16–32 bars, the tracks then change together: B's groove arrives as A winds down.</p>
      <p class="tip">The coach counts down "Start B in 4… 3… 2… 1" when A is near a phrase start in its outro and B is cued.</p>`, drill: 'phrase' },
    { id: 'key', t: 'Harmonic mixing (Camelot)', body: `
      <p>Keys shown as <b>8A, 9B</b> use the Camelot wheel. Tracks mix smoothly when their keys are neighbours:</p>
      <ul><li><b>Same code</b> (8A → 8A): always safe.</li><li><b>±1, same letter</b> (8A → 9A or 7A): smooth move up or down the wheel.</li><li><b>Same number, other letter</b> (8A → 8B): minor ↔ major, a mood change.</li><li><b>+2</b> (8A → 10A): an energy boost — use sparingly.</li></ul>
      <p>On the decks, the key turns <b style="color:#a6ff00">green</b> when it fits the other deck and <b style="color:#ff6b6b">red</b> when it clashes. In the list, <b>Fits A / Fits B</b> shows only songs with a close BPM and a compatible key. ♯/♭ shifts a track's key if you need to.</p>` },
    { id: 'prog', t: 'Progressive house blends', body: `
      <p>Progressive sets flow: transitions are long and you rarely hear a "change".</p>
      <ol><li>Pick a track with a compatible key and a BPM within ±3.</li><li>Start B on a phrase, <b>LOW down</b> and the <b>COLOR filter turned right</b> (high-pass), so only its hats and atmosphere come in.</li><li>Over 16 bars, open the filter back to the centre.</li><li>On the next phrase, <b>swap the basslines</b>.</li><li>Over the next 16–32 bars, take A out: HI down, then the fader, or a 1-beat <b>Echo</b> on A as its last phrase ends.</li></ol>
      <p class="tip">Long blends work best over intros and outros, or over B's breakdown while A keeps the drums going.</p>` },
    { id: 'set', t: 'Building a set', body: `
      <p>A set tells a story with energy. A good 30-minute practice set:</p>
      <ul><li><b>Warm up</b> (2 tracks): 120–122 BPM, groovy, not too busy.</li><li><b>Build</b> (3 tracks): up to 124–126, more percussion and energy.</li><li><b>Peak</b> (2 tracks): your biggest tracks.</li><li><b>Land</b> (1 track): something melodic to finish.</li></ul>
      <p>Press <b>REC</b> at the top, play it through, then read the <b>Mix report</b> here: transitions, how long they were, bass clashes, beat drift and clipping.</p>
      <p class="tip">Listen back the next day. You'll hear things you missed while mixing.</p>`, drill: 'report' },
  ];

  /* ---------- live coach ---------- */
  let coachT = 0, last = {}, line = null, drill = null;
  const stats = { clash: 0, drift: 0, clip: 0, overlaps: [], overlapStart: null, phaseSum: 0, phaseN: 0 };
  function say(id, text, level = 'tip', ms = 6000) {
    if (!line) return;
    const now = Date.now(); if (last[id] && now - last[id] < 20000) return;
    if (level !== 'go' && line.classList.contains('show') && now - (line._at || 0) < 4000) return;   // one message at a time
    last[id] = now; line._at = now;
    line.innerHTML = `<i class="${level}"></i><span>${text}</span>`; line.classList.add('show'); line.dataset.level = level;
    clearTimeout(line._t); line._t = setTimeout(() => line.classList.remove('show'), ms);
  }
  const audible = d => d.playing && !d.previewing && d.track && d.mix.fader > 0.1;
  function tick() {
    const [a, b] = D, both = audible(a) && audible(b);
    // mix report numbers (while recording)
    if (both) { stats.overlapStart ??= Date.now(); const e = Math.abs(b.isMaster ? a.phaseErr() : b.phaseErr()); stats.phaseSum += e; stats.phaseN++; }
    else if (stats.overlapStart) { const len = (Date.now() - stats.overlapStart) / 1000; if (len > 4) stats.overlaps.push({ len, bars: len / (240 / ((a.bpm || b.bpm || 124))) }); stats.overlapStart = null; }
    const ml = E.masterLevel(); if (Math.max(...ml) > 0.96) stats.clip++;
    if (drill) drill.tick?.();
    if (!E.set.coach) return;
    if (Math.max(...ml) > 0.96) say('clip', 'Your mix is hitting the limiter. Turn TRIM or the channel faders down a little — it sounds cleaner.', 'warn');
    if (both) {
      const f = b.isMaster ? a : b, m = b.isMaster ? b : a, diff = f.bpm - m.bpm;
      if (!f.synced && Math.abs(diff) > 0.08) say('tempo', `Deck ${f.id} is ${Math.abs(diff).toFixed(2)} BPM ${diff > 0 ? 'faster' : 'slower'} than ${m.id}. Move its tempo fader ${diff > 0 ? 'up (slower)' : 'down (faster)'}, or press SYNC.`, 'warn');
      else { const e = f.phaseErr(); if (Math.abs(e) > 0.06) { stats.drift++; say('phase', `The kicks are drifting: ${f.id} is ${e > 0 ? 'ahead' : 'behind'}. Nudge ${f.id}'s jog ${e > 0 ? 'back (slower)' : 'forward (faster)'} until the phase meter turns green.`, 'warn'); } }
      if (a.mix.low > -0.4 && b.mix.low > -0.4 && a.mix.fader > 0.5 && b.mix.fader > 0.5 && E.xf > 0.15 && E.xf < 0.85) { stats.clash++; say('bass', 'Two basslines at once. Turn one deck\'s LOW knob down, then swap them on the next phrase.', 'warn'); }
    } else {
      // one deck playing: help with the next transition
      const p = audible(a) ? a : audible(b) ? b : null, o = p && D[1 - p.i];
      if (p && o?.track && !o.playing) {
        const per = 60 / p.track.bpm, barsLeft = (p.track.outroStart - p.now()) / (per * 4);
        const k = o.track.key && p.track.key ? keyFit(o.track.key, p.track.key) : null;
        if (k === false) say('key', `${o.id}'s key (${o.track.key}) clashes with ${p.id} (${p.track.key}). Try ♯/♭ on ${o.id}, or pick from “Fits ${p.id}”.`);
        if (barsLeft > 0 && barsLeft < 34 && barsLeft > 30) say('outro', `${p.id}'s outro starts in 32 bars. Cue ${o.id} on its first beat, LOW down, and get it in your headphones.`);
        const bi = (p.now() - p.track.beat0) / per, toPhrase = (16 - (bi / 4) % 16) * 4 - (bi % 4 === 0 ? 0 : 0); // beats to next 16-bar phrase
        if (barsLeft < 2 && barsLeft > -40 && toPhrase <= 16 && toPhrase > 0 && Math.abs(o.now() - o.cue) < 0.05) {
          const n = Math.ceil(toPhrase / 4);
          if (n <= 4) { last.count = 0; say('count' + n, n > 1 ? `Start ${o.id} in ${n} bars…` : `Start ${o.id} on the next 1!`, 'go', 2000); }
        }
      }
    }
  }
  function keyFit(a, b) { const x = /^(\d+)([AB])$/.exec(a), y = /^(\d+)([AB])$/.exec(b); if (!x || !y) return null; if (x[1] === y[1]) return true; const d = Math.min((x[1] - y[1] + 12) % 12, (y[1] - x[1] + 12) % 12); return x[2] === y[2] && d === 1; }
  function attach(layer) {
    line = document.createElement('div'); line.className = 'dj-coach'; line.setAttribute('role', 'status');
    layer.querySelector('.dj-browser').before(line);
    clearInterval(coachT); coachT = setInterval(tick, 500);
  }
  function detach() { clearInterval(coachT); line = null; drill = null; }
  function report() {
    const ov = stats.overlaps, avg = ov.length ? ov.reduce((s, o) => s + o.bars, 0) / ov.length : 0, ph = stats.phaseN ? stats.phaseSum / stats.phaseN : 0;
    const grade = (ov.length ? 1 : 0) + (stats.clash < 3) + (stats.drift < 3) + (ph < 0.03) + (stats.clip < 20);
    return `<div class="dja-report"><div><b class="num">${ov.length}</b><span>transitions</span></div><div><b class="num">${avg ? Math.round(avg) : '–'}</b><span>bars per blend (avg)</span></div><div><b class="num">${stats.clash}</b><span>bass clashes</span></div><div><b class="num">${stats.drift}</b><span>beat drift warnings</span></div><div><b class="num">${(ph * 1000 * 60 / (D[0].bpm || 124)).toFixed(0)} ms</b><span>average kick offset in blends</span></div><div><b class="num">${stats.clip}</b><span>moments hitting the limiter</span></div></div>
      <p>${grade >= 5 ? 'Clean mixing. Next: longer progressive blends and key changes.' : grade >= 3 ? 'Solid. Work on the red numbers: fewer clashes and tighter beats.' : 'Keep practising the bass swap and beatmatching drills.'}</p>
      <button class="dj-tb" data-reset-report>Start a new report</button>`;
  }

  /* ---------- drills ---------- */
  const result = (html) => { const r = document.querySelector('.dja-result'); if (r) r.innerHTML = html; };
  const DRILLS = {
    count: { label: 'Show me', start() { if (!D[0].track) return 'Load a house track on deck A first.'; D[0].seek(D[0].firstBeat()); D[0].play(); return 'Watch the bar.beat counter and the lime phrase lines while you listen. Count along.'; } },
    tap: {
      label: 'Start drill',
      start() {
        const d = D[0]; if (!d.track) return 'Load a house track on deck A first.';
        d.seek(d.firstBeat()); d.play();
        const taps = [];
        drill = { taps, key: e => { if (e.key.toLowerCase() !== 't') return false; const per = 60 / d.track.bpm * 4, p = d.now() - d.track.beat0, err = ((p % per) + per) % per; taps.push(Math.min(err, per - err) * 1000); result(`Tap ${taps.length}/8 · last ${Math.round(taps[taps.length - 1])} ms off`); if (taps.length >= 8) { const avg = taps.reduce((s, x) => s + x, 0) / taps.length; result(`<b>${Math.round(avg)} ms</b> average. ${avg < 40 ? 'Excellent — you hear the 1.' : avg < 80 ? 'Good. Keep counting out loud.' : 'Keep going: listen for the crash or a new sound on each 1.'}`); drill = null; } return true; } };
        return 'Tap T on beat 1 of each bar, 8 times.';
      }
    },
    match: {
      label: 'Start drill',
      start() {
        const [a, b] = D; if (!a.track || !b.track) return 'Load a track on both decks (similar BPM) first.';
        b.syncOff(); a.seek(a.firstBeat()); a.play(); E.setMaster(a);
        b.setPitch((a.bpm / b.track.bpm - 1) * 100 + (Math.random() > 0.5 ? 1 : -1) * (1 + Math.random() * 2), true);
        b.seek(b.firstBeat() + 60 / b.track.bpm * 0.37); b.play(); b.setCue(true);
        let good = 0;
        drill = { tick() { const diff = Math.abs(b.bpm - a.bpm), e = Math.abs(b.phaseErr()); good = diff < 0.06 && e < 0.03 ? good + 1 : 0; result(`Tempo off by <b>${diff.toFixed(2)}</b> BPM · kicks ${e < 0.03 ? '<b style="color:#a6ff00">locked</b>' : `${Math.round(e * 100)}% of a beat apart`}${good ? ` · hold ${Math.max(0, 8 - Math.floor(good / 2))} s` : ''}`); if (good >= 16) { result('<b style="color:#a6ff00">Matched by ear.</b> That\'s the core DJ skill. Try it again with a bigger tempo gap.'); drill = null; } } };
        return 'Deck B is playing at the wrong speed in your headphones. Match it to A.';
      }
    },
    phrase: {
      label: 'Start drill',
      start() {
        const [a, b] = D; if (!a.track || !b.track) return 'Load a track on both decks first.';
        const per = 60 / a.track.bpm; a.seek(Math.max(0, a.track.outroStart - per * 4 * 20)); a.play(); E.setMaster(a); b.seek(b.firstBeat()); b.cue = b.firstBeat();
        drill = { tick() { if (b.playing && !drill.done) { drill.done = true; const bi = (a.now() - a.track.beat0) / per, off = Math.min(bi % 16, 16 - bi % 16); result(off < 0.25 ? '<b style="color:#a6ff00">Perfect phrase start.</b>' : `You started ${off.toFixed(1)} beats from a phrase start. Count the 16 bars and try again.`); drill = null; } } };
        return 'A is 20 bars before its outro. Start B (M key or its play button) exactly on beat 1 of a new 16-bar phrase — watch A\'s counter reach 1.1.';
      }
    },
    report: { label: 'Show mix report', start() { result(report()); return ''; } },
  };

  function open() {
    document.querySelector('.dja')?.remove();
    const el = document.createElement('div'); el.className = 'dja'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'DJ Academy');
    let cur = +(localStorage.getItem('st-dja-lesson') || 0);
    const done = new Set(JSON.parse(localStorage.getItem('st-dja-done') || '[]'));
    const paint = () => {
      const L = LESSONS[cur], dr = L.drill && DRILLS[L.drill];
      el.innerHTML = `<div class="dja-card"><nav>${LESSONS.map((l, i) => `<button data-l="${i}" class="${i === cur ? 'on' : ''} ${done.has(l.id) ? 'done' : ''}"><span class="num">${i + 1}</span>${esc(l.t)}</button>`).join('')}
        <label class="dja-coach"><input type="checkbox" ${E.set.coach ? 'checked' : ''} data-coach> Live coach while I mix</label></nav>
        <article><header><h3>${cur + 1}. ${esc(L.t)}</h3><button class="dj-tb" data-x aria-label="Close">✕</button></header>${L.body}
        ${dr ? `<div class="dja-drill"><button class="btn primary" data-drill>${dr.label}</button><div class="dja-result"></div></div>` : ''}
        <footer>${cur > 0 ? '<button class="dj-tb" data-prev>← Previous</button>' : '<span></span>'}<button class="dj-tb" data-next>${cur < LESSONS.length - 1 ? 'Done, next lesson →' : 'Finish'}</button></footer></article></div>`;
    };
    paint(); document.body.append(el);
    el.addEventListener('click', e => {
      const b = e.target.closest('button,[data-coach]'); if (e.target === el) return el.remove(); if (!b) return;
      if (b.dataset.l) { cur = +b.dataset.l; localStorage.setItem('st-dja-lesson', cur); paint(); }
      if (b.hasAttribute('data-x')) el.remove();
      if (b.hasAttribute('data-prev')) { cur--; paint(); }
      if (b.hasAttribute('data-next')) { done.add(LESSONS[cur].id); localStorage.setItem('st-dja-done', JSON.stringify([...done])); if (cur < LESSONS.length - 1) { cur++; localStorage.setItem('st-dja-lesson', cur); paint(); } else el.remove(); }
      if (b.hasAttribute('data-drill')) { const msg = DRILLS[LESSONS[cur].drill].start(); if (msg) result(msg); if (LESSONS[cur].drill !== 'report' && LESSONS[cur].drill !== 'count' && msg && !/first/.test(msg)) el.classList.add('peek'); }
      if (b.hasAttribute('data-reset-report')) { Object.assign(stats, { clash: 0, drift: 0, clip: 0, overlaps: [], overlapStart: null, phaseSum: 0, phaseN: 0 }); result(report()); }
    });
    el.addEventListener('change', e => { if (e.target.dataset.coach !== undefined) E.setSetting('coach', e.target.checked); });
  }
  const onKey = e => drill?.key?.(e) || false;
  return { open, attach, detach, onKey, LESSONS };
})();
window.DJA = DJA;

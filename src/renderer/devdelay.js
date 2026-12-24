/* Sound delay remembered per output device. Bluetooth headphones and some TVs play sound 100–300 ms late;
   set it once for that device and every video uses it, and laptop speakers stay at zero. */
/* global $, esc, icon */
const DevDelay = (() => {
  let name = '';
  const listeners = new Set();
  const load = () => { try { return JSON.parse(localStorage.getItem('st-devdelay') || '{}'); } catch { return {}; } };
  const save = m => { try { localStorage.setItem('st-devdelay', JSON.stringify(m)); } catch { /* ignore */ } };
  async function detect() {
    try {
      const outs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput');
      const def = outs.find(d => d.deviceId === 'default') || outs[0];
      return (def?.label || '').replace(/^(Default|Communications)\s*-\s*/i, '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim() || 'This PC';
    } catch { return 'This PC'; }
  }
  async function refresh() {
    const n = await detect();
    if (n !== name) { const was = name; name = n; if (was) listeners.forEach(f => { try { f(n); } catch { /* ignore */ } }); }
    return name;
  }
  try { navigator.mediaDevices.addEventListener('devicechange', () => setTimeout(refresh, 400)); } catch { /* no devices API */ }
  refresh();
  const get = () => load()[name] || 0;
  function set(v) {
    v = Math.max(-1.5, Math.min(1.5, Math.round(v * 1000) / 1000));
    const m = load(); if (v) m[name] = v; else delete m[name]; save(m);
    return v;
  }
  const fmt = v => `${v > 0 ? '+' : ''}${Math.round(v * 1000)} ms`;
  const short = () => name.length > 28 ? name.slice(0, 26) + '…' : name;
  const wireless = () => /bluetooth|airpods|buds|headset|hands-free|wh-|wf-|jbl|bose|beats|soundcore|tws/i.test(name);

  /* Calibrate: a dot flashes and a click plays. Move the click until both happen together. */
  function calibrate(onDone) {
    let d = get(), ctx, raf, alive = true, beat = 0;
    const el = document.createElement('div');
    el.className = 'dd-cal'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Sync sound for this device');
    el.innerHTML = `<div class="dd-card">
      <h3>Sync sound for ${esc(short())}</h3>
      <p>Watch the dot and listen to the click. If the click comes after the flash, press <b>−</b> until they happen at the same moment.</p>
      <div class="dd-dot" aria-hidden="true"></div>
      <div class="stepper"><span>Sound</span><div><button data-s="-0.05" aria-label="Sound 50 ms earlier">−50</button><button data-s="-0.01" aria-label="Sound 10 ms earlier">−10</button><output class="num" data-v>${fmt(d)}</output><button data-s="0.01" aria-label="Sound 10 ms later">+10</button><button data-s="0.05" aria-label="Sound 50 ms later">+50</button></div></div>
      <div class="dd-btns"><button class="btn quiet" data-x="reset">Reset</button><span style="flex:1"></span><button class="btn ghost" data-x="cancel">Cancel</button><button class="btn primary" data-x="save">Save</button></div>
    </div>`;
    document.body.append(el);
    const dot = $('.dd-dot', el), out = $('[data-v]', el);
    const paint = () => { out.textContent = fmt(d); };
    try { ctx = new AudioContext({ latencyHint: 'playback' }); } catch { /* no audio */ }
    const PERIOD = 1.2;
    let next = ctx ? ctx.currentTime + 0.6 : 0, flashAt = [];
    function click(t) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 1400; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.6, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.09);
    }
    function loop() {
      if (!alive) return;
      if (ctx) {
        const now = ctx.currentTime, lat = ctx.outputLatency || ctx.baseLatency || 0;
        // the click for beat k sounds at next; a video would show its picture at (click time + reported latency − delay)
        while (next < now + 0.5) { click(next); flashAt.push(next + lat - d); next += PERIOD; }
        while (flashAt.length && flashAt[0] <= now) { flashAt.shift(); beat++; dot.classList.remove('on'); void dot.offsetWidth; dot.classList.add('on'); }
      }
      raf = requestAnimationFrame(loop);
    }
    loop();
    const close = saveIt => {
      alive = false; cancelAnimationFrame(raf); try { ctx?.close(); } catch { /* ignore */ }
      el.remove(); removeEventListener('keydown', keys, true);
      if (saveIt) { set(d); onDone?.(get()); }
    };
    const step = s => { d = Math.max(-1.5, Math.min(1.5, Math.round((d + s) * 1000) / 1000)); flashAt = flashAt.map(x => x); paint(); };
    el.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.s) step(+b.dataset.s);
      if (b.dataset.x === 'reset') { d = 0; paint(); }
      if (b.dataset.x === 'cancel') close(false);
      if (b.dataset.x === 'save') close(true);
    });
    function keys(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); }
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); close(true); }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); step((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.05 : 0.01)); }
    }
    addEventListener('keydown', keys, true);
  }

  return { get name() { return name; }, get, set, fmt, short, wireless, refresh, calibrate, onChange: f => { listeners.add(f); return () => listeners.delete(f); } };
})();
window.DevDelay = DevDelay;

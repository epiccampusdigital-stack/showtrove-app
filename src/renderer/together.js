/* Watch together: two or more PCs play the same title in sync, with a small chat and reactions.
   Each person plays their OWN copy of the film; only tiny control messages travel (play, pause, where you are, chat).
   They go through a free public relay (MQTT over secure WebSocket), encrypted with a key made from the room code,
   so the relay only ever sees scrambled bytes. No account, no server of ours. */
/* global $, esc, icon, toast, api, S, Player, startPlay, byId */
const Together = (() => {
  const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  const me = { id: Math.random().toString(36).slice(2, 10), name: '' };
  let room = null;   // { code, host, key, topic, peers: Map, ws, movie, ... }

  /* ---------- tiny MQTT 3.1.1 client (connect, subscribe, publish QoS 0, ping) ---------- */
  const te = new TextEncoder(), td = new TextDecoder();
  const str = s => { const b = te.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  const len = n => { const o = []; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; o.push(d); } while (n); return o; };
  const pkt = (h, body) => new Uint8Array([h, ...len(body.length), ...body]);
  function mqtt(url, clientId, topic, onMsg, onState) {
    const ws = new WebSocket(url, 'mqtt'); ws.binaryType = 'arraybuffer';
    let buf = new Uint8Array(0), ping = 0, open = false;
    ws.onopen = () => ws.send(pkt(0x10, [...str('MQTT'), 4, 0x02, 0, 30, ...str(clientId)]));
    ws.onmessage = e => {
      const add = new Uint8Array(e.data), nb = new Uint8Array(buf.length + add.length); nb.set(buf); nb.set(add, buf.length); buf = nb;
      for (;;) {
        if (buf.length < 2) break;
        let m = 1, n = 0, i = 1, d;
        do { d = buf[i++]; n += (d & 127) * m; m *= 128; } while (d & 128 && i < buf.length);
        if (buf.length < i + n) break;
        const type = buf[0] >> 4, body = buf.subarray(i, i + n); buf = buf.slice(i + n);
        if (type === 2) { // CONNACK
          if (body[1] !== 0) { onState('refused'); ws.close(); return; }
          ws.send(pkt(0x82, [0, 1, ...str(topic), 0]));
          ping = setInterval(() => { try { ws.send(new Uint8Array([0xC0, 0])); } catch { /* closed */ } }, 20000);
        } else if (type === 9) { open = true; onState('open'); } // SUBACK
        else if (type === 3) { const tl = (body[0] << 8) | body[1]; onMsg(body.slice(2 + tl)); } // PUBLISH (QoS 0)
      }
    };
    ws.onclose = () => { clearInterval(ping); onState(open ? 'closed' : 'failed'); };
    ws.onerror = () => {};
    return { send: payload => { if (ws.readyState === 1) ws.send(pkt(0x30, [...str(topic), ...payload])); }, close: () => { try { ws.close(); } catch { /* ignore */ } } };
  }

  /* ---------- room code → topic and key ---------- */
  const ALPH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const newCode = () => { const r = crypto.getRandomValues(new Uint8Array(8)); const c = [...r].map(x => ALPH[x % ALPH.length]).join(''); return c.slice(0, 4) + '-' + c.slice(4); };
  const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(.{4})(.{4}).*/, '$1-$2');
  async function derive(code) {
    const raw = te.encode('showtrove-together:' + code);
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode('topic:' + code)));
    const base = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: te.encode('showtrove-wt-v1'), iterations: 120000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    return { key, topic: 'showtrove/wt/' + [...h.slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('') };
  }
  async function seal(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, room.key, te.encode(JSON.stringify(obj))));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
  }
  async function open_(bytes) {
    try { return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, room.key, bytes.slice(12)))); } catch { return null; }
  }
  async function send(obj) { if (room?.link) room.link.send(await seal({ ...obj, from: me.id, name: me.name })); }

  /* ---------- joining the relay ---------- */
  async function connect(code, host) {
    leave(true);
    me.name = (S.profiles?.find?.(p => p.id === S.activeProfile)?.name) || (host ? 'Host' : 'Guest');
    const { key, topic } = await derive(code);
    room = { code, host, key, topic, peers: new Map(), off: 0, rtt: Infinity, chat: [], unread: 0, relay: 0, lastLocal: null, quietUntil: 0 };
    panel(); status('Connecting…');
    return new Promise(resolve => {
      const tryRelay = i => {
        if (!room) return resolve(false);
        if (i >= RELAYS.length) { status('Can\'t reach the relay. Check your internet connection.'); return resolve(false); }
        room.relay = i;
        room.link = mqtt(RELAYS[i], 'st-' + me.id + '-' + i, topic, async bytes => { const m = await open_(bytes); if (m && m.from !== me.id) onMessage(m); }, st => {
          if (!room) return;
          if (st === 'open') { status(''); send({ t: 'join', host }); resolve(true); }
          else if (st === 'failed' || st === 'refused') tryRelay(i + 1);
          else if (st === 'closed') { status('Connection lost. Reconnecting…'); setTimeout(() => room && tryRelay(room.relay), 2000); }
        });
      };
      tryRelay(0);
    });
  }

  /* ---------- what the host is playing ---------- */
  function currentMovie() {
    const st = Player.state?.(); if (!st?.id) return null;
    const it = byId(st.id); if (!it) return null;
    const ctx = Player.context?.() || {};
    return { tmdb: it.meta?.tmdbId || null, kind: it.type, title: it.meta?.title || it.title, year: it.meta?.year || it.year || null, season: ctx.season ?? null, episode: ctx.episode ?? null };
  }
  function findLocal(mv) {
    const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    return S.items.find(it => it.type === mv.kind && mv.tmdb && it.meta?.tmdbId === mv.tmdb)
      || S.items.find(it => it.type === mv.kind && norm(it.meta?.title || it.title) === norm(mv.title) && (!mv.year || !(it.meta?.year || it.year) || Math.abs((it.meta?.year || it.year) - mv.year) <= 1));
  }

  /* ---------- sync ---------- */
  const localState = () => { const s = Player.state?.(); return s ? { pos: s.pos, paused: s.paused } : null; };
  const hostNow = () => Date.now() + room.off;          // the host's clock, as best we know it
  function stamp(s) { return { pos: s.pos, paused: s.paused, at: room.host ? Date.now() : hostNow() }; }
  function expected(m) { return m.paused ? m.pos : m.pos + Math.max(0, (hostNow() - m.at) / 1000); }
  function apply(m, hard) {
    const s = localState(); if (!s) return;
    const want = expected(m), drift = want - s.pos;
    room.applied = { paused: m.paused, pos: want, t: Date.now() }; room.quietUntil = Date.now() + 1200;
    if (m.paused !== s.paused) Player.remote({ cmd: m.paused ? 'pause' : 'play' });
    if (Math.abs(drift) > (hard || m.paused ? 0.25 : 1.2)) { Player.remote({ cmd: 'seek', to: want }); Player.remote({ cmd: 'rate', v: 1 }); }
    else if (!m.paused && Math.abs(drift) > 0.15) {           // small drift: catch up by playing 4 % faster or slower for a moment
      Player.remote({ cmd: 'rate', v: drift > 0 ? 1.04 : 0.96 });
      clearTimeout(room.rateT); room.rateT = setTimeout(() => Player.remote({ cmd: 'rate', v: 1 }), Math.min(6000, Math.abs(drift) / 0.04 * 1000));
    }
    room.lastLocal = localState();
  }
  // watch our own player: a pause, play or jump that we didn't cause is the user's, so tell everyone
  function watchLocal() {
    clearInterval(room.watchT);
    room.watchT = setInterval(() => {
      if (!room || !Player.isOpen?.()) return;
      const s = localState(); if (!s) return;
      const was = room.lastLocal; room.lastLocal = s;
      if (!was) return;
      // right after we followed someone else, changes that match what we were told to do aren't ours
      if (Date.now() < room.quietUntil && room.applied) {
        const a = room.applied, at = a.paused ? a.pos : a.pos + (Date.now() - a.t) / 1000;
        if (s.paused === a.paused && Math.abs(s.pos - at) < 1.5) return;
      }
      const jumped = Math.abs(s.pos - (was.paused ? was.pos : was.pos + 0.5)) > 1.5;
      if (s.paused !== was.paused || jumped) send({ t: 'act', ...stamp(s), off: room.off, what: s.paused !== was.paused ? (s.paused ? 'paused' : 'pressed play') : 'jumped to ' + fmt(s.pos) });
    }, 500);
    clearInterval(room.beatT);
    if (room.host) room.beatT = setInterval(() => { const s = localState(); if (s) send({ t: 'state', ...stamp(s) }); }, 3000);
    else { clearInterval(room.pingT); const p = () => send({ t: 'ping', t0: Date.now() }); p(); room.pingT = setInterval(p, 5000); }
  }
  const fmt = t => { t = Math.max(0, Math.floor(t)); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };

  async function onMessage(m) {
    const who = room.peers.get(m.from) || { name: m.name };
    who.name = m.name; who.seen = Date.now(); room.peers.set(m.from, who);
    switch (m.t) {
      case 'join':
        if (room.host) { const mv = currentMovie(), s = localState(); send({ t: 'hello', movie: mv, ...(s ? stamp(s) : {}) }); }
        note(`${m.name} joined`); break;
      case 'hello':
        if (room.host || room.started) break;
        room.started = true; room.movie = m.movie;
        if (!m.movie) { note('The host hasn\'t started anything yet'); room.started = false; break; }
        await openMovie(m.movie);
        if (m.pos != null) { room.pending = m; waitPlayer(() => apply(room.pending, true)); }
        break;
      case 'state': if (!room.host && Player.isOpen?.()) apply(m, false); break;
      case 'act':
        if (Player.isOpen?.()) apply(m, true);
        note(`${m.name} ${m.what}`); break;
      case 'ping': if (room.host) send({ t: 'pong', to: m.from, t0: m.t0, tr: Date.now() }); break;
      case 'pong': if (m.to === me.id) { const t1 = Date.now(), rtt = t1 - m.t0; if (rtt < room.rtt * 1.5 || rtt < 200) { room.rtt = Math.min(room.rtt, rtt); room.off = m.tr - (m.t0 + rtt / 2); } } break;
      case 'chat': addChat(m.name, m.text); break;
      case 'react': float(m.e); break;
      case 'bye': room.peers.delete(m.from); note(`${m.name} left`); break;
    }
    paintPeople();
  }
  async function openMovie(mv) {
    const it = findLocal(mv);
    if (!it) { note(`You don't have "${mv.title}" in your library. Add it, then join again.`); return; }
    const st = Player.state?.();
    if (st?.id === it.id) return;
    await startPlay(it.id, mv.season ?? undefined, mv.episode ?? undefined, null, false);
  }
  function waitPlayer(fn, tries = 40) { const s = localState(); if (s && Player.isOpen?.()) { setTimeout(fn, 800); watchLocal(); } else if (tries) setTimeout(() => waitPlayer(fn, tries - 1), 300); }

  /* ---------- chat panel ---------- */
  function panel() {
    $('.wt-panel')?.remove();
    const el = document.createElement('div'); el.className = 'wt-panel'; el.setAttribute('role', 'complementary'); el.setAttribute('aria-label', 'Watch together');
    el.innerHTML = `<div class="wt-head"><span class="wt-live"></span><b>Watching together</b><span class="wt-people"></span><button class="wt-min" data-wt="min" aria-label="Hide chat">${icon('down')}</button></div>
      <div class="wt-code"><span>Room code</span><b class="num">${esc(room.code)}</b><button data-wt="copy">Copy</button><button data-wt="leave" class="wt-leave">Leave</button></div>
      <div class="wt-status"></div><div class="wt-log" aria-live="polite"></div>
      <div class="wt-react">${['😂', '😮', '😍', '👏', '😱', '🔥'].map(e => `<button data-react="${e}" aria-label="React ${e}">${e}</button>`).join('')}</div>
      <form class="wt-form"><input maxlength="300" placeholder="Say something…" aria-label="Chat message"><button aria-label="Send">${icon('right')}</button></form>`;
    document.body.append(el);
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-wt],[data-react]'); if (!b) { if (el.classList.contains('mini')) { el.classList.remove('mini'); room.unread = 0; paintPeople(); } return; }
      if (b.dataset.react) { float(b.dataset.react); send({ t: 'react', e: b.dataset.react }); }
      if (b.dataset.wt === 'copy') { navigator.clipboard.writeText(room.code).then(() => toast('Room code copied')); }
      if (b.dataset.wt === 'leave') leave();
      if (b.dataset.wt === 'min') { e.stopPropagation(); el.classList.add('mini'); }
    });
    el.querySelector('form').addEventListener('submit', e => {
      e.preventDefault(); const inp = el.querySelector('input'), t = inp.value.trim(); if (!t) return;
      addChat('You', t, true); send({ t: 'chat', text: t }); inp.value = '';
    });
    el.addEventListener('keydown', e => e.stopPropagation());       // typing doesn't control the player
    paintPeople();
  }
  function status(t) { const s = $('.wt-status'); if (s) { s.textContent = t; s.hidden = !t; } }
  function paintPeople() {
    const p = $('.wt-people'); if (!p || !room) return;
    const n = room.peers.size + 1;
    p.textContent = `${n} ${n === 1 ? 'person' : 'people'}${room.unread ? ` · ${room.unread} new` : ''}`;
  }
  function addChat(name, text, mine) {
    const log = $('.wt-log'); if (!log) return;
    const d = document.createElement('p'); d.className = 'wt-msg' + (mine ? ' me' : '');
    d.innerHTML = `<b>${esc(name)}</b>${esc(text)}`; log.append(d); log.scrollTop = log.scrollHeight;
    const pn = $('.wt-panel'); if (!mine && pn?.classList.contains('mini')) { room.unread++; paintPeople(); bubble(`${name}: ${text}`); }
  }
  function note(t) { const log = $('.wt-log'); if (!log) return; const d = document.createElement('p'); d.className = 'wt-note'; d.textContent = t; log.append(d); log.scrollTop = log.scrollHeight; }
  function bubble(t) { const b = document.createElement('div'); b.className = 'wt-bubble'; b.textContent = t; document.body.append(b); setTimeout(() => b.remove(), 4500); }
  function float(e) {
    const f = document.createElement('span'); f.className = 'wt-float'; f.textContent = e;
    f.style.left = (60 + Math.random() * 30) + '%'; document.body.append(f); setTimeout(() => f.remove(), 2600);
  }

  /* ---------- public ---------- */
  async function host() {
    if (!Player.isOpen?.()) return toast('Start the movie or episode first, then press Watch together in the player');
    const code = newCode();
    if (!await connect(code, true)) return;
    note(`Send this code to your friend: ${code}. They open Showtrove, press Watch together at the top and type it in.`);
    watchLocal();
  }
  async function join(codeIn) {
    const code = normCode(codeIn);
    if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) return toast('Room codes look like ABCD-EFGH');
    if (!await connect(code, false)) return;
    note('Connected. Waiting for the host…');
    setTimeout(() => { if (room && !room.started) note('No answer yet. Check the code, and that the host still has the movie open.'); }, 8000);
  }
  function leave(silent) {
    if (!room) return;
    if (!silent) send({ t: 'bye' });
    clearInterval(room.watchT); clearInterval(room.beatT); clearInterval(room.pingT); clearTimeout(room.rateT);
    const l = room.link; setTimeout(() => l?.close(), 300);
    room = null; $('.wt-panel')?.remove();
    Player.remote?.({ cmd: 'rate', v: 1 });
  }
  function ask() {
    if (room) { $('.wt-panel')?.classList.remove('mini'); return; }
    $('.wt-ask')?.remove();
    const el = document.createElement('div'); el.className = 'wt-ask'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Watch together');
    el.innerHTML = `<div class="wt-ask-card"><h3>Watch together</h3>
      <p>Both of you need the same movie or episode in your own library. Play, pause and jumps stay in sync, and there's a chat.</p>
      <button class="btn primary" data-a="host">${icon('play')}${Player.isOpen?.() ? 'Start a room for what\'s playing' : 'Start a room (open a movie first)'}</button>
      <div class="wt-or"><span>or join a friend</span></div>
      <form class="wt-join"><input class="input" placeholder="ABCD-EFGH" maxlength="9" autocomplete="off" spellcheck="false" aria-label="Room code"><button class="btn">Join</button></form>
      <button class="btn quiet wt-x" data-a="x">Close</button></div>`;
    document.body.append(el);
    const close = () => el.remove();
    el.addEventListener('click', e => { if (e.target === el) return close(); const b = e.target.closest('[data-a]'); if (!b) return; close(); if (b.dataset.a === 'host') host(); });
    el.querySelector('form').addEventListener('submit', e => { e.preventDefault(); const v = el.querySelector('input').value; close(); join(v); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') close(); e.stopPropagation(); });
    setTimeout(() => el.querySelector('input').focus(), 50);
  }
  window.addEventListener('cv-player-closed', () => { if (room) note('The player was closed. Open the movie again to keep watching together.'); });
  return { ask, host, join, leave, get active() { return !!room; } };
})();
window.Together = Together;

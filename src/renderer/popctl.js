/* Controls shared by both pop-out windows (video and music): back, see-through, size, pin in front, click-through, close. */
/* global api, icon */
const PopCtl = (() => {
  const OPAC = [1, 0.85, 0.65, 0.45, 0.3];
  let st = { opacity: 1, pinned: true, size: 'M' }, ghost = false, moveFn = null, lastOver = true;
  const svg = d => `<svg class="ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    see: svg('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>'),
    size: svg('<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>'),
    pin: svg('<path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7"/>'),
    ghost: svg('<path d="M5 20V11a7 7 0 0 1 14 0v9l-3-2-2 2-2-2-2 2-2-2z"/>')
  };
  const html = (kind, back = true) => `<div class="pop-tools pop-${kind}" role="toolbar" aria-label="Window controls">
    ${back ? `<button class="pop-btn pop-back" data-pop="back" aria-label="Back to Showtrove" title="Back to Showtrove (Esc)">${icon('left')}<span>Back</span></button>` : ''}
    <span class="pop-grip" aria-hidden="true"></span>
    <button class="pop-btn pop-ico" data-pop="see" title="See-through: click to cycle">${ICON.see}<em data-pop-see>${Math.round(st.opacity * 100)}%</em></button>
    <button class="pop-btn pop-ico" data-pop="size" title="Window size: small, medium, large">${ICON.size}<em data-pop-size>${st.size}</em></button>
    <button class="pop-btn pop-ico ${st.pinned ? 'on' : ''}" data-pop="pin" aria-pressed="${st.pinned}" title="Keep in front of other apps">${ICON.pin}</button>
    <button class="pop-btn pop-ico ${ghost ? 'on' : ''}" data-pop="ghost" aria-pressed="${ghost}" title="Click-through: clicks go to the app behind it. Move the mouse over this bar to use the window">${ICON.ghost}</button>
    <button class="pop-btn pop-close" data-pop="close" aria-label="Stop and close" title="Close">${icon('x')}<span>Close</span></button>
  </div>`;
  const paint = root => {
    $$('[data-pop-see]', root).forEach(e => { e.textContent = Math.round(st.opacity * 100) + '%'; });
    $$('[data-pop-size]', root).forEach(e => { e.textContent = st.size; });
    $$('[data-pop="pin"]', root).forEach(b => { b.classList.toggle('on', st.pinned); b.setAttribute('aria-pressed', String(st.pinned)); });
    $$('[data-pop="ghost"]', root).forEach(b => { b.classList.toggle('on', ghost); b.setAttribute('aria-pressed', String(ghost)); });
  };
  const setGhost = on => {
    ghost = on; lastOver = true;
    if (moveFn) { document.removeEventListener('mousemove', moveFn, true); moveFn = null; }
    if (on) {
      // the window ignores clicks, but still hears the mouse move, so hovering the bar wakes it up
      moveFn = e => { const over = !!e.target.closest?.('.pop-tools'); if (over !== lastOver) { lastOver = over; api.compactOpts({ ignore: !over }); } };
      document.addEventListener('mousemove', moveFn, true);
      api.compactOpts({ ignore: true });
    } else api.compactOpts({ ignore: false });
  };
  /* wire up buttons inside root. onBack/onClose do the kind-specific work */
  function bind(root, { onBack, onClose }) {
    root.addEventListener('click', async e => {
      const b = e.target.closest('[data-pop]'); if (!b) return;
      e.stopPropagation();
      const k = b.dataset.pop;
      if (k === 'back') return onBack();
      if (k === 'close') return onClose();
      if (k === 'see') st = { ...st, ...await api.compactOpts({ opacity: OPAC[(OPAC.findIndex(x => Math.abs(x - st.opacity) < 0.03) + 1) % OPAC.length] }) };
      if (k === 'size') st = { ...st, ...await api.compactOpts({ size: { S: 'M', M: 'L', L: 'S' }[st.size] || 'M' }) };
      if (k === 'pin') st = { ...st, ...await api.compactOpts({ pinned: !st.pinned }) };
      if (k === 'ghost') setGhost(!ghost);
      paint(root);
    });
  }
  return { html, bind, set: s => { if (s) st = { ...st, ...s }; }, reset: () => { if (ghost) setGhost(false); }, get ghost() { return ghost; } };
})();
window.PopCtl = PopCtl;

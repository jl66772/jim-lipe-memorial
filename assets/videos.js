
// Videos of Your Tata: thumbnails with a play icon that open a pop-up player, and "show more" like the photos.
(() => {
  const INIT = 2, BATCH = 2;
  const groups = [...document.querySelectorAll('#videos .videos, #shared-photos .videos')];
  if (!groups.length) return;
  let modal, body, lastFocus, current = null;

  function makeModal() {
    modal = document.createElement('div'); modal.id = 'vlb'; modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-label', 'Video of Tata');
    modal.innerHTML = '<button type="button" class="close" aria-label="Close">&times;</button><div class="vlb-body"></div>';
    body = modal.querySelector('.vlb-body');
    document.body.appendChild(modal);
    modal.querySelector('.close').onclick = close;
    modal.addEventListener('click', ev => { if (ev.target === modal || ev.target === body) close(); });
    document.addEventListener('keydown', ev => { if (modal.classList.contains('open') && ev.key === 'Escape') close(); });
  }
  function embedSrc(src) {
    try { const u = new URL(src, location.href);
      if (/youtube(-nocookie)?\.com$/.test(u.hostname.replace(/^www\./, '')) || u.hostname === 'youtu.be') u.searchParams.set('autoplay', '1');
      else if (/vimeo\.com$/.test(u.hostname.replace(/^(www|player)\./, ''))) u.searchParams.set('autoplay', '1');
      return u.href; } catch (e) { return src; }
  }
  function open(item, btn) {
    if (!modal) makeModal();
    lastFocus = btn; body.innerHTML = '';
    if (item.kind === 'embed') {
      const f = document.createElement('iframe'); f.src = embedSrc(item.src); f.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture'; f.allowFullscreen = true; f.title = item.label;
      body.appendChild(f); current = f;
    } else {
      const v = document.createElement('video'); v.controls = true; v.playsInline = true; v.preload = 'auto'; if (item.poster) v.poster = item.poster; v.src = item.src;
      body.appendChild(v); current = v; const p = v.play(); if (p && p.catch) p.catch(() => {});
    }
    modal.classList.add('open'); document.body.classList.add('vlb-lock'); modal.querySelector('.close').focus({ preventScroll: true });
  }
  function stop(el) {
    if (!el) return;
    if (el.tagName === 'VIDEO') { try { el.pause(); } catch (e) {} el.removeAttribute('src'); el.load(); }
    else if (el.tagName === 'IFRAME') { el.src = 'about:blank'; }
  }
  function close() {
    if (!modal || !modal.classList.contains('open')) return;
    stop(current); current = null; body.innerHTML = '';
    modal.classList.remove('open'); document.body.classList.remove('vlb-lock');
    if (lastFocus && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
  }

  function thumbFor(el) {
    let item;
    if (el.tagName === 'VIDEO') {
      const src = el.getAttribute('src') || (el.querySelector('source') || {}).src; if (!src) return null;
      item = { kind: 'file', src, poster: el.getAttribute('poster') || '' };
    } else if (el.tagName === 'IFRAME') {
      item = { kind: 'embed', src: el.getAttribute('src') || '' }; if (!item.src) return null;
    } else return null;
    item.label = el.getAttribute('aria-label') || el.getAttribute('title') || 'Play video of Tata';
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'vthumb'; btn.setAttribute('aria-label', item.label);
    if (item.kind === 'file' && item.poster) {
      const img = document.createElement('img'); img.src = item.poster; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; btn.appendChild(img);
    } else if (item.kind === 'file') {
      const pv = document.createElement('video'); pv.muted = true; pv.playsInline = true; pv.preload = 'metadata'; pv.tabIndex = -1; pv.setAttribute('aria-hidden', 'true');
      pv.src = item.src + (item.src.includes('#') ? '' : '#t=0.1'); btn.appendChild(pv);
    } else {
      btn.classList.add('vthumb-embed');
    }
    const ic = document.createElement('span'); ic.className = 'vplay'; ic.setAttribute('aria-hidden', 'true'); btn.appendChild(ic);
    btn.addEventListener('click', () => open(item, btn));
    return btn;
  }

  groups.forEach(g => {
    const more = g.closest('#videos') ? document.createElement('div') : null;
    let shown = INIT, all = [];
    function render() {
      all.forEach((b, i) => b.classList.toggle('v-extra', i >= shown));
      if (!more) return;
      const done = shown >= all.length;
      more.querySelector('.gallery-count').textContent = done ? 'Showing all ' + all.length + ' videos' : 'Showing ' + shown + ' of ' + all.length + ' videos';
      more.querySelector('[data-v=more]').hidden = done; more.querySelector('[data-v=all]').hidden = done; more.querySelector('[data-v=less]').hidden = shown <= INIT;
      more.hidden = all.length <= INIT;
    }
    function scan() {
      [...g.children].forEach(el => {
        if (el.classList.contains('vthumb')) return;
        const b = thumbFor(el); if (b) el.replaceWith(b);
      });
      all = [...g.children].filter(el => el.classList.contains('vthumb'));
      render();
    }
    if (more) {
      more.className = 'gallery-more videos-more';
      more.innerHTML = '<p class="gallery-count" aria-live="polite"></p><div class="cta"><button type="button" class="gbtn" data-v="more">Show more videos</button><button type="button" class="gbtn ghost" data-v="all">Show all videos</button><button type="button" class="gbtn ghost" data-v="less" hidden>Show fewer</button></div>';
      g.after(more);
      more.querySelector('[data-v=more]').onclick = () => { const first = shown; shown = Math.min(all.length, shown + BATCH); render(); if (all[first]) all[first].focus({ preventScroll: true }); };
      more.querySelector('[data-v=all]').onclick = () => { shown = all.length; render(); };
      more.querySelector('[data-v=less]').onclick = () => { shown = INIT; render(); document.getElementById('videos').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    } else shown = Infinity;
    scan();
    new MutationObserver(scan).observe(g, { childList: true });
  });
})();

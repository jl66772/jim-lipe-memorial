// Nav "More" menu. On phones the nav scrolls sideways (overflow-x:auto), which also clips anything that drops below it,
// so on small screens the open menu is moved to <body> and placed under the nav. Closes on outside tap, on a link, or Escape.
(function () {
  var more = document.querySelector('nav details.more'); if (!more) return;
  var menu = more.querySelector('div'), nav = more.closest('nav'), home = menu.parentNode;
  menu.classList.add('more-menu');
  var mq = window.matchMedia('(max-width:600px)');
  function place() {
    if (!more.open || !mq.matches) return;
    var nr = nav.getBoundingClientRect(), sr = more.querySelector('summary').getBoundingClientRect();
    menu.style.top = Math.round(nr.bottom + 4) + 'px';
    var w = menu.offsetWidth || 190;
    var left = Math.min(Math.max(8, sr.right - w), window.innerWidth - w - 8);
    menu.style.left = Math.round(left) + 'px';
    menu.style.maxHeight = Math.max(120, window.innerHeight - nr.bottom - 16) + 'px';
  }
  function sync() {
    if (more.open && mq.matches) { if (menu.parentNode !== document.body) document.body.appendChild(menu); menu.classList.add('floating'); place(); }
    else { if (menu.parentNode !== home) home.appendChild(menu); menu.classList.remove('floating'); menu.style.top = menu.style.left = menu.style.maxHeight = ''; }
  }
  more.addEventListener('toggle', sync);
  window.addEventListener('resize', function () { sync(); });
  window.addEventListener('scroll', place, { passive: true });
  nav.addEventListener('scroll', function () { if (more.open && mq.matches) more.open = false; }, { passive: true });
  document.addEventListener('click', function (ev) {
    if (!more.open) return;
    var t = ev.target;
    if (menu.contains(t) && t.closest('a')) { more.open = false; return; }
    if (!more.contains(t) && !menu.contains(t)) more.open = false;
  }, true);
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && more.open) { more.open = false; more.querySelector('summary').focus(); } });
})();

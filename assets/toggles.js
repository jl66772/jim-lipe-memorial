// Section & page switches from the Family Dashboard (Firestore settings/site). Loaded in <head>, before the page draws.
// Turned-off keys become CSS rules that hide every element whose data-tg lists the key, so nothing flashes on repeat visits.
// First visit: toggleable parts wait (invisible) until the settings arrive, at most 1.5 s, then show anyway.
(function () {
  var KEY = 'tg-settings-v1', d = document.documentElement, st = document.createElement('style'), cached = null;
  function css(s) {
    var r = '';
    Object.keys((s && s.off) || {}).forEach(function (k) {
      k = String(k).replace(/[^a-z0-9-]/gi, ''); if (!k) return;
      r += '[data-tg~="' + k + '"]{display:none!important}[data-tg-page="' + k + '"]{display:none!important}.resting[data-rest="' + k + '"]{display:block!important}';
    });
    if (s && s.pauseSubmissions) r += '[data-tg~="submit"]{display:none!important}.paused-note{display:block!important}';
    st.textContent = r; window.TG_STATE = s;
  }
  try { cached = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
  if (cached) css(cached); else d.classList.add('tg-wait');
  (document.head || d).appendChild(st);
  var done = function () { d.classList.remove('tg-wait'); };
  setTimeout(done, 1500);
  var T = window.TG; if (!T || !T.k) return done();
  fetch('https://firestore.googleapis.com/v1/projects/' + T.p + '/databases/(default)/documents/settings/site?key=' + T.k)
    .then(function (r) { return r.ok ? r.json() : {}; })
    .then(function (j) {
      var f = j.fields || {}, off = {}, m = (f.off && f.off.mapValue && f.off.mapValue.fields) || {};
      Object.keys(m).forEach(function (k) { if (m[k].booleanValue) off[k] = true; });
      var s = { off: off, pauseSubmissions: !!(f.pauseSubmissions && f.pauseSubmissions.booleanValue) };
      css(s); try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
      done();
    }).catch(done);
  window.TG_APPLY = function (s) { css(s); try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} };
})();

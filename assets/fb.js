// Live (Firebase) parts of the public site: Share a Memory, Letters for Later, photo uploads, and approved content.
// Config comes from window.FB (written by build.py from site.json). Nothing here can read pending items or sealed letters:
// Firestore security rules enforce that, this file just asks.
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import { getFirestore, collection, doc, setDoc, getDoc, getDocs, query, where, serverTimestamp, Timestamp, writeBatch, increment }
  from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
const C = window.FB || {};
const app = initializeApp(C.config);
const db = getFirestore(app);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = id => document.getElementById(id);
const MB = 1024 * 1024, IMG_MAX = 25 * MB, VID_MAX = 200 * MB;
let _st = null;
async function storage() {
  if (!_st) { const m = await import("https://www.gstatic.com/firebasejs/12.6.0/firebase-storage.js"); _st = { m, s: m.getStorage(app) }; }
  return _st;
}
const safeName = n => (n || 'file').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80);
function msg(form, text, ok) { const p = form.querySelector('.form-msg'); p.textContent = text; p.className = 'form-msg ' + (ok ? 'ok' : 'err'); }
function busy(form, on) { form.querySelectorAll('button,input,textarea,select').forEach(el => el.disabled = on); }
const trap = form => (form.querySelector('[name=website]')?.value || '').trim() !== '';   // honeypot: bots fill it, people never see it
function checkFile(f, imagesOnly) {
  if (!f || !f.size) return null;
  const isImg = /^image\//.test(f.type), isVid = /^video\//.test(f.type);
  if (!isImg && !(isVid && !imagesOnly)) return 'Please choose ' + (imagesOnly ? 'a photo.' : 'a photo or video.');
  if (isImg && f.size > IMG_MAX) return f.name + ' is too big (photos up to 25 MB).';
  if (isVid && f.size > VID_MAX) return f.name + ' is too big (videos up to 200 MB).';
  return null;
}
async function put(path, file, onPct) {
  const { m, s } = await storage();
  const task = m.uploadBytesResumable(m.ref(s, path), file, { contentType: file.type });
  await new Promise((res, rej) => task.on('state_changed', t => onPct && onPct(t.bytesTransferred / t.totalBytes), rej, res));
}

// ---------- Share a Memory ----------
const mf = $('memory-form');
if (mf) mf.addEventListener('submit', async ev => {
  ev.preventDefault();
  const f = new FormData(mf), name = (f.get('name') || '').trim(), text = (f.get('text') || '').trim();
  const relationship = (f.get('relationship') || '').trim(), prompt = (f.get('prompt') || '').trim();
  if (trap(mf)) { mf.reset(); return msg(mf, 'Thank you! Your memory was sent.', true); }
  if (!name || text.length < 10) return msg(mf, 'Please add your name and a memory (at least a sentence).', false);
  const file = C.uploads ? f.get('photo') : null, bad = checkFile(file, true);
  if (bad) return msg(mf, bad, false);
  busy(mf, true); msg(mf, 'Sending…', true);
  try {
    const ref = doc(collection(db, 'memories'));
    const data = { name: name.slice(0, 80), text: text.slice(0, 5000), status: 'pending', createdAt: serverTimestamp() };
    if (relationship) data.relationship = relationship.slice(0, 80);
    if (prompt) data.prompt = prompt.slice(0, 120);
    if (file && file.size) { const path = 'memories/' + ref.id + '/' + safeName(file.name); await put(path, file); data.photoPath = path; data.photoType = file.type; }
    await setDoc(ref, data);
    mf.reset(); msg(mf, 'Thank you! Your memory was sent. It will appear here once the family has seen it.', true);
  } catch (e) { console.error(e); msg(mf, 'Sorry, that did not go through. Please try again.', false); }
  busy(mf, false);
});

// ---------- Letters for Later (date or grow-up milestone) ----------
const MS = Object.fromEntries((C.milestones || []).map(m => [m.id, m.label]));
const lf = $('letter-form');
if (lf) {
  const dateIn = lf.querySelector('[name=unlock]'), ageSel = lf.querySelector('[name=age]'), msSel = lf.querySelector('[name=milestone]');
  const tomorrow = new Date(Date.now() + 2 * 864e5); dateIn.min = tomorrow.toISOString().slice(0, 10); dateIn.max = '2099-12-31';
  const sync = () => {
    const w = lf.querySelector('[name=when]:checked')?.value || 'date';
    lf.querySelector('.when-ms').hidden = w !== 'milestone'; lf.querySelector('.when-date').hidden = w !== 'date';
    lf.querySelector('.when-custom').hidden = !(w === 'milestone' && msSel.value === 'custom');
    if (ageSel) ageSel.closest('label').hidden = w !== 'date';
  };
  lf.querySelectorAll('[name=when]').forEach(r => r.addEventListener('change', sync)); msSel.addEventListener('change', sync); sync();
  if (ageSel && C.birthday) ageSel.addEventListener('change', () => {
    const a = +ageSel.value; if (!a) return; const [y, m, d] = C.birthday.split('-').map(Number);
    dateIn.value = String(y + a).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    const lab = lf.querySelector('[name=label]'); if (!lab.value) lab.value = 'For your ' + a + (a % 10 == 1 && a != 11 ? 'st' : a % 10 == 2 && a != 12 ? 'nd' : a % 10 == 3 && a != 13 ? 'rd' : 'th') + ' birthday';
  });
  lf.addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = new FormData(lf), from = (f.get('from') || '').trim(), text = (f.get('text') || '').trim(), label = (f.get('label') || '').trim();
    const w = f.get('when') || 'date';
    if (trap(lf)) { lf.reset(); sync(); return msg(lf, 'Thank you! Your letter is sealed.', true); }
    if (!from || text.length < 10) return msg(lf, 'Please add your name and your letter.', false);
    let when = null, ms = null, msLabel = '';
    if (w === 'date') {
      if (!f.get('unlock')) return msg(lf, 'Please pick the day it should open.', false);
      const [y, m, d] = String(f.get('unlock')).split('-').map(Number); when = new Date(y, m - 1, d, 0, 0, 0);
      if (!(when > new Date(Date.now() + 864e5 + 6e4))) return msg(lf, 'Please pick a day at least two days from now.', false);
    } else {
      ms = f.get('milestone'); msLabel = (f.get('milestoneLabel') || '').trim();
      if (ms === 'custom' && !msLabel) return msg(lf, 'Please describe the moment.', false);
    }
    busy(lf, true); msg(lf, 'Sealing your letter…', true);
    try {
      const id = doc(collection(db, 'letters')).id, b = writeBatch(db);
      const meta = { from: from.slice(0, 80), showFrom: !f.get('anon'), status: 'pending', createdAt: serverTimestamp() };
      if (label) meta.label = label.slice(0, 120);
      let done;
      if (when) {
        const unlockAt = Timestamp.fromDate(when); meta.unlockAt = unlockAt;
        b.set(doc(db, 'letterBodies', id), { text: text.slice(0, 20000), unlockAt });
        done = 'Nobody can read it, not even the family, until ' + when.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) + '.';
      } else {
        const mid = ms === 'custom' ? 'custom-' + id : ms; meta.milestone = mid;
        if (ms === 'custom') meta.milestoneLabel = msLabel.slice(0, 80);
        b.set(doc(db, 'letterBodies', id), { text: text.slice(0, 20000), milestone: mid });
        done = ms === 'miss-me' ? 'James will be able to open it whenever she misses her Tata, once the family has approved it.'
          : 'It stays sealed, even from the family, until “' + (ms === 'custom' ? msLabel : MS[ms]) + '” comes.';
      }
      b.set(doc(db, 'letters', id), meta);
      await b.commit();
      lf.reset(); sync(); msg(lf, 'Your letter is sealed. ' + done, true);
    } catch (e) { console.error(e); msg(lf, 'Sorry, that did not go through. Please try again.', false); }
    busy(lf, false);
  });
}

// ---------- Photo / video uploads ----------
const uf = $('upload-form');
if (uf && C.uploads) uf.addEventListener('submit', async ev => {
  ev.preventDefault();
  const f = new FormData(uf), name = (f.get('name') || '').trim(), caption = (f.get('caption') || '').trim();
  const files = [...uf.querySelector('[name=files]').files];
  if (trap(uf)) { uf.reset(); return msg(uf, 'Thank you! Your photos were sent.', true); }
  if (!name || !files.length) return msg(uf, 'Please add your name and choose at least one photo or video.', false);
  for (const file of files) { const bad = checkFile(file, false); if (bad) return msg(uf, bad, false); }
  busy(uf, true);
  try {
    let n = 0;
    for (const file of files) {
      const ref = doc(collection(db, 'uploads')), path = 'uploads/' + ref.id + '/' + safeName(file.name);
      await put(path, file, p => msg(uf, 'Uploading ' + (n + 1) + ' of ' + files.length + '… ' + Math.round(p * 100) + '%', true));
      const data = { name: name.slice(0, 80), path, contentType: file.type, size: file.size, status: 'pending', createdAt: serverTimestamp() };
      if (caption) data.caption = caption.slice(0, 300);
      await setDoc(ref, data); n++;
    }
    uf.reset(); msg(uf, 'Thank you! ' + n + ' file' + (n > 1 ? 's' : '') + ' sent. They will appear in the gallery once the family has seen them.', true);
  } catch (e) { console.error(e); msg(uf, 'Sorry, an upload did not go through. Please try again.', false); }
  busy(uf, false);
});


// ---------- Voice & video messages ----------
const MSG_MAX = 100 * MB, MSG_SECS = 300;
const msgf = $('message-form');
let recorded = null;   // { file, secs }
function mediaSecs(file) {
  return new Promise(res => {
    const el = document.createElement(/^video/.test(file.type) ? 'video' : 'audio'); el.preload = 'metadata';
    el.onloadedmetadata = () => { res(isFinite(el.duration) ? el.duration : null); URL.revokeObjectURL(el.src); };
    el.onerror = () => res(null); el.src = URL.createObjectURL(file); setTimeout(() => res(null), 5000);
  });
}
if (msgf) {
  const live = msgf.querySelector('.rec-live'), stat = msgf.querySelector('.rec-status'), stopB = msgf.querySelector('.rec-stop'), prev = msgf.querySelector('.rec-preview');
  let rec = null, stream = null, t0 = 0, tick = null, auto = null;
  const pick = kind => (kind === 'video' ? ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'] : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'])
    .find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  const stopAll = () => { clearInterval(tick); clearTimeout(auto); stream && stream.getTracks().forEach(t => t.stop()); stream = null; live.hidden = true; live.srcObject = null; stopB.hidden = true; };
  msgf.querySelectorAll('[data-rec]').forEach(btn => btn.addEventListener('click', async () => {
    const kind = btn.dataset.rec;
    if (!navigator.mediaDevices || !window.MediaRecorder) { stat.textContent = 'Recording is not supported in this browser. You can choose a clip instead.'; return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia(kind === 'video' ? { audio: true, video: { width: { ideal: 640 }, height: { ideal: 480 } } } : { audio: true });
    } catch (e) { stat.textContent = 'Could not use the ' + (kind === 'video' ? 'camera' : 'microphone') + '. Please allow access, or choose a clip instead.'; return; }
    const type = pick(kind), chunks = [];
    rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 96000, videoBitsPerSecond: 1000000 } : undefined);
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      const secs = Math.round((Date.now() - t0) / 1000), base = (rec.mimeType || type || (kind + '/webm')).split(';')[0];
      const file = new File(chunks, 'message.' + (base.split('/')[1] || 'webm'), { type: base });
      recorded = { file, secs }; stopAll();
      prev.innerHTML = ''; const el = document.createElement(kind); el.controls = true; el.src = URL.createObjectURL(file); if (kind === 'video') el.playsInline = true; prev.appendChild(el);
      stat.textContent = 'Recorded ' + Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0') + '. Listen back, then press Send, or record again.';
    };
    if (kind === 'video') { live.hidden = false; live.srcObject = stream; live.play().catch(() => {}); }
    recorded = null; prev.innerHTML = ''; rec.start(1000); t0 = Date.now(); stopB.hidden = false;
    tick = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); stat.textContent = '● Recording ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') + ' (up to 5:00)'; }, 500);
    auto = setTimeout(() => rec.state === 'recording' && rec.stop(), MSG_SECS * 1000);
  }));
  stopB.addEventListener('click', () => rec && rec.state === 'recording' && rec.stop());
  msgf.addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = new FormData(msgf), name = (f.get('name') || '').trim(), relationship = (f.get('relationship') || '').trim();
    if (trap(msgf)) { msgf.reset(); return msg(msgf, 'Thank you! Your message was sent.', true); }
    let file = recorded?.file, secs = recorded?.secs ?? null;
    const picked = f.get('clip'); if (picked && picked.size) { file = picked; secs = await mediaSecs(picked); }
    if (!name || !file) return msg(msgf, 'Please add your name and record or choose a message.', false);
    if (!/^(audio|video)\//.test(file.type)) return msg(msgf, 'Please choose an audio or video clip.', false);
    if (file.size > MSG_MAX) return msg(msgf, 'That clip is too big (up to 100 MB).', false);
    if (secs != null && secs > MSG_SECS + 5) return msg(msgf, 'That clip is longer than 5 minutes. Please trim it or record a shorter one.', false);
    busy(msgf, true);
    try {
      const ref = doc(collection(db, 'messages')), path = 'messages/' + ref.id + '/' + safeName(file.name);
      await put(path, file, p => msg(msgf, 'Sending… ' + Math.round(p * 100) + '%', true));
      const data = { name: name.slice(0, 80), kind: /^video/.test(file.type) ? 'video' : 'audio', path, contentType: file.type.slice(0, 100), size: file.size, status: 'pending', createdAt: serverTimestamp() };
      if (relationship) data.relationship = relationship.slice(0, 80);
      if (secs != null) data.durationSec = Math.min(310, Math.max(0, Math.round(secs)));
      await setDoc(ref, data);
      msgf.reset(); recorded = null; prev.innerHTML = ''; stat.textContent = '';
      msg(msgf, 'Thank you! Your message was sent. It will appear here once the family has listened to it.', true);
    } catch (e) { console.error(e); msg(msgf, 'Sorry, that did not go through. Please try again.', false); }
    busy(msgf, false);
  });
}

// ---------- Light a candle ----------
const CANDLE_WALL_MAX = 160;
const md = (() => { const d = new Date(); return String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();
const preview = new URLSearchParams(location.search).get('preview');
function flame(i, fresh) { const s = document.createElement('span'); s.className = 'cflame' + (fresh ? ' fresh' : ''); s.style.animationDelay = ((i * 37) % 23) / 10 + 's'; return s; }
function setCount(n) { const el = $('candle-count'); if (el) el.textContent = n === 0 ? '' : n === 1 ? '1 candle lit for Tata' : n.toLocaleString() + ' candles lit for Tata'; }
let candles = 0;
// Calendar year in Mountain Time, the same year the security rules use.
const mtYear = (d = new Date()) => +new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', year: 'numeric' }).format(d);
const candleYear = d => d.year ?? (d.createdAt?.toDate ? mtYear(d.createdAt.toDate()) : 2026);
async function showCandles() {
  const wall = $('candle-wall'); if (!wall) return;
  const sec = $('candle-box').closest('section'), sp = $('candle-special');
  const bday = C.tata_birthday && (md === C.tata_birthday || preview === 'birthday'), rem = C.remembrance && (md === C.remembrance || preview === 'remembrance');
  if (bday || rem) { sec.classList.add('special-day'); sp.hidden = false; sp.textContent = bday ? 'Today is your Tata\'s birthday. Light a candle for him, James.' : 'Today we remember your Tata together. Light a candle for him.'; }
  const thisYear = mtYear();
  try { const s = await getDoc(doc(db, 'stats', 'candles')); const d = s.exists() ? s.data() : {}; candles = (d.year ?? 2026) === thisYear ? (d.count || 0) : 0; } catch (e) { candles = 0; }
  setCount(candles);
  const yl = $('candle-year'); if (yl) yl.textContent = 'Candles lit in ' + thisYear + ': ' + candles.toLocaleString();
  if (!candles) { const e = document.createElement('span'); e.className = 'cempty'; e.textContent = 'Be the first to light a candle for Tata.'; wall.appendChild(e); }
  for (let i = 0; i < Math.min(candles, CANDLE_WALL_MAX); i++) wall.appendChild(flame(i));
  if (candles > CANDLE_WALL_MAX) { const m = document.createElement('span'); m.className = 'cmore'; m.textContent = '+' + (candles - CANDLE_WALL_MAX).toLocaleString(); wall.appendChild(m); }
  const rows = (await approved('candles')).docs.map(d => d.data()).filter(d => !d.blank && (d.note || d.name) && candleYear(d) === thisYear).sort((a, b) => byDate(b, a));
  const notes = $('candle-notes');
  notes.innerHTML = rows.map(r => '<p class="cnote"><span>🕯</span> ' + (r.note ? esc(r.note) : '') + (r.name ? ' <cite>' + (r.note ? '— ' : '') + esc(r.name) + '</cite>' : '') + '</p>').join('');
}
const cf = $('candle-form');
if (cf) cf.addEventListener('submit', async ev => {
  ev.preventDefault();
  const f = new FormData(cf);
  let note = (f.get('note') || '').trim(), name = (f.get('name') || '').trim();
  if (trap(cf)) { cf.reset(); return msg(cf, 'Your candle is lit.', true); }
  busy(cf, true);
  try {
    const stat = doc(db, 'stats', 'candles');
    let cur = {}; try { const x = await getDoc(stat); cur = x.exists() ? x.data() : {}; } catch (e) {}
    const thisYear = mtYear(), rollover = (cur.year ?? 2026) < thisYear;
    const blank = !note && !name;
    const light = async (withText) => {
      const b = writeBatch(db);
      if (rollover) {
        b.update(stat, { count: 1, year: thisYear });
        b.set(doc(db, 'candleYears', String(cur.year ?? 2026)), { year: cur.year ?? 2026, count: cur.count || 0, archivedAt: serverTimestamp() });
      } else b.update(stat, { count: increment(1) });
      const ref = doc(collection(db, 'candles'));
      if (withText && !blank) {
        const d = { status: 'pending', blank: false, year: thisYear, createdAt: serverTimestamp() };
        if (note) d.note = note.slice(0, 140);
        if (name) d.name = name.slice(0, 60);
        b.set(ref, d);
      } else b.set(ref, { blank: true, year: thisYear, status: 'approved', createdAt: serverTimestamp() });
      await b.commit();
    };
    try { await light(true); }
    catch (e) {   // notes can be paused by the family; the candle itself still counts
      if (blank) throw e;
      await light(false); note = ''; name = '';
    }
    if (rollover) { candles = 0; const wall0 = $('candle-wall'); if (wall0) wall0.innerHTML = ''; }
    candles++; setCount(candles); const yl2 = $('candle-year'); if (yl2) yl2.textContent = 'Candles lit in ' + mtYear() + ': ' + candles.toLocaleString(); const wall = $('candle-wall'); wall.querySelector('.cempty')?.remove();
    if (candles <= CANDLE_WALL_MAX) wall.appendChild(flame(candles, true));
    cf.reset(); msg(cf, note ? 'Your candle is lit. Your note will appear once the family has read it.' : 'Your candle is lit. Thank you.', true);
  } catch (e) { console.error(e); msg(cf, 'Sorry, the candle did not light. Please try again.', false); }
  setTimeout(() => busy(cf, false), 4000);
});

// ---------- Approved content (public reads; rules only return approved items) ----------
const approved = c => getDocs(query(collection(db, c), where('status', '==', 'approved')));
const byDate = (a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0);
async function url(path) { const { m, s } = await storage(); return m.getDownloadURL(m.ref(s, path)); }
window.FBAPI = { db, approved, url, esc, byDate, storage };

async function showMemories() {
  const box = $('live-memories'); if (!box) return;
  const rows = (await approved('memories')).docs.map(d => ({ id: d.id, ...d.data() })).sort(byDate);
  if (!rows.length) return;
  $('memories-empty')?.remove();
  for (const m of rows) {
    const el = document.createElement('blockquote'); el.className = 'memcard';
    el.innerHTML = (m.prompt ? '<div class="eyebrow">' + esc(m.prompt) + '</div>' : '') + '<p>' + esc(m.text).replace(/\n/g, '<br>') + '</p><cite>' + esc(m.name) + (m.relationship ? ', ' + esc(m.relationship) : '') + '</cite>';
    box.appendChild(el);
    if (m.photoPath && C.uploads) url(m.photoPath).then(u => { const i = document.createElement('img'); i.src = u; i.alt = 'Photo shared with this memory'; i.loading = 'lazy'; i.className = 'memphoto'; el.insertBefore(i, el.querySelector('p')); }).catch(() => {});
  }
}
async function showUploads() {
  const box = $('shared-photos'); if (!box || !C.uploads) return;
  const rows = (await approved('uploads')).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => byDate(a, b) || (a.id < b.id ? -1 : 1));
  if (!rows.length) return;
  const grid = box.querySelector('.grid'); box.hidden = false; const potd = [];
  for (const r of rows) {
    try {
      const u = await url(r.path);
      if (/^video\//.test(r.contentType)) { const v = document.createElement('video'); v.controls = true; v.preload = 'metadata'; v.playsInline = true; v.src = u; box.querySelector('.videos').appendChild(v); }
      else {
        const a = document.createElement('a'); a.className = 'lb'; a.href = u; a.innerHTML = '<img src="' + esc(u) + '" loading="lazy" alt="' + esc(r.caption || 'Photo shared by ' + r.name) + '">'; grid.appendChild(a); window.lbAdd && window.lbAdd(a);
        potd.push({ full: u, cap: (r.caption ? r.caption + ' · ' : '') + 'Shared by ' + r.name });
      }
    } catch (e) { console.warn(e); }
  }
  // Photo of the day draws from the gallery plus approved uploads, same pick for everyone on a given date
  if (potd.length && window.POTD_STATIC && window.potdShow) { const all = window.POTD_STATIC.concat(potd); window.potdShow(all[window.POTD_HASH % all.length]); }
}
async function showMessages() {
  const box = $('live-messages'); if (!box) return;
  // Clips of Tata himself live in Tata's Voice, not here
  const rows = (await approved('messages')).docs.map(d => ({ id: d.id, ...d.data() })).filter(r => !r.tataVoice && !r.voiceShare).sort(byDate);
  if (!rows.length) return;
  $('messages-empty')?.remove();
  for (const r of rows) {
    try {
      const u = await url(r.path), el = document.createElement('figure'); el.className = 'msgcard';
      el.innerHTML = (r.kind === 'video' ? '<video controls preload="metadata" playsinline src="' + esc(u) + '"></video>' : '<audio controls preload="none" src="' + esc(u) + '"></audio>') +
        '<figcaption>' + (r.kind === 'video' ? '🎥 ' : '🎙 ') + esc(r.name) + (r.relationship ? ', ' + esc(r.relationship) : '') + (r.caption ? '<br><span class="small">' + esc(r.caption) + '</span>' : '') + '</figcaption>';
      box.appendChild(el);
      fixDuration(el.querySelector('audio,video'));
    } catch (e) { console.warn(e); }
  }
}
// Browser-recorded webm files have no duration header; nudge the player so the seek bar works.
function fixDuration(m) {
  if (!m) return;
  m.addEventListener('loadedmetadata', () => {
    if (m.duration !== Infinity) return;
    const back = () => { m.removeEventListener('timeupdate', back); m.currentTime = 0; };
    m.addEventListener('timeupdate', back); m.currentTime = 1e101;
  });
}
async function showLetters() {
  const box = $('live-letters'); if (!box) return;
  const rows = (await approved('letters')).docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.unlockAt ? a.unlockAt.toMillis() : 9e15) - (b.unlockAt ? b.unlockAt.toMillis() : 9e15));
  let reached = new Set();
  if (rows.some(l => l.milestone)) { try { (await getDocs(collection(db, 'milestones'))).forEach(d => d.data().unlocked && reached.add(d.id)); } catch (e) {} }
  const now = Date.now(), fmt = t => t.toDate().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  for (const l of rows) {
    const from = l.showFrom ? esc(l.from) : 'Someone who loves you', el = document.createElement('article');
    const whenTxt = l.unlockAt ? 'Opens ' + fmt(l.unlockAt) : 'Opens: ' + (l.milestoneLabel || MS[l.milestone] || 'a special moment');
    const canOpen = l.unlockAt ? l.unlockAt.toMillis() <= now : (l.milestone === 'miss-me' || reached.has(l.milestone));
    let body = null;
    if (canOpen) { try { const s = await getDoc(doc(db, 'letterBodies', l.id)); if (s.exists()) body = s.data().text; } catch (e) {} }
    if (body != null) {
      el.className = 'letter open' + (l.milestone === 'miss-me' ? ' missme' : '');
      el.innerHTML = '<div class="eyebrow">' + esc(l.label || (l.milestone ? (l.milestoneLabel || MS[l.milestone] || '') : '')) + '</div><details><summary>Open this letter</summary><p>' + esc(body).replace(/\n/g, '<br>') + '</p></details><cite>From ' + from + '</cite>';
    } else {
      el.className = 'letter sealed';
      el.innerHTML = '<div class="seal">✉</div><div class="eyebrow">Sealed</div><h3>' + esc(l.label || (l.unlockAt ? 'Opens on ' + fmt(l.unlockAt) : (l.milestoneLabel || MS[l.milestone] || 'For a special moment'))) + '</h3><p>' + esc(whenTxt) + '</p><cite>From ' + from + '</cite>';
    }
    box.appendChild(el);
  }
}

// ---------- Ask about Tata ----------
async function showAsk() {
  const box = $('ask-list'); if (!box) return;
  const qs = (await getDocs(query(collection(db, 'questions'), where('hidden', '==', false)))).docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || byDate(a, b));
  const ans = (await approved('answers')).docs.map(d => d.data()).sort(byDate);
  if (!qs.length) { box.innerHTML = '<p class="placeholder">[Questions from James\'s family will appear here]</p>'; return; }
  box.innerHTML = qs.map(q => {
    const mine = ans.filter(a => a.questionId === q.id);
    return '<article class="askq" data-q="' + esc(q.id) + '"><h3>' + esc(q.text) + '</h3>' +
      (mine.length ? mine.map(a => '<blockquote class="answer"><p>' + esc(a.text).replace(/\n/g, '<br>') + '</p><cite>' + esc(a.name) + (a.relationship ? ', ' + esc(a.relationship) : '') + '</cite></blockquote>').join('') : '<p class="small muted">No answers yet. Do you know?</p>') +
      '<details class="ansbox" data-tg="answer-form submit"><summary>Answer this</summary><form class="fbform answer-form" novalidate>' + '<div class="hp" aria-hidden="true"><label>Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label></div>' +
      '<label>Your name<input name="name" required maxlength="80" autocomplete="name"></label><label>How you knew Tata (optional)<input name="relationship" maxlength="80"></label>' +
      '<label>Your answer<textarea name="text" required maxlength="2000" rows="4"></textarea></label><button type="submit" class="gbtn">Send answer</button><p class="form-msg" role="status" aria-live="polite"></p></form></details></article>';
  }).join('');
  box.querySelectorAll('.answer-form').forEach(form => form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = new FormData(form), name = (f.get('name') || '').trim(), text = (f.get('text') || '').trim(), rel = (f.get('relationship') || '').trim();
    if (trap(form)) { form.reset(); return msg(form, 'Thank you! Your answer was sent.', true); }
    if (!name || text.length < 2) return msg(form, 'Please add your name and your answer.', false);
    busy(form, true);
    try {
      const d = { questionId: form.closest('.askq').dataset.q, name: name.slice(0, 80), text: text.slice(0, 2000), status: 'pending', createdAt: serverTimestamp() };
      if (rel) d.relationship = rel.slice(0, 80);
      await setDoc(doc(collection(db, 'answers')), d);
      form.reset(); msg(form, 'Thank you! Your answer will appear here once the family has read it.', true);
    } catch (e) { console.error(e); msg(form, 'Sorry, that did not go through. Please try again.', false); }
    busy(form, false);
  }));
}

// ---------- Tata's voice ----------
async function showVoice() {
  const box = $('voice-clips'); if (!box) return;
  const [m, u] = await Promise.all([approved('messages'), C.uploads ? approved('uploads') : Promise.resolve({ docs: [] })]);
  const rows = [...m.docs, ...u.docs].map(d => ({ id: d.id, ...d.data() })).filter(r => r.tataVoice && /^(audio|video)\//.test(r.contentType || '')).sort(byDate);
  if (!rows.length) return;
  $('voice-empty').hidden = true;
  for (const r of rows) {
    try {
      const url_ = await url(r.path), el = document.createElement('figure'); el.className = 'msgcard voice';
      const vid = /^video\//.test(r.contentType);
      el.innerHTML = (vid ? '<video controls preload="metadata" playsinline src="' + esc(url_) + '"></video>' : '<audio controls preload="metadata" src="' + esc(url_) + '"></audio>') +
        '<figcaption>' + esc(r.caption || 'Your Tata') + '<br><span class="small">Shared by ' + esc(r.name) + '</span></figcaption>';
      box.appendChild(el); fixDuration(el.querySelector('audio,video'));
    } catch (e) { console.warn(e); }
  }
}

// Family share a recording of Tata: a pending message (voiceShare) + a private voice-library candidate with the same id, written together.
const vsf = $('voice-share-form');
if (vsf) vsf.addEventListener('submit', async ev => {
  ev.preventDefault();
  const f = new FormData(vsf), name = (f.get('name') || '').trim(), caption = (f.get('caption') || '').trim(), file = f.get('clip');
  if (trap(vsf)) { vsf.reset(); return msg(vsf, 'Thank you! Your recording was sent.', true); }
  if (!name || !file || !file.size) return msg(vsf, 'Please add your name and choose a recording.', false);
  if (!/^(audio|video)\//.test(file.type)) return msg(vsf, 'Please choose an audio or video file.', false);
  if (file.size > MSG_MAX) return msg(vsf, 'That file is too big (up to 100 MB).', false);
  busy(vsf, true);
  try {
    const ref = doc(collection(db, 'messages')), path = 'messages/' + ref.id + '/' + safeName(file.name);
    await put(path, file, p => msg(vsf, 'Sending… ' + Math.round(p * 100) + '%', true));
    const m = { name: name.slice(0, 80), kind: /^video/.test(file.type) ? 'video' : 'audio', path, contentType: file.type.slice(0, 100), size: file.size, voiceShare: true, status: 'pending', createdAt: serverTimestamp() };
    if (caption) m.caption = caption.slice(0, 300);
    const v = { source: 'family', messageId: ref.id, name: m.name, path, contentType: m.contentType, size: file.size, status: 'pending', speaker: 'unreviewed', quality: 'unreviewed', singing: false, createdAt: serverTimestamp() };
    if (caption) v.caption = m.caption;
    const b = writeBatch(db); b.set(ref, m); b.set(doc(db, 'voiceLibrary', ref.id), v); await b.commit();
    vsf.reset(); msg(vsf, 'Thank you! James\'s family will listen to it soon.', true);
  } catch (e) { console.error(e); msg(vsf, 'Sorry, that did not go through. Please try again.', false); }
  busy(vsf, false);
});

// ---------- Cookbook & sayings ----------
const rf = $('recipe-form');
if (rf) rf.addEventListener('submit', async ev => {
  ev.preventDefault();
  const f = new FormData(rf), g = k => (f.get(k) || '').trim();
  if (trap(rf)) { rf.reset(); return msg(rf, 'Thank you! Your recipe was sent.', true); }
  if (!g('name') || g('title').length < 2 || g('ingredients').length < 3 || g('steps').length < 5) return msg(rf, 'Please add your name, the recipe name, ingredients and steps.', false);
  const file = C.uploads ? f.get('photo') : null, bad = checkFile(file, true);
  if (bad) return msg(rf, bad, false);
  busy(rf, true); msg(rf, 'Sending…', true);
  try {
    const ref = doc(collection(db, 'recipes'));
    const d = { name: g('name').slice(0, 80), title: g('title').slice(0, 120), ingredients: g('ingredients').slice(0, 5000), steps: g('steps').slice(0, 10000), status: 'pending', createdAt: serverTimestamp() };
    if (g('story')) d.story = g('story').slice(0, 3000);
    if (file && file.size) { const path = 'recipes/' + ref.id + '/' + safeName(file.name); await put(path, file); d.photoPath = path; d.photoType = file.type; }
    await setDoc(ref, d);
    rf.reset(); msg(rf, 'Thank you! Your recipe will appear in the cookbook once the family has read it.', true);
  } catch (e) { console.error(e); msg(rf, 'Sorry, that did not go through. Please try again.', false); }
  busy(rf, false);
});
const sf = $('saying-form');
if (sf) sf.addEventListener('submit', async ev => {
  ev.preventDefault();
  const f = new FormData(sf), g = k => (f.get(k) || '').trim();
  if (trap(sf)) { sf.reset(); return msg(sf, 'Thank you! It was sent.', true); }
  if (!g('name') || g('text').length < 2) return msg(sf, 'Please add your name and what he used to say.', false);
  busy(sf, true);
  try {
    const d = { name: g('name').slice(0, 80), kind: ['saying', 'joke', 'nickname'].includes(g('kind')) ? g('kind') : 'saying', text: g('text').slice(0, 500), status: 'pending', createdAt: serverTimestamp() };
    if (g('context')) d.context = g('context').slice(0, 500);
    await setDoc(doc(collection(db, 'sayings')), d);
    sf.reset(); msg(sf, 'Thank you! It will appear here once the family has read it.', true);
  } catch (e) { console.error(e); msg(sf, 'Sorry, that did not go through. Please try again.', false); }
  busy(sf, false);
});
const lines = t => esc(t).split('\n').map(x => x.trim()).filter(Boolean);
async function showKitchen() {
  const rbox = $('recipe-list'), sbox = $('saying-list'); if (!rbox && !sbox) return;
  if (rbox) {
    const rows = (await approved('recipes')).docs.map(d => ({ id: d.id, ...d.data() })).sort(byDate);
    if (rows.length) { $('recipes-empty')?.remove(); }
    for (const r of rows) {
      const el = document.createElement('article'); el.className = 'recipe';
      el.innerHTML = '<h3>' + esc(r.title) + '</h3>' + (r.story ? '<p class="story">' + esc(r.story).replace(/\n/g, '<br>') + '</p>' : '') +
        '<div class="rcols"><div><div class="eyebrow">Ingredients</div><ul>' + lines(r.ingredients).map(x => '<li>' + x + '</li>').join('') + '</ul></div>' +
        '<div><div class="eyebrow">Steps</div><ol>' + lines(r.steps).map(x => '<li>' + x + '</li>').join('') + '</ol></div></div><cite>Shared by ' + esc(r.name) + '</cite>';
      rbox.appendChild(el);
      if (r.photoPath && C.uploads) url(r.photoPath).then(u => { const i = document.createElement('img'); i.src = u; i.alt = r.title; i.loading = 'lazy'; i.className = 'rphoto'; el.insertBefore(i, el.querySelector('h3').nextSibling); }).catch(() => {});
    }
  }
  if (sbox) {
    const rows = (await approved('sayings')).docs.map(d => d.data()).sort(byDate);
    if (rows.length) $('sayings-empty')?.remove();
    const label = { saying: 'He always said', joke: 'His joke', nickname: 'A nickname' };
    sbox.insertAdjacentHTML('beforeend', rows.map(r => '<blockquote class="saying ' + esc(r.kind) + '"><div class="eyebrow">' + label[r.kind] + '</div><p>“' + esc(r.text) + '”</p>' + (r.context ? '<p class="small">' + esc(r.context) + '</p>' : '') + '<cite>' + esc(r.name) + '</cite></blockquote>').join(''));
  }
}

// ---------- Reminder sign-ups (stored privately; nothing is emailed from the site) ----------
const remf = $('reminder-form');
if (remf) remf.addEventListener('submit', async ev => {
  ev.preventDefault();
  const f = new FormData(remf), name = (f.get('name') || '').trim(), email = (f.get('email') || '').trim();
  if (trap(remf)) { remf.reset(); return msg(remf, 'Thank you! You are on the list.', true); }
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return msg(remf, 'Please add your name and a valid email.', false);
  busy(remf, true);
  try { await setDoc(doc(collection(db, 'subscribers')), { name: name.slice(0, 80), email: email.slice(0, 200), createdAt: serverTimestamp() }); remf.reset(); msg(remf, 'Thank you! James\'s family will send you a reminder.', true); }
  catch (e) { console.error(e); msg(remf, 'Sorry, that did not go through. Please try again.', false); }
  busy(remf, false);
});

showMemories().catch(e => console.warn('memories', e));
showUploads().catch(e => console.warn('uploads', e));
showLetters().catch(e => console.warn('letters', e));
showMessages().catch(e => console.warn('messages', e));
showCandles().catch(e => console.warn('candles', e));
showAsk().catch(e => console.warn('ask', e));
showVoice().catch(e => console.warn('voice', e));
showKitchen().catch(e => console.warn('kitchen', e));

// ---------- You & Tata photos (added by the family from the dashboard) ----------
async function showYouAndTata() {
  const box = $('yt-photos'); if (!box) return;
  const rows = (await approved('youAndTata')).docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || byDate(a, b));
  if (!rows.length) return;
  for (const r of rows) {
    try {
      const u = await url(r.path), fig = document.createElement('figure'); fig.className = 'yt-photo';
      const a = document.createElement('a'); a.className = 'lb'; a.href = u;
      a.innerHTML = '<img src="' + esc(u) + '" loading="lazy" alt="' + esc(r.caption || 'James and her Tata together') + '">';
      fig.appendChild(a);
      if (r.caption) { const c = document.createElement('figcaption'); c.textContent = r.caption; fig.appendChild(c); }
      box.appendChild(fig); window.lbAdd && window.lbAdd(a);
    } catch (e) { console.warn(e); }
  }
  if (box.children.length) { box.hidden = false; $('yt-empty')?.remove(); }
}
showYouAndTata().catch(e => console.warn('you and tata', e));

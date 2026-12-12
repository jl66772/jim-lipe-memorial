// Live (Firebase) parts of the public site: Share a Memory, Letters for Later, photo uploads, and approved content.
// Config comes from window.FB (written by build.py from site.json). Nothing here can read pending items or sealed letters:
// Firestore security rules enforce that, this file just asks.
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import { getFirestore, collection, doc, setDoc, getDoc, getDocs, query, where, serverTimestamp, Timestamp, writeBatch }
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

// ---------- Letters for Later ----------
const lf = $('letter-form');
if (lf) {
  const dateIn = lf.querySelector('[name=unlock]'), ageSel = lf.querySelector('[name=age]');
  const tomorrow = new Date(Date.now() + 2 * 864e5); dateIn.min = tomorrow.toISOString().slice(0, 10); dateIn.max = '2099-12-31';
  if (ageSel && C.birthday) ageSel.addEventListener('change', () => {
    const a = +ageSel.value; if (!a) return; const [y, m, d] = C.birthday.split('-').map(Number);
    dateIn.value = String(y + a).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    const lab = lf.querySelector('[name=label]'); if (!lab.value) lab.value = 'For your ' + a + (a % 10 == 1 && a != 11 ? 'st' : a % 10 == 2 && a != 12 ? 'nd' : a % 10 == 3 && a != 13 ? 'rd' : 'th') + ' birthday';
  });
  lf.addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = new FormData(lf), from = (f.get('from') || '').trim(), text = (f.get('text') || '').trim(), label = (f.get('label') || '').trim();
    if (trap(lf)) { lf.reset(); return msg(lf, 'Thank you! Your letter is sealed.', true); }
    if (!from || text.length < 10 || !f.get('unlock')) return msg(lf, 'Please add your name, your letter, and the day it should open.', false);
    const [y, m, d] = String(f.get('unlock')).split('-').map(Number), when = new Date(y, m - 1, d, 0, 0, 0);
    if (!(when > new Date(Date.now() + 864e5 + 6e4))) return msg(lf, 'Please pick a day at least two days from now.', false);
    busy(lf, true); msg(lf, 'Sealing your letter…', true);
    try {
      const id = doc(collection(db, 'letters')).id, unlockAt = Timestamp.fromDate(when), b = writeBatch(db);
      b.set(doc(db, 'letterBodies', id), { text: text.slice(0, 20000), unlockAt });
      const meta = { from: from.slice(0, 80), showFrom: !f.get('anon'), unlockAt, status: 'pending', createdAt: serverTimestamp() };
      if (label) meta.label = label.slice(0, 120);
      b.set(doc(db, 'letters', id), meta);
      await b.commit();
      lf.reset(); msg(lf, 'Your letter is sealed. Nobody can read it, not even the family, until ' + when.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) + '.', true);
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

// ---------- Approved content (public reads; rules only return approved items) ----------
const approved = c => getDocs(query(collection(db, c), where('status', '==', 'approved')));
const byDate = (a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0);
async function url(path) { const { m, s } = await storage(); return m.getDownloadURL(m.ref(s, path)); }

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
  const rows = (await approved('uploads')).docs.map(d => ({ id: d.id, ...d.data() })).sort(byDate);
  if (!rows.length) return;
  const grid = box.querySelector('.grid'); box.hidden = false;
  for (const r of rows) {
    try {
      const u = await url(r.path);
      if (/^video\//.test(r.contentType)) { const v = document.createElement('video'); v.controls = true; v.preload = 'metadata'; v.playsInline = true; v.src = u; box.querySelector('.videos').appendChild(v); }
      else { const a = document.createElement('a'); a.className = 'lb'; a.href = u; a.innerHTML = '<img src="' + esc(u) + '" loading="lazy" alt="' + esc(r.caption || 'Photo shared by ' + r.name) + '">'; grid.appendChild(a); window.lbAdd && window.lbAdd(a); }
    } catch (e) { console.warn(e); }
  }
}
async function showLetters() {
  const box = $('live-letters'); if (!box) return;
  const rows = (await approved('letters')).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.unlockAt.toMillis() - b.unlockAt.toMillis());
  const now = Date.now(), fmt = t => t.toDate().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  for (const l of rows) {
    const from = l.showFrom ? esc(l.from) : 'Someone who loves you', el = document.createElement('article');
    let body = null;
    if (l.unlockAt.toMillis() <= now) { try { const s = await getDoc(doc(db, 'letterBodies', l.id)); if (s.exists()) body = s.data().text; } catch (e) {} }
    if (body != null) { el.className = 'letter open'; el.innerHTML = '<div class="eyebrow">' + esc(l.label || '') + '</div><p>' + esc(body).replace(/\n/g, '<br>') + '</p><cite>From ' + from + '</cite>'; }
    else { el.className = 'letter sealed'; el.innerHTML = '<div class="seal">✉</div><div class="eyebrow">Sealed</div><h3>' + esc(l.label || 'Opens on ' + fmt(l.unlockAt)) + '</h3><p>Opens ' + fmt(l.unlockAt) + '</p><cite>From ' + from + '</cite>'; }
    box.appendChild(el);
  }
}
showMemories().catch(e => console.warn('memories', e));
showUploads().catch(e => console.warn('uploads', e));
showLetters().catch(e => console.warn('letters', e));

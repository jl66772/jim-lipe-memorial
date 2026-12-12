// Family Dashboard (admin.html). Only emails in site.json "approvers" (copied into window.FB.approvers and the security rules) can use it;
// every private read below is refused by the Firestore / Storage rules for anyone else, whatever this file does.
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";
import { getFirestore, collection, doc, getDocs, getDoc, setDoc, addDoc, updateDoc, deleteDoc, deleteField, writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
const C = window.FB, TG = window.TOGGLES || { sections: [], features: [], pages: [] };
const app = initializeApp(C.config), auth = getAuth(app), db = getFirestore(app);
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const br = s => esc(s).replace(/\n/g, '<br>');
const when = t => t && t.toDate ? t.toDate().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
const day = t => t.toDate().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
const mmss = s => s == null || !isFinite(s) ? '' : Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');
const me = () => auth.currentUser.email;
const MS = Object.fromEntries((C.milestones || []).map(m => [m.id, m.label]));
let st = null;
async function storage() { if (!st) { const m = await import("https://www.gstatic.com/firebasejs/12.6.0/firebase-storage.js"); st = { m, s: m.getStorage(app) }; } return st; }
async function fileUrl(p) { const { m, s } = await storage(); return m.getDownloadURL(m.ref(s, p)); }
async function delFile(p) { if (!p) return; try { const { m, s } = await storage(); await m.deleteObject(m.ref(s, p)); } catch (e) { console.warn(e); } }
window.ADMIN = { db, auth, storage, fileUrl, esc, br, when, load: () => load() };

// ---------- tabs ----------
function showTab(id) {
  if (!document.querySelector('[data-panel="' + id + '"]')) id = 'approvals';
  document.querySelectorAll('.tabs [data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === id ? 'true' : 'false'));
  document.querySelectorAll('.tabpanel').forEach(p => p.hidden = p.dataset.panel !== id);
  history.replaceState(null, '', '#' + id); lazyMedia();
}
document.querySelectorAll('.tabs [data-tab]').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));

$('signin').onclick = () => signInWithPopup(auth, new GoogleAuthProvider()).catch(e => { $('who').textContent = 'Sign-in failed: ' + e.message; });
$('signout').onclick = () => signOut(auth);
onAuthStateChanged(auth, u => {
  $('signin').hidden = !!u; $('signout').hidden = !u; $('queue').hidden = true;
  if (!u) { $('who').textContent = 'Sign in with the Google account on the family list.'; return; }
  if (!C.approvers.includes((u.email || '').toLowerCase())) { $('who').textContent = u.email + ' is not on the family list.'; return; }
  $('who').textContent = 'Signed in as ' + u.email; $('queue').hidden = false; showTab(location.hash.slice(1) || 'approvals'); load();
});

// ---------- content registry ----------
const media = (p, t) => '<div class="thumb" data-p="' + esc(p) + '" data-t="' + esc(t || '') + '"></div>';
const who = r => esc(r.name || 'Anonymous') + (r.relationship ? ', ' + esc(r.relationship) : '') + ' · ' + when(r.createdAt);
const voiceBtn = r => r.status === 'approved' ? '<button class="ghost" data-voice="' + (r.tataVoice ? '0' : '1') + '">' + (r.tataVoice ? '★ In Tata\'s voice (remove)' : '☆ Mark as Tata\'s voice') + '</button>' : '';
let QTEXT = {}, REACHED = new Set();
// One entry per collection: heading, how to draw an item, which file field to delete with it.
const Q = [
  { c: 'memories', title: 'Memories', type: 'Memory', file: r => r.photoPath, draw: r => (r.prompt ? '<div class="eyebrow">' + esc(r.prompt) + '</div>' : '') + '<p>' + br(r.text) + '</p>' + (r.photoPath ? media(r.photoPath, r.photoType) : '') + '<cite>' + who(r) + '</cite>' },
  { c: 'uploads', title: 'Photos & videos', type: 'Photo or video', file: r => r.path, extra: voiceBtn, draw: r => media(r.path, r.contentType) + (r.caption ? '<p>' + esc(r.caption) + '</p>' : '') + '<cite>' + who(r) + ' · ' + (Math.round(r.size / 1024 / 102.4) / 10) + ' MB</cite>' },
  { c: 'messages', title: 'Voice & video messages', type: 'Message', file: r => r.voiceShare ? null : r.path, extra: voiceBtn, draw: r => (r.voiceShare ? '<div class="eyebrow">Shared as a recording of Tata\'s voice</div>' : '') + media(r.path, r.contentType) + (r.caption ? '<p>' + esc(r.caption) + '</p>' : '') + '<cite>' + (r.kind === 'video' ? '🎥 ' : '🎙 ') + who(r) + (r.durationSec ? ' · ' + mmss(r.durationSec) : '') + '</cite>' },
  { c: 'candles', title: 'Candle notes', type: 'Candle note', draw: r => '<p>🕯 ' + esc(r.note) + '</p><cite>' + who(r) + '</cite>' },
  { c: 'letters', title: 'Letters for Later (envelopes only)', type: 'Letter envelope', note: 'You can see who wrote each letter and when it opens. The letter itself stays locked until its day or milestone, for everyone.', draw: r => {
      const opens = r.unlockAt ? 'Opens ' + day(r.unlockAt) : 'Opens at: <b>' + esc(r.milestoneLabel || MS[r.milestone] || r.milestone) + '</b>' + (r.milestone === 'miss-me' ? ' (readable once approved)' : '');
      const open = r.unlockAt ? r.unlockAt.toMillis() <= Date.now() : (r.milestone === 'miss-me' || REACHED.has(r.milestone));
      return '<h3>' + esc(r.label || '(no title)') + '</h3><p>From <b>' + esc(r.from) + '</b>' + (r.showFrom ? '' : ' (shown to James as "Someone who loves you")') + '</p><p>' + opens + ' · written ' + when(r.createdAt) + '</p>' +
        (open ? '<button class="ghost" data-read="' + r.id + '">Read letter</button><div class="body" id="b-' + r.id + '"></div>' : '<p class="muted">🔒 Sealed. Nobody can read it until then.</p>');
    } },
  { c: 'answers', title: 'Answers to "Ask about Tata"', type: 'Answer', draw: r => '<div class="eyebrow">' + esc(QTEXT[r.questionId] || '(question deleted)') + '</div><p>' + br(r.text) + '</p><cite>' + who(r) + '</cite>' },
  { c: 'recipes', title: 'Recipes', type: 'Recipe', file: r => r.photoPath, draw: r => '<h3>' + esc(r.title) + '</h3>' + (r.photoPath ? media(r.photoPath, r.photoType) : '') + (r.story ? '<p><i>' + br(r.story) + '</i></p>' : '') + '<p><b>Ingredients</b><br>' + br(r.ingredients) + '</p><p><b>Steps</b><br>' + br(r.steps) + '</p><cite>' + who(r) + '</cite>' },
  { c: 'sayings', title: 'Sayings, jokes & nicknames', type: 'Saying', draw: r => '<div class="eyebrow">' + esc(r.kind) + '</div><p>“' + esc(r.text) + '”</p>' + (r.context ? '<p class="small">' + esc(r.context) + '</p>' : '') + '<cite>' + who(r) + '</cite>' },
];
window.ADMIN_Q = Q;
let cache = {}, DATA = {}, QS = [];
const rows = async c => (await getDocs(collection(db, c))).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
function buttons(c, r, extra) {
  const b = [];
  if (r.status === 'pending') b.push('<button data-a="approved">Approve</button><button class="ghost" data-a="rejected">Reject</button>');
  else if (r.status === 'approved') b.push('<button class="ghost" data-a="hidden">Hide from the site</button>');
  else b.push('<button data-a="approved">Put back on the site</button>');
  b.push('<button class="ghost danger" data-a="delete">Delete</button>');
  return '<div class="actions" data-c="' + c + '" data-id="' + r.id + '">' + b.join('') + (extra ? extra(r) : '') + '</div>';
}
const itemHtml = (q, r, label) => '<div class="item ' + r.status + '"><div class="tag">' + (label ? esc(label) + ' · ' : '') + (r.status === 'approved' ? 'live' : r.status) + (r.tataVoice ? ' · Tata\'s voice' : '') + '</div>' + q.draw(r) + buttons(q.c, r, q.extra) + '</div>';

async function load() {
  try { QTEXT = {}; QS = (await getDocs(collection(db, 'questions'))).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0)); QS.forEach(q => QTEXT[q.id] = q.text); } catch (e) { console.warn(e); }
  try { REACHED = new Set((await getDocs(collection(db, 'milestones'))).docs.filter(d => d.data().unlocked).map(d => d.id)); } catch (e) {}
  const data = await Promise.all(Q.map(q => rows(q.c).catch(e => { console.warn(q.c, e); return []; })));
  cache = {}; DATA = {}; const counts = []; let total = 0;
  const host = $('queues'); host.innerHTML = '';
  Q.forEach((q, i) => {
    DATA[q.c] = data[i]; data[i].forEach(r => cache[q.c + '/' + r.id] = r);
    const list = data[i].filter(r => r.status === 'pending'); total += list.length;
    if (list.length) counts.push(list.length + ' ' + q.title.split(' (')[0].toLowerCase());
    const sec = document.createElement('div'); sec.className = 'qsec';
    sec.innerHTML = '<h3>' + esc(q.title) + (list.length ? ' <span class="badge">' + list.length + ' waiting</span>' : '') + '</h3>' + (q.note ? '<p class="small center">' + esc(q.note) + '</p>' : '') +
      '<div class="queue">' + (list.map(r => itemHtml(q, r)).join('') || '<p class="muted">Nothing waiting.</p>') + '</div>';
    host.appendChild(sec);
  });
  $('counts').textContent = total ? 'Waiting for you: ' + counts.join(', ') + '.' : 'Nothing is waiting for approval. Everything live is under “Take down”.';
  const bd = $('badge-approvals'); bd.hidden = !total; bd.textContent = total;
  drawPublished(); drawMilestones(DATA.letters); drawQuestions();
  for (const f of [loadSubscribers, loadSettings, loadNotify, loadVoice, loadAI, loadYT, loadCandles]) try { await f(); } catch (e) { console.warn(f.name, e); }
  lazyMedia();
}
// Load photos / players only when they scroll into view (the Take down list can be long).
const io = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { io.unobserve(e.target); fillThumb(e.target); } }), { rootMargin: '300px' }) : null;
function lazyMedia() { document.querySelectorAll('.thumb[data-p]:not([data-done])').forEach(el => { el.dataset.done = '1'; io ? io.observe(el) : fillThumb(el); }); }
async function fillThumb(el) {
  try { const u = await fileUrl(el.dataset.p), t = el.dataset.t || '';
    el.innerHTML = /^video\//.test(t) ? '<video controls preload="metadata" src="' + esc(u) + '"></video>' : /^audio\//.test(t) ? '<audio controls preload="none" src="' + esc(u) + '"></audio>' : '<a href="' + esc(u) + '" target="_blank"><img src="' + esc(u) + '" alt=""></a>';
  } catch (e) { el.textContent = '(file missing)'; }
}

// ---------- Take down: everything live (or hidden) ----------
const PUB_TYPES = [['youAndTata', 'You & Tata photos'], ['memories', 'Memories'], ['uploads', 'Photos & videos'], ['messages', 'Messages'], ['voice', 'Tata\'s voice clips'], ['candles', 'Candle notes'], ['letters', 'Letter envelopes'], ['answers', 'Answers'], ['questions', 'Questions'], ['recipes', 'Recipes'], ['sayings', 'Sayings']];
$('pub-type').insertAdjacentHTML('beforeend', PUB_TYPES.map(([v, l]) => '<option value="' + v + '">' + esc(l) + '</option>').join(''));
['pub-type', 'pub-status', 'pub-q'].forEach(id => $(id).addEventListener('input', drawPublished));
function drawPublished() {
  const type = $('pub-type').value, stat = $('pub-status').value, words = $('pub-q').value.trim().toLowerCase();
  const okStat = r => stat === 'all' || (stat === 'live' ? r.status === 'approved' : (r.status === 'hidden' || r.status === 'rejected'));
  const out = [];
  Q.forEach(q => (DATA[q.c] || []).forEach(r => {
    if (r.status === 'pending' || !okStat(r)) return;
    const t = r.tataVoice ? 'voice' : q.c;
    if (type && type !== t) return;
    if (words && !JSON.stringify(r).toLowerCase().includes(words) && !(q.c === 'answers' && (QTEXT[r.questionId] || '').toLowerCase().includes(words))) return;
    out.push({ at: r.createdAt?.toMillis?.() || 0, html: itemHtml(q, r, r.tataVoice ? 'Tata\'s voice' : q.type) });
  }));
  if (!type || type === 'questions') QS.forEach(x => {
    const s = x.hidden ? 'hidden' : 'approved';
    if (!(stat === 'all' || (stat === 'live' ? s === 'approved' : s === 'hidden'))) return;
    if (words && !(x.text || '').toLowerCase().includes(words)) return;
    out.push({ at: x.createdAt?.toMillis?.() || 0, html: '<div class="item ' + s + '"><div class="tag">Question · ' + (x.hidden ? 'hidden' : 'live') + '</div><p>' + esc(x.text) + '</p><cite>' + esc(x.createdBy || '') + ' · ' + when(x.createdAt) + '</cite><div class="actions"><button class="ghost" data-hideq="' + x.id + '" data-on="' + (x.hidden ? '0' : '1') + '">' + (x.hidden ? 'Put back on the site' : 'Hide from the site') + '</button><button class="ghost danger" data-delq="' + x.id + '">Delete</button></div></div>' });
  });
  if (!type || type === 'youAndTata') YT.forEach((r, i) => {
    if (!okStat(r)) return;
    if (words && !(r.caption || '').toLowerCase().includes(words)) return;
    out.push({ at: r.createdAt?.toMillis?.() || 0, html: '<div class="item ' + r.status + '"><div class="tag">You &amp; Tata photo · ' + (r.status === 'approved' ? 'live' : r.status) + '</div>' + media(r.path, r.contentType) + (r.caption ? '<p>' + esc(r.caption) + '</p>' : '') +
      '<div class="actions">' + (r.status === 'approved' ? '<button class="ghost" data-ytstatus="' + r.id + '" data-to="hidden">Hide from the site</button>' : '<button data-ytstatus="' + r.id + '" data-to="approved">Put back on the site</button>') + '<button class="ghost danger" data-ytdel="' + r.id + '">Delete</button></div></div>' });
  });
  out.sort((a, b) => b.at - a.at);
  $('pub-count').textContent = out.length + ' item' + (out.length === 1 ? '' : 's');
  $('pub-list').innerHTML = out.map(o => o.html).join('') || '<p class="muted">Nothing here.</p>';
  lazyMedia();
}

// ---------- Family tools ----------
function drawMilestones(letters) {
  const box = $('q-milestones'); if (!box) return;
  const ids = new Map((C.milestones || []).filter(m => m.id !== 'miss-me').map(m => [m.id, m.label]));
  (letters || []).forEach(l => { if (l.milestone && l.milestone.startsWith('custom-')) ids.set(l.milestone, l.milestoneLabel || 'Custom moment'); });
  box.innerHTML = [...ids].map(([id, label]) => {
    const n = (letters || []).filter(l => l.milestone === id && l.status !== 'rejected').length, on = REACHED.has(id);
    return '<div class="item ms ' + (on ? 'approved' : 'pending') + '"><div class="tag">' + (on ? 'reached' : 'not yet') + '</div><h3>' + esc(label) + '</h3><p>' + n + ' letter' + (n === 1 ? '' : 's') + ' waiting for this moment.</p>' +
      '<div class="actions"><button ' + (on ? 'class="ghost" ' : '') + 'data-ms="' + esc(id) + '" data-label="' + esc(label) + '" data-on="' + (on ? '0' : '1') + '">' + (on ? 'Mark as not reached' : 'Mark as reached (opens these letters)') + '</button></div></div>';
  }).join('');
}
function drawQuestions() {
  $('q-questions').innerHTML = QS.map(q => '<div class="item ' + (q.hidden ? 'hidden' : 'approved') + '"><p>' + esc(q.text) + (q.hidden ? ' <span class="muted">(hidden)</span>' : '') + '</p><cite>' + esc(q.createdBy || '') + ' · ' + when(q.createdAt) + '</cite><div class="actions"><button class="ghost danger" data-delq="' + q.id + '">Delete question</button></div></div>').join('') || '<p class="muted">No questions yet. Post the first one above.</p>';
}
let SUBS = [];
async function loadSubscribers() {
  SUBS = (await getDocs(collection(db, 'subscribers'))).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0));
  $('q-subscribers').innerHTML = SUBS.map(r => '<div class="item approved"><p><b>' + esc(r.name) + '</b> &lt;' + esc(r.email) + '&gt;</p><cite>' + when(r.createdAt) + '</cite><div class="actions"><button class="ghost danger" data-delsub="' + r.id + '">Remove</button></div></div>').join('') || '<p class="muted">No sign-ups yet.</p>';
}

document.addEventListener('click', async ev => {
  const t = ev.target;
  const rd = t.closest('[data-read]');
  if (rd) { try { const s = await getDoc(doc(db, 'letterBodies', rd.dataset.read)); $('b-' + rd.dataset.read).innerHTML = s.exists() ? '<p>' + br(s.data().text) + '</p>' : '(empty)'; } catch (e) { alert('Still sealed: ' + e.message); } return; }
  const ms = t.closest('[data-ms]');
  if (ms) {
    const on = ms.dataset.on === '1';
    if (on && !confirm('Mark "' + ms.dataset.label + '" as reached? Every approved letter waiting for this moment will open for James.')) return;
    try { await setDoc(doc(db, 'milestones', ms.dataset.ms), { label: ms.dataset.label.slice(0, 80), unlocked: on, unlockedAt: serverTimestamp(), unlockedBy: me() }); load(); } catch (e) { alert(e.message); }
    return;
  }
  const dq = t.closest('[data-delq]'), hq = t.closest('[data-hideq]'), ds = t.closest('[data-delsub]');
  try {
    if (dq) { if (confirm('Delete this question for good? Its answers will no longer show.')) { await deleteDoc(doc(db, 'questions', dq.dataset.delq)); load(); } return; }
    if (hq) { await updateDoc(doc(db, 'questions', hq.dataset.hideq), { hidden: hq.dataset.on === '1' }); load(); return; }
    if (ds) { if (confirm('Remove this person from the reminder list?')) { await deleteDoc(doc(db, 'subscribers', ds.dataset.delsub)); load(); } return; }
  } catch (e) { alert(e.message); return; }
  const btn = t.closest('.actions button'); if (!btn || !btn.parentElement.dataset.c) return;
  const box = btn.parentElement, c = box.dataset.c, id = box.dataset.id, r = cache[c + '/' + id], q = Q.find(x => x.c === c);
  try {
    if (btn.dataset.voice) { await updateDoc(doc(db, c, id), { tataVoice: btn.dataset.voice === '1', reviewedBy: me(), reviewedAt: serverTimestamp() }); return load(); }
    const a = btn.dataset.a;
    if (a === 'delete') {
      if (!confirm('Delete this for good? This cannot be undone.' + (r && r.voiceShare ? ' (The recording stays in the private voice library.)' : ''))) return;
      if (c === 'letters') { const b = writeBatch(db); b.delete(doc(db, 'letterBodies', id)); b.delete(doc(db, 'letters', id)); await b.commit(); }
      else if (c === 'candles') { await removeCandles([r]); }
      else { if (q && q.file) await delFile(q.file(r)); await deleteDoc(doc(db, c, id)); }
    } else {
      const upd = { status: a, reviewedBy: me(), reviewedAt: serverTimestamp() };
      if (a === 'approved' && c === 'messages' && r && r.voiceShare && !r.tataVoice) upd.tataVoice = true;   // shared as Tata's voice: show it there
      await updateDoc(doc(db, c, id), upd);
    }
    load();
  } catch (e) { alert('That did not work: ' + e.message); }
});
$('q-form').addEventListener('submit', async ev => {
  ev.preventDefault(); const t = ev.target.text.value.trim(); if (t.length < 5) return alert('Please write a question (at least 5 characters).');
  try { await addDoc(collection(db, 'questions'), { text: t.slice(0, 200), hidden: false, createdAt: serverTimestamp(), createdBy: me() }); ev.target.reset(); load(); } catch (e) { alert(e.message); }
});
$('voice-form').addEventListener('submit', async ev => {
  ev.preventDefault(); const f = ev.target, file = f.clip.files[0], m = f.querySelector('.form-msg');
  if (!file || !/^(audio|video)\//.test(file.type)) { m.textContent = 'Please choose an audio or video clip.'; return; }
  if (file.size > 100 * 1024 * 1024) { m.textContent = 'That clip is over 100 MB.'; return; }
  try {
    const ref = doc(collection(db, 'messages')), path = 'messages/' + ref.id + '/' + (file.name || 'clip').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80);
    const { m: sm, s } = await storage(); m.textContent = 'Uploading…';
    await sm.uploadBytes(sm.ref(s, path), file, { contentType: file.type });
    const d = { name: (f.name.value.trim() || "James's family").slice(0, 80), kind: /^video/.test(file.type) ? 'video' : 'audio', path, contentType: file.type.slice(0, 100), size: file.size, status: 'approved', tataVoice: true, createdAt: serverTimestamp() };
    if (f.caption.value.trim()) d.caption = f.caption.value.trim().slice(0, 300);
    await setDoc(ref, d); f.reset(); m.textContent = 'Added to Tata\'s Voice.'; load();
  } catch (e) { m.textContent = 'That did not work: ' + e.message; }
});
const csvCell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
$('csv-btn').addEventListener('click', () => {
  const rws = [['name', 'email', 'signed_up']].concat(SUBS.map(r => [r.name, r.email, r.createdAt?.toDate?.().toISOString() || '']));
  const blob = new Blob([rws.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n'], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'tata-reminder-signups.csv'; a.click();
});
$('keepsake-btn').addEventListener('click', async () => {
  const m = $('keepsake-msg'); m.textContent = 'Finding the latest book…';
  try { const u = await fileUrl('keepsake/latest.pdf'); m.innerHTML = '<a href="' + esc(u) + '" target="_blank" rel="noopener">Open the keepsake PDF</a>'; window.open(u, '_blank'); }
  catch (e) { m.textContent = 'No keepsake book has been made yet.'; }
});

// ---------- Site settings (settings/site: public read, approvers write) ----------
let SET = { off: {}, pauseSubmissions: false };
function sw(key, label) { return '<label class="switch"><input type="checkbox" data-key="' + esc(key) + '"' + (SET.off[key] ? '' : ' checked') + '><span>' + esc(label) + '</span></label>'; }
async function loadSettings() {
  const s = await getDoc(doc(db, 'settings', 'site'));
  SET = s.exists() ? { off: s.data().off || {}, pauseSubmissions: !!s.data().pauseSubmissions } : { off: {}, pauseSubmissions: false };
  $('set-pause').checked = SET.pauseSubmissions;
  $('set-sections').innerHTML = TG.sections.map(([k, l]) => sw(k, l)).join('');
  $('set-features').innerHTML = TG.features.map(([k, l]) => sw(k, l)).join('');
  $('set-pages').innerHTML = TG.pages.map(([k, l]) => sw(k, l)).join('');
}
async function saveSettings() {
  const m = $('set-msg'); m.textContent = 'Saving…';
  try {
    const off = {}; Object.keys(SET.off).forEach(k => { if (SET.off[k]) off[k] = true; });
    await setDoc(doc(db, 'settings', 'site'), { off, pauseSubmissions: SET.pauseSubmissions, updatedAt: serverTimestamp(), updatedBy: me() });
    window.TG_APPLY && window.TG_APPLY({ off, pauseSubmissions: SET.pauseSubmissions });
    m.textContent = 'Saved. Visitors see the change the next time a page loads.';
  } catch (e) { m.textContent = 'Could not save: ' + e.message; }
}
$('set-pause').addEventListener('change', ev => { SET.pauseSubmissions = ev.target.checked; saveSettings(); });
['set-sections', 'set-features', 'set-pages'].forEach(id => $(id).addEventListener('change', ev => {
  const k = ev.target.dataset.key; if (!k) return; if (ev.target.checked) delete SET.off[k]; else SET.off[k] = true; saveSettings();
}));

// ---------- Email notifications (private/notifications) ----------
async function loadNotify() {
  const s = await getDoc(doc(db, 'private', 'notifications')), d = s.exists() ? s.data() : { enabled: false, recipients: C.approvers };
  $('notify-on').checked = !!d.enabled; $('notify-to').value = (d.recipients || []).join('\n');
  $('notify-status').textContent = C.notifications_live ? 'When this is on, each new item waiting for approval sends a short email (at most one every 10 minutes, as a digest). Sealed letters are never included.'
    : 'Not connected yet: the email sender has not been set up, so nothing is sent even when this is on.';
}
$('notify-save').addEventListener('click', async () => {
  const m = $('notify-msg'), list = $('notify-to').value.split(/[\s,;]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
  const bad = list.filter(x => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)); if (bad.length) { m.textContent = 'Please check: ' + bad.join(', '); return; }
  try { await setDoc(doc(db, 'private', 'notifications'), { enabled: $('notify-on').checked, recipients: list.slice(0, 10), updatedAt: serverTimestamp(), updatedBy: me() }); m.textContent = 'Saved.'; }
  catch (e) { m.textContent = 'Could not save: ' + e.message; }
});

// ---------- Tata AI: voice library (private) ----------
let VL = [];
const SPEAKER = [['unreviewed', 'Not tagged yet'], ['yes', 'Yes, Tata'], ['partly', 'Partly Tata'], ['no', 'Not Tata']];
const QUALITY = [['unreviewed', 'Not tagged yet'], ['clean', 'Clean'], ['some-noise', 'Some noise'], ['noisy', 'Noisy']];
const opts = (list, v) => list.map(([k, l]) => '<option value="' + k + '"' + (k === (v || 'unreviewed') ? ' selected' : '') + '>' + esc(l) + '</option>').join('');
// Seconds of clean Tata speech in one item: what an approver entered, else the automatic speech estimate, else its length.
function cleanSecs(r) {
  if (r.quality !== 'clean' || r.singing) return 0;
  if (r.speaker === 'yes') return r.cleanSpeechSec ?? r.speechEstSec ?? r.durationSec ?? 0;
  if (r.speaker === 'partly') return r.cleanSpeechSec ?? 0;
  return 0;
}
async function loadVoice() { VL = await rows('voiceLibrary'); drawVoice(); }
function drawVoice() {
  const clean = VL.reduce((a, r) => a + cleanSecs(r), 0), all = VL.reduce((a, r) => a + (r.durationSec || 0), 0), est = VL.reduce((a, r) => a + (r.speechEstSec || 0), 0);
  const untagged = VL.filter(r => (r.speaker || 'unreviewed') === 'unreviewed').length, min = s => (s / 60).toFixed(1);
  $('v-totals').innerHTML = '<p class="center"><b>' + min(clean) + ' min</b> of clean Tata speech tagged so far.</p>' +
    '<div class="small">Basic voice: about 1 to 5 minutes</div><div class="vbar" title="' + min(clean) + ' of 5 min"><span style="width:' + Math.min(100, clean / 3) + '%"></span></div>' +
    '<div class="small">High-quality voice: 30+ minutes</div><div class="vbar" title="' + min(clean) + ' of 30 min"><span style="width:' + Math.min(100, clean / 18) + '%"></span></div>' +
    '<p class="small center">' + VL.length + ' recording' + (VL.length === 1 ? '' : 's') + ', ' + min(all) + ' min in all (about ' + min(est) + ' min with someone talking, by automatic estimate). ' + (untagged ? untagged + ' still need tagging. Only you can tell whose voice it is.' : '') + '</p>';
  const f = $('v-filter').value;
  const list = VL.filter(r => !f || (f === 'family' ? r.source === 'family' : (r.speaker || 'unreviewed') === f));
  $('v-list').innerHTML = list.map(r => {
    const src = r.source === 'seed' ? 'From the gallery videos' + (r.sourceRef ? ' (' + esc(r.sourceRef) + ')' : '') : r.source === 'family' ? 'Shared by ' + esc(r.name) + ' (family submission' + (r.status === 'pending' ? ', awaiting your review' : '') + ')' : 'Added by ' + esc(r.createdBy || 'family');
    return '<div class="item vitem ' + ((r.speaker || 'unreviewed') === 'unreviewed' ? 'pending' : 'approved') + '" data-v="' + r.id + '"><div class="tag">' + esc(SPEAKER.find(s => s[0] === (r.speaker || 'unreviewed'))[1]) + '</div>' +
      '<h3>' + esc(r.title || r.caption || 'Recording') + '</h3><p class="small">' + src + ' · ' + (r.durationSec ? mmss(r.durationSec) + ' long' : '') + (r.speechEstSec != null ? ' · about ' + mmss(r.speechEstSec) + ' of talking' : '') + '</p>' +
      media(r.path, r.contentType) +
      '<div class="tags"><label>Is it Tata speaking?<select data-f="speaker">' + opts(SPEAKER, r.speaker) + '</select></label>' +
      '<label>Audio quality<select data-f="quality">' + opts(QUALITY, r.quality) + '</select></label>' +
      '<label>Clean Tata speech (min)<input data-f="cleanSpeechSec" type="number" min="0" step="0.1" value="' + (r.cleanSpeechSec != null ? (r.cleanSpeechSec / 60).toFixed(1) : '') + '" placeholder="auto"></label>' +
      '<label class="switch"><input type="checkbox" data-f="singing"' + (r.singing ? ' checked' : '') + '><span>Singing</span></label></div>' +
      '<label class="small">Notes<textarea data-f="notes" rows="2" maxlength="2000" placeholder="Who else is talking, what he says, where it is from…">' + esc(r.notes || '') + '</textarea></label>' +
      '<div class="actions"><button data-vsave="' + r.id + '">Save tags</button><button class="ghost danger" data-vdel="' + r.id + '">Delete</button><span class="small vmsg"></span></div></div>';
  }).join('') || '<p class="muted">No recordings here yet.</p>';
  lazyMedia();
}
$('v-filter').addEventListener('change', drawVoice);
document.addEventListener('click', async ev => {
  const sv = ev.target.closest('[data-vsave]'), dv = ev.target.closest('[data-vdel]');
  if (sv) {
    const box = sv.closest('[data-v]'), g = f => box.querySelector('[data-f="' + f + '"]'), msgEl = box.querySelector('.vmsg');
    const upd = { speaker: g('speaker').value, quality: g('quality').value, singing: g('singing').checked, notes: g('notes').value.slice(0, 2000), reviewedBy: me(), reviewedAt: serverTimestamp() };
    const mins = g('cleanSpeechSec').value.trim(); upd.cleanSpeechSec = mins === '' ? deleteField() : Math.max(0, Math.round(parseFloat(mins) * 60));
    if (upd.speaker !== 'unreviewed') upd.status = 'reviewed';
    try { await updateDoc(doc(db, 'voiceLibrary', sv.dataset.vsave), upd); msgEl.textContent = 'Saved.'; await loadVoice(); } catch (e) { msgEl.textContent = 'Could not save: ' + e.message; }
  }
  if (dv) {
    const r = VL.find(x => x.id === dv.dataset.vdel); if (!r || !confirm('Delete this recording from the private voice library for good?')) return;
    try {
      if (r.source !== 'family' || !cache['messages/' + r.id]) await delFile(r.path);   // a family clip's file belongs to its message while that exists
      await deleteDoc(doc(db, 'voiceLibrary', r.id)); await loadVoice();
    } catch (e) { alert(e.message); }
  }
});
function mediaSecs(file) {
  return new Promise(res => {
    const el = document.createElement(/^video/.test(file.type) ? 'video' : 'audio'); el.preload = 'metadata';
    el.onloadedmetadata = () => res(isFinite(el.duration) ? el.duration : null); el.onerror = () => res(null);
    el.src = URL.createObjectURL(file); setTimeout(() => res(null), 6000);
  });
}
let vrec = null;
(() => {   // record straight into the library
  const f = $('vlib-form'), live = f.querySelector('.rec-live'), stat = f.querySelector('.rec-status'), stopB = f.querySelector('.rec-stop'), prev = f.querySelector('.rec-preview');
  let rec = null, stream = null, t0 = 0, tick = null;
  const stopAll = () => { clearInterval(tick); stream && stream.getTracks().forEach(t => t.stop()); stream = null; live.hidden = true; live.srcObject = null; stopB.hidden = true; };
  f.querySelectorAll('[data-vrec]').forEach(b => b.addEventListener('click', async () => {
    const kind = b.dataset.vrec;
    if (!navigator.mediaDevices || !window.MediaRecorder) { stat.textContent = 'Recording is not supported in this browser.'; return; }
    try { stream = await navigator.mediaDevices.getUserMedia(kind === 'video' ? { audio: true, video: true } : { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
    catch (e) { stat.textContent = 'Could not use the ' + (kind === 'video' ? 'camera' : 'microphone') + '.'; return; }
    const type = (kind === 'video' ? ['video/webm', 'video/mp4'] : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']).find(t => MediaRecorder.isTypeSupported(t)) || '', chunks = [];
    rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 128000 } : undefined);
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      const secs = Math.round((Date.now() - t0) / 1000), base = (rec.mimeType || type || kind + '/webm').split(';')[0];
      vrec = { file: new File(chunks, 'recording.' + (base.split('/')[1] || 'webm'), { type: base }), secs }; stopAll();
      prev.innerHTML = ''; const el = document.createElement(kind); el.controls = true; el.src = URL.createObjectURL(vrec.file); prev.appendChild(el);
      stat.textContent = 'Recorded ' + mmss(secs) + '. Press “Add to the voice library” to keep it.';
    };
    if (kind === 'video') { live.hidden = false; live.srcObject = stream; live.play().catch(() => {}); }
    vrec = null; prev.innerHTML = ''; rec.start(1000); t0 = Date.now(); stopB.hidden = false;
    tick = setInterval(() => { stat.textContent = '● Recording ' + mmss((Date.now() - t0) / 1000); if (Date.now() - t0 > 30 * 60e3) rec.stop(); }, 500);
  }));
  stopB.addEventListener('click', () => rec && rec.state === 'recording' && rec.stop());
  f.addEventListener('submit', async ev => {
    ev.preventDefault(); const m = f.querySelector('.form-msg');
    const files = [...f.files.files].map(file => ({ file, secs: null })); if (vrec) files.unshift(vrec);
    if (!files.length) { m.textContent = 'Record something or choose a file first.'; return; }
    for (const x of files) { if (!/^(audio|video)\//.test(x.file.type)) { m.textContent = x.file.name + ' is not audio or video.'; return; } if (x.file.size > 500 * 1024 * 1024) { m.textContent = x.file.name + ' is over 500 MB.'; return; } }
    try {
      const { m: sm, s } = await storage(); let n = 0;
      for (const x of files) {
        const ref = doc(collection(db, 'voiceLibrary')), path = 'voiceLibrary/' + ref.id + '/' + (x.file.name || 'clip').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80);
        m.textContent = 'Uploading ' + (n + 1) + ' of ' + files.length + '…';
        await sm.uploadBytes(sm.ref(s, path), x.file, { contentType: x.file.type });
        const secs = x.secs ?? await mediaSecs(x.file);
        const d = { source: 'approver', title: (f.title.value.trim() || x.file.name || 'Recording').slice(0, 200), path, contentType: x.file.type.slice(0, 100), size: x.file.size, speaker: 'unreviewed', quality: 'unreviewed', singing: false, status: 'candidate', createdAt: serverTimestamp(), createdBy: me() };
        if (secs != null) d.durationSec = Math.round(secs);
        await setDoc(ref, d); n++;
      }
      f.reset(); vrec = null; prev.innerHTML = ''; stat.textContent = ''; m.textContent = n + ' added. Tag them below.'; loadVoice();
    } catch (e) { m.textContent = 'That did not work: ' + e.message; }
  });
})();

// ---------- Tata AI: guardrails & persona (private/ai) ----------
const CHECK = [
  ['kasiaConsent', 'Kasia\'s consent recorded', 'Kasia (James\'s mom) has said yes to a Tata AI for James. Enter the date she agreed.'],
  ['griefCounselor', 'Grief counselor consulted', 'A grief counselor has been asked whether and how James should use it.'],
  ['ageReadiness', 'James is ready', 'Kasia (and the counselor) agree James is old enough and ready for it.'],
  ['voiceRights', 'Voice rights attestation', 'We have the right to use these recordings of Jim with a voice service, and that service\'s terms allow it.'],
];
const SOURCES = [['memories', 'Approved memories'], ['answers', 'Approved answers (Ask about Tata)'], ['sayings', 'Approved sayings, jokes & nicknames'], ['recipes', 'Approved recipes'], ['about', 'The About section (his obituary)']];
let AI = null;
const allDone = c => CHECK.every(([k]) => c[k] && c[k].done) && /^\d{4}-\d{2}-\d{2}$/.test(c.kasiaConsent?.date || '');
function readChecklist() {
  const c = {};
  CHECK.forEach(([k]) => { const row = document.querySelector('[data-ck="' + k + '"]'); c[k] = { done: row.querySelector('[data-c="done"]').checked, date: row.querySelector('[data-c="date"]').value, by: row.querySelector('[data-c="by"]').value.trim().slice(0, 120), notes: row.querySelector('[data-c="notes"]').value.trim().slice(0, 500) }; });
  return c;
}
function aiLock() {
  const ok = allDone(readChecklist()), en = $('ai-enabled');
  en.disabled = !ok; if (!ok) en.checked = false;
  $('ai-lock').textContent = ok ? 'The checklist is complete. Turning it on still needs a voice/AI service to be connected, which has not been done.' : '🔒 Locked: Tata AI cannot be turned on until all four checklist items are complete (with the date of Kasia\'s consent).';
  const on = en.checked; $('ai-banner').className = 'ai-banner' + (on ? ' on' : '');
  $('ai-banner').innerHTML = on ? 'Tata AI switch is <b>ON</b> (no AI service is connected yet).' : 'Tata AI is <b>OFF</b>. Nothing is connected to any AI or voice service.';
}
async function loadAI() {
  const s = await getDoc(doc(db, 'private', 'ai')); AI = s.exists() ? s.data() : { enabled: false, allowedUsers: [], persona: '', hardRules: [], sessionMinutes: 20, sources: {}, checklist: {} };
  const f = $('ai-form'), c = AI.checklist || {};
  $('ai-checklist').innerHTML = CHECK.map(([k, l, help]) => { const v = c[k] || {}; return '<div class="check-row" data-ck="' + k + '"><input type="checkbox" data-c="done" id="ck-' + k + '"' + (v.done ? ' checked' : '') + '><label for="ck-' + k + '"><b>' + esc(l) + '</b><br><span class="small">' + esc(help) + '</span></label>' +
    '<div class="meta"><input type="date" data-c="date" value="' + esc(v.date || '') + '" aria-label="Date"><input data-c="by" maxlength="120" placeholder="Recorded by" value="' + esc(v.by || '') + '"><input data-c="notes" maxlength="500" placeholder="Notes" value="' + esc(v.notes || '') + '"></div></div>'; }).join('');
  f.allowedUsers.value = (AI.allowedUsers || []).join('\n'); f.persona.value = AI.persona || ''; f.hardRules.value = (AI.hardRules || []).join('\n'); f.sessionMinutes.value = AI.sessionMinutes || 20;
  $('ai-sources').innerHTML = SOURCES.map(([k, l]) => '<label class="switch"><input type="checkbox" data-src="' + k + '"' + ((AI.sources || {})[k] ? ' checked' : '') + '><span>' + esc(l) + '</span></label>').join('');
  $('ai-enabled').checked = !!AI.enabled; aiLock();
}
$('ai-form').addEventListener('change', aiLock);
$('ai-form').addEventListener('submit', async ev => {
  ev.preventDefault(); const f = ev.target, m = f.querySelector('.form-msg');
  const users = f.allowedUsers.value.split(/[\s,;]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
  const sources = {}; f.querySelectorAll('[data-src]').forEach(i => sources[i.dataset.src] = i.checked);
  const checklist = readChecklist();
  const d = { enabled: $('ai-enabled').checked && allDone(checklist), allowedUsers: users.slice(0, 10), persona: f.persona.value.slice(0, 20000),
    hardRules: f.hardRules.value.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 40), sessionMinutes: Math.min(120, Math.max(5, parseInt(f.sessionMinutes.value, 10) || 20)), sources, checklist, updatedAt: serverTimestamp(), updatedBy: me() };
  try { await setDoc(doc(db, 'private', 'ai'), d); m.textContent = 'Saved.'; } catch (e) { m.textContent = 'Could not save: ' + e.message; }
});

// ---------- You & Tata photos (Family tools) ----------
let YT = [];
async function loadYT() {
  YT = (await getDocs(collection(db, 'youAndTata'))).docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0));
  drawYT();
}
function drawYT() {
  const box = $('yt-list'); if (!box) return;
  box.innerHTML = YT.map((r, i) => '<div class="item yt-row ' + r.status + '" data-yt="' + r.id + '"><div class="thumb" data-p="' + esc(r.path) + '" data-t="' + esc(r.contentType || '') + '"></div><div>' +
    '<div class="tag">' + (i + 1) + ' of ' + YT.length + ' · ' + (r.status === 'approved' ? 'live' : r.status) + '</div>' +
    '<input class="yt-cap" data-ytcap="' + r.id + '" maxlength="300" placeholder="Caption (optional)" value="' + esc(r.caption || '') + '">' +
    '<div class="actions"><button class="ghost" data-ytmove="' + r.id + '" data-dir="-1"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move earlier">↑ Move up</button>' +
    '<button class="ghost" data-ytmove="' + r.id + '" data-dir="1"' + (i === YT.length - 1 ? ' disabled' : '') + ' aria-label="Move later">↓ Move down</button>' +
    '<button class="ghost" data-ytcap-save="' + r.id + '">Save caption</button>' +
    (r.status === 'approved' ? '<button class="ghost" data-ytstatus="' + r.id + '" data-to="hidden">Hide from the site</button>' : '<button data-ytstatus="' + r.id + '" data-to="approved">Put back on the site</button>') +
    '<button class="ghost danger" data-ytdel="' + r.id + '">Remove</button></div></div></div>').join('') || '<p class="muted">No photos yet. Add the first ones above.</p>';
  lazyMedia();
}
$('yt-form')?.addEventListener('submit', async ev => {
  ev.preventDefault(); const f = ev.target, m = f.querySelector('.form-msg'), files = [...f.files.files];
  if (!files.length) { m.textContent = 'Please choose at least one photo.'; return; }
  for (const file of files) { if (!/^image\//.test(file.type)) { m.textContent = file.name + ' is not a photo.'; return; } if (file.size > 25 * 1024 * 1024) { m.textContent = file.name + ' is over 25 MB.'; return; } }
  try {
    const { m: sm, s } = await storage(); let n = 0, order = YT.reduce((a, r) => Math.max(a, r.order ?? 0), 0);
    for (const file of files) {
      const ref = doc(collection(db, 'youAndTata')), path = 'youAndTata/' + ref.id + '/' + (file.name || 'photo').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80);
      m.textContent = 'Uploading ' + (n + 1) + ' of ' + files.length + '…';
      await sm.uploadBytes(sm.ref(s, path), file, { contentType: file.type });
      const d = { path, contentType: file.type.slice(0, 80), size: file.size, order: ++order, status: 'approved', createdAt: serverTimestamp(), createdBy: me() };
      if (f.caption.value.trim()) d.caption = f.caption.value.trim().slice(0, 300);
      await setDoc(ref, d); n++;
    }
    f.reset(); m.textContent = n + ' photo' + (n === 1 ? '' : 's') + ' added to You & Tata.'; await loadYT();
  } catch (e) { m.textContent = 'That did not work: ' + e.message; }
});
async function ytRemove(id) {
  const r = YT.find(x => x.id === id); if (!r) return;
  await delFile(r.path); await deleteDoc(doc(db, 'youAndTata', id)); await loadYT();
}
document.addEventListener('click', async ev => {
  const t = ev.target, mv = t.closest('[data-ytmove]'), cs = t.closest('[data-ytcap-save]'), st = t.closest('[data-ytstatus]'), dl = t.closest('[data-ytdel]');
  try {
    if (mv) {
      const i = YT.findIndex(x => x.id === mv.dataset.ytmove), j = i + (+mv.dataset.dir);
      if (i < 0 || j < 0 || j >= YT.length) return;
      const arr = YT.slice(); [arr[i], arr[j]] = [arr[j], arr[i]];
      const b = writeBatch(db); arr.forEach((r, k) => { if (r.order !== k + 1) b.update(doc(db, 'youAndTata', r.id), { order: k + 1 }); }); await b.commit();
      await loadYT(); return;
    }
    if (cs) { const v = document.querySelector('[data-ytcap="' + cs.dataset.ytcapSave + '"]').value.trim().slice(0, 300); await updateDoc(doc(db, 'youAndTata', cs.dataset.ytcapSave), { caption: v, reviewedBy: me(), reviewedAt: serverTimestamp() }); await loadYT(); return; }
    if (st) { await updateDoc(doc(db, 'youAndTata', st.dataset.ytstatus), { status: st.dataset.to, reviewedBy: me(), reviewedAt: serverTimestamp() }); await loadYT(); return; }
    if (dl) { if (confirm('Remove this photo from You & Tata for good?')) await ytRemove(dl.dataset.ytdel); return; }
  } catch (e) { alert('That did not work: ' + e.message); }
});

// ---------- Candles (Family tools) ----------
let CL = [], CSTAT = {}, CYEARS = [];
const mtYearA = (d = new Date()) => +new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', year: 'numeric' }).format(d);
const cYear = d => d.year ?? (d.createdAt?.toDate ? mtYearA(d.createdAt.toDate()) : 2026);
const isBlank = d => d.blank === true || (!d.note && !d.name);
async function loadCandles() {
  const s = await getDoc(doc(db, 'stats', 'candles')); CSTAT = s.exists() ? s.data() : { count: 0 };
  CL = await rows('candles');
  CYEARS = (await getDocs(collection(db, 'candleYears'))).docs.map(d => d.data()).sort((a, b) => b.year - a.year);
  drawCandles();
}
function candleNow() { const y = mtYearA(); return { year: y, count: (CSTAT.year ?? 2026) === y ? (CSTAT.count || 0) : 0 }; }
function drawCandles() {
  const box = $('candle-list'); if (!box) return;
  const { year, count } = candleNow();
  const mine = CL.filter(c => cYear(c) === year), blank = mine.filter(isBlank), text = mine.filter(c => !isBlank(c));
  const untracked = Math.max(0, count - mine.length);
  $('candle-stats').innerHTML = '<div><b>' + count.toLocaleString() + '</b>candles lit in ' + year + '</div><div><b>' + (blank.length + untracked) + '</b>blank (no name or message)</div>' +
    '<div><b>' + text.length + '</b>with a name or message</div><div><b>' + text.filter(c => c.status === 'pending').length + '</b>waiting for approval</div>' +
    (untracked ? '<p class="small">(' + untracked + ' older blank candles were lit before blank candles were recorded one by one.)</p>' : '');
  const f = $('candle-filter').value;
  const list = mine.filter(c => f === 'all' || (f === 'blank' ? isBlank(c) : !isBlank(c)));
  box.innerHTML = list.map(c => {
    const b = isBlank(c);
    return '<div class="item ' + c.status + '" data-candle="' + c.id + '"><div class="tag">' + (b ? 'blank candle' : c.status === 'approved' ? 'live' : c.status) + '</div>' +
      (b ? '<p>🕯 A candle lit without a name or message</p>' : '<p>🕯 ' + esc(c.note || '') + (c.name ? ' <cite>— ' + esc(c.name) + '</cite>' : '') + '</p>') + '<cite>' + when(c.createdAt) + '</cite>' +
      '<div class="actions">' + (b ? '' : c.status === 'approved' ? '<button class="ghost" data-chide="' + c.id + '">Hide from the site</button>' : '<button data-cshow="' + c.id + '">Put back on the site</button>') +
      '<button class="ghost danger" data-cdel="' + c.id + '">' + (b ? 'Remove this candle' : 'Delete') + '</button></div></div>';
  }).join('') || '<p class="muted">No candles here.</p>';
  $('candle-years').innerHTML = CYEARS.map(y => '<div class="item approved"><p>Candles lit in ' + y.year + ': <b>' + (y.count || 0).toLocaleString() + '</b></p></div>').join('') || '<p class="muted">No past years yet. At the start of each new year, the year before is saved here.</p>';
}
$('candle-filter')?.addEventListener('change', drawCandles);
// Remove candle docs and lower this year's counter by the same number (never below 0).
async function removeCandles(list) {
  const { count } = candleNow();
  const b = writeBatch(db); list.forEach(c => b.delete(doc(db, 'candles', c.id)));
  const n = list.filter(c => cYear(c) === mtYearA()).length;
  if (n) b.update(doc(db, 'stats', 'candles'), { count: Math.max(0, count - n) });
  await b.commit(); await loadCandles();
}
$('candle-clear-blank')?.addEventListener('click', async () => {
  const list = CL.filter(c => cYear(c) === mtYearA() && isBlank(c));
  if (!list.length) return alert('There are no blank candles to remove this year.');
  if (!confirm('Remove all ' + list.length + ' blank candle' + (list.length === 1 ? '' : 's') + ' from ' + mtYearA() + '? The candle count goes down by ' + list.length + '. This cannot be undone.')) return;
  try { await removeCandles(list); } catch (e) { alert('That did not work: ' + e.message); }
});
document.addEventListener('click', async ev => {
  const t = ev.target, del = t.closest('[data-cdel]'), hide = t.closest('[data-chide]'), show = t.closest('[data-cshow]');
  try {
    if (del) { const c = CL.find(x => x.id === del.dataset.cdel); if (c && confirm(isBlank(c) ? 'Remove this blank candle? The candle count goes down by 1.' : 'Delete this candle and its message for good? The candle count goes down by 1.')) await removeCandles([c]); return; }
    if (hide) { await updateDoc(doc(db, 'candles', hide.dataset.chide), { status: 'hidden', reviewedBy: me(), reviewedAt: serverTimestamp() }); await loadCandles(); return; }
    if (show) { await updateDoc(doc(db, 'candles', show.dataset.cshow), { status: 'approved', reviewedBy: me(), reviewedAt: serverTimestamp() }); await loadCandles(); return; }
  } catch (e) { alert('That did not work: ' + e.message); }
});

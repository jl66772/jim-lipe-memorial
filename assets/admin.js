// Approver page. Only emails in site.json "approvers" (copied into window.FB.approvers and the security rules) get the queue.
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";
import { getFirestore, collection, doc, getDocs, getDoc, setDoc, addDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
const C = window.FB, app = initializeApp(C.config), auth = getAuth(app), db = getFirestore(app);
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const br = s => esc(s).replace(/\n/g, '<br>');
const when = t => t && t.toDate ? t.toDate().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
const day = t => t.toDate().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
const MS = Object.fromEntries((C.milestones || []).map(m => [m.id, m.label]));
let st = null;
async function storage() { if (!st) { const m = await import("https://www.gstatic.com/firebasejs/12.6.0/firebase-storage.js"); st = { m, s: m.getStorage(app) }; } return st; }
async function fileUrl(p) { const { m, s } = await storage(); return m.getDownloadURL(m.ref(s, p)); }
async function delFile(p) { if (!p || !C.uploads) return; try { const { m, s } = await storage(); await m.deleteObject(m.ref(s, p)); } catch (e) { console.warn(e); } }
window.ADMIN = { db, auth, storage, fileUrl, esc, br, when, load: () => load() };

$('signin').onclick = () => signInWithPopup(auth, new GoogleAuthProvider()).catch(e => { $('who').textContent = 'Sign-in failed: ' + e.message; });
$('signout').onclick = () => signOut(auth);
onAuthStateChanged(auth, u => {
  $('signin').hidden = !!u; $('signout').hidden = !u; $('queue').hidden = true;
  if (!u) { $('who').textContent = 'Sign in with the Google account on the approver list.'; return; }
  if (!C.approvers.includes((u.email || '').toLowerCase())) { $('who').textContent = u.email + ' is not on the approver list.'; return; }
  $('who').textContent = 'Signed in as ' + u.email; $('queue').hidden = false; load();
});

const order = r => ({ pending: 0, approved: 1, rejected: 2 }[r.status] ?? 3);
const media = (p, t) => '<div class="thumb" data-p="' + esc(p) + '" data-t="' + esc(t || '') + '"></div>';
const who = r => esc(r.name || 'Anonymous') + (r.relationship ? ', ' + esc(r.relationship) : '') + ' · ' + when(r.createdAt);
const voiceBtn = r => r.status === 'approved' ? '<button class="ghost" data-voice="' + (r.tataVoice ? '0' : '1') + '">' + (r.tataVoice ? '★ In Tata\'s voice (remove)' : '☆ Mark as Tata\'s voice') + '</button>' : '';
// One entry per queue: collection, heading, how to draw an item, which file field to delete with it.
const Q = [
  { c: 'memories', title: 'Memories', file: r => r.photoPath, draw: r => (r.prompt ? '<div class="eyebrow">' + esc(r.prompt) + '</div>' : '') + '<p>' + br(r.text) + '</p>' + (r.photoPath ? media(r.photoPath, r.photoType) : '') + '<cite>' + who(r) + '</cite>' },
  { c: 'uploads', title: 'Photos & videos', file: r => r.path, extra: voiceBtn, draw: r => media(r.path, r.contentType) + (r.caption ? '<p>' + esc(r.caption) + '</p>' : '') + '<cite>' + who(r) + ' · ' + (Math.round(r.size / 1024 / 102.4) / 10) + ' MB</cite>' },
  { c: 'messages', title: 'Voice & video messages', file: r => r.path, extra: voiceBtn, draw: r => media(r.path, r.contentType) + (r.caption ? '<p>' + esc(r.caption) + '</p>' : '') + '<cite>' + (r.kind === 'video' ? '🎥 ' : '🎙 ') + who(r) + (r.durationSec ? ' · ' + Math.floor(r.durationSec / 60) + ':' + String(r.durationSec % 60).padStart(2, '0') : '') + '</cite>' },
  { c: 'candles', title: 'Candle notes', draw: r => '<p>🕯 ' + esc(r.note) + '</p><cite>' + who(r) + '</cite>' },
  { c: 'letters', title: 'Letters for Later (envelopes only)', note: 'You can see who wrote each letter and when it opens. The letter itself stays locked until its day or milestone, for everyone.', draw: r => {
      const opens = r.unlockAt ? 'Opens ' + day(r.unlockAt) : 'Opens at: <b>' + esc(r.milestoneLabel || MS[r.milestone] || r.milestone) + '</b>' + (r.milestone === 'miss-me' ? ' (readable once approved)' : '');
      const open = r.unlockAt ? r.unlockAt.toMillis() <= Date.now() : (r.milestone === 'miss-me' || REACHED.has(r.milestone));
      return '<h3>' + esc(r.label || '(no title)') + '</h3><p>From <b>' + esc(r.from) + '</b>' + (r.showFrom ? '' : ' (shown to James as "Someone who loves you")') + '</p><p>' + opens + ' · written ' + when(r.createdAt) + '</p>' +
        (open ? '<button class="ghost" data-read="' + r.id + '">Read letter</button><div class="body" id="b-' + r.id + '"></div>' : '<p class="muted">🔒 Sealed. Nobody can read it until then.</p>');
    } },
];
window.ADMIN_Q = Q;
let cache = {}, REACHED = new Set();
const rows = async c => (await getDocs(collection(db, c))).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
function buttons(c, r, extra) {
  const b = [];
  if (r.status !== 'approved') b.push('<button data-a="approved">Approve</button>');
  if (r.status !== 'rejected') b.push('<button class="ghost" data-a="rejected">' + (r.status === 'approved' ? 'Hide' : 'Reject') + '</button>');
  b.push('<button class="ghost danger" data-a="delete">Delete</button>');
  return '<div class="actions" data-c="' + c + '" data-id="' + r.id + '">' + b.join('') + (extra ? extra(r) : '') + '</div>';
}
async function load() {
  try { REACHED = new Set((await getDocs(collection(db, 'milestones'))).docs.filter(d => d.data().unlocked).map(d => d.id)); } catch (e) {}
  const data = await Promise.all(Q.map(q => rows(q.c).catch(e => { console.warn(q.c, e); return []; })));
  cache = {}; const counts = [];
  const host = $('queues'); host.innerHTML = '';
  Q.forEach((q, i) => {
    const list = data[i].sort((a, b) => order(a) - order(b)); list.forEach(r => cache[q.c + '/' + r.id] = r);
    const n = list.filter(r => r.status === 'pending').length; counts.push(n + ' ' + q.title.split(' (')[0].toLowerCase());
    const sec = document.createElement('div'); sec.className = 'qsec';
    sec.innerHTML = '<h3>' + esc(q.title) + (n ? ' <span class="badge">' + n + ' waiting</span>' : '') + '</h3>' + (q.note ? '<p class="small center">' + esc(q.note) + '</p>' : '') +
      '<div class="queue">' + (list.map(r => '<div class="item ' + r.status + '"><div class="tag">' + r.status + (r.tataVoice ? ' · Tata\'s voice' : '') + '</div>' + q.draw(r) + buttons(q.c, r, q.extra) + '</div>').join('') || '<p class="muted">Nothing yet.</p>') + '</div>';
    host.appendChild(sec);
  });
  $('counts').textContent = 'Waiting: ' + counts.join(', ') + '.';
  drawMilestones(data[Q.findIndex(q => q.c === 'letters')]);
  if (window.ADMIN_EXTRA) for (const f of window.ADMIN_EXTRA) try { await f(); } catch (e) { console.warn(e); }
  if (C.uploads) document.querySelectorAll('.thumb[data-p]').forEach(async el => {
    try { const u = await fileUrl(el.dataset.p), t = el.dataset.t || '';
      el.innerHTML = /^video\//.test(t) ? '<video controls preload="metadata" src="' + esc(u) + '"></video>' : /^audio\//.test(t) ? '<audio controls preload="none" src="' + esc(u) + '"></audio>' : '<a href="' + esc(u) + '" target="_blank"><img src="' + esc(u) + '" alt=""></a>';
    } catch (e) { el.textContent = '(file missing)'; }
  });
}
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
document.addEventListener('click', async ev => {
  const rd = ev.target.closest('[data-read]');
  if (rd) { try { const s = await getDoc(doc(db, 'letterBodies', rd.dataset.read)); $('b-' + rd.dataset.read).innerHTML = s.exists() ? '<p>' + br(s.data().text) + '</p>' : '(empty)'; } catch (e) { alert('Still sealed: ' + e.message); } return; }
  const ms = ev.target.closest('[data-ms]');
  if (ms) {
    const on = ms.dataset.on === '1';
    if (on && !confirm('Mark "' + ms.dataset.label + '" as reached? Every approved letter waiting for this moment will open for James.')) return;
    try { await setDoc(doc(db, 'milestones', ms.dataset.ms), { label: ms.dataset.label.slice(0, 80), unlocked: on, unlockedAt: serverTimestamp(), unlockedBy: auth.currentUser.email }); load(); } catch (e) { alert(e.message); }
    return;
  }
  const btn = ev.target.closest('.actions button'); if (!btn || !btn.parentElement.dataset.c) return;
  const box = btn.parentElement, c = box.dataset.c, id = box.dataset.id, r = cache[c + '/' + id], q = Q.find(x => x.c === c);
  try {
    if (btn.dataset.voice) { await updateDoc(doc(db, c, id), { tataVoice: btn.dataset.voice === '1', reviewedBy: auth.currentUser.email, reviewedAt: serverTimestamp() }); return load(); }
    const a = btn.dataset.a;
    if (a === 'delete') {
      if (!confirm('Delete this permanently?')) return;
      if (c === 'letters') { const b = writeBatch(db); b.delete(doc(db, 'letterBodies', id)); b.delete(doc(db, 'letters', id)); await b.commit(); }
      else { if (q && q.file) await delFile(q.file(r)); await deleteDoc(doc(db, c, id)); }
    } else await updateDoc(doc(db, c, id), { status: a, reviewedBy: auth.currentUser.email, reviewedAt: serverTimestamp() });
    load();
  } catch (e) { alert('That did not work: ' + e.message); }
});

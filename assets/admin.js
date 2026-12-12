// Approver page. Only emails in site.json "approvers" (copied into window.FB.approvers and the security rules) get the queue.
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";
import { getFirestore, collection, doc, getDocs, getDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
const C = window.FB, app = initializeApp(C.config), auth = getAuth(app), db = getFirestore(app);
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = t => t ? t.toDate().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
const day = t => t.toDate().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
let st = null;
async function storage() { if (!st) { const m = await import("https://www.gstatic.com/firebasejs/12.6.0/firebase-storage.js"); st = { m, s: m.getStorage(app) }; } return st; }
async function fileUrl(p) { const { m, s } = await storage(); return m.getDownloadURL(m.ref(s, p)); }
async function delFile(p) { if (!p || !C.uploads) return; try { const { m, s } = await storage(); await m.deleteObject(m.ref(s, p)); } catch (e) { console.warn(e); } }

$('signin').onclick = () => signInWithPopup(auth, new GoogleAuthProvider()).catch(e => { $('who').textContent = 'Sign-in failed: ' + e.message; });
$('signout').onclick = () => signOut(auth);
onAuthStateChanged(auth, u => {
  $('signin').hidden = !!u; $('signout').hidden = !u; $('queue').hidden = true;
  if (!u) { $('who').textContent = 'Sign in with the Google account on the approver list.'; return; }
  if (!C.approvers.includes((u.email || '').toLowerCase())) { $('who').textContent = u.email + ' is not on the approver list.'; return; }
  $('who').textContent = 'Signed in as ' + u.email; $('queue').hidden = false; load();
});

async function review(coll, id, status) { await updateDoc(doc(db, coll, id), { status, reviewedBy: auth.currentUser.email, reviewedAt: serverTimestamp() }); load(); }
function buttons(coll, r) {
  const b = [];
  if (r.status !== 'approved') b.push('<button data-a="approved">Approve</button>');
  if (r.status !== 'rejected') b.push('<button class="ghost" data-a="rejected">' + (r.status === 'approved' ? 'Hide' : 'Reject') + '</button>');
  b.push('<button class="ghost danger" data-a="delete">Delete</button>');
  return '<div class="actions" data-c="' + coll + '" data-id="' + r.id + '">' + b.join('') + '</div>';
}
const rows = async c => (await getDocs(collection(db, c))).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
const order = r => ({ pending: 0, approved: 1, rejected: 2 }[r.status] ?? 3);
let cache = {};
async function load() {
  const [mem, up, let_] = await Promise.all([rows('memories'), rows('uploads'), rows('letters')]);
  cache = Object.fromEntries([...mem.map(r => ['memories/' + r.id, r]), ...up.map(r => ['uploads/' + r.id, r]), ...let_.map(r => ['letters/' + r.id, r])]);
  const cnt = a => a.filter(r => r.status === 'pending').length;
  $('counts').textContent = cnt(mem) + ' memories, ' + cnt(up) + ' photos/videos, ' + cnt(let_) + ' letter envelopes waiting.';
  $('q-memories').innerHTML = mem.sort((a, b) => order(a) - order(b)).map(r =>
    '<div class="item ' + r.status + '"><div class="tag">' + r.status + '</div>' + (r.prompt ? '<div class="eyebrow">' + esc(r.prompt) + '</div>' : '') +
    '<p>' + esc(r.text).replace(/\n/g, '<br>') + '</p>' + (r.photoPath ? '<div class="thumb" data-p="' + esc(r.photoPath) + '"></div>' : '') +
    '<cite>' + esc(r.name) + (r.relationship ? ', ' + esc(r.relationship) : '') + ' · ' + when(r.createdAt) + '</cite>' + buttons('memories', r) + '</div>').join('') || '<p class="muted">No memories yet.</p>';
  $('q-uploads').innerHTML = !C.uploads ? '<p class="muted">Uploads are turned off until Cloud Storage is set up (needs the Blaze plan).</p>' :
    up.sort((a, b) => order(a) - order(b)).map(r => '<div class="item ' + r.status + '"><div class="tag">' + r.status + '</div><div class="thumb" data-p="' + esc(r.path) + '" data-t="' + esc(r.contentType) + '"></div>' +
    (r.caption ? '<p>' + esc(r.caption) + '</p>' : '') + '<cite>' + esc(r.name) + ' · ' + Math.round(r.size / 1024 / 102.4) / 10 + ' MB · ' + when(r.createdAt) + '</cite>' + buttons('uploads', r) + '</div>').join('') || '<p class="muted">No uploads yet.</p>';
  const now = Date.now();
  $('q-letters').innerHTML = let_.sort((a, b) => order(a) - order(b) || a.unlockAt.toMillis() - b.unlockAt.toMillis()).map(r =>
    '<div class="item ' + r.status + '"><div class="tag">' + r.status + '</div><h3>' + esc(r.label || '(no title)') + '</h3>' +
    '<p>From <b>' + esc(r.from) + '</b>' + (r.showFrom ? '' : ' (shown to James as "Someone who loves you")') + '</p><p>Opens ' + day(r.unlockAt) + ' · written ' + when(r.createdAt) + '</p>' +
    (r.unlockAt.toMillis() <= now ? '<button class="ghost" data-read="' + r.id + '">Read letter</button><div class="body" id="b-' + r.id + '"></div>' : '<p class="muted">🔒 Sealed. The letter itself can\'t be read by anyone until then.</p>') +
    buttons('letters', r) + '</div>').join('') || '<p class="muted">No letters yet.</p>';
  if (C.uploads) document.querySelectorAll('.thumb[data-p]').forEach(async el => {
    try { const u = await fileUrl(el.dataset.p); el.innerHTML = /^video\//.test(el.dataset.t || '') ? '<video controls preload="metadata" src="' + esc(u) + '"></video>' : '<a href="' + esc(u) + '" target="_blank"><img src="' + esc(u) + '" alt=""></a>'; } catch (e) { el.textContent = '(file missing)'; }
  });
}
document.addEventListener('click', async ev => {
  const rd = ev.target.closest('[data-read]');
  if (rd) { try { const s = await getDoc(doc(db, 'letterBodies', rd.dataset.read)); $('b-' + rd.dataset.read).innerHTML = s.exists() ? '<p>' + esc(s.data().text).replace(/\n/g, '<br>') + '</p>' : '(empty)'; } catch (e) { alert(e.message); } return; }
  const btn = ev.target.closest('.actions button'); if (!btn) return;
  const box = btn.parentElement, c = box.dataset.c, id = box.dataset.id, a = btn.dataset.a, r = cache[c + '/' + id];
  try {
    if (a === 'delete') {
      if (!confirm('Delete this permanently?')) return;
      if (c === 'letters') { const b = writeBatch(db); b.delete(doc(db, 'letterBodies', id)); b.delete(doc(db, 'letters', id)); await b.commit(); }
      else { await delFile(r && (r.photoPath || r.path)); await deleteDoc(doc(db, c, id)); }
      load();
    } else await review(c, id, a);
  } catch (e) { alert('That did not work: ' + e.message); }
});

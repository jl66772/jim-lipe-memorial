// Pure helpers for the approval-notification emails (no Firebase imports, so they can be unit-tested with plain node).
// NEVER put sealed letter text in an email: letters are described from the envelope only (from, title, when it opens).
export const COLLECTIONS = ['memories', 'uploads', 'messages', 'candles', 'letters', 'answers', 'recipes', 'sayings'];
const LABEL = { memories: 'Memory', uploads: 'Photo or video', messages: 'Voice / video message', candles: 'Candle note', letters: 'Letter for Later (envelope)', answers: 'Answer to "Ask about Tata"', recipes: 'Recipe', sayings: 'Saying' };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cut = (s, n = 180) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
// One queue item from a newly created document. Returns null for anything that is not waiting for approval.
export function describe(coll, id, d, questionText) {
  if (!d || d.status !== 'pending' || !COLLECTIONS.includes(coll)) return null;
  let type = LABEL[coll], name = d.name || '', excerpt = '';
  switch (coll) {
    case 'memories': excerpt = d.text; break;
    case 'uploads': excerpt = (d.caption ? d.caption + ' · ' : '') + (String(d.contentType || '').startsWith('video') ? 'video' : 'photo'); break;
    case 'messages':
      if (d.voiceShare) type = "Recording of Tata's voice (also saved privately in the voice library)";
      excerpt = (d.kind === 'video' ? 'Video' : 'Audio') + (d.durationSec ? ' · ' + Math.floor(d.durationSec / 60) + ':' + String(d.durationSec % 60).padStart(2, '0') : '') + (d.caption ? ' · ' + d.caption : ''); break;
    case 'candles': name = d.name || 'Someone'; excerpt = d.note; break;
    case 'letters': name = d.from; excerpt = (d.label ? '"' + d.label + '" · ' : '') + (d.milestone ? 'opens at: ' + (d.milestoneLabel || d.milestone) : 'opens on a date') + ' · the letter itself stays sealed'; break;
    case 'answers': excerpt = (questionText ? 'Q: ' + questionText + ' · A: ' : '') + d.text; break;
    case 'recipes': excerpt = d.title; break;
    case 'sayings': excerpt = '"' + d.text + '"'; break;
  }
  return { coll, id, type, name: cut(name, 80) || 'Anonymous', excerpt: cut(excerpt) };
}
export function buildEmail(items, siteUrl) {
  const link = siteUrl.replace(/\/$/, '') + '/admin.html#approvals', n = items.length;
  const subject = n === 1 ? 'New for approval: ' + items[0].type + ' from ' + items[0].name : n + ' new items waiting for approval on Remembering Tata';
  const text = 'Waiting for approval on Remembering Tata:\n\n' + items.map(i => '• ' + i.type + ' from ' + i.name + (i.excerpt ? '\n  ' + i.excerpt : '')).join('\n') +
    '\n\nReview them on the Family Dashboard: ' + link + '\n\n(You get this because you are on the notification list. Turn it off under Site settings on the dashboard.)';
  const html = '<div style="font-family:Georgia,serif;color:#3d2f22;max-width:560px">' +
    '<p style="font-size:16px">Waiting for approval on <b>Remembering Tata</b>:</p><ul style="padding-left:18px">' +
    items.map(i => '<li style="margin:0 0 10px"><b>' + esc(i.type) + '</b> from ' + esc(i.name) + (i.excerpt ? '<br><span style="color:#7a6a58">' + esc(i.excerpt) + '</span>' : '') + '</li>').join('') +
    '</ul><p><a href="' + esc(link) + '" style="background:#8a6d45;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Open the Family Dashboard</a></p>' +
    '<p style="font-size:12px;color:#9a8a78">You get this because you are on the notification list. Turn it off under Site settings on the dashboard.</p></div>';
  return { subject, text, html };
}

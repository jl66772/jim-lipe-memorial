// node functions/test/digest.test.mjs  (no network, no Firebase)
import assert from 'node:assert/strict';
import { describe, buildEmail } from '../digest.js';
const L = describe('letters', 'l1', { from: 'Aunt May', label: 'For your wedding', milestone: 'wedding', status: 'pending', text: 'SECRET BODY' });
assert.ok(!JSON.stringify(L).includes('SECRET'), 'letter text must never be included');
assert.equal(describe('memories', 'm', { name: 'A', text: 'x', status: 'approved' }), null, 'only pending items');
assert.equal(describe('subscribers', 's', { name: 'A', email: 'a@b.co', status: 'pending' }), null, 'no sign-up notifications');
const V = describe('messages', 'v', { name: 'Cousin', kind: 'audio', voiceShare: true, caption: 'Tata laughing', status: 'pending' });
assert.match(V.type, /Tata's voice/);
const M = describe('memories', 'm', { name: 'Bob', text: 'y'.repeat(500), status: 'pending' });
assert.ok(M.excerpt.length <= 180);
const e = buildEmail([L, V, M, describe('answers', 'a', { name: 'Al', text: 'Tacos', status: 'pending', questionId: 'q' }, 'Favorite food?')], 'https://tatatomorrow.com/');
assert.match(e.text, /https:\/\/tatatomorrow\.com\/admin\.html#approvals/);
assert.ok(!e.html.includes('SECRET') && !e.text.includes('SECRET'));
assert.match(e.subject, /4 new items/);
const x = buildEmail([describe('sayings', 's', { name: '<b>x</b>', kind: 'saying', text: '<script>', status: 'pending' })], 'https://tatatomorrow.com');
assert.ok(!x.html.includes('<script>') && !x.html.includes('<b>x</b>'), 'html escaped');
console.log('digest tests: all passed');

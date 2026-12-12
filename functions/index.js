// Remembering Tata: approval-queue email notifications (2nd gen, us-central1). Nothing here is public.
// FROM_EMAIL and SITE_URL come from functions/.env (one place to switch the sender once tatatomorrow.com is verified in Resend).
// Digest: at most one email every 10 minutes. Extra items wait in private/notifyState and the 10-minute sweeper sends them.
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { setGlobalOptions, logger } from 'firebase-functions/v2';
import { defineSecret, defineString } from 'firebase-functions/params';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { COLLECTIONS, describe, buildEmail } from './digest.js';

setGlobalOptions({ region: 'us-central1', maxInstances: 3 });
initializeApp();
const db = getFirestore();
const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
const FROM_EMAIL = defineString('FROM_EMAIL', { default: 'Remembering Tata <notifications@tatatomorrow.com>' });
const SITE_URL = defineString('SITE_URL', { default: 'https://tatatomorrow.com' });
const RESEND_API_BASE = process.env.RESEND_API_BASE || 'https://api.resend.com';
const GAP_MS = 10 * 60 * 1000;
const STATE = db.doc('private/notifyState'), SETTINGS = db.doc('private/notifications');

async function send(to, items) {
  const { subject, text, html } = buildEmail(items, SITE_URL.value());
  const r = await fetch(RESEND_API_BASE + '/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + RESEND_API_KEY.value(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM_EMAIL.value(), to, subject, text, html }) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Resend ' + r.status + ': ' + JSON.stringify(out));
  logger.info('notification sent', { id: out.id, items: items.length });
}
async function settings() {
  const s = await SETTINGS.get(), d = s.exists ? s.data() : {};
  return { on: d.enabled === true, to: (d.recipients || []).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).slice(0, 10) };
}
// Add an item (or just sweep) and decide atomically whether an email is due now.
async function enqueue(item) {
  const cfg = await settings(); if (!cfg.on || !cfg.to.length) return;
  const due = await db.runTransaction(async tx => {
    const s = await tx.get(STATE), d = s.exists ? s.data() : {}, last = d.lastSentAt ? d.lastSentAt.toMillis() : 0;
    const pending = (d.pending || []).concat(item ? [item] : []).slice(-50);
    if (!pending.length) return null;
    if (Date.now() - last >= GAP_MS) { tx.set(STATE, { pending: [], lastSentAt: FieldValue.serverTimestamp() }); return pending; }
    tx.set(STATE, { pending, lastSentAt: d.lastSentAt || null }); return null;
  });
  if (due) await send(cfg.to, due);
}
const opts = c => ({ document: c + '/{id}', secrets: [RESEND_API_KEY] });
const handler = c => async event => {
  const d = event.data && event.data.data(); let q = '';
  if (c === 'answers' && d && d.questionId) { try { q = (await db.doc('questions/' + d.questionId).get()).get('text') || ''; } catch (e) {} }
  const item = describe(c, event.params.id, d, q); if (item) await enqueue(item);
};
export const notifyMemories = onDocumentCreated(opts('memories'), handler('memories'));
export const notifyUploads = onDocumentCreated(opts('uploads'), handler('uploads'));
export const notifyMessages = onDocumentCreated(opts('messages'), handler('messages'));   // includes family "share Tata's voice" (voice-library candidates)
export const notifyCandles = onDocumentCreated(opts('candles'), handler('candles'));
export const notifyLetters = onDocumentCreated(opts('letters'), handler('letters'));     // envelope only; letterBodies are never read
export const notifyAnswers = onDocumentCreated(opts('answers'), handler('answers'));
export const notifyRecipes = onDocumentCreated(opts('recipes'), handler('recipes'));
export const notifySayings = onDocumentCreated(opts('sayings'), handler('sayings'));
export const notifySweep = onSchedule({ schedule: 'every 10 minutes', secrets: [RESEND_API_KEY] }, async () => enqueue(null));
if (COLLECTIONS.length !== 8) throw new Error('collection list changed: add a trigger');

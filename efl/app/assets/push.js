/* ═══════════════════════════════════════════════════════════
   FANTASY EFL — push deadline reminders.

   The calendar file stays: it needs no permission and no account. This is
   the other way to be reminded, for readers who would rather get a
   notification. Free, like the FPL deadline reminder.

   One browser has one push subscription, shared with Gameweek Edge. The
   server (netlify/functions/push-subscribe.js) is told app: 'efl', so it
   changes only the Fantasy EFL reminder and never the reader's FPL alert
   choices. A browser that subscribes here first starts with every FPL
   alert off.

   'ge-push-scope' in localStorage records what this browser gets:
   { fpl: true|false, efl: 'eve'|'24'|'3'|false }. Gameweek Edge reads the
   same key (same origin) so its alert settings can say "only Fantasy EFL
   reminders are on" instead of "push is on".
   ═══════════════════════════════════════════════════════════ */

import { REMIND_OPTIONS } from './deadline.js';

export const SCOPE_KEY = 'ge-push-scope';

export function pushSupported(win) {
  const w = win || window;
  return !!(w.navigator && 'serviceWorker' in w.navigator && 'PushManager' in w && 'Notification' in w);
}

export function readScope(store) {
  try {
    const s = JSON.parse((store || localStorage).getItem(SCOPE_KEY) || 'null');
    return s && typeof s === 'object' ? { fpl: s.fpl !== false, efl: REMIND_OPTIONS[s.efl] ? String(s.efl) : false } : null;
  } catch (_) { return null; }
}

export function writeScope(scope, store) {
  try { (store || localStorage).setItem(SCOPE_KEY, JSON.stringify(scope)); } catch (_) { /* private mode */ }
}

/** The line shown under the button, from what this browser can do and has. */
export function pushStatusText({ supported, permission, on, when }) {
  if (!supported) return 'This browser cannot receive push reminders. On iPhone, add this site to your home screen first, then open it from there.';
  if (permission === 'denied') return 'Notifications are blocked for this site. Turn them on in your browser or phone settings, then try again.';
  if (on) return `On: a push ${REMIND_OPTIONS[when] ? REMIND_OPTIONS[when].label : ''} each round, using the official deadline. Free.`;
  return 'Off. Turn on to get a push before each round locks, at the time chosen above. Free.';
}

function apiRoot(win) {
  const w = win || window;
  let o = '';
  try { o = w.localStorage.getItem('ge-api-base') || ''; } catch (_) { /* private mode */ }
  if (!o && w.GE_CONFIG && w.GE_CONFIG.apiBase) o = w.GE_CONFIG.apiBase;
  return o.replace(/\/$/, '');
}

function keyBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function registration() {
  /* Fantasy EFL pages do not register the worker on load; the shared
     /sw.js already covers this path, so registering it here is enough. */
  await navigator.serviceWorker.register('/sw.js');
  /* ready waits for a worker to activate and never settles if its install
     fails, so it gets a limit: the button then says what happened instead
     of staying disabled. */
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) => setTimeout(() => reject(new Error('no-worker')), 8000))
  ]);
}

async function current() {
  try { return await (await registration()).pushManager.getSubscription(); } catch (_) { return null; }
}

async function save(sub, when) {
  const r = await fetch(apiRoot() + '/api/push-subscribe', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON(), app: 'efl', prefs: { efl_deadline: when || false } })
  });
  if (!r.ok) throw new Error(r.status === 503 ? 'not-configured' : 'save-failed');
  return r.json();
}

/** Is a reminder on for this browser, and at which time? */
export async function pushState() {
  const sub = await current();
  const scope = readScope();
  return { on: !!(sub && scope && scope.efl), when: scope && scope.efl ? scope.efl : null };
}

/** Turn the reminder on, or change its time. */
export async function enablePush(when) {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('denied');
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const k = await fetch(apiRoot() + '/api/push-key');
    if (k.status === 503) throw new Error('not-configured');
    const { key } = await k.json();
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  }
  const res = await save(sub, when);
  writeScope({ fpl: res.fpl !== false, efl: res.efl || false });
  return res;
}

/** Turn the reminder off. FPL alerts on this browser keep running. */
export async function disablePush() {
  const sub = await current();
  if (!sub) { writeScope({ ...(readScope() || { fpl: false }), efl: false }); return; }
  const res = await save(sub, false);
  if (res.removed) { try { await sub.unsubscribe(); } catch (_) { /* already gone */ } }
  writeScope({ fpl: res.fpl === true, efl: false });
}

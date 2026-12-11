/* Fantasy EFL push reminders: the pure rules.

   Used by netlify/functions/efl-push-cron.js (who gets what, and when) and
   netlify/functions/push-subscribe.js (how an EFL opt-in is stored without
   touching a reader's FPL alert choices). No clock, no network, no storage:
   dev/test-efl-push.mjs runs every function here in Node.

   ── WHY THE REMINDER TIME IS WORKED OUT TWICE ──────────────
   The calendar file in efl/app/assets/deadline.js already decides when a
   reminder lands. That module is an ES module in the browser app and pulls
   in the model, so the server keeps its own copy of reminderAt below. The
   test runs both over a year of deadlines, clock changes included, and
   fails if they ever disagree, so a push and a calendar alert set to the
   same choice always arrive at the same minute.

   ── ONLY THE GAME'S OWN DEADLINE ───────────────────────────
   A round without an official lockoutDate gets no push. The app falls back
   to the first kick-off and labels it as such; a notification cannot carry
   that caveat, so it is never sent for a guess. */

'use strict';

const TIME_ZONE = 'Europe/London';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

/* Same choices and labels as REMIND_OPTIONS in efl/app/assets/deadline.js. */
const REMIND_OPTIONS = {
  eve: { label: '7pm the evening before', hoursBefore: null },
  24: { label: '24 hours before', hoursBefore: 24 },
  3: { label: '3 hours before', hoursBefore: 3 },
};

/* A reminder found this late is still sent. Later than this it is dropped:
   a "24 hours before" push arriving with 20 hours left would be wrong. */
const GRACE_MS = 2 * HOUR;

/* The FPL alert types, all off. A browser that subscribes only for Fantasy
   EFL gets these, so the FPL senders (which treat a missing key as "on")
   leave it alone. */
const FPL_OFF = {
  price: false, pricerisk: false, injury: false, suspension: false,
  deadline: false, scorer: false, bonus: false, defcon: false, watch: false,
};

function londonOffsetMinutes(t) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(t)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return Math.round((asUtc - Math.floor(t / MIN) * MIN) / MIN);
}

/** The instant of the reminder for a deadline, or null. */
function reminderAt(lockoutIso, when) {
  const lock = Date.parse(lockoutIso);
  if (!Number.isFinite(lock)) return null;
  const opt = REMIND_OPTIONS[when] || REMIND_OPTIONS.eve;
  if (opt.hoursBefore != null) return lock - opt.hoursBefore * HOUR;
  const offset = londonOffsetMinutes(lock);
  const local = new Date(lock + offset * MIN);
  const guess = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - 1, 19, 0);
  return guess - londonOffsetMinutes(guess - 60 * MIN) * MIN;
}

/** Open rounds with an official deadline, from the feed's rounds.json. */
function officialRounds(raw) {
  return (Array.isArray(raw) ? raw : [])
    .map((r) => ({ round: Number(r && r.roundNumber), lockout: Date.parse(r && r.lockoutDate), status: r && r.status }))
    .filter((r) => Number.isFinite(r.round) && Number.isFinite(r.lockout) && r.status !== 'completed')
    .map((r) => ({ round: r.round, lockoutAt: new Date(r.lockout).toISOString() }));
}

const sentKey = (round, when) => round + ':' + when;

/** Reminders due now: one per (round, choice) not yet sent. */
function dueReminders(rounds, now, sent) {
  const done = sent || {};
  const out = [];
  for (const r of rounds || []) {
    const lock = Date.parse(r.lockoutAt);
    if (!(lock > now)) continue;
    for (const when of Object.keys(REMIND_OPTIONS)) {
      const at = reminderAt(r.lockoutAt, when);
      if (at == null || now < at || now - at > GRACE_MS) continue;
      if (done[sentKey(r.round, when)]) continue;
      out.push({ round: r.round, when, lockoutAt: r.lockoutAt });
    }
  }
  return out;
}

/** Drop sent markers for rounds already locked, so the state stays small. */
function pruneSent(sent, rounds, now) {
  const open = new Set((rounds || []).filter((r) => Date.parse(r.lockoutAt) > now).map((r) => String(r.round)));
  const out = {};
  for (const k of Object.keys(sent || {})) if (open.has(k.split(':')[0])) out[k] = sent[k];
  return out;
}

function fmtDeadline(iso) {
  const d = new Date(iso);
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TIME_ZONE });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TIME_ZONE });
  return day.replace(/,/g, '') + ', ' + time;
}

function leftText(ms) {
  const h = Math.round(ms / HOUR);
  if (h >= 2) return 'about ' + h + ' hours';
  const m = Math.max(1, Math.round(ms / MIN));
  return m >= 60 ? 'about an hour' : m + ' minutes';
}

/** The notification for one reminder. */
function reminderMessage(rem, now) {
  return {
    title: 'Fantasy EFL round ' + rem.round + ' deadline',
    body: 'Locks ' + fmtDeadline(rem.lockoutAt) + ' UK time, in ' + leftText(Date.parse(rem.lockoutAt) - now)
      + '. Check your seven players and your two clubs.',
    url: '/fantasy-efl/checklist/',
    tag: 'efl-deadline-' + rem.round,
  };
}

/** Is this stored choice a valid reminder setting? */
function validWhen(v) {
  return Object.prototype.hasOwnProperty.call(REMIND_OPTIONS, String(v)) ? String(v) : null;
}

/* Does a stored prefs object leave any FPL alert on? A missing key counts
   as on, the way the FPL senders read it. */
function fplActive(prefs) {
  if (!prefs) return true;
  return Object.keys(FPL_OFF).some((k) => prefs[k] !== false);
}

/**
 * The prefs to store for a subscription.
 * - From Fantasy EFL (app 'efl'): only efl_deadline changes. A new browser
 *   starts with every FPL alert off.
 * - From the FPL app: its prefs replace the FPL choices as before, and the
 *   reader's Fantasy EFL setting is carried over untouched.
 */
function mergePrefs(existing, incoming, app, defaults) {
  if (app === 'efl') {
    const when = validWhen(incoming && incoming.efl_deadline);
    const base = existing ? { ...existing } : { ...FPL_OFF };
    base.efl_deadline = when || false;
    return base;
  }
  const next = { ...(incoming || defaults || {}) };
  delete next.efl_deadline;
  if (existing && existing.efl_deadline) next.efl_deadline = existing.efl_deadline;
  return next;
}

module.exports = {
  REMIND_OPTIONS, GRACE_MS, FPL_OFF, reminderAt, londonOffsetMinutes, officialRounds,
  dueReminders, pruneSent, sentKey, reminderMessage, validWhen, fplActive, mergePrefs, fmtDeadline,
};

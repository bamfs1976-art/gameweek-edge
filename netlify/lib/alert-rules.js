/* Who gets an alert, and when. Shared by push-cron.js (hourly) and
   push-live.js (match days), so quiet hours and the watchlist mean the same
   thing on both. Pure: no network, no clock unless one is passed in.

   Quiet hours live in a subscriber's prefs as
     quiet: { on: true, from: '22:00', to: '08:00', tz: 'Europe/London', deadline: true }
   `from` and `to` are the reader's own wall-clock times in `tz`. A window
   that crosses midnight (22:00 to 08:00) is the normal case. An alert that
   falls inside the window is skipped, not held back for later: a price
   change at 02:30 is old news by 08:00. Deadline reminders get through
   unless `deadline` is false, because a missed deadline costs points.

   The watchlist is prefs.watchIds, the player ids on the reader's watchlist,
   sent from the device with the subscription. prefs.watch === false turns
   watchlist alerts off. */

function parseHM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s == null ? '' : s).trim());
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}

/* Minutes past midnight on the reader's clock. An unknown time zone falls
   back to UK time, the game's own clock. */
function localMinutes(date, tz) {
  const read = (zone) => {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
    const h = Number(parts.find((p) => p.type === 'hour').value) % 24;
    const m = Number(parts.find((p) => p.type === 'minute').value);
    return h * 60 + m;
  };
  try { return read(tz || 'Europe/London'); } catch (_) { return read('Europe/London'); }
}

function inQuietHours(prefs, date, type) {
  const q = prefs && prefs.quiet;
  if (!q || q.on !== true) return false;
  if (type === 'deadline' && q.deadline !== false) return false;
  const a = parseHM(q.from), b = parseHM(q.to);
  if (a == null || b == null || a === b) return false;
  const t = localMinutes(date || new Date(), q.tz);
  return a < b ? (t >= a && t < b) : (t >= a || t < b);
}

function watchIds(prefs) {
  if (!prefs || prefs.watch === false || !Array.isArray(prefs.watchIds)) return new Set();
  return new Set(prefs.watchIds.map(Number).filter((n) => Number.isFinite(n) && n > 0).slice(0, 200));
}

/* One message about the reader's watchlist, or null when nothing on it
   moved. `ev` = { changed: [{e, up}], risk: [{e, pc:{dir,prob}}],
   injured: [e] }; `nm` formats a player. Price moves first, then tonight's
   likely moves, then new fitness flags. At most four names. */
function watchAlert(ids, ev, nm) {
  if (!ids || !ids.size) return null;
  const has = (e) => e && ids.has(Number(e.id));
  const lines = [];
  (ev.changed || []).filter((x) => has(x.e)).forEach((x) =>
    lines.push((x.up ? '▲ ' : '▼ ') + nm(x.e) + ' → £' + (x.e.now_cost / 10).toFixed(1) + 'm'));
  (ev.risk || []).filter((x) => has(x.e)).forEach((x) =>
    lines.push(nm(x.e) + (x.pc.dir === 'rise' ? ' likely to rise' : ' likely to fall') + ' tonight (~' + x.pc.prob + '%, estimate)'));
  (ev.injured || []).filter(has).forEach((e) => lines.push(nm(e) + ' flagged: ' + (e.news || 'fitness doubt')));
  if (!lines.length) return null;
  return {
    title: 'Your watchlist',
    body: lines.slice(0, 4).join('  ') + (lines.length > 4 ? '  …' : ''),
    url: '/?panel=price', tag: 'watch',
  };
}

module.exports = { parseHM, localMinutes, inQuietHours, watchIds, watchAlert };

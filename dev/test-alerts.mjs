/*
 * Phase 4 rules: quiet hours, watchlist alerts, start-chance bands, rest
 * days between fixtures and the dashboard layout.
 *
 * Quiet hours and the watchlist live in netlify/lib/alert-rules.js, shared
 * by push-cron.js and push-live.js. The lineup and dashboard helpers are
 * pure functions inside index.html, extracted here the same way the other
 * tests do it.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { extractArrayConst, extractFn } from './extract.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const R = require(join(ROOT, 'netlify/lib/alert-rules.js'));
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');

let passes = 0, fails = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log('  ✗ ' + msg); } };

const names = ['startBand', 'SHORT_REST_DAYS', 'restDays', 'DASH_SECTIONS', 'DASH_GRID', 'DASH_EXPERT',
  'dashDefaultOrder', 'dashLayout'];
const line = (n) => { const i = html.indexOf('const ' + n + '='); if (i < 0) throw new Error('const not found: ' + n); return html.slice(i, html.indexOf('\n', i)); };
const src = (n) => (n === 'DASH_SECTIONS' ? extractArrayConst(html, n) : /^[A-Z_]+$/.test(n) ? line(n) : extractFn(html, n));
const P = new Function(names.map(src).join('\n') + '\nreturn {' + names.join(',') + '};')();

/* A UTC instant: winter, so London time equals UTC. */
const at = (hhmm, day = '2026-12-10') => new Date(day + 'T' + hhmm + ':00Z');
const quiet = (q) => ({ quiet: Object.assign({ on: true, from: '22:00', to: '08:00', tz: 'Europe/London' }, q) });

console.log('\n• quiet hours: parse times');
{
  ok(R.parseHM('22:00') === 1320, '22:00 is 1320 minutes');
  ok(R.parseHM('7:05') === 425, '7:05 parses without a leading zero');
  ok(R.parseHM('24:00') === null, '24:00 is not a time');
  ok(R.parseHM('12:60') === null, '12:60 is not a time');
  ok(R.parseHM('') === null && R.parseHM(null) === null, 'empty is not a time');
}

console.log('\n• quiet hours: a window across midnight');
{
  const p = quiet({});
  ok(R.inQuietHours(p, at('23:30'), 'price') === true, '23:30 is inside 22:00 to 08:00');
  ok(R.inQuietHours(p, at('02:30'), 'price') === true, '02:30 is inside');
  ok(R.inQuietHours(p, at('22:00'), 'price') === true, 'the start minute is inside');
  ok(R.inQuietHours(p, at('08:00'), 'price') === false, 'the end minute is outside');
  ok(R.inQuietHours(p, at('12:00'), 'price') === false, 'midday is outside');
  ok(R.inQuietHours(p, at('21:59'), 'price') === false, 'a minute before the start is outside');
}

console.log('\n• quiet hours: a window inside one day');
{
  const p = quiet({ from: '13:00', to: '15:00' });
  ok(R.inQuietHours(p, at('14:00'), 'price') === true, '14:00 inside 13:00 to 15:00');
  ok(R.inQuietHours(p, at('15:30'), 'price') === false, '15:30 outside');
  ok(R.inQuietHours(p, at('02:00'), 'price') === false, '02:00 outside a daytime window');
}

console.log('\n• quiet hours: off, broken or deadline');
{
  ok(R.inQuietHours({}, at('02:00'), 'price') === false, 'no prefs: never quiet');
  ok(R.inQuietHours(quiet({ on: false }), at('02:00'), 'price') === false, 'switched off: never quiet');
  ok(R.inQuietHours(quiet({ from: '09:00', to: '09:00' }), at('09:00'), 'price') === false, 'an empty window is never quiet');
  ok(R.inQuietHours(quiet({ from: 'late' }), at('23:00'), 'price') === false, 'a broken time is never quiet');
  ok(R.inQuietHours(quiet({}), at('02:00'), 'deadline') === false, 'deadline reminders get through by default');
  ok(R.inQuietHours(quiet({ deadline: false }), at('02:00'), 'deadline') === true, 'deadline held back when the reader asks');
  ok(R.inQuietHours(quiet({}), at('02:00'), 'live') === true, 'live alerts respect quiet hours');
}

console.log('\n• quiet hours: time zones');
{
  /* 22:30 UTC in summer is 23:30 in London: inside the window. */
  ok(R.inQuietHours(quiet({ from: '23:00', to: '07:00' }), at('22:30', '2026-07-01'), 'price') === true, 'British Summer Time applied');
  /* 03:00 UTC is 22:00 the day before in New York (EST, winter). */
  ok(R.inQuietHours(quiet({ tz: 'America/New_York', from: '22:00', to: '06:00' }), at('03:00'), 'price') === true, 'New York evening is quiet');
  ok(R.inQuietHours(quiet({ tz: 'America/New_York', from: '22:00', to: '06:00' }), at('12:00'), 'price') === false, 'New York morning is not');
  ok(R.inQuietHours(quiet({ tz: 'Not/AZone' }), at('23:30'), 'price') === true, 'an unknown zone falls back to UK time');
  ok(R.localMinutes(at('10:15'), 'Asia/Kolkata') === 15 * 60 + 45, 'Kolkata is UTC+5:30');
}

console.log('\n• watchlist ids');
{
  ok(R.watchIds(null).size === 0, 'no prefs: empty');
  ok(R.watchIds({ watchIds: [1, '2', -3, 'x', 0] }).size === 2, 'keeps positive numbers only');
  ok(R.watchIds({ watch: false, watchIds: [1, 2] }).size === 0, 'watch off: empty');
  ok(R.watchIds({ watchIds: Array.from({ length: 300 }, (_, i) => i + 1) }).size === 200, 'capped at 200');
}

console.log('\n• watchlist alert');
{
  const nm = (e) => e.web_name;
  const a = { id: 1, web_name: 'Alpha', now_cost: 81 }, b = { id: 2, web_name: 'Beta', now_cost: 60, news: 'Knee' }, c = { id: 3, web_name: 'Gamma', now_cost: 45 };
  const ids = new Set([1, 2]);
  ok(R.watchAlert(new Set(), { changed: [{ e: a, up: true }] }, nm) === null, 'empty watchlist: nothing');
  ok(R.watchAlert(ids, { changed: [{ e: c, up: true }] }, nm) === null, 'only unwatched players moved: nothing');
  const m = R.watchAlert(ids, { changed: [{ e: a, up: true }], risk: [{ e: b, pc: { dir: 'fall', prob: 72 } }], injured: [b] }, nm);
  ok(m && m.title === 'Your watchlist' && m.tag === 'watch', 'title and tag');
  ok(m && m.body.includes('▲ Alpha → £8.1m'), 'rise shows the new price');
  ok(m && m.body.includes('Beta likely to fall tonight (~72%, estimate)'), 'likely move is marked an estimate');
  ok(m && m.body.includes('Beta flagged: Knee'), 'fitness flag carries the news');
  ok(m && m.body.indexOf('Alpha') < m.body.indexOf('likely'), 'price moves come first');
  const many = R.watchAlert(new Set([1, 2, 3, 4, 5]), { changed: [1, 2, 3, 4, 5].map((id) => ({ e: { id, web_name: 'P' + id, now_cost: 50 }, up: false })) }, nm);
  ok(many && many.body.endsWith('…') && !many.body.includes('P5'), 'at most four lines, then an ellipsis');
}

console.log('\n• start-chance bands');
{
  ok(P.startBand(90).id === 'secure' && P.startBand(75).id === 'secure', '75% and up: likely starter');
  ok(P.startBand(74).id === 'watch' && P.startBand(50).id === 'watch', '50 to 74%: rotation risk');
  ok(P.startBand(49).id === 'risky' && P.startBand(null).id === 'risky', 'under 50% or unknown: unlikely');
}

console.log('\n• rest days');
{
  const fx = [
    { event: 10, team_h: 1, team_a: 2, kickoff_time: '2026-12-01T20:00:00Z' },
    { event: 11, team_h: 3, team_a: 1, kickoff_time: '2026-12-04T20:00:00Z' },
    { event: 12, team_h: 1, team_a: 4, kickoff_time: '2026-12-11T15:00:00Z' },
    { event: 11, team_h: 5, team_a: 6, kickoff_time: '2026-12-04T20:00:00Z' },
  ];
  ok(P.restDays(fx, 1, 11) === 3, 'shortest gap either side: 3 days');
  ok(P.restDays(fx, 1, 12) === 6.8, 'last game: gap back to the one before, rounded to 0.1');
  ok(P.restDays(fx, 5, 11) === null, 'a single fixture has no gap');
  ok(P.restDays(fx, 9, 11) === null, 'a club without fixtures: null');
  ok(P.restDays([{ event: 11, team_h: 1, team_a: 2, kickoff_time: null }], 1, 11) === null, 'no kick-off time is ignored');
  ok(P.restDays(fx, 1, 11) < P.SHORT_REST_DAYS, '3 days counts as short rest');
}

console.log('\n• dashboard layout');
{
  const keys = P.DASH_SECTIONS.map((x) => x[0]);
  const d1 = P.dashLayout(null, 123);
  ok(d1.order.join() === keys.join() && !d1.custom, 'no pref, team linked: default order with the board first');
  const d0 = P.dashLayout(null, null);
  ok(d0.order[0] === 'action' && d0.order[1] === 'board', 'no team: captain call before the board');
  const h = P.dashLayout({ order: [], hidden: ['diffs'] }, 1);
  ok(!h.order.includes('diffs') && h.all.includes('diffs') && h.custom, 'hidden section leaves the page but stays in the list');
  const r = P.dashLayout({ order: ['feed', 'board', 'action', 'action2', 'xi', 'diffs', 'live'], hidden: [] }, 1);
  ok(r.order[0] === 'feed', 'a saved order is kept');
  const old = P.dashLayout({ order: ['board', 'action', 'gone', 'board'], hidden: ['gone'] }, 1);
  ok(!old.all.includes('gone') && old.all.filter((k) => k === 'board').length === 1, 'unknown and duplicate keys dropped');
  ok(old.all.length === keys.length, 'sections missing from an old layout are added back');
  ok(old.all.indexOf('action2') === old.all.indexOf('action') + 1, 'a missing section joins next to its default neighbour');
  ok(P.dashLayout('junk', 1).order.join() === keys.join(), 'a corrupt pref falls back to the default');
  ok(P.DASH_GRID.every((k) => keys.includes(k)) && P.DASH_EXPERT.every((k) => keys.includes(k)), 'grid and depth lists name real sections');
}

console.log(`\n${passes} passed, ${fails} failed`);
if (fails) process.exit(1);

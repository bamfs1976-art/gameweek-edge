/*
 * An old feed copy is caught by the date on it, and the sidebar moves on.
 *
 * 25 Dec 2026: the owner's Chrome held bootstrap and fixtures from 20 Dec,
 * stamped as fetched that minute. GW17 was already is_next with its deadline
 * ahead, so bootBehindNow saw nothing wrong, and the app said GW16 was still
 * settling. After Refresh the top bar moved to GW17 and the sidebar did not.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFn } from './extract.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
let passes = 0, fails = 0;
const ok = (c, m) => { if (c) passes++; else { fails++; console.log('  ✗ ' + m); } };

console.log('\n• stale-feed: api() refuses an old copy when asked for a current one');
{
  /* extractFn stops at the braces in api()'s parameter list. */
  const at = html.indexOf('async function api(');
  const apiSrc = html.slice(at, html.indexOf('\n}\n', at) + 2);
  const optional = (n) => { try { return extractFn(html, n); } catch (_) { return ''; } };
  const make = (fetch) => new Function('fetch',
    'const noteData=()=>{},apiPathFor=p=>"/api/fpl/"+p,FEED_OLD_MS=30*60e3;'
    + 'const feedBust=now=>"_="+Math.floor(now/60e3);\n'
    + optional('feedCopyOld') + '\n' + apiSrc + '\nreturn api;')(fetch);
  const res = (v, ageMs) => ({ ok: true, status: 200, json: async () => v,
    headers: { get: (h) => (h.toLowerCase() === 'date' && ageMs != null ? new Date(Date.now() - ageMs).toUTCString() : null) } });
  const run = async (path, opt, answers) => {
    const calls = [];
    const api = make(async (url, o) => { calls.push([url, o.cache]); const a = answers[calls.length - 1];
      if (a instanceof Error) throw a; return a; });
    return { v: await api(path, opt), calls };
  };
  const DAY = 864e5, nc = { cache: 'no-cache' };
  let r = await run('fixtures', nc, [res('old', 5 * DAY), res('new', 0)]);
  ok(r.v === 'new' && r.calls.length === 2, 'a five-day-old answer is refetched');
  ok(r.calls[1] && /\?_=\d+$/.test(r.calls[1][0]) && r.calls[1][1] === 'reload', 'on an address no cache has seen');
  r = await run('fixtures', nc, [res('ok', 14 * 60e3), res('x', 0)]);
  ok(r.v === 'ok' && r.calls.length === 1, 'the 15 minutes the edge may hold a copy costs no second request');
  r = await run('fixtures', nc, [res('old', 5 * DAY), res('old2', 5 * DAY), res('x', 0)]);
  ok(r.calls.length === 2, 'it asks once more and never loops');
  r = await run('fixtures', nc, [res('old', 5 * DAY), new Error('offline')]);
  ok(r.v === 'old', 'a failed second request keeps the first answer');
  r = await run('fixtures', nc, [res('ok', null), res('x', 0)]);
  ok(r.calls.length === 1, 'no date is not evidence');
  r = await run('entry/1', {}, [res('ok', 5 * DAY), res('x', 0)]);
  ok(r.calls.length === 1, 'callers that did not ask for a current copy are untouched');
}

console.log('\n• stale-feed: the sidebar follows the feed while the page stays open');
{
  const els = {};
  const el = () => ({ textContent: '', innerHTML: '', title: '', dataset: {}, removeAttribute() {}, getAttribute() { return null; }, classList: { toggle() {} } });
  ['gw-num', 'gw-deadline', 'tk-gw', 'tk-dl'].forEach((i) => { els[i] = el(); });
  let saved = 0;
  const events = [{ id: 16, is_current: true, deadline_time: '2026-12-19T11:00:00Z' }, { id: 17, is_next: true, deadline_time: '2099-12-26T11:00:00Z' }];
  const MEM = { _idx: { events, cur: events[0], upcoming: events[0] } };
  const { tick, paint } = new Function('document', 'MEM', 'cachedPeek', 'FIXTURES_TTL', 'gwPhase', 'fmtDeadline', 'fmtDayShort', 'saveGwHint',
    extractFn(html, 'paintGwLabel') + '\n' + extractFn(html, 'tickTicker') + '\nreturn {tick:tickTicker,paint:paintGwLabel};')(
    { getElementById: (i) => els[i] || null, body: { classList: { toggle() {} } } }, MEM, () => null, 1,
    () => ({ phase: 'between', cur: events[0], target: events[1] }), (d) => d, (d) => d, () => { saved++; });
  paint(16, events[0].deadline_time, false);
  tick();
  MEM._idx = { events, cur: events[0], upcoming: events[1] };
  tick();
  ok(String(els['gw-num'].textContent) === '17', 'the sidebar number moves on (found ' + els['gw-num'].textContent + ')');
  ok(els['gw-deadline'].textContent === events[1].deadline_time, 'and so does its deadline');
  const n = saved; tick(); tick();
  ok(n === 1 && saved === n, 'it is written when it changes, not every second');
}
console.log('\n' + (fails ? '✗' : '✓') + ' stale-feed — ' + passes + '/' + (passes + fails) + ' checks passed');
if (fails) process.exit(1);

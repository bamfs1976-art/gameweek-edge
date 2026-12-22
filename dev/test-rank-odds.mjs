/*
 * Rank odds maths (lib/rank-odds.js).
 *
 *   1. normCdf matches known values and is symmetric.
 *   2. cutoffAt interpolates in log rank, hits exact ranks and never
 *      extrapolates.
 *   3. rankOdds behaves: a manager on the line with the line's pace is near
 *      50%, a lead raises the chance, fewer weeks left sharpen it, the season
 *      end is 0 or 1, and the noise floor stops three steady weeks reading
 *      as certainty.
 *   4. display rounds to 5%, never says 0% or 100%, and its label agrees
 *      with the figure it shows.
 *   5. oddsAt rebuilds any past week from the same history rows, ignoring
 *      later weeks.
 *   6. The page wiring: free card, Pro week-by-week, GW8 gate, late joiners
 *      refused, the Live rank link, the shared file precached, and the
 *      frozen defaults matching the committed backtest.
 *   7. The weekly line recorder: the shared line rule, when it writes and
 *      when it refuses, never overwriting, and one full run against a mock
 *      FPL server.
 *
 * Run: node dev/test-rank-odds.mjs   (wired into npm test)
 */
import { readFileSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { normCdf, cutoffAt, rankOdds, display, oddsAt, lineFromStandings, DEFAULTS } = require(join(ROOT, 'lib/rank-odds.js'));

let passes = 0, fails = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log('  ✗ ' + msg); } };
const near = (a, b, tol) => Math.abs(a - b) <= tol;

console.log('normCdf');
ok(near(normCdf(0), 0.5, 1e-7), 'Phi(0) = 0.5');
ok(near(normCdf(1.96), 0.975, 1e-4), 'Phi(1.96) = 0.975');
ok(near(normCdf(-1), 0.158655, 1e-5), 'Phi(-1) = 0.1587');
ok(near(normCdf(2) + normCdf(-2), 1, 1e-7), 'symmetric');
ok(normCdf(Infinity) === 1 && normCdf(-Infinity) === 0, 'infinite ends');

console.log('cutoffAt');
const pairs = [{ rank: 100, total: 900 }, { rank: 10000, total: 800 }, { rank: 1000000, total: 600 }];
ok(cutoffAt(pairs, 10000) === 800, 'exact rank returns its total');
ok(near(cutoffAt(pairs, 1000), 850, 1e-9), 'halfway in log rank is halfway in points');
ok(near(cutoffAt(pairs.slice().reverse(), 1000), 850, 1e-9), 'order of pairs does not matter');
ok(cutoffAt(pairs, 50) === null && cutoffAt(pairs, 2000000) === null, 'no extrapolation either side');
ok(cutoffAt([], 1000) === null, 'empty input is null');

console.log('rankOdds');
const P = { kappa: 0.5, lambda: 0.5, sigmaFloor: 10 };
// Line 200 points above the average after 10 weeks: margin 20 a week. A
// manager on the line who averaged +20, with kappa and lambda both 0.5,
// matches the line's pace (0.5 * 20 = 0.5 * 20): his gap stays zero on
// average.
const flat = (d, k) => Array.from({ length: k }, (_, i) => d + (i % 2 ? 12 : -12));
const base = { margins: flat(20, 10), total: 600, cutoff: 600, avgSum: 500, left: 28 };
const even = rankOdds({ ...base, total: 700, cutoff: 700 }, P);
ok(near(even.p, 0.5, 1e-9), 'on the line at the line\'s pace is 50% (got ' + even.p.toFixed(3) + ')');
const ahead = rankOdds({ ...base, total: 750, cutoff: 700 }, P).p;
const behind = rankOdds({ ...base, total: 650, cutoff: 700 }, P).p;
ok(ahead > 0.5 && behind < 0.5 && near(ahead + behind, 1, 1e-9), 'a lead helps, a deficit hurts, symmetrically');
const late = rankOdds({ ...base, total: 750, cutoff: 700, left: 3 }, P).p;
ok(late > ahead, 'the same lead is safer with fewer weeks left');
ok(rankOdds({ ...base, left: 0 }, P).p === 1 && rankOdds({ ...base, total: 599, left: 0 }, P).p === 0, 'season over: 0 or 1');
const steady = rankOdds({ margins: [5, 5, 5], total: 310, cutoff: 300, avgSum: 300, left: 35 }, P);
ok(steady.p < 0.99 && steady.sd > 30, 'noise floor stops three identical weeks reading as certain');
ok(rankOdds({ margins: [], total: 1, cutoff: 1, avgSum: 1, left: 5 }, P) === null, 'no finished weeks: no answer');
ok(rankOdds({ ...base, cutoff: null }, P) === null, 'no cut-off: no answer');
const noForm = rankOdds({ ...base, total: 700, cutoff: 700 }, { ...P, kappa: 0 }).p;
const withForm = rankOdds({ ...base, total: 700, cutoff: 700 }, { ...P, kappa: 1 }).p;
ok(withForm > noForm, 'strong form raises the chance when kappa lets it');

console.log('display');
ok(display(0.62).text === '60%' && display(0.62).label === 'Toss-up', '62% shows as 60%, a toss-up');
ok(display(0.66).text === '65%' && display(0.64).label === display(0.66).label, '64% and 66% both read 65% with one label');
ok(display(0.7).label === 'Likely' && display(0.3).label === 'Long shot', 'labels at 70% and 30%');
ok(display(0.001).text === 'under 5%' && display(0.999).text === 'over 95%', 'never 0% or 100%');
ok(display(0.001).pct > 0 && display(0.999).pct < 100, 'bar never empty or full');
ok(display(null) === null && display(NaN) === null, 'no number, no display');

console.log('oddsAt');
const rows = [];
let tot = 0;
for (let g = 1; g <= 12; g++) { const pts = 60 + (g % 3) * 5; tot += pts - (g === 4 ? 4 : 0);
  rows.push({ event: g, points: pts, event_transfers_cost: g === 4 ? 4 : 0, total_points: tot }); }
const avgByGw = Object.fromEntries(rows.map((r) => [r.event, 50]));
const cuts = { 1000: 800, 10000: 760 };
const at10 = oddsAt(10, rows, avgByGw, cuts, 38);
const direct = rankOdds({ margins: rows.slice(0, 10).map((r) => r.points - r.event_transfers_cost - 50),
  total: rows[9].total_points, cutoff: 760, avgSum: 500, left: 28 });
ok(at10.length === 2 && at10[0].line === 1000 && at10[1].line === 10000, 'one answer per line, in order');
ok(near(at10[1].p, direct.p, 1e-12), 'matches rankOdds with hits taken off and later weeks ignored');
ok(at10[1].gap === rows[9].total_points - 760, 'gap is total minus the line');
ok(oddsAt(13, rows, avgByGw, cuts, 38) === null, 'a week not in the history gives null');
ok(oddsAt(10, rows, avgByGw, { 1000: null }, 38)[0].p === null, 'a missing line gives no figure');

console.log('page wiring');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const rsLine = html.slice(html.indexOf('const REPORT_SECTIONS='), html.indexOf('\n', html.indexOf('const REPORT_SECTIONS=')));
ok(/\{id:'rankodds',label:'Rank odds',tier:'free'/.test(rsLine), 'this week\'s rank odds are free');
ok(/\{id:'rankoddsweekly',[^}]*tier:'paid'/.test(rsLine), 'the week-by-week history is Pro');
ok(/const RKO_FIRST_GW=8;/.test(html), 'shown from GW8, where the backtest beat the baseline');
ok(/cur\[0\]\.event!==1/.test(html), 'late joiners get no figure');
ok(/moving=!!\(next&&Date\.parse\(next\.deadline_time\)<=Date\.now\(\)\)/.test(html), 'lines are not read once the next deadline passes');
ok((html.match(/R\.display\(/g) || []).length >= 2, 'both the card and the weekly table show odds through display(), rounded');
ok(/onclick="rkoOpen\(\);return false"/.test(html), 'Live rank links to the card');
ok(/Estimate, rounded to 5%\. Source:/.test(html), 'the card names its source and says it is an estimate');
const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
ok(sw.includes("'/lib/rank-odds.js'"), 'the shared maths file is precached');
/* The worker serves /lib/ cache-first, so a change to the shared file needs
   a new cache VERSION or returning readers keep the old one. The hash below
   is the file this VERSION shipped with: change the file, bump both. */
const { createHash } = await import('node:crypto');
const libHash = createHash('sha256').update(readFileSync(join(ROOT, 'lib/rank-odds.js'))).digest('hex').slice(0, 12);
const RKO_SHIPPED = { 'ge-v20': 'e6ea2531d2a8' };
const swVersion = (sw.match(/const VERSION = '([^']+)'/) || [])[1];
ok(RKO_SHIPPED[swVersion] === libHash, 'lib/rank-odds.js changed without a service worker VERSION bump (now ' + libHash + ' under ' + swVersion + ')');
const bt = JSON.parse(readFileSync(join(ROOT, 'data/rank-odds-backtest.json'), 'utf8'));
ok(Object.keys(bt.params).every((k) => bt.params[k] === DEFAULTS[k]), 'frozen defaults match the committed backtest');
ok(bt.test.near_line.model.brier < bt.test.near_line.stay_baseline.brier, 'the committed backtest beats the stay-put baseline near the line');
ok(!/"entry"|"player_name"|"entry_name"/.test(JSON.stringify(bt)), 'the committed backtest holds no ids or names');

console.log('line recorder');
ok(lineFromStandings([{ rank: 998, total: 964 }, { rank: 1000, total: 963 }, { rank: 1000, total: 963 }, { rank: 1003, total: 962 }], 1000) === 963, 'tied at the line: the line is their total');
ok(lineFromStandings([{ rank: 999, total: 964 }, { rank: 1002, total: 962 }], 1000) === 964, 'nobody exactly at the line: the last manager above it');
ok(lineFromStandings([{ rank: 1004, total: 961 }, { rank: 1001, total: 962 }], 1000) === 962, 'a page that starts past the line: its best row');
ok(lineFromStandings([], 1000) === null && lineFromStandings(null, 1000) === null, 'empty page: no line');
const { planRecord, addLines, seasonKey } = await import(join(ROOT, 'scripts/rank-odds/record-lines.mjs'));
const NOW = Date.parse('2026-12-10T12:00:00Z');
const ev = (id, fin, chk, dl) => ({ id, finished: fin, data_checked: chk, deadline_time: dl });
const events = [ev(1, true, true, '2026-08-21T17:30:00Z'), ev(14, true, true, '2026-12-05T13:30:00Z'), ev(15, false, false, '2026-12-12T13:30:00Z')];
ok(seasonKey(events) === '2026-08-21', 'season is keyed by GW1\'s deadline date, as the page keys it');
let plan = planRecord(events, null, NOW);
ok(plan.gw === 14 && plan.season === '2026-08-21', 'settled and before the next deadline: record it');
ok(planRecord(events, null, Date.parse('2026-12-12T14:00:00Z')).gw === null, 'after the next deadline: refuse, the standings are moving');
ok(planRecord([ev(1, true, true, '2026-08-21T17:30:00Z'), ev(14, true, false, '2026-12-05T13:30:00Z'), ev(15, false, false, '2026-12-12T13:30:00Z')], null, NOW).gw === 1,
  'a gameweek without bonus checked is not settled');
const once = addLines(null, '2026-08-21', 14, { 1000: 963, 10000: 934, 100000: 895, 1000000: 831 }, 'T1');
ok(planRecord(events, once, NOW).gw === null, 'already recorded: nothing to do');
const twice = addLines(once, '2026-08-21', 14, { 1000: 1, 10000: 1, 100000: 1, 1000000: 1 }, 'T2');
ok(twice.seasons['2026-08-21'][14][1000] === 963 && twice.seasons['2026-08-21'][14].at === 'T1', 'never overwrites a recorded gameweek');
ok(planRecord([ev(1, false, false, '2027-08-20T17:30:00Z')], once, NOW).gw === null, 'a new season with nothing settled records nothing');
ok(planRecord([], null, NOW).gw === null, 'an empty feed records nothing');

/* One full run, against a mock FPL proxy, into a temp file. */
const tmp = mkdtempSync(join(tmpdir(), 'rko-'));
const out = join(tmp, 'lines.json');
const fut = new Date(Date.now() + 3 * 864e5).toISOString();
const mockEvents = [ev(1, true, true, '2026-08-21T17:30:00Z'), ev(14, true, true, '2026-12-05T13:30:00Z'), ev(15, false, false, fut)];
const totals = { 20: 963, 200: 934, 2000: 895, 20000: 831 };
const srv = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  res.setHeader('content-type', 'application/json');
  if (u.pathname.startsWith('/bootstrap-static')) return res.end(JSON.stringify({ events: mockEvents }));
  const page = Number(u.searchParams.get('page_standings'));
  const base = (page - 1) * 50 + 1;   // the line's rank is the page's last row, at totals[page]
  res.end(JSON.stringify({ standings: { results: Array.from({ length: 50 }, (_, i) => ({ rank: base + i, total: totals[page] + (49 - i) })) } }));
});
await new Promise((r) => srv.listen(0, r));
const env = { ...process.env, FPL_API_BASE: 'http://127.0.0.1:' + srv.address().port, RANK_LINES_FILE: out };
const run = () => new Promise((resolve) => {
  import('node:child_process').then(({ execFile }) => execFile(process.execPath, [join(ROOT, 'scripts/rank-odds/record-lines.mjs')], { env }, (err, stdout) => resolve({ err, stdout })));
});
let r1 = await run();
const f1 = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null;
const g14 = f1 && f1.seasons['2026-08-21'] && f1.seasons['2026-08-21'][14];
ok(!r1.err && g14 && g14[1000] === 963 && g14[10000] === 934 && g14[100000] === 895 && g14[1000000] === 831, 'a full run records GW14\'s four lines (' + (r1.err ? r1.err.message : r1.stdout.trim()) + ')');
let r2 = await run();
ok(!r2.err && /already recorded/.test(r2.stdout) && readFileSync(out, 'utf8') === JSON.stringify(f1, null, 2) + '\n', 'a second run changes nothing');
srv.close();
const wf = readFileSync(join(ROOT, '.github/workflows/rank-odds-lines.yml'), 'utf8');
ok(/cron:/.test(wf) && /record-lines\.mjs/.test(wf) && /git add data\/rank-odds-lines\.json/.test(wf), 'the workflow runs the recorder on a schedule and commits only the lines file');
const linesFile = JSON.parse(readFileSync(join(ROOT, 'data/rank-odds-lines.json'), 'utf8'));
ok(linesFile.seasons && typeof linesFile.seasons === 'object', 'the committed lines file parses and has a seasons block');
ok(/\/data\/rank-odds-lines\.json/.test(html), 'the page reads the recorded lines');

console.log(passes + ' passed, ' + fails + ' failed');
if (fails) process.exit(1);

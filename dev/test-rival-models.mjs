/*
 * Rival model grading, spot-checks and the EFL cross-check.
 *
 * Run: node dev/test-rival-models.mjs   (also `npm test`)
 *
 * The public file must never hold a rival's name or per-player numbers, a
 * snapshot must come from the same pre-deadline window as our own frozen
 * numbers, and both sides must be scored on the same players.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  seasonKey, nextEvent, checkSnapshot, universeXp, livePoints, gradeOne, aliasFor,
  emptyGrades, addGrades, seasonTotals, penaltyCheck, priceCheck, normClub, sameClub,
  findFixture, eflCheck, fcFromTool, scouticsRows, fplcopilotRows, pensFromTool, theirPricesFromTool, ourPricesFromTool,
} from '../scripts/rivals/lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.error('  ✗ ' + m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + ' (got ' + JSON.stringify(a) + ')');

const H = 3600e3;
const DL = Date.parse('2026-12-19T11:00:00Z');
const events = [
  { id: 1, deadline_time: '2026-08-15T10:00:00Z', finished: true, data_checked: true },
  { id: 15, deadline_time: '2026-12-12T11:00:00Z', finished: true, data_checked: true },
  { id: 16, deadline_time: '2026-12-19T11:00:00Z', finished: false, data_checked: false },
  { id: 17, deadline_time: '2026-12-26T11:00:00Z', finished: false, data_checked: false },
];
const rows = (n, f = (i) => i % 7) => Array.from({ length: n }, (_, i) => ({ id: i + 1, proj: f(i) }));

/* ── season and next event ── */
eq(seasonKey(events), '2026-08-15', 'season key is the first deadline date');
eq(nextEvent(events, DL - 10 * H).id, 16, 'next event before GW16 deadline');
eq(nextEvent(events, DL + H).id, 17, 'next event after GW16 deadline');
eq(nextEvent([], DL), null, 'no events gives null');

/* ── snapshot window ── */
const ev16 = events[2];
eq(checkSnapshot({ source: 'scoutics', gw: 16, rows: rows(20) }, ev16, DL - 30 * H), [], 'valid snapshot inside 36h');
ok(checkSnapshot({ source: 'scoutics', gw: 16, rows: rows(20) }, ev16, DL - 40 * H).some((e) => /36h/.test(e)), 'too early is refused');
ok(checkSnapshot({ source: 'scoutics', gw: 16, rows: rows(20) }, ev16, DL + 1).some((e) => /passed/.test(e)), 'after deadline is refused');
ok(checkSnapshot({ source: 'scoutics', gw: 15, rows: rows(20) }, ev16, DL - H).some((e) => /not the next/.test(e)), 'wrong gameweek is refused');
ok(checkSnapshot({ source: 'scoutics', gw: 16, rows: rows(5) }, ev16, DL - H).some((e) => /need 10/.test(e)), 'too few rows refused');
ok(checkSnapshot({ source: 'Scoutics!', gw: 16, rows: rows(20) }, ev16, DL - H).some((e) => /slug/.test(e)), 'bad source slug refused');
ok(checkSnapshot({ source: 's', gw: 16, rows: [...rows(12), { id: 3, proj: 2 }] }, ev16, DL - H).some((e) => /duplicate/.test(e)), 'duplicate id refused');
ok(checkSnapshot({ source: 's', gw: 16, rows: [...rows(12), { id: 99, proj: 45 }] }, ev16, DL - H).some((e) => /range/.test(e)), 'silly projection refused');
ok(checkSnapshot({ source: 's', gw: 16, rows: [...rows(12), { id: 1.5, proj: 2 }] }, ev16, DL - H).some((e) => /element id/.test(e)), 'non-integer id refused');
ok(checkSnapshot({ source: 's', gw: 16, rows: rows(12) }, null, DL).some((e) => /no upcoming/.test(e)), 'no upcoming event refused');

/* ── our side and the actual points ── */
const ledger = { universe: { columns: ['id', 'teamId', 'position', 'xp', 'cost', 'form'], rows: rows(15).map((r) => [r.id, 1, 'MID', r.proj + 1, 50, 3]) } };
const ours = universeXp(ledger);
eq(ours.size, 15, 'universe read');
eq(ours.get(3), 3, 'xp column used');
eq(universeXp({}), null, 'missing universe gives null');
const actual = livePoints({ elements: rows(15).map((r) => ({ id: r.id, stats: { total_points: r.proj + 1 } })) });
eq(actual.get(5), 5, 'live points read');

/* ── grading ── */
// Ours is exact, rival is 2 points low everywhere.
const snap = { source: 'scoutics', gw: 16, rows: [...rows(15).map((r) => ({ id: r.id, proj: r.proj - 1 })), { id: 500, proj: 9 }] };
const g = gradeOne(snap, ours, actual);
eq(g.players, 15, 'a player we did not project leaves the comparison');
eq(g.ours.mae, 0, 'our error');
ok(g.rival.mae > 1.5, 'rival error');
eq(g.verdict, 'ours', 'verdict to us');
const gLevel = gradeOne({ rows: rows(15).map((r) => ({ id: r.id, proj: r.proj + 1.2 })) }, ours, actual);
eq(gLevel.verdict, 'level', 'small gap is level');
const gFew = gradeOne({ rows: rows(15).map((r) => ({ id: r.id, proj: r.proj })) }, new Map([[1, 1], [2, 2]]), actual);
eq(gFew.verdict, 'too few', 'too few shared players');

/* ── aliases and the public file ── */
eq(aliasFor({ scoutics: 'A' }, 'scoutics'), 'A', 'alias found');
eq(aliasFor({ scoutics: 'Scoutics' }, 'scoutics'), null, 'a name is never an alias');
eq(aliasFor({}, 'newone'), null, 'unknown rival has no alias');
let file = emptyGrades();
let r = addGrades(file, '2026-08-15', 14, { A: g, B: gLevel }, '2026-12-08T10:00:00Z');
ok(r.added, 'first grade added');
r = addGrades(r.file, '2026-08-15', 14, { A: gLevel }, 'x');
ok(!r.added, 'graded gameweek is never overwritten');
eq(r.file.seasons['2026-08-15'].gws[14].models.A.verdict, 'ours', 'original grade kept');
r = addGrades(r.file, '2026-08-15', 15, { A: gLevel, B: gFew }, '2026-12-15T10:00:00Z');
const T = r.file.seasons['2026-08-15'].totals;
eq([T.A.gws, T.A.ours, T.A.level, T.A.theirs], [2, 1, 1, 0], 'A totals');
eq(T.B.gws, 1, 'too-few gameweek kept out of totals');
eq(T.A.players, 30, 'players summed');
ok(Math.abs(T.A.rivalMae - (g.rival.mae + gLevel.rival.mae) / 2) < 0.01, 'season error weighted by players');
eq(seasonTotals({}), {}, 'empty totals');
const pub = JSON.stringify(r.file);
ok(!/scoutics|fplcopilot/i.test(pub), 'public file holds no rival names');
ok(!/"proj"|"rows"/.test(pub), 'public file holds no per-player numbers');

/* ── penalty spot-check ── */
const teams = [{ id: 1, short_name: 'ARS' }, { id: 2, short_name: 'CHE' }, { id: 3, short_name: 'LIV' }, { id: 4, short_name: 'MCI' }];
const els = [
  { id: 10, team: 1, web_name: 'Saka', penalties_order: 1 },
  { id: 20, team: 2, web_name: 'Palmer', penalties_order: 1 },
  { id: 31, team: 3, web_name: 'Salah', penalties_order: 1 }, { id: 32, team: 3, web_name: 'Szoboszlai', penalties_order: 1 },
];
const pens = penaltyCheck([
  { team: 'ARS', takers: [{ id: 10, name: 'Saka', share: 0.8 }] },
  { team: 'CHE', takers: [{ id: 21, name: 'Enzo', share: 0.6 }, { id: 20, name: 'Palmer', share: 0.3 }] },
  { team: 'LIV', takers: [{ id: 31, name: 'Salah', share: 0.9 }] },
  { team: 'MCI', takers: [{ id: 40, name: 'Haaland', share: 0.7 }] },
  { team: 'XYZ', takers: [] },
], els, teams);
eq(pens.map((p) => p.team), ['CHE', 'LIV', 'MCI', 'XYZ'], 'penalty issues found, agreement silent');
eq(pens[0].issue, 'different first choice', 'different taker');
ok(/2 first-choice/.test(pens[1].issue), 'two FPL first choices flagged');
ok(/no first-choice/.test(pens[2].issue), 'missing FPL taker flagged');

/* ── price spot-check ── */
const pc = priceCheck(
  [{ id: 1, dir: 'rise', pct: 95 }, { id: 2, dir: 'fall', pct: -90 }, { id: 3, dir: 'rise', pct: 85 }, { id: 4, dir: 'rise', pct: 60 }],
  [{ id: 1, dir: 'rise', prob: 88 }, { id: 2, dir: 'rise', prob: 82 }, { id: 5, dir: 'fall', prob: 91 }, { id: 4, dir: 'fall', prob: 70 }],
);
eq(pc.agree.map((x) => x.id), [1], 'agreeing call');
eq(pc.clash.map((x) => x.id), [2], 'clashing call');
eq(pc.onlyTheirs.map((x) => x.id), [3], 'only theirs');
eq(pc.onlyOurs.map((x) => x.id), [5], 'only ours');
ok(![...pc.agree, ...pc.clash, ...pc.onlyTheirs, ...pc.onlyOurs].some((x) => x.id === 4), 'weak calls ignored');
const pc2 = priceCheck([{ id: 170, name: 'Emegha', dir: 'rise', pct: 95 }], [{ id: 170, dir: 'fall', prob: 19 }]);
eq(pc2.clash.length, 1, 'strong call against a weak opposite call is a clash');

/* ── adapters ── */
const sc = { gameweek: 16, wildcard: { gameweeks: [16], players: [{ element: 4, expected_points: 5.54 }, { element: 154, expected_points: 5.72 }] },
  budget_xi: { gameweeks: [16], players: [{ element: 4, expected_points: 9 }, { element: 7, expected_points: 3.1 }] },
  wildcard_2gw: { gameweeks: [16, 17], players: [{ element: 99, expected_points: 11 }] } };
eq(scouticsRows(sc, 16), [{ id: 4, proj: 5.54 }, { id: 154, proj: 5.72 }, { id: 7, proj: 3.1 }], 'scoutics single-gameweek squads only');
eq(scouticsRows(sc, 17), [], 'scoutics wrong gameweek gives nothing');
const fc1 = { data: { rows: [{ id: 5, cells: [{ gw: 16, xpts: 4.2 }, { gw: 17, xpts: 3 }] }, { id: 6, cells: [{ gw: 17, xpts: 2 }] }] } };
eq(fplcopilotRows([fc1, fc1], 16), [{ id: 5, proj: 4.2 }], 'fplcopilot target-gameweek cell, deduped');
eq(pensFromTool({ data: { teams: [{ team: 'CHE', takers: [{ id: 154, name: 'Palmer', share: 1 }] }] } })[0].takers[0].id, 154, 'penalty adapter');
eq(theirPricesFromTool({ data: { rows: [{ id: 264, name: 'Bobb', direction: 'fall', percent: -99 }] } }), [{ id: 264, name: 'Bobb', dir: 'fall', pct: -99 }], 'their price adapter');
const op = ourPricesFromTool({ risers: [{ player: 'Saka', team: 'ARS', direction: 'rise', probability: 85 }], fallers: [{ player: 'Nobody', team: 'ARS', direction: 'fall', probability: 90 }] }, els, teams);
eq(op, [{ id: 10, name: 'Saka', dir: 'rise', prob: 85 }], 'our price adapter matches name and club, drops unknowns');

/* ── club names ── */
eq(normClub('Sheffield Utd'), 'sheffield united', 'utd expands');
eq(normClub('QPR'), 'queens park rangers', 'qpr alias');
eq(normClub('AFC Wimbledon'), 'wimbledon', 'afc dropped');
ok(sameClub('Bolton', 'Bolton Wanderers'), 'prefix matches');
ok(!sameClub('Bristol City', 'Bristol Rovers'), 'different clubs differ');
ok(!sameClub('', 'Leeds'), 'empty never matches');
ok(sameClub('Milton Keynes Dons', 'MK Dons'), 'mk dons alias');

/* ── EFL check ── */
const fc = {
  cha: [
    { home: 'Leeds United', away: 'Hull City', date: '2026-12-20', pH: 0.62, pD: 0.22, pA: 0.16, xgH: 1.9, xgA: 0.8 },
    { home: 'Stoke City', away: 'West Ham United', date: '2026-12-20', pH: 0.2, pD: 0.25, pA: 0.55, xgH: 1.7, xgA: 1.6 },
  ],
  eng1: [{ home: 'Bolton Wanderers', away: 'Wigan Athletic', date: '2026-12-20', pH: 0.5, pD: 0.27, pA: 0.23, xgH: 1.5, xgA: 1.0 }],
  eng2: [
    { home: 'Notts County', away: 'Walsall', date: '2026-12-27', pH: 0.3, pD: 0.3, pA: 0.4, xgH: 1.2, xgA: 1.3 },
    { home: 'Walsall', away: 'Crewe Alexandra', date: '2026-12-20', pH: 0.3, pD: 0.3, pA: 0.4, xgH: 1.1, xgA: 1.3 },
  ],
};
eq(findFixture(fc.cha, 'Leeds', 'Hull', true).home, 'Leeds United', 'fixture found by short names');
eq(findFixture(fc.cha, 'Leeds', 'Hull', false), null, 'home and away respected');
const round = { round: 19, lockoutAt: '2026-12-19T19:00:00Z', picks: {
  players: [
    { name: 'Keeper', club: 'Stoke', division: 'championship', position: 'GK', fixture: { opponent: 'West Ham', home: true } },
    { name: 'Wide', club: 'Hull', division: 'championship', position: 'MID', fixture: { opponent: 'Leeds', home: false } },
    { name: 'Striker', club: 'Bolton', division: 'league-one', position: 'FWD', fixture: { opponent: 'Wigan', home: true } },
    { name: 'Ghost', club: 'Nowhere', division: 'league-two', position: 'MID', fixture: { opponent: 'Else', home: true } },
  ],
  clubs: [{ name: 'Walsall', division: 'league-two' }, { name: 'Hull City', division: 'championship' }],
} };
const ec = eflCheck(round, fc);
ok(ec.flags.some((f) => /Keeper .*1\.60 goals against/.test(f)), 'keeper facing 1.6 xG flagged');
ok(ec.flags.some((f) => /Wide .*16% win/.test(f)), 'outfield player at low win chance flagged');
ok(!ec.flags.some((f) => /Striker/.test(f)), 'fine pick not flagged');
ok(ec.missing.some((m) => /Nowhere/.test(m)), 'unknown fixture listed as missing');
const walsall = ec.seen.find((x) => x.kind === 'club' && x.name === 'Walsall');
eq(walsall && walsall.win, 0.3, 'club with no fixture uses its earliest match');
ok(ec.flags.some((f) => /Club pick Walsall: .*30%/.test(f)), 'low club win chance flagged');
ok(ec.flags.some((f) => /Club pick Hull City: .*16%/.test(f)), 'club takes a player pick fixture when names differ by suffix only');

eq(fcFromTool({ matches: [
  { home_team: 'Leeds United', away_team: 'Hull City', match_date: '2026-12-20', model_predictions: { dc_base: { calibrated: { home: 0.6, draw: 0.2, away: 0.2 }, raw: { expected_home_goals: 1.8, expected_away_goals: 0.9 } } } },
  { home_team: 'A', away_team: 'B', match_date: '2026-12-20', model_predictions: {} },
] }), [{ home: 'Leeds United', away: 'Hull City', date: '2026-12-20', pH: 0.6, pD: 0.2, pA: 0.2, xgH: 1.8, xgA: 0.9 }], 'Football Charts adapter drops matches with no probabilities');

/* ── the runner, end to end, offline ── */
const tmp = mkdtempSync(join(tmpdir(), 'rivals-'));
const api = join(tmp, 'api');
const rivals = join(tmp, 'rivals');
const ledgerDir = join(tmp, 'ledger');
mkdirSync(join(api, 'bootstrap-static'), { recursive: true });
mkdirSync(ledgerDir, { recursive: true });
mkdirSync(rivals, { recursive: true });
const serve = async () => {
  const http = await import('node:http');
  const routes = {
    '/bootstrap-static/': { events, elements: els, teams },
    '/event/15/live/': { elements: rows(15).map((x) => ({ id: x.id, stats: { total_points: x.proj + 1 } })) },
  };
  const srv = http.createServer((q, s) => {
    const body = routes[q.url];
    s.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    s.end(body ? JSON.stringify(body) : '{}');
  });
  await new Promise((res) => srv.listen(0, '127.0.0.1', res));
  return srv;
};
const srv = await serve();
const base = 'http://127.0.0.1:' + srv.address().port;
const env = { ...process.env, FPL_API_BASE: base, RIVALS_DIR: rivals, RIVAL_GRADES_FILE: join(tmp, 'grades.json'), FPL_LEDGER_DIR: ledgerDir };
const run = (args, now) => new Promise((res) => {
  import('node:child_process').then(({ execFile }) => execFile(process.execPath, [join(ROOT, 'scripts/rivals/run.mjs'), ...args],
    { env: { ...env, RIVALS_NOW: String(now) } }, (err, out, errOut) => res({ code: err ? err.code : 0, out: out + errOut })));
});
try {
  // Snapshot GW16 inside the window.
  writeFileSync(join(tmp, 'in.json'), JSON.stringify({ gw: 16, rows: rows(15) }));
  let o = await run(['snapshot', '--source', 'scoutics', '--in', join(tmp, 'in.json')], DL - 20 * H);
  eq(o.code, 0, 'snapshot saved: ' + o.out.trim());
  const saved = join(rivals, '2026-08-15', 'gw-16', 'scoutics.json');
  ok(existsSync(saved), 'snapshot file written in the private folder');
  eq(JSON.parse(readFileSync(saved, 'utf8')).hoursBeforeDeadline, 20, 'hours before deadline stored');
  o = await run(['snapshot', '--source', 'scoutics', '--in', join(tmp, 'in.json')], DL - 19 * H);
  ok(/never overwritten/.test(o.out), 'second snapshot refused');
  o = await run(['snapshot', '--source', 'fplcopilot', '--in', join(tmp, 'in.json')], DL - 40 * H);
  eq(o.code, 2, 'snapshot outside the window exits 2');

  // Grade GW15 from a hand-made snapshot and ledger.
  mkdirSync(join(rivals, '2026-08-15', 'gw-15'), { recursive: true });
  writeFileSync(join(rivals, '2026-08-15', 'gw-15', 'scoutics.json'), JSON.stringify({ source: 'scoutics', gw: 15, rows: rows(15).map((x) => ({ id: x.id, proj: x.proj - 1 })) }));
  writeFileSync(join(rivals, '2026-08-15', 'gw-15', 'newmodel.json'), JSON.stringify({ source: 'newmodel', gw: 15, rows: rows(15) }));
  writeFileSync(join(rivals, 'aliases.json'), JSON.stringify({ scoutics: 'A', fplcopilot: 'B' }));
  writeFileSync(join(ledgerDir, 'gw-15.json'), JSON.stringify(ledger));
  o = await run(['grade'], DL - 20 * H);
  eq(o.code, 0, 'grade ran: ' + o.out.trim().split('\n').pop());
  const grades = JSON.parse(readFileSync(join(tmp, 'grades.json'), 'utf8'));
  eq(Object.keys(grades.seasons['2026-08-15'].gws[15].models), ['A'], 'only aliased rivals published');
  ok(/no alias/.test(o.out), 'unaliased rival reported');
  ok(/GW16 not settled/.test(o.out), 'unfinished gameweek skipped');
  ok(!/scoutics|newmodel/i.test(JSON.stringify(grades)), 'graded file holds no names');
  o = await run(['grade'], DL - 19 * H);
  ok(/nothing new/.test(o.out), 'second grade writes nothing');

  // Spot-check.
  writeFileSync(join(tmp, 'pens.json'), JSON.stringify([{ team: 'CHE', takers: [{ id: 21, name: 'Enzo', share: 0.6 }] }]));
  writeFileSync(join(tmp, 'tp.json'), JSON.stringify([{ id: 1, name: 'A', dir: 'rise', pct: 95 }]));
  writeFileSync(join(tmp, 'op.json'), JSON.stringify([{ id: 1, name: 'A', dir: 'fall', prob: 90 }]));
  o = await run(['check', '--pens', join(tmp, 'pens.json'), '--their-prices', join(tmp, 'tp.json'), '--our-prices', join(tmp, 'op.json')], DL - 20 * H);
  eq(o.code, 0, 'check ran');
  const md = readFileSync(join(rivals, '2026-08-15', 'gw-16', 'checks.md'), 'utf8');
  ok(/CHE: different first choice/.test(md) && /CLASH A/.test(md), 'check report written');

  // EFL.
  const roundsDir = join(tmp, 'rounds');
  mkdirSync(roundsDir);
  writeFileSync(join(roundsDir, 'round-19.json'), JSON.stringify(round));
  writeFileSync(join(roundsDir, 'round-18.json'), JSON.stringify({ ...round, round: 18, lockoutAt: '2026-12-10T20:00:00Z' }));
  writeFileSync(join(tmp, 'fc.json'), JSON.stringify(fc));
  o = await new Promise((res) => import('node:child_process').then(({ execFile }) => execFile(process.execPath,
    [join(ROOT, 'scripts/rivals/run.mjs'), 'efl', '--in', join(tmp, 'fc.json')],
    { env: { ...env, RIVALS_NOW: String(DL - 20 * H), EFL_ROUNDS_DIR: roundsDir } }, (err, out) => res({ code: err ? err.code : 0, out }))));
  eq(o.code, 0, 'efl ran');
  ok(/round 19/.test(o.out), 'efl checks the next round to lock');
  ok(existsSync(join(rivals, 'efl', '2026', 'round-19.md')), 'efl report written in the private folder');
} finally {
  srv.close();
}

/* ── the record page reads the file and names no rival ── */
const page = readFileSync(join(ROOT, 'record/index.html'), 'utf8');
ok(/\/data\/rival-grades\.json/.test(page), 'record page reads the grades file');
ok(/id="rivals-sec" hidden/.test(page), 'section hidden until data arrives');
ok(!/scoutics|fplcopilot/i.test(page), 'record page names no rival');

console.log((fail ? '✗' : '✓') + ' rival models: ' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);

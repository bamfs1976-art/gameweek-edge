/*
 * xG trends (Team form): club xG and xGC per match, season against the
 * last six matches, ranked, with the rank move.
 *
 *   1. A player's xG goes to his current club only when his own match
 *      includes that club. A player who moved mid-season adds nothing to
 *      a match he played for his old club.
 *   2. xGC is the opponent's xG in the same match.
 *   3. Last six counts matches, not gameweeks, and a double gameweek on
 *      the boundary is kept whole and averaged per match.
 *   4. Ranks: attack high xG first, defence low xGC first. Move is season
 *      rank minus last-six rank, so positive means better.
 *   5. A double gameweek opponent's xG is split per match and flagged as
 *      an estimate.
 *
 * Run: node dev/test-xg-trends.mjs   (wired into npm test)
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFn, extractLine } from './extract.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const src = extractLine(html, /^const XGT_N=\d+;$/m) + '\n' +
  extractFn(html, 'xgtBlocks') + '\n' + extractFn(html, 'xgtTable') +
  '\nreturn {XGT_N,xgtBlocks,xgtTable};';
const { XGT_N, xgtBlocks, xgtTable } = new Function(src)();

let passes = 0, fails = 0;
const ok = (c, m) => { if (c) passes++; else { fails++; console.log('  ✗ ' + m); } };
const near = (a, b) => Math.abs(a - b) < 1e-9;

ok(XGT_N === 6, 'window is six matches');

/* 1 and 2: one gameweek, two matches. */
const fx1 = [{ id: 1, event: 1, team_h: 1, team_a: 2 }, { id: 2, event: 1, team_h: 3, team_a: 4 }];
const elTeam = { 10: 1, 11: 1, 20: 2, 30: 3, 99: 1 };
const live1 = { elements: [
  { id: 10, stats: { expected_goals: '0.80' }, explain: [{ fixture: 1 }] },
  { id: 11, stats: { expected_goals: '0.45' }, explain: [{ fixture: 1 }] },
  { id: 20, stats: { expected_goals: '0.30' }, explain: [{ fixture: 1 }] },
  { id: 30, stats: { expected_goals: '1.10' }, explain: [{ fixture: 2 }] },
  /* Now at club 1, but this match was for his old club (3 v 4). */
  { id: 99, stats: { expected_goals: '0.70' }, explain: [{ fixture: 2 }] },
  { id: 50, stats: { expected_goals: '0.50' }, explain: [{ fixture: 2 }] } /* unknown player */
] };
const b1 = xgtBlocks(live1, fx1, elTeam);
ok(near(b1[1].xg, 1.25), 'club 1 xG sums its own players in its own match: ' + b1[1].xg);
ok(near(b1[2].xg, 0.30), 'club 2 xG');
ok(near(b1[3].xg, 1.10), 'moved player adds nothing to his old club or new club');
ok(b1[4].xg === 0 && b1[4].fx.length === 1, 'club with no xG still has its match');

const t1 = xgtTable({ 1: b1 }, fx1, [1, 2, 3, 4, 5]);
const r = id => t1.rows.find(x => x.team === id);
ok(t1.rows.length === 4, 'club with no matches is left out');
ok(near(r(1).xgc, 0.30) && near(r(2).xgc, 1.25), 'xGC is the opponent xG in that match');
ok(near(r(3).xgc, 0) && near(r(4).xgc, 1.10), 'xGC other match');
ok(r(1).xgRank === 1 && r(3).xgRank === 2 && r(2).xgRank === 3 && r(4).xgRank === 4, 'attack ranks high xG first');
ok(r(3).xgcRank === 1 && r(1).xgcRank === 2 && r(4).xgcRank === 3 && r(2).xgcRank === 4, 'defence ranks low xGC first');
ok(t1.estimate === false, 'no doubles, no estimate');

/* 3 and 4: eight gameweeks, a double on the boundary. Two clubs only. */
const fixtures = [], blocks = {};
let id = 100;
for (let gw = 1; gw <= 8; gw++) {
  const fs = [{ id: id++, event: gw, team_h: 1, team_a: 2 }];
  if (gw === 3) fs.push({ id: id++, event: gw, team_h: 2, team_a: 1 }); /* double for both */
  fixtures.push(...fs);
  /* Club 1 strong early, weak late. Club 2 the reverse. */
  const x1 = gw <= 4 ? 2 : 0.5, x2 = gw <= 4 ? 0.5 : 2;
  blocks[gw] = { 1: { xg: x1 * fs.length, fx: fs.map(f => f.id) }, 2: { xg: x2 * fs.length, fx: fs.map(f => f.id) } };
}
const t2 = xgtTable(blocks, fixtures, [1, 2]);
const a = t2.rows.find(x => x.team === 1), c = t2.rows.find(x => x.team === 2);
ok(a.games === 9, 'season counts matches, double included: ' + a.games);
/* Newest back: GW8..GW4 = 5 matches, GW3 is a double: 7 > 6, kept whole. */
ok(a.lastGames === 7 && a.straddle === true, 'double on the boundary kept whole: ' + a.lastGames);
ok(near(a.xg6, (4 * 0.5 + 2 + 4) / 7), 'last-six value exact');
ok(near(a.xg, (5 * 2 + 4 * 0.5) / 9), 'season xG per match: ' + a.xg);
ok(a.xgRank === 1 && a.xg6Rank === 2 && a.attMove === -1, 'club 1 falls in attack');
ok(c.xgRank === 2 && c.xg6Rank === 1 && c.attMove === 1, 'club 2 rises in attack');
ok(near(a.xgc, c.xg) && near(c.xgc, a.xg), 'two-club league: xGC mirrors the other side');
ok(a.defMove === -1 && c.defMove === 1, 'defence move: club 1 concedes more of late, club 2 less');
ok(t2.estimate === true, 'double gameweek opponent split is flagged as an estimate');

/* Fewer than six matches: uses what there is. */
const t3 = xgtTable({ 1: b1 }, fx1, [1, 2, 3, 4]);
ok(t3.rows.every(x => x.lastGames === 1 && near(x.xg6, x.xg)), 'short season: last six equals season');

console.log(`xG trends: ${passes} passed, ${fails} failed`);
if (fails) process.exit(1);

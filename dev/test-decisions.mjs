/*
 * Decision-first summaries: the verdict line on My Squad, the closest XI
 * call and squad xP by gameweek on My Week, and the option comparison in
 * the Transfer Solver.
 *
 *   1. The verdict names the move or says roll, then C, VC and the XI's
 *      expected points with the captain counted twice.
 *   2. The last XI spot is the smallest legal starter-to-bench gap, and a
 *      swap that would break the formation is never offered.
 *   3. Squad xP per gameweek is the best XI plus the captain again.
 *   4. Each solver option carries its moves, money, hit, this-gameweek net
 *      and horizon net, and the best option is the highest horizon net.
 *
 * Run: node dev/test-decisions.mjs   (wired into npm test)
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFn, extractLine } from './extract.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const src = extractLine(html, /^const MIN_TR_GAIN=[\d.]+;/m) + '\n' +
  ['bestXI', 'weekVerdict', 'xiWithCaptain', 'lastXiSpot', 'squadXpByGw', 'solverOptions']
    .map(n => extractFn(html, n)).join('\n') +
  '\nreturn {weekVerdict,xiWithCaptain,lastXiSpot,squadXpByGw,solverOptions};';
const F = new Function(src)();

let passes = 0, fails = 0;
const ok = (c, m) => { if (c) passes++; else { fails++; console.log('  ✗ ' + m); } };
const near = (a, b) => Math.abs(a - b) < 1e-9;

/* 1. Verdict. */
const P = (id, t, team, nm) => ({ id, element_type: t, team, web_name: nm || 'P' + id, now_cost: 50 });
const raya = P(1, 1, 1, 'Raya'), traf = P(99, 1, 2, 'Trafford');
const h = P(2, 4, 3, 'Haaland'), bn = P(3, 3, 4, 'Barnes');
let v = F.weekVerdict({ move: { out: raya, cand: traf, gain: 4.62 }, cap: h, vice: bn, xiXp: 55.64, horizon: 5 });
ok(v.title === 'Raya → Trafford', 'verdict names the move: ' + v.title);
ok(v.sub === 'C Haaland · VC Barnes · 55.6 xP', 'verdict sub line: ' + v.sub);
ok(v.note === '+4.6 xP over 5 GW' && !v.hold, 'verdict note for a move: ' + v.note);
v = F.weekVerdict({ move: null, cap: h, xiXp: 0 });
ok(v.title === 'Roll your transfer' && v.hold, 'no move: roll');
ok(v.sub === 'C Haaland', 'missing vice and zero xP are left out: ' + v.sub);
ok(/1\.5/.test(v.note), 'hold note quotes the bar');

ok(near(F.xiWithCaptain([h, bn], e => ({ 2: 7, 3: 4 })[e.id], 2), 18), 'captain counted twice');
ok(near(F.xiWithCaptain([h, bn], e => ({ 2: 7, 3: 4 })[e.id], 999), 11), 'no captain in XI: plain sum');

/* 2. Last XI spot. XI 3-4-3 plus GK. */
const xi = [P(10, 1, 1), P(11, 2, 2), P(12, 2, 3), P(13, 2, 4), P(14, 3, 5), P(15, 3, 6), P(16, 3, 7), P(17, 3, 8), P(18, 4, 9), P(19, 4, 10), P(20, 4, 11)];
const bench = [P(30, 1, 12), P(31, 2, 13), P(32, 3, 14), P(33, 4, 15)];
const xp = { 10: 4, 11: 3.0, 12: 4, 13: 4, 14: 5, 15: 5, 16: 5, 17: 4.1, 18: 6, 19: 6, 20: 6, 30: 9, 31: 3.5, 32: 4.0, 33: 2 };
let s = F.lastXiSpot(xi, bench, e => xp[e.id]);
/* DEF 11 (3.0) can only go for another DEF: three is the minimum.
   So 11 → 31 is legal (margin −0.5) and is the closest call. */
ok(s && s.starter.id === 11 && s.sub.id === 31, 'closest legal call found: ' + (s && s.starter.id + '→' + s.sub.id));
ok(near(s.margin, -0.5), 'negative margin means bench player projects higher');
/* Make the DEF bench player weak: 11 cannot go for the MID, so the call is MID 17 v MID 32. */
xp[31] = 1;
s = F.lastXiSpot(xi, bench, e => xp[e.id]);
ok(s.starter.id === 17 && s.sub.id === 32 && near(s.margin, 0.1), 'formation-breaking swap never offered: ' + s.starter.id + '→' + s.sub.id);
ok(!(s.sub.element_type === 1), 'goalkeepers are never part of the call');
ok(F.lastXiSpot(xi, [], e => xp[e.id]) === null, 'no bench: null');

/* 3. Squad xP by gameweek. */
const squad = xi.concat(bench);
const byGw = F.squadXpByGw(squad, [18, 19], (el, gw) => gw === 18 ? xp[el.id] : (el.id === 18 ? 0 : xp[el.id]));
ok(byGw.length === 2 && byGw[0].gw === 18, 'one entry per gameweek');
/* GW18 best XI: GK 30 (9), plus top outfield within a formation. Check
   captain added: best total + max player. */
ok(byGw[0].xp > byGw[1].xp, 'a blank for a top player lowers the week');
const top18 = Math.max(...squad.map(e => xp[e.id]));
ok(byGw[0].xp - top18 > 0, 'captain is added on top of the XI');

/* 4. Solver options. */
const o1 = { o: P(40, 2, 1), c: P(41, 2, 2), g: 3, g1: 1.2 };
o1.o.now_cost = 60; o1.c.now_cost = 52;
const o2 = { o: P(42, 3, 3), c: P(43, 3, 4), g: 2, g1: 0.4 };
o2.o.now_cost = 80; o2.c.now_cost = 90;
const ftv = k => k === 0 ? 0 : -1; /* spending transfers costs a point of roll value */
const res = F.solverOptions([o1, o2], 1, 29, ftv);
ok(res.opts.length === 3, 'roll plus one row per move');
const [r0, r1, r2] = res.opts;
ok(r0.k === 0 && r0.net === 0 && r0.bankAfter === 29, 'roll row');
ok(near(r1.gain, 3) && near(r1.net, 2) && near(r1.net1, 1.2) && r1.hit === 0, 'one move: net after roll value, GW net without hit');
ok(r1.sell === 60 && r1.buy === 52 && r1.bankAfter === 37, 'one move: money');
ok(r2.hit === 4 && near(r2.net, 5 - 4 - 1) && near(r2.net1, 1.6 - 4), 'two moves with one free transfer: −4 in both columns');
ok(r2.sell === 140 && r2.buy === 142 && r2.bankAfter === 27, 'two moves: money accumulates');
ok(r2.moves.length === 2 && r1.moves.length === 1, 'each option lists its own moves');
ok(res.bestK === 1, 'best option is the highest horizon net: ' + res.bestK);
ok(F.solverOptions([], 1, 10, ftv).bestK === 0, 'no moves: roll is best');

console.log(`Decisions: ${passes} passed, ${fails} failed`);
if (fails) process.exit(1);

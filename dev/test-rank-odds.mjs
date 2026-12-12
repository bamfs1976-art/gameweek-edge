/*
 * Rank odds maths (netlify/lib/rank-odds.js).
 *
 *   1. normCdf matches known values and is symmetric.
 *   2. cutoffAt interpolates in log rank, hits exact ranks and never
 *      extrapolates.
 *   3. rankOdds behaves: a manager on the line with the line's pace is near
 *      50%, a lead raises the chance, fewer weeks left sharpen it, the season
 *      end is 0 or 1, and the noise floor stops three steady weeks reading
 *      as certainty.
 *
 * Run: node dev/test-rank-odds.mjs   (wired into npm test)
 */
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { normCdf, cutoffAt, rankOdds } = require(join(ROOT, 'netlify/lib/rank-odds.js'));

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

console.log(passes + ' passed, ' + fails + ' failed');
if (fails) process.exit(1);

/*
 * Rank odds, step 2: grade lib/rank-odds.js against what happened.
 *
 * Reads the stratified sample from dev/rank-odds-sample.mjs and asks, for
 * each manager, origin gameweek k and later gameweek G: "standing at k, what
 * was his chance of being inside rank R at G?" Then it checks the answers
 * against his real rank at G.
 *
 * HONEST SPLIT. Parameters are tuned only on targets up to TUNE_MAX, then
 * frozen and graded on the last finished gameweek, which the tuning never
 * saw. The same managers appear in both, so this guards against fitting the
 * parameters to one week's luck, not against a small sample.
 *
 * WEIGHTS. Each manager carries (managers in his band) / (managers sampled),
 * so weighted figures stand for the whole game. Almost every manager in the
 * game is nowhere near the top 10k and is easy to call, which makes the
 * whole-game Brier score look better than the hard cases deserve. So it also
 * reports "near the line": managers whose rank at k was within a factor of
 * five of R, where the forecast earns its keep. Those figures are weighted
 * too: the sample is drawn by final rank, so unweighted rows overcount the
 * managers who rose and flatter any model that backs form.
 *
 * Writes only aggregates (cut-offs, parameters, scores, reliability bins) to
 * data/rank-odds-backtest.json. No entry ids.
 *
 * Run: node dev/backtest-rank-odds.mjs   (needs dev/.rank-odds-cache/sample.json)
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { cutoffAt, rankOdds } = require(join(ROOT, 'lib/rank-odds.js'));
const SAMPLE = join(ROOT, 'dev/.rank-odds-cache/sample.json');
if (!existsSync(SAMPLE)) { console.log('No sample yet: run node dev/rank-odds-sample.mjs first.'); process.exit(0); }
const S = JSON.parse(readFileSync(SAMPLE, 'utf8'));

const LINES = [1000, 10000, 100000, 1000000];
const finished = S.events.filter((e) => e.finished).map((e) => e.id);
const LAST = Math.max(...finished);
const avg = Object.fromEntries(S.events.map((e) => [e.id, e.average]));
const FIRST_ORIGIN = 5;                 // the card shows from GW5 onward
const TUNE_MAX = LAST - 4;              // targets the tuning may see
const MIN_AHEAD = 3;
// Real cut-offs read from the overall league on 12 Dec 2026 after GW14, for
// the rebuild check only. Keyed by line.
const REAL_NOW = LAST === 14 ? { 1000: 963, 10000: 934, 100000: 895, 1000000: 831 } : null;

const weight = S.strata.map((s) => (s.sampled ? s.size / s.sampled : 0));
const M = S.managers.map((m) => ({ w: weight[m.stratum], by: Object.fromEntries(m.gws.map((g) => [g.gw, g])) }));

/* ── 1. rebuild each gameweek's cut-offs from the sample ─────────────── */
const cut = {};
for (const g of finished) {
  const pairs = M.map((m) => m.by[g]).filter(Boolean).map((x) => ({ rank: x.rank, total: x.total }));
  cut[g] = Object.fromEntries(LINES.map((R) => [R, cutoffAt(pairs, R)]));
}
const avgSum = (k) => finished.filter((g) => g <= k).reduce((s, g) => s + avg[g], 0);

/* ── 2. forecast cases ───────────────────────────────────────────────── */
function cases(pairsKG) {
  const out = [];
  for (const [k, G] of pairsKG) {
    for (const R of LINES) {
      const T = cut[k][R];
      if (T == null) continue;
      for (const m of M) {
        const now = m.by[k], then = m.by[G];
        if (!now || !then) continue;
        const margins = [];
        for (let g = 1; g <= k; g++) if (m.by[g]) margins.push(m.by[g].pts - m.by[g].hits - avg[g]);
        // A late joiner's total covers fewer weeks than the line's: compare
        // like with like by skipping managers who missed the first week.
        if (!m.by[1]) continue;
        out.push({ k, G, R, w: m.w, near: now.rank >= R / 5 && now.rank <= R * 5, y: then.rank <= R ? 1 : 0,
          inNow: now.rank <= R ? 1 : 0, input: { margins, total: now.total, cutoff: T, avgSum: avgSum(k), left: G - k } });
      }
    }
  }
  return out;
}
const tunePairs = [], testPairs = [];
for (let k = FIRST_ORIGIN; k <= LAST - MIN_AHEAD; k++) {
  for (let G = k + MIN_AHEAD; G <= TUNE_MAX; G++) tunePairs.push([k, G]);
  testPairs.push([k, LAST]);
}
const TUNE = cases(tunePairs), TEST = cases(testPairs);

/* ── 3. scoring ──────────────────────────────────────────────────────── */
const clip = (p) => Math.min(1 - 1e-4, Math.max(1e-4, p));
function score(rows, prob, weighted = true) {
  let W = 0, br = 0, ll = 0;
  for (const r of rows) {
    const p = clip(prob(r)), w = weighted ? r.w : 1;
    W += w; br += w * (p - r.y) ** 2; ll -= w * (r.y ? Math.log(p) : Math.log(1 - p));
  }
  return { n: rows.length, brier: br / W, logloss: ll / W };
}
const model = (params) => (r) => rankOdds(r.input, params).p;
// Baseline: "you stay on the side of the line you are on now", softened so
// log loss stays finite. Any useful forecast must beat this.
const stay = (r) => (r.inNow ? 0.9 : 0.1);

/* ── 4. tune on early targets only ───────────────────────────────────── */
let best = null;
for (const kappa of [0.25, 0.4, 0.6, 0.8, 1])
  for (const lambda of [0.6, 0.8, 1, 1.25, 1.5])
    for (const sigmaFloor of [8, 10, 15, 20, 26])
      for (const levelDoubt of [0, 0.25, 0.5, 1]) {
      const params = { kappa, lambda, sigmaFloor, levelDoubt };
      const s = score(TUNE.filter((r) => r.near), model(params)).logloss;
      if (!best || s < best.s) best = { s, params };
    }
const P = best.params;
const D = require(join(ROOT, 'lib/rank-odds.js')).DEFAULTS;
const frozen = Object.keys(P).every((key) => P[key] === D[key]);

/* ── 5. grade on the held-out final gameweek ─────────────────────────── */
function bins(rows, prob, weighted) {
  const B = Array.from({ length: 10 }, (_, i) => ({ lo: i / 10, hi: (i + 1) / 10, w: 0, w2: 0, p: 0, y: 0, n: 0 }));
  for (const r of rows) {
    const p = prob(r), b = B[Math.min(9, Math.floor(p * 10))], w = weighted ? r.w : 1;
    b.w += w; b.w2 += w * w; b.p += w * p; b.y += w * r.y; b.n++;
  }
  return B.filter((b) => b.n).map((b) => ({ range: b.lo.toFixed(1) + '-' + b.hi.toFixed(1), n: b.n, effective_n: Math.round(b.w * b.w / b.w2), said: +(b.p / b.w).toFixed(3), happened: +(b.y / b.w).toFixed(3) }));
}
const near = TEST.filter((r) => r.near);
const report = {
  built: new Date().toISOString().slice(0, 10),
  sample: { managers: S.managers.length, bands: S.strata.map((s) => ({ ranks: s.lo + '-' + s.hi, sampled: s.sampled })) },
  last_finished: LAST, tuned_on_targets_up_to: TUNE_MAX, params: P,
  rebuilt_cutoffs: Object.fromEntries(finished.map((g) => [g, Object.fromEntries(LINES.map((R) => [R, cut[g][R] == null ? null : Math.round(cut[g][R])]))])),
  rebuild_check: REAL_NOW && Object.fromEntries(LINES.map((R) => [R, { real: REAL_NOW[R], rebuilt: Math.round(cut[LAST][R]) }])),
  test: {
    whole_game: { model: score(TEST, model(P)), stay_baseline: score(TEST, stay) },
    near_line: { model: score(near, model(P)), stay_baseline: score(near, stay), no_form: score(near, model({ ...P, kappa: 0, lambda: 0 })), full_level_doubt: score(near, model({ ...P, levelDoubt: 1 })) },
    by_origin_near_line: Object.fromEntries([...new Set(near.map((r) => r.k))].map((k) => {
      const rows = near.filter((r) => r.k === k);
      return ['GW' + k, { model: score(rows, model(P)), stay_baseline: score(rows, stay) }];
    })),
    by_line_near: Object.fromEntries(LINES.map((R) => {
      const rows = near.filter((r) => r.R === R);
      return [R, { model: score(rows, model(P)), stay_baseline: score(rows, stay) }];
    })),
    reliability_near_line: bins(near, model(P), true),
    reliability_whole_game: bins(TEST, model(P), true),
  },
};
writeFileSync(join(ROOT, 'data/rank-odds-backtest.json'), JSON.stringify(report, null, 2) + '\n');

const f = (x) => x.toFixed(3);
console.log('Rank odds backtest: ' + S.managers.length + ' managers, GW' + FIRST_ORIGIN + '-GW' + (LAST - MIN_AHEAD) + ' origins, graded at GW' + LAST);
console.log('Params tuned on targets up to GW' + TUNE_MAX + ': ' + JSON.stringify(P) + (frozen ? ' (match the frozen defaults)' : ' (DIFFER from the frozen defaults in lib/rank-odds.js)'));
if (REAL_NOW) for (const R of LINES) console.log('  cut-off ' + R + ': real ' + REAL_NOW[R] + ', rebuilt ' + Math.round(cut[LAST][R]));
const t = report.test;
console.log('Whole game  Brier ' + f(t.whole_game.model.brier) + ' vs stay ' + f(t.whole_game.stay_baseline.brier) + '   log loss ' + f(t.whole_game.model.logloss) + ' vs ' + f(t.whole_game.stay_baseline.logloss));
console.log('Near line   Brier ' + f(t.near_line.model.brier) + ' vs stay ' + f(t.near_line.stay_baseline.brier) + ' vs no-form ' + f(t.near_line.no_form.brier) + ' vs full doubt ' + f(t.near_line.full_level_doubt.brier) + '   (n=' + t.near_line.model.n + ')');
for (const [k, v] of Object.entries(t.by_origin_near_line)) console.log('  from ' + k + ': Brier ' + f(v.model.brier) + ' vs stay ' + f(v.stay_baseline.brier) + ' (n=' + v.model.n + ')');
for (const [R, v] of Object.entries(t.by_line_near)) console.log('  top ' + R + ': Brier ' + f(v.model.brier) + ' vs stay ' + f(v.stay_baseline.brier) + ' (n=' + v.model.n + ')');
console.log('Reliability near the line (said -> happened):');
for (const b of t.reliability_near_line) console.log('  ' + b.range + '  n=' + String(b.n).padStart(4) + ' eff ' + String(b.effective_n).padStart(4) + '  said ' + f(b.said) + '  happened ' + f(b.happened));

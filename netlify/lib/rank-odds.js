/*
 * Rank odds: the chance a manager finishes the season inside an overall
 * rank line (top 1k, 10k, 100k, 1M), from finished gameweeks only.
 *
 * THE MODEL, IN ONE PARAGRAPH. Each gameweek a manager scores the gameweek
 * average plus a margin d (net of hits). The line at rank R grows the same
 * way: the average plus its own margin. The average is common to both, so
 * it cancels, and only margins matter. The manager's future margin per
 * gameweek is his past mean margin shrunk towards zero by kappa (form
 * regresses; a hot start is part luck). The line's future margin is its
 * past margin per gameweek times lambda (the spread of totals grows more
 * slowly than linearly, so the line's lead over the average grows more
 * slowly too). With n gameweeks left the final gap is close to Normal:
 *
 *   mean = (U - T) + n * (kappa * mean(d) - lambda * m)
 *   var  = n * s^2 + n^2 * kappa^2 * s^2 / k
 *
 * where U is his total, T the line now, m = (T - sum of averages) / k, s the
 * spread of his margins (floored, so three steady weeks do not read as
 * certainty) and k the gameweeks played. The second variance term is the
 * doubt about his true level. P(inside the line) = Phi(mean / sqrt(var)).
 *
 * This is a closed form, not a simulation. Chips are left out: they move the
 * manager and the line roughly alike over a season. Every figure it gives is
 * an estimate and the UI must say so. dev/backtest-rank-odds.mjs grades it
 * against what happened.
 */
'use strict';

/* Standard Normal CDF (Abramowitz and Stegun 7.1.26, error below 1.5e-7). */
function normCdf(x) {
  if (!Number.isFinite(x)) return x > 0 ? 1 : 0;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/*
 * Points total at rank R from (rank, total) pairs that all belong to one
 * gameweek, interpolating linearly in log(rank). Totals fall as rank grows,
 * so the two pairs either side of R bracket the answer. Returns null when R
 * sits outside the ranks given: no extrapolation.
 */
function cutoffAt(pairs, R) {
  const pts = pairs.filter((p) => p && p.rank > 0 && Number.isFinite(p.total)).sort((a, b) => a.rank - b.rank);
  if (!pts.length || R < pts[0].rank || R > pts[pts.length - 1].rank) return null;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].rank === R) return pts[i].total;
    if (pts[i].rank > R) {
      const a = pts[i - 1], b = pts[i];
      const f = (Math.log(R) - Math.log(a.rank)) / (Math.log(b.rank) - Math.log(a.rank));
      return a.total + f * (b.total - a.total);
    }
  }
  return pts[pts.length - 1].total;
}

const DEFAULTS = { kappa: 0.5, lambda: 0.8, sigmaFloor: 10 };

/*
 * margins: the manager's per-gameweek (net points - gameweek average), one
 * per finished gameweek he played. total: his total now. cutoff: the line's
 * total now. avgSum: the sum of gameweek averages over the same gameweeks.
 * left: gameweeks still to play.
 */
function rankOdds({ margins, total, cutoff, avgSum, left }, params) {
  const { kappa, lambda, sigmaFloor } = Object.assign({}, DEFAULTS, params || {});
  const k = margins.length;
  if (!k || !Number.isFinite(total) || !Number.isFinite(cutoff) || !Number.isFinite(avgSum)) return null;
  const gap = total - cutoff;
  if (left <= 0) return { p: gap >= 0 ? 1 : 0, mean: gap, sd: 0 };
  const mu = margins.reduce((s, d) => s + d, 0) / k;
  const varD = k > 1 ? margins.reduce((s, d) => s + (d - mu) * (d - mu), 0) / (k - 1) : 0;
  const s2 = Math.max(varD, sigmaFloor * sigmaFloor);
  const lineMargin = (cutoff - avgSum) / k;
  const mean = gap + left * (kappa * mu - lambda * lineMargin);
  const sd = Math.sqrt(left * s2 + left * left * kappa * kappa * s2 / k);
  return { p: normCdf(mean / sd), mean, sd };
}

module.exports = { normCdf, cutoffAt, rankOdds, DEFAULTS };

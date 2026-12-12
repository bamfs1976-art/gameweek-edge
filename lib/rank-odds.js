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
 *   var  = n * s^2 + q * n^2 * kappa^2 * s^2 / k
 *
 * where U is his total, T the line now, m = (T - sum of averages) / k, s the
 * spread of his margins (floored, so three steady weeks do not read as
 * certainty) and k the gameweeks played. The second variance term is the
 * doubt about his true level, scaled by q (levelDoubt). P(inside the line) = Phi(mean / sqrt(var)).
 *
 * This is a closed form, not a simulation. Chips are left out: they move the
 * manager and the line roughly alike over a season. Every figure it gives is
 * an estimate and the UI must say so. dev/backtest-rank-odds.mjs grades it
 * against what happened.
 *
 * One file for both sides: Node requires it (the backtest and the tests) and
 * index.html loads it as /lib/rank-odds.js, which sets window.GERankOdds. So
 * the page runs the exact code the backtest graded.
 */
(function (root) {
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

/*
 * Frozen from dev/backtest-rank-odds.mjs (data/rank-odds-backtest.json),
 * tuned on early-season targets only. levelDoubt scales the "doubt about his
 * true level" term: at full strength the odds were too cautious at the top
 * (said 70%, happened over 90%), in the tuning weeks as well as the test.
 * The fit is flat around these values, so treat them as sensible, not exact.
 */
const DEFAULTS = { kappa: 1, lambda: 1.25, sigmaFloor: 15, levelDoubt: 0.25 };

/*
 * margins: the manager's per-gameweek (net points - gameweek average), one
 * per finished gameweek he played. total: his total now. cutoff: the line's
 * total now. avgSum: the sum of gameweek averages over the same gameweeks.
 * left: gameweeks still to play.
 */
function rankOdds({ margins, total, cutoff, avgSum, left }, params) {
  const { kappa, lambda, sigmaFloor, levelDoubt } = Object.assign({}, DEFAULTS, params || {});
  const k = margins.length;
  if (!k || !Number.isFinite(total) || !Number.isFinite(cutoff) || !Number.isFinite(avgSum)) return null;
  const gap = total - cutoff;
  if (left <= 0) return { p: gap >= 0 ? 1 : 0, mean: gap, sd: 0 };
  const mu = margins.reduce((s, d) => s + d, 0) / k;
  const varD = k > 1 ? margins.reduce((s, d) => s + (d - mu) * (d - mu), 0) / (k - 1) : 0;
  const s2 = Math.max(varD, sigmaFloor * sigmaFloor);
  const lineMargin = (cutoff - avgSum) / k;
  const mean = gap + left * (kappa * mu - lambda * lineMargin);
  const sd = Math.sqrt(left * s2 + levelDoubt * left * left * kappa * kappa * s2 / k);
  return { p: normCdf(mean / sd), mean, sd };
}

/*
 * How a probability is shown. Rounded to 5%, because the backtest's bins
 * wobble by about that much, and never 0% or 100%: an estimate does not get
 * to sound certain. The three labels match what the card promises.
 */
function display(p) {
  if (p == null || !Number.isFinite(p)) return null;
  const r = Math.round(p * 20) * 5;   // the figure shown, so label and text agree
  const text = p < 0.025 ? 'under 5%' : p > 0.975 ? 'over 95%' : r + '%';
  const label = r < 35 ? 'Long shot' : r <= 65 ? 'Toss-up' : 'Likely';
  return { text, label, pct: Math.max(2, Math.min(98, r)) };
}

/*
 * The odds at gameweek g for every line, from one manager's FPL history
 * rows (entry/{id}/history current[]) and the gameweek averages. cuts maps
 * line -> points total at that line after g. Rows after g are ignored, so
 * the same call rebuilds any past week.
 */
function oddsAt(g, rows, avgByGw, cuts, seasonLen, params) {
  const upto = rows.filter((r) => r.event <= g);
  const me = upto.find((r) => r.event === g);
  if (!me) return null;
  const margins = upto.map((r) => r.points - (r.event_transfers_cost || 0) - (avgByGw[r.event] || 0));
  const avgSum = upto.reduce((s, r) => s + (avgByGw[r.event] || 0), 0);
  return Object.keys(cuts).map(Number).sort((a, b) => a - b).map((R) => {
    const T = cuts[R];
    if (!Number.isFinite(T)) return { line: R, p: null };
    const o = rankOdds({ margins, total: me.total_points, cutoff: T, avgSum, left: seasonLen - g }, params);
    return { line: R, cutoff: T, gap: me.total_points - T, p: o ? o.p : null };
  });
}

/*
 * The line at rank R from one page of the overall league's standings
 * (results rows with rank and total). Ties share a rank, so the line is the
 * last manager at or above R; a page that starts past R gives its first row.
 * The page and the weekly recorder both read lines through this.
 */
function lineFromStandings(rows, R) {
  const ok = (rows || []).filter((r) => r && Number.isFinite(r.rank) && Number.isFinite(r.total));
  if (!ok.length) return null;
  const inside = ok.filter((r) => r.rank <= R);
  const row = inside.length ? inside.reduce((a, r) => (r.rank >= a.rank ? r : a)) : ok.reduce((a, r) => (r.rank < a.rank ? r : a));
  return row.total;
}
const LINES = [1000, 10000, 100000, 1000000];
const standingsPage = (R) => Math.ceil(R / 50);

const API = { normCdf, cutoffAt, rankOdds, display, oddsAt, lineFromStandings, standingsPage, LINES, DEFAULTS };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else root.GERankOdds = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);

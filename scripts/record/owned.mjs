/* ═══════════════════════════════════════════════════════════
   GAMEWEEK EDGE — the widely owned players, scored on their own.

   Across every player the average error is flattered by the hundreds who
   score nothing. This grades the players most managers are choosing
   between: owned by 5% or more at the time, and available when the
   gameweek was recorded. A player the ledger holds no projection for is
   left out, never counted as a zero.

   WHY FOUR FIGURES AND NOT ONE. Most gameweeks end on two points or fewer
   and a few end on fifteen, so a model that forecasts low for everybody
   gets a smaller average miss without knowing anything. Hence:

     flat   the miss from giving every player the same 2 points, which is
            what an hour on the pitch pays. Fixed by the rules of the game,
            not tuned to the results.
     rank   did the players we put higher score more? A flat guess has no
            order, so it can't win this one.
     top    average points of our ten highest, against all of them.
     bias   forecast minus actual, on average. Near zero is right.

   Recent form is graded on the same players for all of them.

   OWNERSHIP MUST BE FROM BEFORE THE DEADLINE. Afterwards managers buy
   whoever just scored, so later figures pick players by their result.
   ═══════════════════════════════════════════════════════════ */
import { spearman } from '../projection-compare.mjs';
import { blockBootstrap, verdict } from '../confidence.mjs';

export const OWNED_MIN = 5;
export const FLAT_POINTS = 2;
export const TOP_N = 10;
const MIN_PLAYERS = 20;

const mean = (xs) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null);

/** Ownership as recorded with the picks, or null on gameweeks before it was. */
export function recordedOwnership(entry) {
  const u = entry && entry.universe;
  const i = u && Array.isArray(u.columns) ? u.columns.indexOf('own') : -1;
  if (i < 0) return null;
  const id = u.columns.indexOf('id');
  return Object.fromEntries(u.rows.map((r) => [String(r[id]), r[i]]));
}

/* Mean points of the N highest by `key`. Players tied on the cut-off share
   the places left, so the order of a file can't decide the answer. */
export function topMean(rows, key, n = TOP_N) {
  if (rows.length < n) return null;
  const cut = rows.map((r) => r[key]).sort((a, b) => b - a)[n - 1];
  const over = rows.filter((r) => r[key] > cut), tied = rows.filter((r) => r[key] === cut);
  return (over.reduce((s, r) => s + r.points, 0) + (n - over.length) * mean(tied.map((r) => r.points))) / n;
}

/** Grade one gameweek, or null when ownership or points are missing. */
export function gradeOwned(entry, own, points) {
  const u = entry && entry.universe;
  if (!u || !own || !points) return null;
  const at = (c) => u.columns.indexOf(c);
  const rows = u.rows
    .map((r) => ({ id: String(r[at('id')]), xp: r[at('xp')], form: r[at('form')] }))
    .filter((r) => Number(own[r.id]) >= OWNED_MIN && Number.isFinite(points[r.id]) && Number.isFinite(r.xp))
    .map((r) => ({ ...r, form: Number(r.form) || 0, points: points[r.id] }));
  if (rows.length < MIN_PLAYERS) return null;
  const miss = (f) => mean(rows.map((r) => Math.abs(f(r) - r.points)));
  const pts = rows.map((r) => r.points);
  return {
    players: rows.length,
    error: { model: miss((r) => r.xp), form: miss((r) => r.form), flat: miss(() => FLAT_POINTS) },
    bias: mean(rows.map((r) => r.xp - r.points)),
    rank: { model: spearman(rows.map((r) => r.xp), pts), form: spearman(rows.map((r) => r.form), pts) },
    top: { model: topMean(rows, 'xp'), form: topMean(rows, 'form'), all: mean(pts) }
  };
}

/* A difference between two figures, one value per gameweek, resampling whole
   gameweeks. Under eight gameweeks no range is published. */
function gap(gws, f, lowerIsBetter) {
  const ci = blockBootstrap(gws, (xs) => mean(xs.map(f)));
  return { mean: ci.estimate, lo: ci.thin ? null : ci.lo, hi: ci.thin ? null : ci.hi,
    verdict: ci.thin ? 'unclear' : verdict(ci, { lowerIsBetter }) };
}

/** The season: each gameweek counts once. */
export function ownedSeason(gws) {
  const g = (gws || []).filter(Boolean);
  if (!g.length) return null;
  const avg = (f) => mean(g.map(f));
  return {
    gws: g.length,
    players: g.reduce((s, x) => s + x.players, 0),
    error: { model: avg((x) => x.error.model), form: avg((x) => x.error.form), flat: avg((x) => x.error.flat) },
    bias: avg((x) => x.bias),
    rank: { model: avg((x) => x.rank.model), form: avg((x) => x.rank.form) },
    top: { model: avg((x) => x.top.model), form: avg((x) => x.top.form), all: avg((x) => x.top.all) },
    gaps: {
      errorForm: gap(g, (x) => x.error.model - x.error.form, true),
      errorFlat: gap(g, (x) => x.error.model - x.error.flat, true),
      rankForm: gap(g, (x) => x.rank.model - x.rank.form, false),
      topForm: gap(g, (x) => x.top.model - x.top.form, false)
    }
  };
}

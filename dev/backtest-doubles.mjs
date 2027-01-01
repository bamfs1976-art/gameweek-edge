/*
 * Double gameweeks: does counting both matches forecast better?
 *
 * Three ways to project a player whose club plays twice, on the FPL feed as it
 * stood before each deadline. The reasoning and the pass marks are in
 * docs/MODELLING.md ("Counting both matches in a double gameweek") and were
 * written before the first run. Files needed: see dev/backtest-captain-live.mjs.
 *
 * The fix shipped in January 2027. `both` is now the app's own xP, checked
 * against the formula below that was tested before it was built. `screen` and
 * `logged` are the two methods it replaced.
 *
 *   node dev/backtest-doubles.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { modelFor, pointsOf, fixturesAt } from './backtest-captain-live.mjs';
import { buildIndex } from '../scripts/record/lib.mjs';
import { meanOfBlocks, pairedDelta, describe } from '../scripts/confidence.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;

/* xP's own steps for one or more matches. `fix` with one match must equal xP,
   which is asserted on every player whose club plays once. */
function fix(M, el, legs) {
  let base = parseFloat(el.ep_next || '0');
  if (!base) base = (parseFloat(el.form || '0') * 0.6 + parseFloat(el.points_per_game || '0') * 0.4) * legs.length;
  const avail = el.chance_of_playing_next_round == null ? 1 : el.chance_of_playing_next_round / 100;
  const f = mean(legs.map((n) => Math.max(0.6, Math.min(1.5, el.element_type <= 2 ? 0.72 + n.cs : Math.pow(n.lam / 1.47, 0.8)))));
  let p = base * f * avail;
  const nat = legs.map((n) => M.nativeXP(el, n));
  if (nat.every((v) => v != null)) { const w = Math.min(0.7, 0.35 + 0.025 * (legs[0].gp || 0)); p = (1 - w) * p + w * nat.reduce((s, v) => s + v, 0); }
  return Math.max(0, Math.round(p * 10) / 10);
}

const rows = [], caps = [];
let same = 0, exact = 0;
for (const season of ['2022-23', '2023-24', '2024-25', '2025-26']) {
  const file = join(ROOT, 'dev/fixtures/captain', season + '.json'), pts = pointsOf(season, {});
  if (!existsSync(file) || !pts) { console.log(season + ': files missing, skipped'); continue; }
  const S = JSON.parse(readFileSync(file, 'utf8')), M = modelFor(season, Object.values(S.gws)[0].teams);
  for (const gw of Object.keys(S.gws).map(Number)) {
    const { at, teams, elements } = S.gws[gw];
    if (gw < 4 || !pts[gw] || !elements.some((e) => parseFloat(e.expected_goals_per_90) > 0)) continue;
    const week = S.fixtures.filter((f) => f.event === gw).sort((a, b) => Date.parse(a.kickoff_time) - Date.parse(b.kickoff_time));
    const n = {}; for (const f of week) for (const t of [f.team_h, f.team_a]) n[t] = (n[t] || 0) + 1;
    if (!Object.values(n).some((v) => v > 1)) continue;
    const fixtures = fixturesAt(S, at), idx = buildIndex({ teams, elements, element_types: [], events: [] }, fixtures);
    const first = M.buildNextFix(idx, fixtures, (x) => x.event === gw);
    /* Each match on its own, through the same builder. */
    const legs = {};
    for (const f of week) { const one = M.buildNextFix(idx, fixtures, (x) => x.id === f.id); for (const t of [f.team_h, f.team_a]) if (one[t]) (legs[t] ||= []).push(one[t]); }
    const pool = [];
    for (const e of elements) {
      const l = legs[e.team];
      if (!l || e.status !== 'a' || (e.chance_of_playing_next_round != null && e.chance_of_playing_next_round < 75) || !(parseFloat(e.ep_next) > 0)) continue;
      const screen = M.xP(idx, e, { ...first[e.team], also: undefined, ep: null });
      let logged = screen; for (const x of l.slice(1)) logged += M.nativeXP(e, x) ?? 0;
      /* fixtureXP falls back to ep_next when he has no rating of ours. */
      if (l.length > 1 && M.nativeXP(e, l[1]) == null) { const x = l[1]; logged += parseFloat(e.ep_next) * Math.max(0.6, Math.min(1.5, e.element_type <= 2 ? 0.72 + x.cs : Math.pow(x.lam / 1.47, 0.8))) * ((e.chance_of_playing_next_round ?? 100) / 100); }
      const both = M.xP(idx, e, first[e.team]), want = fix(M, e, l);
      if (Math.abs(both - want) > 0.11) throw new Error(`${season} GW${gw} ${e.web_name}: the app says ${both}, the tested fix ${want}`);
      exact += both === want;
      if (l.length === 1) { if (both !== screen) throw new Error(`${season} GW${gw} ${e.web_name}: one match should be unchanged, ${screen} became ${both}`); same++; }
      const r = { block: season + gw, season, gw, name: e.web_name, type: e.element_type, n: l.length, y: pts[gw][e.id] ?? 0, screen, logged, both,
        rated: M.nativeXP(e, l[0]) != null || l[0].gp < 5 };
      if (r.n > 1) { const d = M.pointsDist(e, first[e.team]), s1 = M.pointsDist(e, { ...first[e.team], also: undefined });
        Object.assign(r, { haul: d.haul, blank: d.blank, lo: d.p10, hi: d.p90, haul1: s1.haul, blank1: s1.blank, lo1: s1.p10, hi1: s1.p90 }); rows.push(r); }
      if (M.captainEligible(e)) pool.push(r);
    }
    const ok = pool.filter((r) => r.rated), best = (k) => ok.reduce((a, r) => (r[k] > a[k] ? r : a));
    caps.push({ season, gw, screen: best('screen'), logged: best('logged'), both: best('both') });
  }
}
console.log(`One-match players unchanged: ${same}. Two-match player-gameweeks: ${rows.length} over ${caps.length} gameweeks.\n`);
const L = { screen: 'screens now', logged: 'logged now', both: 'the fix' };
const table = (title, rs) => { console.log(title + ` (${rs.length})`);
  for (const k of Object.keys(L)) console.log(`  ${L[k].padEnd(12)} squared error ${mean(rs.map((r) => (r[k] - r.y) ** 2)).toFixed(2)} · average miss ${mean(rs.map((r) => Math.abs(r[k] - r.y))).toFixed(2)} · forecast ${mean(rs.map((r) => r[k])).toFixed(2)} against ${mean(rs.map((r) => r.y)).toFixed(2)} scored`); };
table('All players with two matches', rows);
for (const [a, b] of [['screen', 'both'], ['logged', 'both'], ['screen', 'logged']]) console.log(`  squared error, ${L[b]} minus ${L[a]}: ` + describe(pairedDelta(rows, { block: (r) => r.block, a: (r) => (r[a] - r.y) ** 2, b: (r) => (r[b] - r.y) ** 2 }), { digits: 2 }));
for (const s of [...new Set(rows.map((r) => r.season))]) table(s, rows.filter((r) => r.season === s));
table('Forecast 4 or more by the fix', rows.filter((r) => r.both >= 4));
console.log(`\nThe app matches the tested fix exactly for ${exact} of ${rows.length + same}; the rest differ by 0.1, the order of rounding.`);
console.log('\nRange and chances for two matches, players our model rates');
{ const rs = rows.filter((r) => r.rated), pc = (f) => (100 * mean(rs.map((r) => +f(r)))).toFixed(1) + '%', p = (k) => (100 * mean(rs.map((r) => r[k]))).toFixed(1) + '%';
  console.log(`  10 or more: happened ${pc((r) => r.y >= 10)} · one match said ${p('haul1')} · both matches say ${p('haul')}`);
  console.log(`  2 or fewer: happened ${pc((r) => r.y <= 2)} · one match said ${p('blank1')} · both matches say ${p('blank')}`);
  console.log(`  inside the 80% range: one match ${pc((r) => r.y >= r.lo1 && r.y <= r.hi1)} · both matches ${pc((r) => r.y >= r.lo && r.y <= r.hi)}`);
  const br = (k, hit) => mean(rs.map((r) => (r[k] - +hit(r)) ** 2)).toFixed(4);
  console.log(`  Brier, lower is better: 10 or more ${br('haul1', (r) => r.y >= 10)} to ${br('haul', (r) => r.y >= 10)} · 2 or fewer ${br('blank1', (r) => r.y <= 2)} to ${br('blank', (r) => r.y <= 2)}`);
  for (const [lo, hi] of [[0, .1], [.1, .2], [.2, .35], [.35, 1]]) { const g = rs.filter((r) => r.haul >= lo && r.haul < hi); if (g.length) console.log(`    said ${lo * 100} to ${hi * 100}%: average ${(100 * mean(g.map((r) => r.haul))).toFixed(0)}%, happened ${(100 * mean(g.map((r) => +(r.y >= 10)))).toFixed(0)}% of ${g.length}`); } }
console.log('\nCaptain in those gameweeks');
for (const k of Object.keys(L)) console.log(`  ${L[k].padEnd(12)} ${mean(caps.map((c) => c[k].y)).toFixed(2)} points · captain plays twice in ${caps.filter((c) => c[k].n > 1).length} of ${caps.length}`);
console.log('  the fix minus screens now: ' + describe(meanOfBlocks(caps.map((c) => c.both.y - c.screen.y)), { digits: 2, lowerIsBetter: false }));
console.log('  changed: ' + caps.filter((c) => c.both !== c.screen).map((c) => `${c.season} GW${c.gw} ${c.screen.name} ${c.screen.y} → ${c.both.name} ${c.both.y}`).join('; '));

/*
 * The app's own captain method, replayed before every past deadline.
 *
 * dev/backtest-captain.mjs grades our player rating alone. This runs
 * captainModel as shipped: FPL's ep_next, our rating, the fixture and the
 * club ratings together, on the FPL feed as it stood before each deadline.
 * The question, the new rule and the pass mark are in docs/MODELLING.md and
 * were written before the first run.
 *
 *   node dev/fetch-vaastav.mjs <season>                      # points
 *   node dev/fetch-captain-snapshots.mjs <fplcache clone> <season> ...
 *   python3 dev/captain-priors.py <plsimulator clone>        # committed
 *   node dev/backtest-captain-live.mjs
 *
 * NO LOOKAHEAD: a match finishes two hours after kick-off, and its score is
 * hidden from the model unless that was before the snapshot. Club ratings at
 * the start of a season are fitted only on the seasons before it.
 * ONE ADVANTAGE LEFT IN: the learned minutes model was fitted on 2022-23 to
 * 2024-25, so 2025-26 is the clean season.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { meanOfBlocks, describe } from '../scripts/confidence.mjs';
import { loadModel, buildIndex, readLedger } from '../scripts/record/lib.mjs';
import { pick, csv } from './backtest-captain.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const PRIORS = JSON.parse(readFileSync(join(ROOT, 'dev/fixtures/captain-priors.json'), 'utf8'));
const FPL_NAME = { 'Manchester City': 'Man City', 'Manchester United': 'Man Utd', 'Tottenham Hotspur': 'Spurs', 'Nottingham Forest': "Nott'm Forest",
  'Wolverhampton Wanderers': 'Wolves', 'Newcastle United': 'Newcastle', 'West Ham United': 'West Ham', 'Leicester City': 'Leicester', 'Leeds United': 'Leeds',
  'Brighton & Hove Albion': 'Brighton', 'Luton Town': 'Luton', 'Sheffield United': 'Sheffield Utd', 'Ipswich Town': 'Ipswich', 'Hull City': 'Hull', 'Coventry City': 'Coventry' };
const key = (n) => n.toLowerCase().replace(/[^a-z]/g, '');
const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;

/* The shipped page with one table swapped: the club ratings of that August. */
export function modelFor(season, teams) {
  const table = {};
  for (const [club, r] of Object.entries(PRIORS[season])) { const n = club.replace(/^AFC | AFC$| FC$/g, ''); table[key(n)] = r; if (FPL_NAME[n]) table[key(FPL_NAME[n])] = r; }
  const lost = teams.filter((t) => !table[key(t.name)]).map((t) => t.name);
  if (lost.length) throw new Error(`${season}: no rating for ${lost.join(', ')}`);
  const i = html.indexOf('priors:{', html.indexOf('const PLSIM=')), j = html.indexOf('}};', i);
  return loadModel(html.slice(0, i) + 'priors:' + JSON.stringify(table) + html.slice(j + 1));
}

/** Points by gameweek and player, doubles added together. */
export function pointsOf(season, extra) {
  const out = {};
  const f = join(ROOT, 'dev/fixtures/vaastav', season, 'merged_gw.csv');
  if (!existsSync(f)) return null;
  for (const r of csv(readFileSync(f, 'utf8'))) { const g = (out[parseInt(r.GW, 10)] ||= {}); g[r.element] = (g[r.element] || 0) + Number(r.total_points); }
  return Object.assign(out, extra);
}

/** The fixture list as it stood: scores hidden until a match has finished. */
export function fixturesAt(S, at) {
  const now = Date.parse(at);
  return S.fixtures.map((x) => { const fin = Date.parse(x.kickoff_time) + 72e5 < now;
    return { ...x, finished: fin, finished_provisional: fin, started: fin, team_h_score: fin ? x.team_h_score : null, team_a_score: fin ? x.team_a_score : null }; });
}

export function season(name, extra = {}) {
  const f = join(ROOT, 'dev/fixtures/captain', name + '.json');
  const points = pointsOf(name, extra);
  if (!existsSync(f) || !points) return null;
  const S = JSON.parse(readFileSync(f, 'utf8'));
  const M = modelFor(name, Object.values(S.gws)[0].teams), out = [];
  for (const gw of Object.keys(S.gws).map(Number).sort((a, b) => a - b)) {
    const { at, teams, elements } = S.gws[gw];
    if (gw < 4 || !points[gw] || !elements.some((e) => parseFloat(e.expected_goals_per_90) > 0)) continue;
    const fixtures = fixturesAt(S, at);
    const idx = buildIndex({ teams, elements, element_types: [], events: [] }, fixtures);
    const nf = M.buildNextFix(idx, fixtures, (x) => x.event === gw);
    const games = {};
    for (const x of S.fixtures) if (x.event === gw) for (const t of [x.team_h, x.team_a]) games[t] = (games[t] || 0) + 1;
    const pool = elements.filter((e) => M.captainEligible(e) && nf[e.team]).map((e) => {
      const rate = M.nativeXP(e, nf[e.team]);
      return { name: e.web_name, id: e.id, y: points[gw][e.id] ?? 0, live: M.xP(idx, e, nf[e.team]), rated: rate != null, rate: rate ?? -1,
        fpl: parseFloat(e.ep_next) || 0, form: parseFloat(e.form) || 0, own: parseFloat(e.selected_by_percent) || 0, gp: nf[e.team].gp, mins: e.minutes, games: games[e.team] };
    });
    const shipped = M.captainModel(idx, nf, elements, 1).picks[0];
    const ok = pool.filter((r) => r.rated || r.gp < 5);
    const first = (rs) => rs.reduce((a, r) => (r.live > a.live ? r : a));
    const top = first(pool), rt = first(ok);
    if (shipped.el.id !== rt.id) throw new Error(`${name} GW${gw}: captainModel chose someone else`);
    /* `live` is the method before the rule was adopted in January 2027, and
       `rule` is captainModel as it ships now, checked above. */
    const one = (r) => ({ pts: r.y, blank: +(r.y <= 2), haul: +(r.y >= 10), who: r.name, r });
    out.push({ season: name, gw, live: one(top), rule: one(rt), /* After a long break FPL's form is 0 for all, so there is no form pick. */
      form: pool.some((r) => r.form > 0) ? pick(pool, 'form') : null, owned: pick(pool, 'own'), fpl: pick(pool, 'fpl'),
      rate: pool.some((r) => r.rated) ? pick(pool, 'rate') : null, double: Object.values(games).some((n) => n > 1) });
  }
  return out;
}

function report(title, ws) {
  console.log(`\n${title} (${ws.length} gameweeks)`);
  const L = { live: 'before the rule', rule: 'as shipped', form: 'best form', owned: 'most owned', fpl: "FPL's number", rate: 'our rating' };
  for (const k of Object.keys(L)) { const r = ws.filter((w) => w[k]).map((w) => w[k]);
    console.log(`  ${L[k].padEnd(16)} ${mean(r.map((x) => x.pts)).toFixed(2)} points · blank ${(100 * mean(r.map((x) => x.blank))).toFixed(0)}% · 10 or more ${(100 * mean(r.map((x) => x.haul))).toFixed(0)}% · ${r.length}`); }
  const d = (a, b) => describe(meanOfBlocks(ws.filter((w) => w[a] && w[b]).map((w) => w[a].pts - w[b].pts)), { digits: 2, lowerIsBetter: false });
  for (const [a, b] of [['live', 'form'], ['live', 'owned'], ['rule', 'live'], ['live', 'fpl'], ['live', 'rate']]) console.log(`  ${(L[a] + ' minus ' + L[b]).padEnd(34)} ${d(a, b)}`);
  const ch = ws.filter((w) => w.rule.who !== w.live.who);
  /* A rule that rests on one or two hauls is not much of a rule. */
  const gain = ws.map((w) => w.rule.pts - w.live.pts), top = [...gain].sort((x, y) => y - x);
  for (const n of [1, 2]) { const g = [...gain]; for (const v of top.slice(0, n)) g.splice(g.indexOf(v), 1);
    console.log(`  new rule without its ${n} best week${n > 1 ? 's' : ''}`.padEnd(36) + ' ' + describe(meanOfBlocks(g), { digits: 2, lowerIsBetter: false })); }
  console.log(`  the new rule changed ${ch.length} picks: ` + ch.map((w) => `${w.season} GW${w.gw} ${w.live.who} ${w.live.pts} → ${w.rule.who} ${w.rule.pts}`).join('; '));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const past = [];
  for (const s of ['2022-23', '2023-24', '2024-25', '2025-26']) { const r = season(s); if (!r) { console.log(`${s}: files missing, skipped`); continue; } past.push(...r); report(s, r); }
  if (past.length) { report('ALL PAST SEASONS (main test)', past);
    report('  of which gameweeks with a double', past.filter((w) => w.double)); report('  of which without', past.filter((w) => !w.double)); }
  /* This season: CAPTAIN_POINTS is a JSON file {gw: {id: points}} for the
     gameweeks the vaastav archive has not reached. */
  const now = season('2026-27', process.env.CAPTAIN_POINTS ? JSON.parse(readFileSync(process.env.CAPTAIN_POINTS, 'utf8')) : {});
  if (now) { report('THIS SEASON, replayed with today\'s code', now);
    const led = new Map((await readLedger()).map((e) => [e.gw, e.picks.captain.name]));
    console.log('  recorded pick → replayed: ' + now.map((w) => `GW${w.gw} ${led.get(w.gw)} → ${w.live.who} (${w.live.r.mins} min) ${w.live.pts}`).join('; ')); }
}

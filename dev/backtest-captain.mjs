/*
 * Does the model's captain beat the obvious alternatives?
 *
 * Each gameweek three captains are chosen before the deadline from the same
 * midfielders and forwards: the model's, the best on recent form and the most
 * owned. Each scores his own points. The question and the pass mark are in
 * docs/MODELLING.md, and were written before the first run.
 *
 *   node dev/fetch-vaastav.mjs <season>      # once for each past season
 *   node dev/backtest-captain.mjs [season ...]
 *
 * Past seasons: walk-forward, real points, deadline flags, and ownership from
 * the archive's `selected`, which is the deadline count. Fixtures are neutral.
 * This season: the picks in data/record, exactly as they were recorded.
 * Seasons whose full file is missing are skipped and named.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { extractBlock, extractDecl, extractFn, minutesSupport } from './extract.mjs';
import { meanOfBlocks, describe } from '../scripts/confidence.mjs';
import { readLedger, readOwnedBackfill } from '../scripts/record/lib.mjs';
import { recordedOwnership } from '../scripts/record/owned.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const congest = ['CONGEST_FULL', 'CONGEST_FADE', 'CONGEST_MAX', 'CONGEST_NAILED', 'CONGEST_TO_BENCH']
  .map((n) => { const i = html.indexOf('const ' + n + '='); return html.slice(i, html.indexOf('\n', i)); })
  .join('\n') + '\n' + extractBlock(html, html.indexOf('function congestionFactor('));
const M = new Function([extractDecl(html, 'SCORING_FALLBACK') + '\nlet SCORING = SCORING_FALLBACK;', congest, minutesSupport(html),
  ...['minutesModel', 'concedePts', 'savePts', 'dcHitProb', 'effGoalRate', 'negRate90', 'nativeXP', 'captainEligible'].map((n) => extractFn(html, n))]
  .join('\n') + '\nreturn {nativeXP,captainEligible};')();

const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
/* Everyone tied for first shares the armband, so file order can't decide. */
export function pick(pool, key) {
  const best = Math.max(...pool.map((r) => r[key]));
  const tied = pool.filter((r) => r[key] === best);
  return { pts: mean(tied.map((r) => r.y)), blank: mean(tied.map((r) => +(r.y <= 2))), haul: mean(tied.map((r) => +(r.y >= 10))), who: tied.map((r) => r.name).join('/') };
}

export function csv(text) {
  const split = (l) => { const o = []; let f = '', q = false; for (const c of l) { if (c === '"') q = !q; else if (c === ',' && !q) { o.push(f); f = ''; } else f += c; } o.push(f); return o; };
  const [h, ...ls] = text.split(/\r?\n/).filter(Boolean);
  const cols = split(h);
  return ls.map((l) => { const c = split(l); return Object.fromEntries(cols.map((k, i) => [k, c[i]])); });
}

/* `regulars` limits the choice to players with five games and 20 minutes a
   game. The app has no such limit, so it is off unless asked for. */
export function pastSeason(season, { regulars = false } = {}) {
  const file = join(ROOT, 'dev/fixtures/vaastav', season, 'merged_gw.csv');
  const flagFile = join(ROOT, 'dev/fixtures/flags', season + '.json');
  if (!existsSync(file) || !existsSync(flagFile)) return null;
  const flags = JSON.parse(readFileSync(flagFile, 'utf8')).gws;
  const POS = { GK: 1, GKP: 1, DEF: 2, MID: 3, FWD: 4 }, num = (v) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : 0);
  /* One row per player per gameweek: a double is one armband, both matches. */
  const weeks = new Map();
  for (const r of csv(readFileSync(file, 'utf8'))) {
    const gw = parseInt(r.GW, 10), id = r.element, type = POS[(r.position || '').trim()];
    if (!type || !gw) continue;
    if (!weeks.has(gw)) weeks.set(gw, new Map());
    const w = weeks.get(gw);
    if (!w.has(id)) w.set(id, { id, name: r.name, type, own: num(r.selected), legs: [] });
    w.get(id).legs.push({ min: num(r.minutes), y: num(r.total_points), st: num(r.starts), xg: num(r.expected_goals), xa: num(r.expected_assists), xgc: num(r.expected_goals_conceded),
      gl: num(r.goals_scored), bon: num(r.bonus), sv: num(r.saves), yc: num(r.yellow_cards), rc: num(r.red_cards), og: num(r.own_goals), pm: num(r.penalties_missed) });
  }
  const agg = new Map(), out = [];
  for (const gw of [...weeks.keys()].sort((a, b) => a - b)) {
    const pool = [];
    for (const p of weeks.get(gw).values()) {
      const a = agg.get(p.id);
      if (!a || !a.min || (regulars && (a.g < 5 || a.min / a.g < 20))) continue;
      const f = flags[gw] && flags[gw].flags[p.id], per = 90 / a.min;
      const el = { element_type: p.type, status: f ? f[0] : 'a', chance_of_playing_next_round: f ? f[1] : null,
        minutes: a.min, starts: a.st, expected_goals_per_90: String(a.xg * per), expected_assists_per_90: String(a.xa * per),
        expected_goals_conceded_per_90: String(a.xgc * per), defensive_contribution_per_90: '0',
        goals_scored: a.gl, bonus: a.bon, saves: a.sv, yellow_cards: a.yc, red_cards: a.rc, own_goals: a.og, penalties_missed: a.pm };
      if (!M.captainEligible(el)) continue;
      const xp = M.nativeXP(el, { gp: regulars ? a.g : gw - 1, lam: 1, lamAvg: 1, cs: 0.28 });
      if (xp == null) continue;
      pool.push({ name: p.name, xp: xp * p.legs.length, form: mean(a.last), own: p.own, y: p.legs.reduce((s, l) => s + l.y, 0) });
    }
    if (gw >= 6 && pool.length >= 20) out.push({ season, gw, model: pick(pool, 'xp'), form: pick(pool, 'form'), owned: pick(pool, 'own') });
    for (const p of weeks.get(gw).values()) {
      const a = agg.get(p.id) || { g: 0, min: 0, st: 0, xg: 0, xa: 0, xgc: 0, gl: 0, bon: 0, sv: 0, yc: 0, rc: 0, og: 0, pm: 0, last: [] };
      for (const l of p.legs) { if (l.min > 0) a.g++; for (const k of Object.keys(l)) if (k in a) a[k] += l[k]; a.last.push(l.y); if (a.last.length > 3) a.last.shift(); }
      agg.set(p.id, a);
    }
  }
  return out;
}

export async function thisSeason() {
  const back = await readOwnedBackfill(), out = [];
  for (const e of await readLedger()) {
    const b = back[e.gw] || {}, own = recordedOwnership(e) || b.own, points = b.points;
    if (!e.result || !e.result.captain || !own || !points) continue;
    const c = e.universe.columns, at = (r, k) => r[c.indexOf(k)];
    const all = e.universe.rows.filter((r) => at(r, 'position') === 3 || at(r, 'position') === 4)
      .map((r) => ({ name: at(r, 'id'), form: at(r, 'form'), own: own[at(r, 'id')] || 0, y: points[at(r, 'id')] }));
    const top = Math.max(...all.map((r) => r.form));
    /* Points are held for players at 5% or more. A form leader below that
       has none, so the gameweek is reported as missing, not guessed. */
    const missing = all.some((r) => r.form === top && !Number.isFinite(r.y));
    const y = e.result.captain.points;
    out.push({ season: 'live', gw: e.gw, model: { pts: y, blank: +(y <= 2), haul: +(y >= 10), who: e.picks.captain.name },
      form: missing ? null : pick(all.filter((r) => r.form === top), 'form'), owned: pick(all.filter((r) => Number.isFinite(r.y)), 'own') });
  }
  return out;
}

function report(title, ws) {
  console.log('\n' + title);
  for (const k of ['model', 'form', 'owned']) {
    const r = ws.filter((w) => w[k]).map((w) => w[k]);
    console.log(`  ${k.padEnd(6)} ${mean(r.map((x) => x.pts)).toFixed(2)} points · blank ${(100 * mean(r.map((x) => x.blank))).toFixed(0)}% · 10 or more ${(100 * mean(r.map((x) => x.haul))).toFixed(0)}% · ${r.length} gameweeks`);
  }
  for (const k of ['form', 'owned']) {
    console.log(`  model minus ${k.padEnd(6)} ${describe(meanOfBlocks(ws.filter((w) => w[k]).map((w) => w.model.pts - w[k].pts)), { digits: 2, lowerIsBetter: false })}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const seasons = process.argv.slice(2).length ? process.argv.slice(2) : ['2022-23', '2023-24', '2024-25', '2025-26'];
  const past = [];
  for (const s of seasons) { const r = pastSeason(s); if (r) { past.push(...r); report(s, r); } else console.log(`\n${s}: no full file, skipped. Run node dev/fetch-vaastav.mjs ${s}`); }
  if (past.length) report('ALL PAST SEASONS (main test)', past);
  const reg = seasons.flatMap((s) => pastSeason(s, { regulars: true }) || []);
  if (reg.length) report('ALL PAST SEASONS, regular starters only', reg);
  if (past.length) {
    /* How unusual is a run like this season's? Every 15-gameweek stretch. */
    for (const [label, ws] of [['all', past], ['regulars', reg]]) {
      const runs = [];
      for (const s of seasons) { const d = ws.filter((w) => w.season === s).map((w) => w.model.pts - w.owned.pts); for (let i = 0; i + 15 <= d.length; i++) runs.push(mean(d.slice(i, i + 15))); }
      runs.sort((a, b) => a - b);
      console.log(`  15-gameweek runs against the most owned (${label}): worst ${runs[0].toFixed(2)}, below zero in ${runs.filter((v) => v < 0).length} of ${runs.length}`);
    }
  }
  const live = await thisSeason();
  report('THIS SEASON, as recorded', live);
  if (process.env.VERBOSE) for (const w of live) console.log(w.gw, 'model', w.model.who, w.model.pts, '| form', w.form && w.form.who, w.form && w.form.pts, '| owned', w.owned.who, w.owned.pts);
}

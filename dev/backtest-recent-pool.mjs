/*
 * P13: does giving EVERY player his recent minutes improve the points
 * forecast? Pass mark and setup: docs/MODELLING.md.
 *
 *   node dev/backtest-recent-pool.mjs 2025-26
 *   node dev/backtest-recent-pool.mjs 2024-25 --weights <file with a MINUTES_W line>
 *
 * The weights must not have been fitted on the season being graded. Needs the
 * full season (scripts/history/fetch-seasons.mjs); skips if it is missing.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { extractBlock, extractFn, minutesSupport } from './extract.mjs';
import { parseCsvLine } from './minutes-data.mjs';
import { pairedDelta, meanOfBlocks, describe } from '../scripts/confidence.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const season = process.argv[2] || '2025-26';
const wi = process.argv.indexOf('--weights');
const csv = join(ROOT, 'dev', 'fixtures', 'vaastav', season, 'merged_gw.csv');
if (!existsSync(csv)) { console.log(`• recent-pool backtest: no ${season} data, skipping.`); process.exit(0); }

let html = readFileSync(join(ROOT, 'index.html'), 'utf8');
if (wi > 0) {
  const line = readFileSync(process.argv[wi + 1], 'utf8').split('\n').find((l) => l.startsWith('const MINUTES_W='));
  if (!line) throw new Error('no MINUTES_W line in the weights file');
  const a = html.indexOf('const MINUTES_W='); html = html.slice(0, a) + line + html.slice(html.indexOf('\n', a));
}
const one = (n) => { const i = html.indexOf('const ' + n + '='); return html.slice(i, html.indexOf('\n', i)); };
const support = minutesSupport(html);
const model = new Function([one('SCORING_FALLBACK'), 'let SCORING=SCORING_FALLBACK;',
  ...['CONGEST_FULL', 'CONGEST_FADE', 'CONGEST_MAX', 'CONGEST_NAILED', 'CONGEST_TO_BENCH'].map(one),
  extractBlock(html, html.indexOf('function congestionFactor(')), support,
  support.includes('function recentMinutes(') ? '' : extractFn(html, 'recentMinutes'),
  ...['minutesModel', 'concedePts', 'savePts', 'dcHitProb', 'effGoalRate', 'negRate90', 'nativeXP'].map((n) => extractFn(html, n)),
].join('\n') + '\nreturn {nativeXP,minutesModel,recentMinutes};')();

const flags = JSON.parse(readFileSync(join(ROOT, 'dev', 'fixtures', 'flags', season + '.json'), 'utf8'));
const flagOf = (gw, id) => { const f = flags.gws[gw] && flags.gws[gw].flags[id];
  return f ? { status: f[0], chance_of_playing_next_round: f[1] } : { status: 'a', chance_of_playing_next_round: null }; };

const lines = readFileSync(csv, 'utf8').split('\n').filter(Boolean);
const head = parseCsvLine(lines[0]), c = Object.fromEntries(head.map((k, i) => [k, i]));
const POS = { GK: 1, GKP: 1, DEF: 2, MID: 3, FWD: 4 };
const SUM = ['minutes', 'starts', 'expected_goals', 'expected_assists', 'expected_goals_conceded', 'bonus', 'saves',
  'goals_scored', 'yellow_cards', 'red_cards', 'own_goals', 'penalties_missed', 'defensive_contribution', 'total_points'];
const rows = lines.slice(1).map((l) => { const x = parseCsvLine(l);
  const r = { id: +x[c.element], type: POS[x[c.position]], team: x[c.team], fx: x[c.fixture], gw: +x[c.GW], value: +x[c.value] };
  for (const k of SUM) r[k] = c[k] == null ? 0 : +x[c[k]] || 0; return r; }).filter((r) => r.type && r.id && r.gw);

const teamGames = {}, P = {}, scored = [];
for (const gw of [...new Set(rows.map((r) => r.gw))].sort((a, b) => a - b)) {
  const wk = rows.filter((r) => r.gw === gw);
  /* Score the whole gameweek before folding any of it in: the deadline is
     before the first kickoff, so nothing in it can be known. */
  for (const r of wk) {
    let p = P[r.id];
    if (!p || p.team !== r.team) p = P[r.id] = { team: r.team, joined: teamGames[r.team] || 0, hist: [], pts: [], s: Object.fromEntries(SUM.map((k) => [k, 0])) };
    const gp = (teamGames[r.team] || 0) - p.joined, s = p.s, per = s.minutes > 0 ? 90 / s.minutes : 0;
    const el = { ...s, ...flagOf(gw, r.id), element_type: r.type, now_cost: r.value };
    for (const k of ['expected_goals', 'expected_assists', 'expected_goals_conceded', 'defensive_contribution']) el[k + '_per_90'] = String(s[k] * per);
    const nf = { gp, lam: 1, lamAvg: 1, cs: 0.28 };
    const base = model.nativeXP({ ...el, _recent: null }, nf);
    if (base == null || !p.hist.length) continue;
    const re = { ...el, _recent: model.recentMinutes(p.hist, 5) };
    const recent = model.nativeXP(re, nf), last = p.pts.slice(-3);
    scored.push({ gw, y: r.total_points, played: r.minutes > 0, base, recent, form: last.reduce((a, b) => a + b, 0) / last.length,
      pb: model.minutesModel({ ...el, _recent: null }, gp).pAppear, pr: model.minutesModel(re, gp).pAppear });
  }
  const seen = new Set(), wkBy = new Map();
  for (const r of wk) {
    const p = P[r.id]; for (const k of SUM) p.s[k] += r[k];
    const h = wkBy.get(r.id) || { round: gw, starts: 0, minutes: 0 }; h.starts += r.starts; h.minutes += r.minutes; wkBy.set(r.id, h);
    p.pts.push(r.total_points);
    const k = r.team + '|' + r.fx; if (!seen.has(k)) { seen.add(k); teamGames[r.team] = (teamGames[r.team] || 0) + 1; }
  }
  for (const [id, h] of wkBy) P[id].hist.push(h);
}

const rank = (v) => { const o = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]), r = []; 
  for (let i = 0; i < o.length;) { let j = i; while (j < o.length && o[j][0] === o[i][0]) j++; for (let k = i; k < j; k++) r[o[k][1]] = (i + j - 1) / 2; i = j; } return r; };
const corr = (x, y) => { const a = rank(x), b = rank(y), m = (a.length - 1) / 2; let n = 0, u = 0, v = 0;
  a.forEach((p, i) => { n += (p - m) * (b[i] - m); u += (p - m) ** 2; v += (b[i] - m) ** 2; }); return n / Math.sqrt(u * v); };
const top = (g, k) => [...g].sort((a, b) => b[k] - a[k]).slice(0, 10).reduce((s, r) => s + r.y, 0) / 10;
const gws = [...new Set(scored.map((r) => r.gw))].map((g) => scored.filter((r) => r.gw === g)).filter((g) => g.length >= 20);
const ae = (k) => (r) => Math.abs(r[k] - r.y), by = { block: (r) => r.gw };
const show = (label, a, b, f = () => true) => { const d = pairedDelta(scored.filter(f), { ...by, a, b }); console.log(`  ${label.padEnd(34)} ${describe(d)}  ${d.meanA.toFixed(3)} -> ${d.meanB.toFixed(3)}`); };
console.log(`• recent minutes for the whole pool, ${season}, n=${scored.length}, ${gws.length} GWs, deadline flags, club games`);
show('1 MAE all, base -> recent', ae('base'), ae('recent'));
show('2 MAE when he played', ae('base'), ae('recent'), (r) => r.played);
for (const [label, fn] of [['3 rank correlation per GW', (g, k) => corr(g.map((r) => r[k]), g.map((r) => r.y))], ['4 top-ten points per player', top]]) {
  const d = meanOfBlocks(gws.map((g) => fn(g, 'recent') - fn(g, 'base'))), avg = (k) => gws.reduce((s, g) => s + fn(g, k), 0) / gws.length;
  console.log(`  ${label.padEnd(34)} ${describe(d, { lowerIsBetter: false })}  ${avg('base').toFixed(3)} -> ${avg('recent').toFixed(3)}`);
}
console.log('  context, not part of the pass mark:');
show('MAE when he did not play', ae('base'), ae('recent'), (r) => !r.played);
show('MAE all, form -> live (base)', ae('form'), ae('base'));
show('MAE all, form -> recent', ae('form'), ae('recent'));
show('Brier, will he appear', (r) => (r.pb - r.played) ** 2, (r) => (r.pr - r.played) ** 2);
/* The live app mixes the two: 'recent' for the linked squad, 'base' for the
   pool he is compared with. How far apart are they on the same player? */
const mean = (f, k) => { const g = scored.filter(f); return g.reduce((s, r) => s + k(r), 0) / g.length; };
for (const [l, f] of [['projected 4+', (r) => r.base >= 4], ['projected 3 to 4', (r) => r.base >= 3 && r.base < 4], ['projected under 3', (r) => r.base < 3]]) {
  console.log(`  mixing gap, ${l.padEnd(18)} n=${String(scored.filter(f).length).padStart(5)}  recent minus base ${mean(f, (r) => r.recent - r.base).toFixed(3)}, actual minus base ${mean(f, (r) => r.y - r.base).toFixed(3)}, actual minus recent ${mean(f, (r) => r.y - r.recent).toFixed(3)}, gap over 0.5 for ${(100 * mean(f, (r) => Math.abs(r.recent - r.base) > 0.5 ? 1 : 0)).toFixed(0)}%`);
}

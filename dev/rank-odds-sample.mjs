/*
 * Rank odds, step 1: a stratified sample of FPL managers and their season
 * histories, for dev/backtest-rank-odds.mjs.
 *
 * WHY STRATIFIED, AND WHY THE WEIGHTS MATTER. Sampling managers by their
 * rank today picks them on the very outcome the backtest grades ("did he
 * finish inside the top 10k?"). That is only honest if every rank band is
 * sampled with a known probability, so each manager can carry a weight of
 * (managers in his band) / (managers sampled from it). Weighted, the sample
 * stands for the whole game again (Horvitz-Thompson). The bands meet at the
 * cut-offs the feature reports (1k, 10k, 100k, 1M) so there are managers
 * close to every line at every gameweek, which is also what rebuilding past
 * cut-offs needs.
 *
 * What it keeps: per gameweek points, total, overall rank and hits, plus
 * chips. No names and no team names; entry ids stay in the local cache only
 * (dev/.rank-odds-cache/, git-ignored), never in a committed file.
 *
 * Polite to the official API: one request at a time, a pause between them.
 *
 * Run: node dev/rank-odds-sample.mjs [--per 45] [--seed 7]
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'dev', '.rank-odds-cache');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? Number(process.argv[i + 1]) : d; };
const PER = arg('per', 45);
const SEED = arg('seed', 7);
const UA = 'Mozilla/5.0 (compatible; GameweekEdge/1.0; +https://gameweekedge.co.uk)';
const API = 'https://fantasy.premierleague.com/api/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function mulberry32(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const rnd = mulberry32(SEED);

async function get(path, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(API + path, { headers: { 'User-Agent': UA } });
      if (r.ok) return r.json();
      if (r.status === 404) return null;
    } catch (_) { /* retry */ }
    await sleep(1500 * (i + 1));
  }
  throw new Error('FPL API kept failing for ' + path);
}

const boot = await get('bootstrap-static/');
const total = boot.total_players;
const events = boot.events.map((e) => ({ id: e.id, finished: e.finished, average: e.average_entry_score }));
const EDGES = [1, 1000, 3000, 10000, 30000, 100000, 300000, 1000000, 2000000, 4000000, 8000000, total + 1];

mkdirSync(CACHE, { recursive: true });
const managers = [];
const strata = [];
for (let s = 0; s < EDGES.length - 1; s++) {
  const lo = EDGES[s], hi = EDGES[s + 1] - 1;
  const firstPage = Math.ceil(lo / 50), lastPage = Math.ceil(hi / 50);
  const pagesWanted = Math.ceil(PER / 5);
  const picked = new Map();
  let guard = 0;
  while (picked.size < PER && guard++ < pagesWanted * 4) {
    const page = firstPage + Math.floor(rnd() * (lastPage - firstPage + 1));
    const d = await get('leagues-classic/314/standings/?page_standings=' + page);
    await sleep(250);
    const rows = ((d && d.standings && d.standings.results) || []).filter((r) => r.rank >= lo && r.rank <= hi);
    for (let k = 0; k < 5 && rows.length && picked.size < PER; k++) {
      const r = rows.splice(Math.floor(rnd() * rows.length), 1)[0];
      if (!picked.has(r.entry)) picked.set(r.entry, r.rank);
    }
  }
  strata.push({ lo, hi, size: hi - lo + 1, sampled: picked.size });
  for (const [entry, rankNow] of picked) {
    const file = join(CACHE, entry + '.json');
    let h = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
    if (!h) { h = await get('entry/' + entry + '/history/'); await sleep(250); writeFileSync(file, JSON.stringify(h)); }
    if (!h || !Array.isArray(h.current)) continue;
    managers.push({
      stratum: s, rankNow,
      gws: h.current.map((g) => ({ gw: g.event, pts: g.points, total: g.total_points, rank: g.overall_rank, hits: g.event_transfers_cost })),
      chips: (h.chips || []).map((c) => ({ name: c.name, gw: c.event })),
    });
  }
  console.log('band ' + lo + '-' + hi + ': ' + picked.size + ' managers');
}

const out = { built: new Date().toISOString(), total_players: total, events, strata, managers };
writeFileSync(join(CACHE, 'sample.json'), JSON.stringify(out));
console.log('saved ' + managers.length + ' managers to dev/.rank-odds-cache/sample.json');

#!/usr/bin/env node
/*
 * Record the official overall rank lines once per settled gameweek.
 *
 * The rank odds card (index.html, hydrateRankOdds) shows Pro readers how
 * their odds moved week by week. That needs the points total at the top 1k,
 * 10k, 100k and 1M after every past gameweek, and FPL only ever serves the
 * standings as they are NOW. So this runs on a schedule
 * (.github/workflows/rank-odds-lines.yml), reads the four lines while they
 * are stable, and commits them to data/rank-odds-lines.json, which the site
 * serves at /data/rank-odds-lines.json.
 *
 * WHEN IT WRITES. Only between a gameweek settling (finished and
 * data_checked, so bonus is in) and the next deadline. After that deadline
 * the standings start moving with the next gameweek's points, and a line
 * read then would mix two gameweeks. Each gameweek is written once and never
 * rewritten: the first stable reading is the record.
 *
 * SEASONS. Keyed by the date of GW1's deadline, the same key the page uses,
 * so a new season starts a new block and never inherits old lines.
 *
 * What it keeps: four totals and a timestamp per gameweek. No managers.
 *
 * Run: node scripts/rank-odds/record-lines.mjs   (FPL_API_BASE overrides the proxy)
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, fetchJson } from '../record/lib.mjs';

const require = createRequire(import.meta.url);
const { lineFromStandings, standingsPage, LINES } = require(join(ROOT, 'lib/rank-odds.js'));
export const FILE = process.env.RANK_LINES_FILE || join(ROOT, 'data', 'rank-odds-lines.json');
const OVERALL = 314; // FPL's Overall league: every manager, ranked

export const seasonKey = (events) => String((events[0] || {}).deadline_time || '').slice(0, 10);

/*
 * Pure: which gameweek to record now, or why not. events is bootstrap's
 * events[]; file is the parsed data file (or null).
 */
export function planRecord(events, file, now = Date.now()) {
  if (!Array.isArray(events) || !events.length) return { gw: null, why: 'no gameweeks in the feed' };
  const settled = events.filter((e) => e.finished && e.data_checked).map((e) => e.id);
  if (!settled.length) return { gw: null, why: 'no gameweek has settled yet' };
  const gw = Math.max(...settled);
  const next = events.find((e) => e.id === gw + 1);
  if (next && Date.parse(next.deadline_time) <= now) {
    return { gw: null, why: 'GW' + (gw + 1) + ' has started, so the standings are moving; GW' + gw + ' can no longer be read cleanly' };
  }
  const season = seasonKey(events);
  const have = file && file.seasons && file.seasons[season] && file.seasons[season][gw];
  if (have) return { gw: null, why: 'GW' + gw + ' is already recorded' };
  return { gw, season };
}

/* Pure: add one gameweek's lines to the file, never overwriting. */
export function addLines(file, season, gw, lines, at) {
  const out = file && file.seasons ? JSON.parse(JSON.stringify(file)) : { seasons: {} };
  out.about = 'Official FPL overall-league totals at ranks 1k, 10k, 100k and 1M, read once after each gameweek settled. Written by scripts/rank-odds/record-lines.mjs. Read by the rank odds card.';
  out.seasons[season] = out.seasons[season] || {};
  if (out.seasons[season][gw]) return out;
  out.seasons[season][gw] = Object.assign({}, lines, { at });
  return out;
}

async function main() {
  const boot = await fetchJson('bootstrap-static/');
  const file = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : null;
  const plan = planRecord(boot.events, file);
  if (!plan.gw) { console.log('Nothing to record: ' + plan.why + '.'); return; }
  const lines = {};
  for (const R of LINES) {
    const d = await fetchJson('leagues-classic/' + OVERALL + '/standings/?page_standings=' + standingsPage(R));
    const T = lineFromStandings(d && d.standings && d.standings.results, R);
    if (!Number.isFinite(T)) throw new Error('No total for the top ' + R + ' line: the standings feed changed shape or came back empty.');
    lines[R] = T;
  }
  // A line further down the table can never be higher than one above it.
  for (let i = 1; i < LINES.length; i++) {
    if (lines[LINES[i]] > lines[LINES[i - 1]]) throw new Error('Lines out of order: ' + JSON.stringify(lines));
  }
  writeFileSync(FILE, JSON.stringify(addLines(file, plan.season, plan.gw, lines, new Date().toISOString()), null, 2) + '\n');
  console.log('Recorded GW' + plan.gw + ' lines: ' + LINES.map((R) => R + ' = ' + lines[R]).join(', '));
}

if (import.meta.url === 'file://' + process.argv[1]) {
  main().catch((e) => { console.error(e.message || e); process.exit(1); });
}

/*
 * Rival checks, the commands the weekly Claude session runs.
 *
 *   node scripts/rivals/run.mjs snapshot --source scoutics --in /tmp/s.json [--raw]
 *   node scripts/rivals/run.mjs grade
 *   node scripts/rivals/run.mjs check --pens p.json --their-prices t.json --our-prices o.json
 *   node scripts/rivals/run.mjs efl --cha c.json --eng1 l1.json --eng2 l2.json
 *
 * Raw rival numbers go to RIVALS_DIR, a checkout of the PRIVATE repo
 * gameweek-edge-rivals (default: a sibling folder). The only file written
 * into this public repo is data/rival-grades.json: totals, aliases, no
 * rival player numbers.
 *
 * Env: RIVALS_DIR, FPL_API_BASE (default the site's proxy), RIVAL_GRADES_FILE,
 * RIVALS_NOW (ms, tests only), EFL_ROUNDS_DIR.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchJson } from '../record/lib.mjs';
import {
  seasonKey, nextEvent, checkSnapshot, universeXp, livePoints, gradeOne, aliasFor,
  emptyGrades, addGrades, penaltyCheck, priceCheck, eflCheck,
  ROW_ADAPTERS, fcFromTool, FC_DIVISION, pensFromTool, theirPricesFromTool, ourPricesFromTool,
} from './lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RIVALS_DIR = process.env.RIVALS_DIR || join(ROOT, '..', 'gameweek-edge-rivals');
const GRADES = process.env.RIVAL_GRADES_FILE || join(ROOT, 'data', 'rival-grades.json');
const LEDGER = process.env.FPL_LEDGER_DIR || join(ROOT, 'data', 'record');
const EFL_ROUNDS = process.env.EFL_ROUNDS_DIR || join(ROOT, 'efl', 'data', 'rounds');
const NOW = process.env.RIVALS_NOW ? Number(process.env.RIVALS_NOW) : Date.now();

const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : null; };
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const pad = (n) => String(n).padStart(2, '0');
const say = (s) => console.log(s);

async function boot() {
  const b = await fetchJson('bootstrap-static/');
  return { b, season: seasonKey(b.events), ev: nextEvent(b.events, NOW) };
}

async function snapshot() {
  const source = arg('source'), inp = arg('in');
  if (!source || !inp) throw new Error('snapshot needs --source and --in');
  const { season, ev } = await boot();
  /* --raw: the file holds the connector's answer (or a list of answers)
     exactly as it came, and the adapter for that source reads it. */
  let raw = readJson(inp);
  if (process.argv.includes('--raw')) {
    const adapt = ROW_ADAPTERS[source];
    if (!adapt) throw new Error('no adapter for ' + source);
    raw = { gw: ev && ev.id, rows: adapt(raw, ev && ev.id) };
  }
  const snap = { source, gw: raw.gw, rows: raw.rows };
  const errs = checkSnapshot(snap, ev, NOW);
  if (errs.length) { say('✗ not saved: ' + errs.join('; ')); process.exit(2); }
  const dir = join(RIVALS_DIR, season, 'gw-' + pad(ev.id));
  const file = join(dir, source + '.json');
  if (existsSync(file)) { say('· already saved: ' + file + ' (snapshots are never overwritten)'); return; }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify({
    source, gw: ev.id, deadline: ev.deadline_time, capturedAt: new Date(NOW).toISOString(),
    hoursBeforeDeadline: Math.round((Date.parse(ev.deadline_time) - NOW) / 36e3) / 100,
    rows: raw.rows.map((r) => ({ id: r.id, proj: r.proj })),
  }, null, 1) + '\n');
  say('✓ saved ' + raw.rows.length + ' rows for GW' + ev.id + ' → ' + file);
}

async function grade() {
  const { b, season } = await boot();
  const aliasesFile = join(RIVALS_DIR, 'aliases.json');
  const aliases = existsSync(aliasesFile) ? readJson(aliasesFile) : {};
  const sdir = join(RIVALS_DIR, season);
  if (!existsSync(sdir)) { say('· nothing saved for season ' + season); return; }
  let grades = existsSync(GRADES) ? readJson(GRADES) : emptyGrades();
  let wrote = 0;
  for (const d of readdirSync(sdir).filter((x) => /^gw-\d+$/.test(x)).sort()) {
    const gw = Number(d.slice(3));
    const ev = b.events.find((e) => e.id === gw);
    if (!ev || !ev.finished || !ev.data_checked) { say('· GW' + gw + ' not settled yet'); continue; }
    if (grades.seasons[season] && grades.seasons[season].gws[gw]) continue;
    const lf = join(LEDGER, 'gw-' + pad(gw) + '.json');
    const ours = existsSync(lf) ? universeXp(readJson(lf)) : null;
    if (!ours || !ours.size) { say('✗ GW' + gw + ': the ledger has no frozen universe, so ours cannot be graded'); continue; }
    const actual = livePoints(await fetchJson('event/' + gw + '/live/'));
    const models = {};
    for (const f of readdirSync(join(sdir, d)).filter((x) => x.endsWith('.json'))) {
      const snap = readJson(join(sdir, d, f));
      const a = aliasFor(aliases, snap.source);
      if (!a) { say('· ' + snap.source + ' has no alias in aliases.json, left out'); continue; }
      models[a] = gradeOne(snap, ours, actual);
      say('· GW' + gw + ' model ' + a + ': ' + JSON.stringify(models[a]));
    }
    if (!Object.keys(models).length) continue;
    const r = addGrades(grades, season, gw, models, new Date(NOW).toISOString());
    grades = r.file; if (r.added) wrote++;
  }
  if (wrote) { writeFileSync(GRADES, JSON.stringify(grades, null, 1) + '\n'); say('✓ graded ' + wrote + ' gameweek(s) → ' + GRADES); }
  else say('· nothing new to grade');
}

async function check() {
  const { b, season, ev } = await boot();
  if (!ev) throw new Error('no upcoming deadline');
  /* Inputs are the connectors' answers as saved, or rows already shaped. */
  const asPens = (x) => (Array.isArray(x) ? x : pensFromTool(x));
  const asTheirs = (x) => (Array.isArray(x) ? x : theirPricesFromTool(x));
  const asOurs = (x) => (Array.isArray(x) ? x : ourPricesFromTool(x, b.elements, b.teams));
  const pens = arg('pens') ? penaltyCheck(asPens(readJson(arg('pens'))), b.elements, b.teams) : null;
  const prices = arg('their-prices') && arg('our-prices')
    ? priceCheck(asTheirs(readJson(arg('their-prices'))), asOurs(readJson(arg('our-prices')))) : null;
  const L = ['# Spot-check, GW' + ev.id, '', 'Run ' + new Date(NOW).toISOString() + '. Deadline ' + ev.deadline_time + '.',
    'Ours: FPL penalties_order and the Gameweek Edge price model. Theirs: fplcopilot. Nothing was changed.', ''];
  if (pens) {
    L.push('## Penalty takers (' + pens.length + ' to look at)');
    pens.forEach((p) => L.push('- ' + p.team + ': ' + p.issue + (p.ours ? ', ours ' + p.ours : '') + (p.theirs ? ', theirs ' + p.theirs : '')));
    if (!pens.length) L.push('- None. Every first choice matches.');
    L.push('');
  }
  if (prices) {
    L.push('## Price calls of 80% or more');
    L.push('- Agree: ' + prices.agree.length);
    prices.clash.forEach((c) => L.push('- CLASH ' + (c.name || c.id) + ': they say ' + c.dir + ' ' + Math.abs(c.pct) + '%, we say ' + c.ourDir + ' ' + c.ourProb + '%'));
    if (prices.onlyTheirs.length) L.push('- Only they call: ' + prices.onlyTheirs.map((r) => (r.name || r.id) + ' ' + r.dir).join(', '));
    if (prices.onlyOurs.length) L.push('- Only we call: ' + prices.onlyOurs.map((r) => (r.name || r.id) + ' ' + r.dir).join(', '));
    L.push('');
  }
  const dir = join(RIVALS_DIR, season, 'gw-' + pad(ev.id));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'checks.md'), L.join('\n') + '\n');
  say(L.join('\n'));
}

async function efl() {
  /* --in: one file already shaped {cha, eng1, eng2}. Or --cha/--eng1/--eng2:
     each Football Charts get_fixtures answer saved as it came. */
  const fc = arg('in') ? readJson(arg('in')) : {};
  for (const k of Object.values(FC_DIVISION)) if (arg(k)) fc[k] = fcFromTool(readJson(arg(k)));
  const files = existsSync(EFL_ROUNDS) ? readdirSync(EFL_ROUNDS).filter((f) => /^round-\d+\.json$/.test(f)) : [];
  const rounds = files.map((f) => readJson(join(EFL_ROUNDS, f)))
    .filter((r) => r.lockoutAt && Date.parse(r.lockoutAt) > NOW)
    .sort((a, c) => Date.parse(a.lockoutAt) - Date.parse(c.lockoutAt));
  const round = rounds[0];
  if (!round) { say('· no recorded EFL round still to lock, nothing to check'); return; }
  const r = eflCheck(round, fc);
  const L = ['# Fantasy EFL check, round ' + round.round, '', 'Run ' + new Date(NOW).toISOString() + '. Lock ' + round.lockoutAt + '.',
    'Ours: the recorded picks. Theirs: Football Charts match probabilities (personal-use data, never published).', '',
    '## Flags (' + r.flags.length + ')', ...(r.flags.length ? r.flags.map((f) => '- ' + f) : ['- None']), '',
    '## Checked', ...r.seen.map((x) => '- ' + x.kind + ' ' + x.name + ': win ' + Math.round(x.win * 100) + '%, goals for ' +
      x.scored.toFixed(2) + ', against ' + x.conc.toFixed(2))];
  if (r.missing.length) L.push('', '## Not found in their fixtures', ...r.missing.map((m) => '- ' + m));
  const season = String(round.lockoutAt).slice(0, 4);
  const dir = join(RIVALS_DIR, 'efl', season);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'round-' + pad(round.round) + '.md'), L.join('\n') + '\n');
  say(L.join('\n'));
}

const cmd = process.argv[2];
const run = { snapshot, grade, check, efl }[cmd];
if (!run) { console.error('usage: run.mjs snapshot|grade|check|efl'); process.exit(1); }
run().catch((e) => { console.error('✗ ' + e.message); process.exit(3); });

/*
 * P14: what an unplayed match in a player's history does to the minutes model.
 *
 * Mid-gameweek, FPL lists the coming match in element-summary history with
 * 0 minutes. This grades the shipping minutes model on 2025-26 (a season the
 * weights never saw) with such a row on the end of every history ("live"),
 * and with playedHistory taking it out ("fixed"). Recent form is the plain
 * share of the last five played matches. The pass mark is in
 * docs/MODELLING.md and was written before the first run.
 *
 *   node dev/backtest-unplayed.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { loadRows, examples, rowLoss } from './minutes-data.mjs';
import { pairedDelta, verdict, describe } from '../scripts/confidence.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SEASON = '2025-26';
const path = join(ROOT, 'dev', 'fixtures', 'vaastav', SEASON, 'minutes.sample.csv');
const flagsPath = join(ROOT, 'dev', 'fixtures', 'flags', SEASON + '.json');
if (!existsSync(path)) { console.log('• unplayed-match backtest: no fixture, skipping.'); process.exit(0); }
const { buildModel } = createRequire(import.meta.url)(join(ROOT, 'netlify', 'functions', 'log-predictions.js'));
const M = buildModel(readFileSync(join(ROOT, 'index.html'), 'utf8'));

/* examples() hands the raw history to this, so each row keeps it. */
const keep = (hist) => hist;
const ex = examples(loadRows(path), keep, existsSync(flagsPath) ? JSON.parse(readFileSync(flagsPath, 'utf8')) : null)
  .filter((e) => e.el._recent);
const NEXT = { id: 9999, finished: false, finished_provisional: false };
const phantom = { round: 99, fixture: NEXT.id, starts: 0, minutes: 0 };
let failures = 0;
const ok = (c, label) => { if (c) console.log('  ok  ' + label); else { failures++; console.error('  ✗ ' + label); } };
const run = (e, hist) => M.minutesModel({ ...e.el, _recent: M.recentMinutes(hist, 5) }, e.gp, null);
const mean = (h, f) => h.reduce((s, r) => s + (f(r) ? 1 : 0), 0) / h.length;

const rows = ex.map((e) => {
  const hist = e.el._recent, mid = hist.concat(phantom);
  const now = run(e, hist), live = run(e, mid), fixed = run(e, M.playedHistory(mid, [NEXT]));
  const clean = run(e, M.playedHistory(hist, [NEXT]));
  return { gw: e.gw, y: e.y, live, fixed, same: JSON.stringify(now) === JSON.stringify(clean),
    form: { pStart: mean(hist, (r) => r.starts > 0), pAppear: mean(hist, (r) => r.minutes > 0), p60: mean(hist, (r) => r.minutes >= 60) } };
});
console.log(`• P14 unplayed matches, ${SEASON}, n=${rows.length}`);
for (const [t, k] of [['start', 'pStart'], ['app', 'pAppear'], ['p60', 'p60']]) {
  const L = (r, who) => rowLoss(r[who][k], r.y[t]).brier;
  const avg = (who) => (rows.reduce((s, r) => s + L(r, who), 0) / rows.length).toFixed(4);
  const d = (who) => pairedDelta(rows, { block: (r) => r.gw, a: (r) => L(r, who), b: (r) => L(r, 'fixed') });
  const dl = d('live'), df = d('form');
  console.log(`  ${t}: Brier live ${avg('live')}, form ${avg('form')}, fixed ${avg('fixed')}`);
  ok(verdict(dl) === 'better', `${t}: fixed against live ${describe(dl, { digits: 4 })}`);
  ok(verdict(df) !== 'worse', `${t}: fixed against recent form ${describe(df, { digits: 4 })}`);
}
ok(rows.every((r) => r.same), 'with no unplayed row, every forecast is exactly as before');
console.log(failures ? `\n${failures} check(s) failed` : '\nchecks passed');
process.exit(failures ? 1 : 0);

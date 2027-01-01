#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════
   GAMEWEEK EDGE — ownership for gameweeks recorded before we saved it.

   The ledger began saving ownership in January 2027. For the gameweeks
   before that, this reads two published facts from FPL Core Insights and
   writes data/record/owned-backfill.json. It adds evidence beside the
   ledger and never touches a pick or a projection.

   WHICH FILE HOLDS WHICH OWNERSHIP. Core Insights saves gameweek N after
   it has been played, when managers have already bought the scorers. The
   file for gameweek N-1 is the one from before N's deadline. Checked on
   gameweeks 5 to 10 against deadline counts from the vaastav archive: the
   N-1 file put 2 players on the wrong side of 5%, the N file 29.

   POINTS are checked against the XI points the ledger took from the
   official feed. One disagreement and nothing is written.

     node scripts/record/backfill-owned.mjs --dir <folder of gwN.csv>
     node scripts/record/backfill-owned.mjs            # downloads them
   ═══════════════════════════════════════════════════════════ */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEDGER_DIR, readLedger } from './lib.mjs';
import { OWNED_MIN, recordedOwnership } from './owned.mjs';

const BASE = 'https://raw.githubusercontent.com/olbauday/FPL-Core-Insights/main/data/2026-2027/By%20Gameweek';
const at = process.argv.indexOf('--dir');
const DIR = at > -1 ? process.argv[at + 1] : null;

async function load(gw) {
  let text;
  if (DIR) text = readFileSync(join(DIR, `gw${gw}.csv`), 'utf8');
  else {
    const res = await fetch(`${BASE}/GW${gw}/playerstats.csv`);
    if (!res.ok) throw new Error(`gameweek ${gw} answered ${res.status}`);
    text = await res.text();
  }
  /* Only three columns are wanted. All sit before any quoted free text, and
     a row whose id is not a whole number is a wrapped line of that text. */
  const [head, ...lines] = text.split(/\r?\n/);
  const cols = head.split(',');
  const iId = cols.indexOf('id'), iOwn = cols.indexOf('selected_by_percent'), iPts = cols.indexOf('event_points');
  if (Math.min(iId, iOwn, iPts) < 0) throw new Error(`gameweek ${gw}: a column is missing`);
  if (cols.slice(0, Math.max(iOwn, iPts)).some((c) => /news|name/.test(c))) throw new Error(`gameweek ${gw}: the columns have moved`);
  const own = {}, points = {};
  for (const l of lines) {
    const f = l.split(',');
    if (!/^\d+(\.0)?$/.test(f[iId])) continue;
    const id = String(Number(f[iId]));
    own[id] = Number(f[iOwn]); points[id] = Number(f[iPts]);
  }
  if (Object.keys(own).length < 300) throw new Error(`gameweek ${gw}: only ${Object.keys(own).length} players`);
  return { own, points };
}

const gws = {};
for (const e of await readLedger()) {
  if (recordedOwnership(e)) continue;
  const { own } = await load(e.gw - 1);
  const ids = e.universe.rows.map((r) => String(r[0])).filter((id) => own[id] >= OWNED_MIN);
  const row = { own: Object.fromEntries(ids.map((id) => [id, own[id]])) };
  if (e.result) {
    const { points } = await load(e.gw);
    for (const p of e.result.totw.players) {
      if (points[p.id] !== p.points) throw new Error(`gameweek ${e.gw}: player ${p.id} has ${points[p.id]} here and ${p.points} in the ledger`);
    }
    row.points = Object.fromEntries(ids.filter((id) => Number.isFinite(points[id])).map((id) => [id, points[id]]));
  }
  gws[e.gw] = row;
  console.log(`✓ Gameweek ${e.gw}: ${ids.length} players owned by ${OWNED_MIN}% or more with a projection`);
}
writeFileSync(join(LEDGER_DIR, 'owned-backfill.json'), `${JSON.stringify({
  about: 'Ownership before the deadline and points, for gameweeks recorded before the ledger saved ownership. Added afterwards; no projection or pick is here or was changed.',
  source: 'FPL Core Insights (github.com/olbauday/FPL-Core-Insights). Ownership for gameweek N is from its file for gameweek N-1.',
  builtAt: new Date().toISOString(), gws
})}\n`);

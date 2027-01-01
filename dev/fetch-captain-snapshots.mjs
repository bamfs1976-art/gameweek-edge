/*
 * The FPL feed as it stood before each deadline, for the captain backtest.
 *
 *   git clone --filter=blob:none --no-checkout https://github.com/Randdalf/fplcache.git <dir>
 *   node dev/fetch-captain-snapshots.mjs <dir> 2022-23 2023-24 ...
 *
 * For each gameweek: the last snapshot before the deadline printed in the
 * snapshot itself, if it is under two days old. Keeps only what the model
 * reads. Adds the season's fixtures from the vaastav archive.
 * Writes dev/fixtures/captain/<season>.json (large, gitignored).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [dir, ...seasons] = process.argv.slice(2);
const git = (...a) => execFileSync('git', ['-C', dir, ...a], { maxBuffer: 1 << 28 });
const snaps = git('ls-tree', '-r', '--name-only', 'HEAD', 'cache').toString().split('\n').map((f) => {
  const m = f.match(/cache\/(\d{4})\/(\d{1,2})\/(\d{1,2})\/(\d{2})(\d{2})\.json\.xz$/);
  return m ? { f, t: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) } : null;
}).filter(Boolean).sort((a, b) => a.t - b.t);
const read = (f) => JSON.parse(execFileSync('xz', ['-dc'], { input: git('show', 'HEAD:' + f), maxBuffer: 1 << 28 }).toString());
const KEEP = ['id', 'web_name', 'team', 'element_type', 'status', 'chance_of_playing_next_round', 'ep_next', 'form', 'points_per_game', 'selected_by_percent',
  'minutes', 'starts', 'expected_goals', 'expected_goals_per_90', 'expected_assists_per_90', 'expected_goal_involvements_per_90', 'expected_goals_conceded_per_90',
  'defensive_contribution_per_90', 'goals_scored', 'assists', 'bonus', 'saves', 'yellow_cards', 'red_cards', 'own_goals', 'penalties_missed', 'penalties_order', 'total_points', 'now_cost'];

for (const season of seasons) {
  const y = +season.slice(0, 4);
  /* Any late snapshot of the season prints every deadline. */
  const late = snaps.filter((s) => s.t < Math.min(Date.UTC(y + 1, 4, 20), Date.now())).pop();
  const events = read(late.f).events;
  const res = await fetch(`https://raw.githubusercontent.com/vaastav/Fantasy-Premier-League/master/data/${season}/fixtures.csv`);
  if (!res.ok) throw new Error(`${season} fixtures answered ${res.status}`);
  const [h, ...ls] = (await res.text()).split(/\r?\n/).filter(Boolean);
  const cols = h.split(',');
  const fixtures = ls.map((l) => { const c = l.split(','); return Object.fromEntries(cols.map((k, i) => [k, c[i]])); })
    .filter((f) => f.event && f.kickoff_time).map((f) => ({ id: +f.id, event: Math.round(+f.event), kickoff_time: f.kickoff_time, team_h: +f.team_h, team_a: +f.team_a,
      team_h_score: f.team_h_score === '' ? null : +f.team_h_score, team_a_score: f.team_a_score === '' ? null : +f.team_a_score,
      team_h_difficulty: +f.team_h_difficulty, team_a_difficulty: +f.team_a_difficulty }));
  const gws = {};
  for (const ev of events) {
    const dl = Date.parse(ev.deadline_time);
    if (!(dl < Date.now())) continue;
    const s = snaps.filter((x) => x.t <= dl).pop();
    if (!s || dl - s.t > 2 * 864e5) { console.log(`  ${season} GW${ev.id}: no snapshot within two days, skipped`); continue; }
    const b = read(s.f), next = b.events.find((e) => e.is_next);
    if (!next || next.id !== ev.id) { console.log(`  ${season} GW${ev.id}: the snapshot is for gameweek ${next && next.id}, skipped`); continue; }
    gws[ev.id] = { at: new Date(s.t).toISOString(), deadline: ev.deadline_time,
      teams: b.teams.map((t) => ({ id: t.id, name: t.name, short_name: t.short_name })),
      elements: b.elements.filter((e) => e.element_type >= 3 && e.element_type <= 4).map((e) => Object.fromEntries(KEEP.filter((k) => e[k] != null).map((k) => [k, e[k]]))) };
  }
  mkdirSync(join(ROOT, 'dev/fixtures/captain'), { recursive: true });
  writeFileSync(join(ROOT, 'dev/fixtures/captain', season + '.json'), JSON.stringify({ source: 'fplcache and vaastav', fixtures, gws }));
  console.log(`✓ ${season}: ${Object.keys(gws).length} gameweeks, ${fixtures.length} fixtures`);
}

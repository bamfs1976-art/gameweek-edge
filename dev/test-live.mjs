/*
 * Live matchday maths: auto-subs, live totals, the live rank estimate,
 * rank impact and the head-to-head swing.
 *
 * Every live screen reads these helpers, so these checks pin FPL's rules:
 *   - a starter comes off only once he cannot play (0 minutes, team done);
 *   - the bench is tried in order, goalkeeper for goalkeeper;
 *   - the lineup keeps 3 defenders and 1 forward, or the next bench player
 *     is tried;
 *   - a bench player still to play is reserved and reported as pending;
 *   - the vice-captain takes the armband (x2 or x3) once he has played;
 *   - Bench Boost and weeks FPL has already ruled on are left alone;
 *   - double gameweeks: a team is done only when every fixture is over.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFn } from './extract.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');

let passes = 0, fails = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log('  ✗ ' + msg); } };
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

const names = ['fixtureOver', 'teamGwFixtures', 'playerGwDone', 'gwStatusByTeam', 'applyAutoSubs',
  'projectAutoSubs', 'liveSquadTotal', 'normCdf', 'normInv', 'estLiveRank', 'fieldGwEstimate',
  'rankImpact', 'fieldEoEst', 'h2hSwing', 'liveWithProv'];
const L = new Function(names.map((n) => extractFn(html, n)).join('\n') + '\nreturn {' + names.join(',') + '};')();

/* ── A squad. Positions 1-11 start, 12 is the bench keeper, 13-15 the
   outfield bench in order. Types: 1 GK, 2 DEF, 3 MID, 4 FWD. ───────── */
const TYPE = { 1: 1, 2: 2, 3: 2, 4: 2, 5: 3, 6: 3, 7: 3, 8: 3, 9: 3, 10: 4, 11: 4, 12: 1, 13: 2, 14: 3, 15: 4 };
const squad = (over = {}) => ({
  active_chip: null, automatic_subs: [], entry_history: { event_transfers_cost: 0 },
  picks: Array.from({ length: 15 }, (_, i) => ({
    element: i + 1, position: i + 1, multiplier: i < 11 ? (i === 9 ? 2 : 1) : 0,
    is_captain: i === 9, is_vice_captain: i === 5,
  })),
  ...over,
});
/* Everyone has played 90 and is done unless told otherwise. */
const ctxOf = (mins = {}, done = {}) => ({
  type: (id) => TYPE[id],
  mins: (id) => (id in mins ? mins[id] : 90),
  done: (id) => (id in done ? done[id] : true),
});
const mult = (res, id) => res.picks.picks.find((p) => p.element === id).multiplier;
const pos = (res, id) => res.picks.picks.find((p) => p.element === id).position;

console.log('\n• live: projected auto-subs follow FPL\'s rules');
{
  const none = L.projectAutoSubs(squad(), ctxOf());
  ok(none.subs.length === 0 && none.pending.length === 0 && !none.capSwap, 'everyone played: no subs');

  /* A midfielder blanks: the first outfield bench player (a DEF) comes on. */
  const r = L.projectAutoSubs(squad(), ctxOf({ 7: 0 }));
  ok(r.subs.length === 1 && r.subs[0].out === 7 && r.subs[0].in === 13, 'first outfield bench player replaces a non-playing MID');
  ok(mult(r, 7) === 0 && mult(r, 13) === 1, 'the starter stops counting and the sub counts once');
  ok(pos(r, 13) === 7 && pos(r, 7) === 13, 'the two swap positions, as FPL leaves them');

  /* Still to play: no sub yet. */
  const wait = L.projectAutoSubs(squad(), ctxOf({ 7: 0 }, { 7: false }));
  ok(wait.subs.length === 0 && wait.pending.length === 0, 'a starter whose match is still to come is not subbed');

  /* Bench player 1 did not play: skip to bench 2. */
  const skip = L.projectAutoSubs(squad(), ctxOf({ 7: 0, 13: 0 }));
  ok(skip.subs.length === 1 && skip.subs[0].in === 14, 'a bench player done on 0 minutes is skipped');

  /* Bench player 1 still to play: reserved, pending, later bench untouched. */
  const pend = L.projectAutoSubs(squad(), ctxOf({ 7: 0, 13: 0 }, { 13: false }));
  ok(pend.subs.length === 0 && pend.pending.length === 1 && pend.pending[0].in === 13, 'a bench player still to play is reserved as pending');
  ok(mult(pend, 13) === 0 && mult(pend, 7) === 1, 'pending changes no multiplier');
  const pend2 = L.projectAutoSubs(squad(), ctxOf({ 7: 0, 8: 0, 13: 0 }, { 13: false }));
  ok(pend2.pending.length === 1 && pend2.subs.length === 1 && pend2.subs[0].out === 8 && pend2.subs[0].in === 14,
    'the second absent starter takes the NEXT bench player, not the reserved one');

  /* Goalkeeper for goalkeeper only. */
  const gk = L.projectAutoSubs(squad(), ctxOf({ 1: 0 }));
  ok(gk.subs.length === 1 && gk.subs[0].in === 12, 'the bench keeper replaces the keeper');
  const gk2 = L.projectAutoSubs(squad(), ctxOf({ 1: 0, 12: 0 }));
  ok(gk2.subs.length === 0, 'no outfield player goes in goal');
  const out2 = L.projectAutoSubs(squad(), ctxOf({ 7: 0, 13: 0, 14: 0, 15: 0 }));
  ok(out2.subs.length === 0, 'the bench keeper never replaces an outfield player');

  /* Formation: 3 DEF minimum. Starting 3 DEF, a DEF blanks, bench order MID first. */
  const threeBack = squad();
  /* Make bench order MID(14), DEF(13), FWD(15) by giving 14 position 13. */
  threeBack.picks.find((p) => p.element === 13).position = 14;
  threeBack.picks.find((p) => p.element === 14).position = 13;
  const f = L.projectAutoSubs(threeBack, ctxOf({ 2: 0 }));
  ok(f.subs.length === 1 && f.subs[0].in === 13, 'a DEF blank with 3 at the back skips the MID and brings on the DEF');

  /* Formation: 1 FWD minimum. Make a 4-5-1 by turning player 11 into a DEF. */
  const TYPE2 = { ...TYPE, 11: 2 };
  const ctx2 = (mins = {}) => ({ type: (id) => TYPE2[id], mins: (id) => (id in mins ? mins[id] : 90), done: () => true });
  const oneUp = L.projectAutoSubs(squad(), ctx2({ 10: 0 }));
  ok(oneUp.subs.length === 1 && oneUp.subs[0].in === 15, 'the lone FWD blanks: the bench FWD comes on past DEF and MID');

  /* A blank team: no fixture, so done from the start. */
  const T = L.teamGwFixtures([{ event: 5, team_h: 1, team_a: 2, started: true, finished: true }], 5);
  ok(L.playerGwDone(T, 3) === true, 'a team with no fixture is done (a blank)');
  ok(L.playerGwDone(T, 1) === true, 'a team whose only match is over is done');
}

console.log('\n• live: captaincy passes to the vice');
{
  const c = L.projectAutoSubs(squad(), ctxOf({ 10: 0 }));
  ok(c.capSwap && c.capSwap.to === 6 && !c.capSwap.pending, 'the vice takes the armband when the captain did not play');
  ok(mult(c, 6) === 2, 'the vice counts double');
  ok(mult(c, 10) === 0, 'the captain is then subbed off like any starter');
  const tc = squad({ active_chip: '3xc' });
  tc.picks.find((p) => p.element === 10).multiplier = 3;
  const c3 = L.projectAutoSubs(tc, ctxOf({ 10: 0 }));
  ok(mult(c3, 6) === 3, 'under a Triple Captain the vice counts triple');
  const cp = L.projectAutoSubs(squad(), ctxOf({ 10: 0, 6: 0 }, { 6: false }));
  ok(cp.capSwap && cp.capSwap.pending && mult(cp, 6) === 1, 'a vice still to play makes the swap pending');
  const cn = L.projectAutoSubs(squad(), ctxOf({ 10: 0, 6: 0 }));
  ok(!cn.capSwap && mult(cn, 6) === 0, 'neither played: no captain, and the vice is subbed too');
  const cw = L.projectAutoSubs(squad(), ctxOf({ 10: 0 }, { 10: false }));
  ok(!cw.capSwap && mult(cw, 10) === 2, 'a captain still to play keeps the armband');
}

console.log('\n• live: weeks the projection must leave alone');
{
  const bb = squad({ active_chip: 'bboost' });
  bb.picks.forEach((p) => { p.multiplier = p.is_captain ? 2 : 1; });
  const r = L.projectAutoSubs(bb, ctxOf({ 7: 0 }));
  ok(r.subs.length === 0 && mult(r, 13) === 1, 'Bench Boost: nothing to project, the bench already counts');
  const ruled = squad({ automatic_subs: [{ element_in: 13, element_out: 7 }] });
  const r2 = L.projectAutoSubs(ruled, ctxOf({ 7: 0 }));
  ok(r2.subs.length === 0, 'FPL has ruled: no second projection on top');
  const src = squad();
  L.projectAutoSubs(src, ctxOf({ 7: 0 }));
  ok(src.picks.find((p) => p.element === 7).multiplier === 1, 'the input picks are not mutated');
  ok(L.projectAutoSubs(null, ctxOf()).subs.length === 0, 'no picks: no crash');
}

console.log('\n• live: double gameweeks');
{
  const fx = [
    { event: 7, team_h: 1, team_a: 2, started: true, finished: true },
    { event: 7, team_h: 3, team_a: 1, started: false, finished: false },
  ];
  const T = L.teamGwFixtures(fx, 7);
  ok(T[1].n === 2 && T[1].over === 1, 'a double counts both fixtures');
  ok(L.playerGwDone(T, 1) === false, 'one match over and one to come is NOT done');
  ok(L.playerGwDone(T, 2) === true, 'the single-fixture opponent is done');
  const S = L.gwStatusByTeam({ cur: { id: 7 } }, fx);
  ok(S[1].started === true && S[1].finished === false, 'gwStatusByTeam: started, not finished, in a double');
  ok(S[2].finished === true, 'gwStatusByTeam: single fixture over is finished');
}

console.log('\n• live: the squad total');
{
  const p = squad({ entry_history: { event_transfers_cost: 4 } });
  const pts = (id) => ({ 10: 8, 5: 2 }[id] ?? 1);
  const t = L.liveSquadTotal(p.picks, pts, (id) => (id === 10 ? 3 : 0), 4);
  /* XI: 9 players at 1 + MID(5) 2 + captain 8x2 = 9 - 1 + 2 + 16 → let us count:
     ids 1-11 except 5 and 10 are 1 each (9 players), 5 is 2, 10 is 8 x2. */
  ok(t.raw === 9 + 2 + 16, 'raw points: counting picks times multiplier (' + t.raw + ')');
  ok(t.prov === 6, 'provisional bonus is multiplied by the armband');
  ok(t.total === 27 + 6 - 4, 'total: raw plus provisional, less the hit');
  ok(t.counting === 11, 'the bench does not count');
  const unk = L.liveSquadTotal(p.picks, (id) => (id === 3 ? null : 1), () => 0, 0);
  ok(unk.known === 10 && unk.counting === 11, 'a player missing from the feed is unknown, not zero');
}

console.log('\n• live: estimated live overall rank');
{
  ok(near(L.normInv(0.5), 0, 1e-9), 'normInv(0.5) = 0');
  ok(near(L.normInv(0.975), 1.959964, 1e-5), 'normInv(0.975) = 1.96');
  ok(near(L.normInv(0.01), -2.326348, 1e-5), 'normInv(0.01) = -2.33');
  for (const p of [0.001, 0.1, 0.3, 0.7, 0.95]) ok(near(L.normCdf(L.normInv(p)), p, 2e-4), 'normCdf undoes normInv at ' + p);

  const base = { players: 10_000_000, prevRank: 500_000, prevTotal: 820, fieldMean: 760, gwsDone: 15, myGw: 50, fieldGw: 50 };
  const same = L.estLiveRank(base);
  ok(Math.abs(same.rank - 500_000) <= 1, 'equal points to the field keeps the rank (' + same.rank + ')');
  const up = L.estLiveRank({ ...base, myGw: 70 });
  const down = L.estLiveRank({ ...base, myGw: 30 });
  ok(up.rank < 500_000 && up.move > 0, 'more points than the field moves you up');
  ok(down.rank > 500_000 && down.move < 0, 'fewer moves you down');
  const more = L.estLiveRank({ ...base, myGw: 90 });
  ok(more.rank < up.rank, 'more points, higher rank (monotonic)');
  ok(L.estLiveRank({ ...base, prevRank: 0 }) === null, 'no previous rank: no estimate');
  ok(L.estLiveRank({ ...base, gwsDone: 0 }) === null, 'gameweek 1: no estimate');
  const mid = L.estLiveRank({ ...base, prevRank: 5_000_000, prevTotal: 760 });
  ok(mid.fallback === true, 'at the middle of the field the spread falls back to the per-gameweek rule');
  ok(mid.rank >= 1 && mid.rank <= base.players, 'the estimate stays inside the field');
  const top = L.estLiveRank({ ...base, prevRank: 1, myGw: 200 });
  ok(top.rank === 1, 'rank never goes below 1');
  /* Near the middle a swing moves more managers than at the top. */
  const midUp = L.estLiveRank({ ...base, prevRank: 5_000_000, prevTotal: 760, myGw: 60 });
  const topUp = L.estLiveRank({ ...base, prevRank: 10_000, prevTotal: 980, myGw: 60 });
  ok(midUp.move > topUp.move, 'the same swing moves you further in the packed middle');
}

console.log('\n• live: the field\'s gameweek score');
{
  const els = [{ id: 1, selected_by_percent: '60.0' }, { id: 2, selected_by_percent: '10.0' }];
  const pts = (id) => ({ 1: 10, 2: 5 }[id]);
  const fpl = L.fieldGwEstimate(els, pts, () => 0, 1, 48);
  ok(fpl.value === 48 && fpl.source === 'fpl', 'FPL\'s own average wins once published');
  const est = L.fieldGwEstimate(els, pts, () => 0, 1, 0);
  /* 0.6*(11/15)*10 + 0.6*10 + 0.1*(11/15)*5 = 4.4 + 6 + 0.3667 = 10.77 */
  ok(est.source === 'estimate' && near(est.value, 10.8, 0.05), 'ownership estimate with the captain counted twice (' + est.value + ')');
  ok(near(L.fieldEoEst(els[0], 1), 0.6 * 11 / 15 + 0.6), 'field EO of the most-captained player');
  ok(near(L.fieldEoEst(els[1], 1), 0.1 * 11 / 15), 'field EO of anyone else');
}

console.log('\n• live: who is hurting my rank');
{
  const rows = L.rankImpact([
    { id: 1, pts: 10, mine: 0, field: 0.6 },
    { id: 2, pts: 10, mine: 1, field: 1.4 },
    { id: 3, pts: 6, mine: 2, field: 0.5 },
    { id: 4, pts: 0, mine: 0, field: 0.9 },
    { id: 5, pts: 4, mine: 1, field: 1 },
  ]);
  const by = Object.fromEntries(rows.map((r) => [r.id, r.impact]));
  ok(by[1] === -6, 'a 60%-owned player you lack, on 10: -6');
  ok(by[2] === -4, 'an owned but uncaptained favourite on 10 still costs 4');
  ok(by[3] === 9, 'your captain the field lacks, on 6: +9');
  ok(!(4 in by), 'a player on 0 points moves nobody');
  ok(!(5 in by), 'a player you hold at the field\'s rate moves nobody');
}

console.log('\n• live: head-to-head swing');
{
  const pts = (id) => ({ 1: 10, 2: 6, 3: 2, 4: 0 }[id] ?? 0);
  const rows = L.h2hSwing({ 1: 2, 2: 1, 4: 1 }, { 1: 1, 3: 1, 2: 1 }, pts);
  const by = Object.fromEntries(rows.map((r) => [r.id, r.net]));
  ok(!(2 in by), 'a player both field at x1 cancels out');
  ok(by[1] === 10, 'your captain against their x1: +10');
  ok(by[3] === -2, 'their differential: -2');
  ok(4 in by && by[4] === 0, 'a differential still to score is listed at 0');
  ok(rows[0].id === 1, 'largest swing first');
  const sum = rows.reduce((s, r) => s + r.net, 0);
  ok(sum === (10 * 2 + 6 + 0) - (10 + 2 + 6), 'the swings add up to the score difference');
}

console.log('\n• live: provisional bonus folded into the feed');
{
  const live = { elements: [{ id: 1, stats: { total_points: 5 } }, { id: 2, stats: { total_points: 2 } }] };
  const out = L.liveWithProv(live, { 1: 3 });
  ok(out.elements[0].stats.total_points === 8 && out.elements[0].stats.prov_bonus === 3, 'provisional bonus added and marked');
  ok(out.elements[1] === live.elements[1], 'untouched rows are the same objects');
  ok(live.elements[0].stats.total_points === 5, 'the cached feed is not mutated');
  ok(L.liveWithProv(live, {}) === live, 'no provisional bonus: same feed back');
  const obj = L.liveWithProv({ elements: { 7: { stats: { total_points: 1 } } } }, { 7: 2 });
  ok(obj.elements[7].stats.total_points === 3, 'object-shaped feed is handled too');
}

console.log('\n' + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);

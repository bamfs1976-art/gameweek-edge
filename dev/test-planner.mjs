/*
 * Planner maths: selling prices, purchase prices from the transfer history,
 * free transfers, hits, chip rules, Free Hit reverts and solver confidence.
 *
 * These pin FPL's rules as the planner and the solvers use them:
 *   - you keep half of a rise (the live sell-on fee), rounded down to £0.1m,
 *     and take all of a fall;
 *   - the price paid is the latest transfer in, Free Hit weeks ignored;
 *   - a player since GW1 was bought at the season's start price, a later
 *     starter's first squad is unknown and estimated;
 *   - a transfer beyond the free ones costs 4 points, free transfers bank
 *     to a cap of 5, Wildcard and Free Hit keep them;
 *   - each chip once per half of the season;
 *   - a Free Hit squad reverts the next week, selling prices included.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractArrayConst, extractFn } from './extract.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');

let passes = 0, fails = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log('  ✗ ' + msg); } };

const names = ['TP_CHIPS', 'TP_HORIZON', 'TP_FT_MAX', 'TP_HIT', 'TP_HALF_GWS', 'tpHalf', 'tpChipLabel',
  'tpChipAvailable', 'bestXI', 'tpBestXI', 'tpEvaluate', 'sellingPrice', 'purchasePrices', 'sellSummary',
  'saleSquad', 'normCdf', 'MOVE_SD_PER_GW', 'moveConfidence', 'freeTransfers', 'TP_FREE_DRAFTS'];
const line = (n) => { const i = html.indexOf('const ' + n + '='); if (i < 0) throw new Error('const not found: ' + n); return html.slice(i, html.indexOf('\n', i)); };
const src = (n) => (n === 'TP_CHIPS' ? extractArrayConst(html, n) : /^[A-Z_]+$/.test(n) ? line(n) : extractFn(html, n));
const P = new Function(names.map(src).join('\n') + '\nreturn {' + names.join(',') + '};')();

console.log('\n• planner: selling price follows the game rule');
{
  ok(P.sellingPrice(50, 50) === 50, 'no change: sells at the price paid');
  ok(P.sellingPrice(50, 51) === 50, '+0.1m rise: half of 0.1 rounds down to nothing');
  ok(P.sellingPrice(50, 52) === 51, '+0.2m rise: keep 0.1m');
  ok(P.sellingPrice(50, 53) === 51, '+0.3m rise: keep 0.1m (1.5 rounds down)');
  ok(P.sellingPrice(100, 107) === 103, '+0.7m rise: keep 0.3m');
  ok(P.sellingPrice(80, 77) === 77, 'a fall is taken in full');
  ok(P.sellingPrice(null, 65) === 65, 'unknown purchase price: sells at today\'s');
  ok(P.sellingPrice(50, 54, 0.25) === 53, 'the sell-on fee is read, not assumed: 25% fee keeps 0.3 of 0.4');
  ok(P.sellingPrice(50, 54, 7) === 52, 'a nonsense fee falls back to half');
}

console.log('\n• planner: purchase prices come from the transfer history');
{
  const els = {
    1: { now_cost: 60, cost_change_start: 3 }, // since GW1, bought at 5.7
    2: { now_cost: 80, cost_change_start: -2 }, // since GW1, fell from 8.2
    3: { now_cost: 105, cost_change_start: 5 }, // bought in GW4 at 10.1
    4: { now_cost: 70, cost_change_start: 0 }, // bought twice, latest at 6.6
    5: { now_cost: 90, cost_change_start: 4 }, // only ever "bought" in a Free Hit week
  };
  const trs = [
    { element_in: 3, element_in_cost: 101, event: 4, time: '2026-09-20T10:00:00Z' },
    { element_in: 4, element_in_cost: 64, event: 3, time: '2026-09-13T10:00:00Z' },
    { element_in: 4, element_in_cost: 66, event: 6, time: '2026-10-04T10:00:00Z' },
    { element_in: 5, element_in_cost: 88, event: 7, time: '2026-10-18T10:00:00Z' },
  ];
  const chips = [{ name: 'freehit', event: 7 }];
  const pp = P.purchasePrices([1, 2, 3, 4, 5], trs, els, { fee: 0.5, chips, startGw: 1 });
  ok(pp[1].buy === 57 && pp[1].sell === 58 && pp[1].source === 'start' && !pp[1].estimate, 'GW1 player: start price 5.7, now 6.0, sells 5.8');
  ok(pp[2].buy === 82 && pp[2].sell === 80 && !pp[2].estimate, 'GW1 player who fell: sells at today\'s 8.0');
  ok(pp[3].buy === 101 && pp[3].sell === 103 && pp[3].source === 'transfer', 'bought at 10.1, now 10.5: sells 10.3');
  ok(pp[4].buy === 66 && pp[4].sell === 68, 'the latest transfer in wins: bought at 6.6, sells 6.8');
  ok(pp[5].source === 'start' && pp[5].buy === 86, 'a Free Hit week transfer is ignored');

  const late = P.purchasePrices([1, 3], trs, els, { fee: 0.5, startGw: 5 });
  ok(late[1].estimate && late[1].sell === 60 && late[1].source === 'unknown', 'team started in GW5: first-squad player is estimated at today\'s price');
  ok(!late[3].estimate && late[3].sell === 103, 'a later transfer is still exact for a late starter');

  const failed = P.purchasePrices([1, 3], null, els, { fee: 0.5, startGw: 1 });
  ok(failed[1].estimate && failed[3].estimate && failed[3].sell === 105, 'history failed to load: every price is an estimate at today\'s');

  const sum = P.sellSummary(pp);
  ok(sum.n === 5 && sum.exact === 5 && sum.estimate === 0, 'summary counts exact prices');
  ok(sum.gap === (60 - 58) + 0 + (105 - 103) + (70 - 68) + (90 - 88), 'summary gap is market minus selling value');

  const sq = P.saleSquad([{ id: 3, now_cost: 105, team: 1 }, { id: 2, now_cost: 80, team: 2 }], pp);
  ok(sq[0].now_cost === 103 && sq[0]._now === 105 && sq[0]._sale, 'sale squad carries the selling price on now_cost');
  ok(sq[1].now_cost === 80 && !sq[1]._sale, 'unchanged price: the same element back');
}

/* A tiny world for the plan engine: 15 players, 4 per club cap irrelevant
   (each a different club), 2 GK, 5 DEF, 5 MID, 3 FWD, plus spares. */
const POS = { 1: 1, 2: 1, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 3, 9: 3, 10: 3, 11: 3, 12: 3, 13: 4, 14: 4, 15: 4, 20: 3, 21: 3, 22: 4 };
const PRICE = { 3: 50, 20: 60, 21: 45, 22: 70, 9: 80, 13: 90 };
const XP = { 20: 6, 21: 4, 22: 7 };
const ctx = (over = {}) => ({
  gws: [10, 11, 12],
  xp: (id) => (XP[id] != null ? XP[id] : 3),
  price: (id) => PRICE[id] || 50,
  pos: (id) => POS[id],
  team: (id) => id,
  used: [],
  ...over,
});
const base = () => ({ squad: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], bank: 10, ft: 1, gws: {} });

console.log('\n• planner: hits and free transfers');
{
  const p = base();
  p.gws[10] = { transfers: [{ out: 8, in: 20 }, { out: 9, in: 21 }] };
  const ev = P.tpEvaluate(p, ctx());
  ok(ev.rows[0].hit === 4 && ev.hits === 4, 'two moves on one free transfer: one hit, 4 points');
  ok(ev.rows[0].ftAfter === 0 && ev.rows[1].ft === 1, 'spent to zero, then one free transfer next week');

  const roll = base();
  const ev2 = P.tpEvaluate(roll, ctx({ gws: [10, 11, 12, 13, 14, 15, 16] }));
  ok(ev2.rows.map((r) => r.ft).join(',') === '1,2,3,4,5,5,5', 'free transfers bank one a week to a cap of 5');

  const wc = base();
  wc.ft = 2;
  wc.gws[10] = { chip: 'wildcard', transfers: [{ out: 8, in: 20 }, { out: 9, in: 21 }, { out: 13, in: 22 }] };
  const ev3 = P.tpEvaluate(wc, ctx());
  ok(ev3.rows[0].hit === 0 && ev3.rows[0].ftAfter === 2 && ev3.rows[1].ft === 3, 'Wildcard: no hit and the free transfers are kept');
}

console.log('\n• planner: selling prices move the bank');
{
  const sellAt = { 9: 76 }; // bought at 7.2, now 8.0: sells 7.6
  const p = base();
  p.gws[10] = { transfers: [{ out: 9, in: 20 }] };
  const ev = P.tpEvaluate(p, ctx({ sell: (id) => (sellAt[id] != null ? sellAt[id] : PRICE[id] || 50) }));
  ok(ev.rows[0].bank === 10 + 76 - 60, 'bank gains the selling price, not the market price');
  ok(ev.rows[0].moves[0].sale === 76 && ev.rows[0].moves[0].cost === 60, 'the move records both prices');

  /* Bought inside the plan, sold later: at the price paid, today's. */
  const p2 = base();
  p2.gws[10] = { transfers: [{ out: 8, in: 20 }] };
  p2.gws[11] = { transfers: [{ out: 20, in: 21 }] };
  const ev2 = P.tpEvaluate(p2, ctx({ sell: () => 1 }));
  ok(ev2.rows[1].moves[0].sale === 60, 'a player bought inside the plan sells at what he cost');

  const noSell = P.tpEvaluate(p, ctx());
  ok(noSell.rows[0].bank === 10 + 80 - 60, 'without selling prices the market price is used (old behaviour)');
  ok(ev.rows[0].value < noSell.rows[0].value, 'selling value is below market value when a player has risen');
}

console.log('\n• planner: chip rules');
{
  ok(P.tpHalf(19) === 1 && P.tpHalf(20) === 2, 'GW19 is the first half, GW20 the second');
  const used = [{ name: 'bboost', event: 5 }];
  ok(!P.tpChipAvailable('bboost', 12, used, []), 'Bench Boost used in GW5 is gone for the first half');
  ok(P.tpChipAvailable('bboost', 24, used, []), 'and comes back in the second half');
  ok(!P.tpChipAvailable('3xc', 14, [], [{ gw: 12, chip: '3xc' }]), 'a chip planned for another week of the half blocks this one');
  ok(P.tpChipAvailable('3xc', 22, [], [{ gw: 12, chip: '3xc' }]), 'a first-half plan does not block the second half');

  const p = base();
  p.gws[10] = { chip: 'bboost' };
  p.gws[11] = { chip: 'bboost' };
  const ev = P.tpEvaluate(p, ctx());
  ok(ev.rows[0].warnings.length > 0 && ev.rows[1].warnings.length > 0, 'two Bench Boosts in one half: both weeks warn');
  ok(ev.rows[0].benchPts === 12, 'Bench Boost counts the four bench players (4 × 3)');

  const tc = base();
  tc.gws[10] = { chip: '3xc', captain: 13 };
  const ev2 = P.tpEvaluate(tc, ctx());
  ok(ev2.rows[0].capPts === 6, 'Triple Captain adds two extra captain scores (2 × 3)');
}

console.log('\n• planner: Free Hit reverts the squad, bank and selling prices');
{
  const sellAt = { 9: 76 };
  const p = base();
  p.gws[10] = { chip: 'freehit', transfers: [{ out: 9, in: 20 }, { out: 8, in: 21 }] };
  p.gws[11] = { transfers: [{ out: 9, in: 20 }] };
  const ev = P.tpEvaluate(p, ctx({ sell: (id) => (sellAt[id] != null ? sellAt[id] : PRICE[id] || 50) }));
  ok(ev.rows[0].hit === 0, 'Free Hit week: no hit');
  ok(ev.rows[1].squad.indexOf(8) >= 0, 'the week after, the old squad is back');
  ok(ev.rows[1].moves[0].sale === 76, 'and the reverted player still sells at his own selling price');
  ok(ev.rows[1].bank === 10 + 76 - 60, 'the bank is the pre-Free Hit bank plus the new move');
}

console.log('\n• planner: free transfers from the published history');
{
  const H = (rows, chips = []) => ({ current: rows.map(([event, t, c]) => ({ event, event_transfers: t, event_transfers_cost: c })), chips });
  const f = P.freeTransfers(H([[1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 1, 0]]), 5);
  ok(f.ft === 3 && f.verified, 'rolled twice then used one: 3 free transfers, verified');
  const hit = P.freeTransfers(H([[1, 0, 0], [2, 2, 4]]), 5);
  ok(hit.ft === 1 && hit.verified, 'a hit week drains to zero, plus one');
  const bad = P.freeTransfers(H([[1, 0, 0], [2, 1, 4]]), 5);
  ok(!bad.verified, 'a hit FPL charged inside the allowance marks the count unverified');
}

console.log('\n• planner: solver confidence');
{
  ok(P.moveConfidence(0, 6) === 50, 'no margin: a coin flip');
  ok(P.moveConfidence(10, 6) >= 90, 'a 10-point edge over six weeks: high');
  ok(P.moveConfidence(2, 6) < 70, 'a 2-point edge over six weeks: not high');
  ok(P.moveConfidence(2, 1) > P.moveConfidence(2, 6), 'the same edge is surer over a shorter horizon');
  ok(P.moveConfidence(-50, 3) === 1 && P.moveConfidence(500, 3) === 99, 'clamped to 1-99');
}

console.log('\n• planner: free tier keeps two plans');
ok(P.TP_FREE_DRAFTS >= 2, 'free readers keep at least two plans on the device');

console.log('\n' + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);

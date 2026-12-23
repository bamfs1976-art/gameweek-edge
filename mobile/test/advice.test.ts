import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { mock, test } from 'node:test';
import { advise, countdown, nextDeadline, priceBoard, targets } from '../src/data/advice.ts';
import { plan, type Model, type TeamPicks } from '../src/data/load.ts';
import type { Engine, GameweekEvent, Player } from '../src/engine/types.ts';

const engine: Engine = createRequire(import.meta.url)('../src/engine/generated.js');
const json = (n: string) => JSON.parse(readFileSync(new URL(`../../dev/fixtures/fpl-mock-${n}.json`, import.meta.url), 'utf8'));
/* The saved season's deadlines are in August 2026, and a locked gameweek is left out by the clock. */
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-08-15T20:00:00Z') });
const make = (): Model => {
  const fixtures = json('fixtures'), index = engine.makeIndex(json('bootstrap'), fixtures, null);
  return { index, fixtures, ...plan(engine, index, fixtures), savedAt: 0, stale: false };
};
const squadOf = (m: Model, ids: number[], bank = 0): TeamPicks => ({
  gameweek: 1, savedAt: 0, stale: false, bank, pricesKnown: true, prices: engine.purchasePrices(ids, null, m.index.els, {}),
  picks: { picks: ids.map((element, i) => ({ element, position: i + 1, is_captain: i === 0, is_vice_captain: i === 1 })) },
});
const ids = () => json('picks').picks.map((p: { element: number }) => p.element) as number[];

test('without a team: league captains, no transfer advice', () => {
  const a = advise(engine, make(), undefined);
  assert.equal(a.own, false); assert.equal(a.move, undefined); assert.equal(a.captain.picks.length, 3); assert.deepEqual(a.flagged, []);
});

test('a move is affordable, like for like, new to the squad and never sells the captain pick', () => {
  const m = make(), owned = ids(), a = advise(engine, m, squadOf(m, owned, 500));
  assert.ok(a.move && a.frame, 'half a squad of cash buys an upgrade');
  assert.equal(a.move.out.element_type, a.move.cand.element_type);
  assert.ok(!owned.includes(a.move.cand.id) && owned.includes(a.move.out.id));
  assert.ok(a.frame.affordable && a.move.gain >= 1.5);
  assert.ok(!a.captain.picks.slice(0, 2).some((p) => p.el.id === a.move!.out.id));
});

test('nothing affordable is better: hold, with no invented move', () => {
  const m = make(), owned = ids();
  m.index.elements.forEach((e) => { if (!owned.includes(e.id)) e.now_cost = 9999; });
  const a = advise(engine, m, squadOf(m, owned));
  assert.equal(a.move, null); assert.equal(a.frame, null);
});

test('injured, banned, doubtful and departed players are all flagged, bench included', () => {
  const m = make(), owned = ids();
  ['i', 's', 'd', 'u', 'n'].forEach((st, k) => { m.index.els[owned[k === 4 ? 14 : k]].status = st; });
  assert.equal(advise(engine, m, squadOf(m, owned)).flagged.length, 5);
});

test('a gameweek past its deadline is never planned for, whoever has played', () => {
  const m = make(), gw = m.gameweek!;
  assert.equal(gw, 2);
  let n = 0;
  const live = m.fixtures.map((f) => (f.event === gw && n++ < 5 ? { ...f, started: true, finished: true, finished_provisional: true, team_h_score: 1, team_a_score: 0 } : f));
  const p = plan(engine, m.index, live);
  assert.equal(p.gameweek, 3);
  assert.ok(Object.values(p.next).every((f) => f!.event === 3), 'every captain is judged on the next match he can play');
  assert.ok(Object.values(p.horizon).every((h) => h![0].event === 3), 'every club is summed from the same gameweek');
});

test('after the last deadline there is nothing left to advise', () => {
  const m = make(), over = { ...m, ...plan(engine, m.index, m.fixtures.map((f) => ({ ...f, started: true }))) };
  assert.equal(over.gameweek, null);
  const a = advise(engine, over, squadOf(over, ids(), 500));
  assert.deepEqual(a.captain.picks, []); assert.equal(a.move, undefined);
  assert.deepEqual(targets(engine, over, 3, 8), []);
});

test('targets: right position, available, unowned, best first', () => {
  const m = make(), all = targets(engine, m, 3, 8), without = targets(engine, m, 3, 8, new Set([all[0].el.id]));
  assert.equal(all.length, 8);
  all.forEach((t, i) => { assert.equal(t.el.element_type, 3); assert.equal(t.el.status, 'a'); if (i) assert.ok(all[i - 1].points >= t.points); });
  assert.equal(without[0].el.id, all[1].el.id);
});

test('prices: FPL figure leads when published, locked players drop out, else our estimate', () => {
  const m = make(), now = Date.parse('2026-12-21T12:00:00Z');
  const els = m.index.elements as (Player & Record<string, unknown>)[], [a, b, c, d] = els;
  els.forEach((e) => { delete e.price_change_percent; delete e.price_change_projections; delete e.price_change_locked_until; });
  Object.assign(a, { transfers_in_event: 900000 }); Object.assign(b, { transfers_out_event: 900000 });
  const estimate = priceBoard(engine, m, now, 5);
  assert.equal(estimate.official, false);
  assert.deepEqual([estimate.rises[0].el.id, estimate.falls[0].el.id], [a.id, b.id]);
  assert.equal(estimate.rises[0].label, 'Very likely to rise');
  a.price_change_percent = '40'; a.price_change_projections = [{ offset: 1, projected_percent: '120' }];
  b.price_change_percent = '-95'; c.price_change_percent = '99'; c.price_change_locked_until = '2026-12-25T00:00:00Z'; d.price_change_percent = '0';
  m.index.raw.game_config = { settings: { price_change_deadlines: ['2026-12-20T23:00:00Z', '2026-12-22T23:00:00Z', '2026-12-21T23:00:00Z'] } };
  const p = priceBoard(engine, m, now, 5);
  assert.equal(p.official, true);
  assert.deepEqual(p.rises.map((r) => [r.el.id, r.label, r.figure]), [[a.id, 'Very likely to rise', '40%']]);
  assert.deepEqual(p.falls.map((r) => [r.el.id, r.label]), [[b.id, 'Likely to fall']]);
  assert.equal(p.nextChange, Date.parse('2026-12-21T23:00:00Z'));
});

test('deadline: moves on when one passes and ends with the season', () => {
  const ev = [{ id: 2, deadline_time: '2026-12-30T18:30:00Z' }, { id: 1, deadline_time: '2026-12-26T11:00:00Z' }] as GameweekEvent[];
  const first = Date.parse(ev[1].deadline_time);
  assert.equal(nextDeadline(ev, first - 1)?.gameweek, 1);
  assert.equal(nextDeadline(ev, first)?.gameweek, 2);
  assert.equal(nextDeadline(ev, Date.parse('2027-06-01')), null);
});

test('countdown reads well at every distance and never goes below zero', () => {
  const min = 60e3;
  assert.equal(countdown((4 * 1440 + 14 * 60 + 5) * min).short, '4d 14h');
  assert.equal(countdown((1440 + 60) * min).spoken, '1 day 1 hour');
  assert.equal(countdown(125 * min).short, '2h 5m');
  assert.equal(countdown(9 * min).short, '9m');
  assert.equal(countdown(20e3).short, 'Under 1m');
  assert.equal(countdown(-5000).short, 'Under 1m');
});

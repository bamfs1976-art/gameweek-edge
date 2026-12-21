import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { anyMatchOn, liveView, matchEvents, matchState, type LiveData } from '../src/data/live.ts';
import type { Model } from '../src/data/load.ts';
import type { Engine, Fixture } from '../src/engine/types.ts';

const engine: Engine = createRequire(import.meta.url)('../src/engine/generated.js');
const json = (n: string) => JSON.parse(readFileSync(new URL(`../../dev/fixtures/fpl-mock-${n}.json`, import.meta.url), 'utf8'));
const NOW = Date.parse('2026-12-26T16:00:00Z'), H = 3600e3, iso = (ms: number) => new Date(ms).toISOString();
const fx = (o: Partial<Fixture>): Fixture => ({ id: 1, event: 9, team_h: 1, team_a: 2, kickoff_time: iso(NOW - H), finished: false, started: true, minutes: 55, team_h_score: 0, team_a_score: 0, ...o });

/* A legal squad, one player a club where possible, with each test setting the football. */
function scene(set: (id: number, team: number) => { minutes?: number; total_points?: number }, fixtures: (teams: number[]) => Fixture[], history: LiveData['history'] = null) {
  const boot = json('bootstrap'), index = engine.makeIndex(boot, json('fixtures'), null);
  const by = (t: number, n: number) => index.elements.filter((e) => e.element_type === t).slice(0, n);
  const [g, d, m, f] = [by(1, 2), by(2, 5), by(3, 5), by(4, 3)];
  const xi = [g[0], ...d.slice(0, 4), ...m.slice(0, 4), ...f.slice(0, 2)], bench = [g[1], m[4], d[4], f[2]];
  const all = [...xi, ...bench];
  index.cur = { ...index.cur, id: 9, finished: false, average_entry_score: 40 };
  const picks = { picks: all.map((e, i) => ({ element: e.id, position: i + 1, is_captain: i === 9, is_vice_captain: i === 5, multiplier: i === 9 ? 2 : i < 11 ? 1 : 0 })), entry_history: { event_transfers_cost: 0 } };
  const teams = [...new Set(all.map((e) => e.team))];
  const model = { index, fixtures: [], next: {}, horizon: {}, gameweek: 9, savedAt: 0, stale: false } as unknown as Model;
  const feed = { elements: index.elements.map((e) => ({ id: e.id, stats: { total_points: 0, minutes: 0, ...set(e.id, e.team) } })) };
  return { all, model, view: (now = NOW) => liveView(engine, model, { gameweek: 9, fixtures: fixtures(teams), feed, picks, history, at: now }, now) };
}
const everyone = (o: Partial<Fixture>) => (teams: number[]) => teams.map((t, i) => fx({ id: i + 1, team_h: t, team_a: 900 + i, ...o }));

test('match state: to play, on, stoppage time, full time, postponed', () => {
  assert.deepEqual(matchState(fx({ started: false, minutes: 0, kickoff_time: iso(NOW + H) }), NOW), { phase: 'todo', minute: '' });
  assert.equal(matchState(fx({}), NOW).minute, '55′');
  assert.equal(matchState(fx({ minutes: 90 }), NOW).minute, '90+');
  assert.equal(matchState(fx({ minutes: 90, finished_provisional: true }), NOW).phase, 'over');
  assert.equal(matchState(fx({ started: null, minutes: 0, kickoff_time: null }), NOW).minute, 'Postponed');
});

test('refreshing runs from kick-off to the last whistle and at no other time', () => {
  const todo = { started: false, minutes: 0 };
  assert.equal(anyMatchOn([fx({ ...todo, kickoff_time: iso(NOW + 60e3) })], NOW), false);
  assert.equal(anyMatchOn([fx({ ...todo, kickoff_time: iso(NOW) })], NOW), true, 'before FPL marks it started');
  assert.equal(anyMatchOn([fx({ finished_provisional: true })], NOW), false);
  assert.equal(anyMatchOn([fx({ ...todo, kickoff_time: iso(NOW - 4 * H) })], NOW), false, 'never started: called off');
  assert.equal(anyMatchOn([], NOW), false);
});

test('points: captain doubled, everyone still playing, against the field average', () => {
  const s = scene(() => ({ minutes: 55, total_points: 2 }), everyone({})), v = s.view();
  assert.equal(v.on, true); assert.equal(v.finished, false);
  assert.equal(v.squad!.points, 24); assert.equal(v.squad!.average, 40); assert.equal(v.squad!.playing, 11);
  assert.equal(v.squad!.counting.find((p) => p.role === 'C')!.points, 4);
});

test('captain does not play: vice takes the armband and the bench comes on', () => {
  let cap = 0;
  const s = scene((id) => (id === cap ? { minutes: 0 } : { minutes: 90, total_points: 2 }), everyone({ minutes: 90, finished_provisional: true }));
  cap = s.all[9].id;
  const t = scene((id) => (id === cap ? { minutes: 0 } : { minutes: 90, total_points: 2 }), everyone({ minutes: 90, finished_provisional: true }));
  const q = t.view().squad!;
  assert.equal(q.counting.find((p) => p.role === 'C')!.el.id, t.all[5].id);
  assert.equal(q.counting.length, 11);
  assert.equal(q.points, 24, 'eleven twos plus the vice doubled');
  assert.equal(q.others.find((p) => p.el.id === cap)!.subbedOut, true);
  assert.equal(q.counting.filter((p) => p.subbedIn).length, 1);
});

test('two matches in a gameweek: still to play until both are over; a blank is done', () => {
  const s = scene(() => ({ minutes: 90, total_points: 1 }), (teams) => [
    fx({ id: 1, team_h: teams[0], team_a: 900, minutes: 90, finished: true }), fx({ id: 2, team_h: teams[0], team_a: 901, started: false, minutes: 0, kickoff_time: iso(NOW + 48 * H) })]);
  const q = s.view().squad!, first = s.all[0].team;
  assert.ok(q.toPlay > 0);
  q.counting.forEach((p) => assert.equal(p.phase, p.el.team === first ? 'todo' : 'over'));
});

test('rank: estimated from the last official one, official once scored, never invented', () => {
  const past = [{ event: 8, overall_rank: 500000, total_points: 480 }];
  const run = (h: LiveData['history'], pts: number, finished = false) => { const s = scene(() => ({ minutes: 90, total_points: pts }), everyone({ minutes: 90, finished: true }), h); s.model.index.cur.finished = finished; return s.view().squad!.rank; };
  const good = run({ current: past }, 8)!, bad = run({ current: past }, 0)!;
  assert.equal(good.official, false); assert.equal(good.since, 8);
  assert.ok(good.value < 500000 && good.move! > 0, 'a big score climbs'); assert.ok(bad.value > 500000 && bad.move! < 0);
  assert.deepEqual(run({ current: [...past, { event: 9, overall_rank: 450000, total_points: 540 }] }, 5, true), { value: 450000, move: 50000, since: 8, official: true });
  assert.equal(run({ current: [{ event: 9, overall_rank: 7, total_points: 60 }] }, 5, true)!.move, null, 'first gameweek: nothing to compare');
  assert.equal(run(null, 5), null); assert.equal(run({ current: [] }, 5), null);
});

test('match events name scorers, own goals and red cards', () => {
  const f = fx({ stats: [{ identifier: 'goals_scored', h: [{ element: 1, value: 2 }], a: [] }, { identifier: 'own_goals', h: [], a: [{ element: 2, value: 1 }] }, { identifier: 'red_cards', h: [{ element: 3, value: 1 }], a: [] }] });
  assert.deepEqual(matchEvents(f, (id) => `P${id}`).map((e) => `${e.side} ${e.text}`), ['h P1 ×2', 'a P2 (own goal)', 'h P3 (sent off)']);
  assert.deepEqual(matchEvents(fx({}), String), []);
});

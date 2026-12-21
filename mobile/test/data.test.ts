import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { ApiError, createApi } from '../src/data/api.ts';
import { loadCached, type Store } from '../src/data/cache.ts';
import { bootstrapFresh, findTeam, loadModel, loadPicks, type Deps } from '../src/data/load.ts';
import { parseTeamId } from '../src/data/team-id.ts';
import type { Bootstrap, Engine } from '../src/engine/types.ts';

const engine: Engine = createRequire(import.meta.url)('../src/engine/generated.js');
const json = (n: string) => JSON.parse(readFileSync(new URL(`../../dev/fixtures/fpl-mock-${n}.json`, import.meta.url), 'utf8'));
const boot: Bootstrap = json('bootstrap');
const memory = (): Store & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => { m.set(k, v); }, removeItem: async (k) => { m.delete(k); } };
};
type Answer = unknown | (() => never);
const fail = (kind: 'notfound' | 'offline' | 'server') => () => { throw new ApiError(kind, kind); };
const deps = (routes: Record<string, Answer>, store: Store = memory(), now?: () => number): Deps => ({
  engine, store, now,
  get: async (path) => {
    const a = routes[path.split('?')[0]];
    if (typeof a === 'function') return a();
    if (a === undefined) throw new ApiError('server', path);
    return a as never;
  },
});
const feeds = { 'fpl/bootstrap-static': boot, 'fpl/fixtures': json('fixtures') };

test('team ID: number, spaces and pasted links work; anything else does not', () => {
  assert.equal(parseTeamId(' 123456 '), '123456');
  assert.equal(parseTeamId('https://fantasy.premierleague.com/entry/987/event/17'), '987');
  assert.equal(parseTeamId('https://fantasy.premierleague.com/entry/987'), '987');
  for (const bad of ['', '   ', 'abc', '12a', '0', '-5', '1234567890', 'https://fantasy.premierleague.com/leagues/55/standings/c']) assert.equal(parseTeamId(bad), null, bad);
});

test('api tells "no such team" apart from "no connection" and "FPL is down"', async () => {
  const kind = async (f: typeof fetch) => { try { await createApi('x/', f)('p'); return 'ok'; } catch (e) { return (e as ApiError).kind; } };
  assert.equal(await kind(async () => new Response('{}', { status: 404 })), 'notfound');
  assert.equal(await kind(async () => new Response('', { status: 503 })), 'server');
  assert.equal(await kind(async () => new Response('<html>')), 'server');
  assert.equal(await kind(async () => { throw new TypeError('Network request failed'); }), 'offline');
  assert.equal(await kind(async () => new Response('{}')), 'ok');
});

test('cache: fresh copy reused, old copy replaced, saved copy marked stale offline', async () => {
  const store = memory(); let t = 1000, calls = 0;
  const go = (f: () => Promise<number>, force = false) => loadCached('k', 100, f, { store, now: () => t, force });
  const next = async () => ++calls;
  assert.deepEqual(await go(next), { value: 1, savedAt: 1000, stale: false });
  t = 1050; assert.equal((await go(next)).value, 1);
  assert.equal((await go(next, true)).value, 2);
  t = 2000;
  assert.deepEqual(await go(async () => fail('offline')()), { value: 2, savedAt: 1050, stale: true });
  await assert.rejects(go(async () => fail('notfound')()), { kind: 'notfound' });
  await assert.rejects(loadCached('empty', 100, async () => fail('offline')(), { store }), { kind: 'offline' });
});

test('cache: a damaged saved copy is replaced, not fatal', async () => {
  const store = memory(); store.m.set('k', '{not json');
  assert.equal((await loadCached('k', 100, async () => 7, { store })).value, 7);
});

test('player data saved before a deadline is out of date once it passes', () => {
  const d = Date.parse('2026-12-26T11:00:00Z');
  const b = { events: [{ is_next: true, deadline_time: '2026-12-26T11:00:00Z' }] } as Bootstrap;
  assert.equal(bootstrapFresh(b, d - 1000, d - 500), true);
  assert.equal(bootstrapFresh(b, d - 1000, d + 1), false);
  assert.equal(bootstrapFresh(b, d + 1000, d + 60e3), true);
  assert.equal(bootstrapFresh(b, d + 1000, d + 11 * 60e3), false);
});

test('predictions still work when every optional feed fails', async () => {
  const m = await loadModel(deps(feeds));
  assert.equal(engine.captainModel(m.index, m.next, m.index.elements, 3).picks.length, 3);
  assert.equal(m.stale, false);
});

test('no connection: saved data is shown with its own time', async () => {
  const store = memory(); let t = 5000;
  await loadModel(deps(feeds, store, () => t));
  t += 24 * 3600e3;
  const off = { 'fpl/bootstrap-static': fail('offline'), 'fpl/fixtures': fail('offline') };
  const m = await loadModel(deps(off, store, () => t));
  assert.equal(m.stale, true);
  assert.equal(m.savedAt, 5000);
  await assert.rejects(loadModel(deps(off)), { kind: 'offline' });
});

test('picks: published squad, not published yet, and no connection are three answers', async () => {
  const m = await loadModel(deps(feeds)), path = `fpl/entry/9/event/${m.index.cur.id}/picks`;
  const squad = await loadPicks(deps({ [path]: json('picks') }), '9', m);
  assert.equal(squad?.picks.picks.length, 15);
  assert.equal(squad?.pricesKnown, false, 'no transfer history: selling prices are assumed and flagged');
  assert.equal(await loadPicks(deps({ [path]: fail('notfound') }), '9', m), null);
  await assert.rejects(loadPicks(deps({ [path]: fail('offline') }), '9', m), { kind: 'offline' });
});

test('recent matches sharpen the squad, and their absence is harmless', async () => {
  const m = await loadModel(deps(feeds)), p = json('picks'), id = p.picks[0].element;
  const path = `fpl/entry/9/event/${m.index.cur.id}/picks`;
  await loadPicks(deps({ [path]: p, [`fpl/element-summary/${id}`]: { history: [{ round: 1, starts: 1, minutes: 90 }] } }), '9', m);
  assert.equal(m.index.els[id]._recent?.lastStart, 1);
  assert.equal(m.index.els[p.picks[1].element]._recent, undefined);
});

test('after a Free Hit, planning uses the squad that comes back', async () => {
  const m = await loadModel(deps(feeds)), p = json('picks');
  m.index.cur = { ...m.index.cur, id: 7 }; m.gameweek = 8;
  const routes = { 'fpl/entry/9/event/7/picks': { ...p, active_chip: 'freehit' }, 'fpl/entry/9/event/6/picks': p };
  assert.equal((await loadPicks(deps(routes), '9', m))?.gameweek, 6);
  m.gameweek = 7; /* still being played: the Free Hit squad is the real one */
  assert.equal((await loadPicks(deps(routes), '9', m))?.gameweek, 7);
});

test('finding a team returns its name, or says it does not exist', async () => {
  assert.deepEqual(await findTeam(deps({ 'fpl/entry/9': { name: 'Swans' } }), '9'), { id: '9', name: 'Swans' });
  await assert.rejects(findTeam(deps({ 'fpl/entry/9': fail('notfound') }), '9'), { kind: 'notfound' });
});

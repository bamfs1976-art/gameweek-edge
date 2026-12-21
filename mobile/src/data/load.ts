import type { Bootstrap, Engine, Fixture, ModelIndex, NextFixtures, Picks } from '../engine/types.ts';
import { ApiError, type GetJson } from './api.ts';
import { loadCached, type Store } from './cache.ts';

export interface Deps { get: GetJson; store: Store; engine: Engine; now?: () => number }
export interface Model { index: ModelIndex; next: NextFixtures; gameweek: number | null; savedAt: number; stale: boolean }
export interface Team { id: string; name: string }
export interface TeamPicks { gameweek: number; picks: Picks; savedAt: number; stale: boolean }

const MIN = 60e3, HOUR = 60 * MIN;

/* Same rule as bootStale on the website: once a deadline passes, a copy saved
   before it still names the wrong gameweek. FPL takes a few minutes to move on,
   so after the deadline the app asks again every ten minutes. */
export function bootstrapFresh(b: Bootstrap, savedAt: number, now: number): boolean {
  const next = b.events.find((e) => e.is_next);
  const deadline = next ? Date.parse(next.deadline_time) : NaN;
  if (!(deadline <= now)) return true;
  return savedAt >= deadline && now - savedAt < 10 * MIN;
}

export async function loadModel(d: Deps, force = false): Promise<Model> {
  const o = { store: d.store, now: d.now, force };
  const [boot, fixtures] = await Promise.all([
    loadCached('boot', HOUR, () => d.get<Bootstrap>('fpl/bootstrap-static'), { ...o, fresh: bootstrapFresh }),
    loadCached('fixtures', 10 * MIN, () => d.get<Fixture[]>('fpl/fixtures'), o),
  ]);
  /* Each of these sharpens the forecast. None is allowed to stop it. */
  const extra = (key: string, ttl: number, path: string) =>
    loadCached<unknown>(key, ttl, () => d.get(path, 6000), { store: d.store, now: d.now }).then((c) => c.value, () => null);
  const from = d.engine.gwAnchor(boot.value.events, fixtures.value)?.id ?? 1;
  const [coreInsights, elo, odds, euro] = await Promise.all([
    extra('core-insights', 6 * HOUR, 'core-insights'),
    extra('team-elo', 6 * HOUR, 'team-elo'),
    extra('match-odds', HOUR, 'match-odds'),
    extra('euro-' + from, 6 * HOUR, `euro-fixtures?from=${from}&n=6`),
  ]);
  const index = d.engine.makeIndex(boot.value, fixtures.value, { coreInsights, elo, odds, euro });
  return {
    index, next: d.engine.buildNextFix(index, fixtures.value), gameweek: index.upcoming?.id ?? null,
    savedAt: Math.min(boot.savedAt, fixtures.savedAt), stale: boot.stale || fixtures.stale,
  };
}

/** Checks a team ID with FPL. Throws ApiError('notfound') when there is no such team. */
export async function findTeam(d: Deps, id: string): Promise<Team> {
  const e = await d.get<{ name?: string }>(`fpl/entry/${id}`);
  return { id, name: e.name || `Team ${id}` };
}

/** The last squad FPL has published for this team, or null when there is none yet. */
export async function loadPicks(d: Deps, id: string, index: ModelIndex, force = false): Promise<TeamPicks | null> {
  const gw = index.cur.id;
  try {
    const c = await loadCached<Picks>(`picks-${id}-${gw}`, 5 * MIN, () => d.get(`fpl/entry/${id}/event/${gw}/picks`),
      { store: d.store, now: d.now, force });
    return c.value.picks?.length ? { gameweek: gw, picks: c.value, savedAt: c.savedAt, stale: c.stale } : null;
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'notfound') return null;
    throw e;
  }
}

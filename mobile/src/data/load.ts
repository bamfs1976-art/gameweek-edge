import type { Bootstrap, Engine, Fixture, Horizon, ModelIndex, NextFixtures, Picks, PurchasePrices, RecentMinutes } from '../engine/types.ts';
import { ApiError, type GetJson } from './api.ts';
import { loadCached, type Store } from './cache.ts';

export interface Deps { get: GetJson; store: Store; engine: Engine; now?: () => number }
export interface Model { index: ModelIndex; fixtures: Fixture[]; next: NextFixtures; horizon: Horizon; gameweek: number | null; savedAt: number; stale: boolean }
export interface Team { id: string; name: string }
export interface TeamPicks {
  gameweek: number; picks: Picks; savedAt: number; stale: boolean;
  /** In tenths of a million, as FPL sends money. */
  bank: number; prices: PurchasePrices;
  /** False when any selling price had to be assumed. */
  pricesKnown: boolean;
}
/** How far ahead transfers and targets look, in fixtures. */
export const HORIZON = 5;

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

/** What there is left to plan for. A gameweek past its deadline is left out, so every
    screen but Live looks at the next one a manager can still change, as the website does. */
export function plan(engine: Engine, index: ModelIndex, fixtures: Fixture[]): Pick<Model, 'next' | 'horizon' | 'gameweek'> {
  return { next: engine.captainFix(index, fixtures), horizon: engine.buildHorizon(index, fixtures, HORIZON), gameweek: engine.openGw(index, fixtures) };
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
    index, fixtures: fixtures.value, ...plan(d.engine, index, fixtures.value),
    savedAt: Math.min(boot.savedAt, fixtures.savedAt), stale: boot.stale || fixtures.stale,
  };
}

/** Checks a team ID with FPL. Throws ApiError('notfound') when there is no such team. */
export async function findTeam(d: Deps, id: string): Promise<Team> {
  const e = await d.get<{ name?: string }>(`fpl/entry/${id}`);
  return { id, name: e.name || `Team ${id}` };
}

/** The last squad FPL has published for this team, or null when there is none yet.
    Also sharpens that squad's forecasts with its last five matches, as the website does. */
export async function loadPicks(d: Deps, id: string, model: Model, force = false): Promise<TeamPicks | null> {
  const { index } = model, o = { store: d.store, now: d.now, force };
  const picksFor = (gw: number) => loadCached<Picks>(`picks-${id}-${gw}`, 5 * MIN, () => d.get(`fpl/entry/${id}/event/${gw}/picks`), o);
  let gw = index.cur.id, c;
  try {
    c = await picksFor(gw);
    /* A Free Hit squad lasts one gameweek, so plan from the squad that comes back. */
    if (c.value.active_chip === 'freehit' && model.gameweek !== gw && gw > 1) c = await picksFor(--gw);
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'notfound') return null;
    throw e;
  }
  if (!c.value.picks?.length) return null;
  const ids = c.value.picks.map((p) => p.element);
  const optional = <T,>(key: string, ttl: number, load: () => Promise<T>) => loadCached(key, ttl, load, { store: d.store, now: d.now }).then((x) => x.value, () => null);
  const [transfers, history] = await Promise.all([
    optional(`transfers-${id}`, 5 * MIN, () => d.get<unknown[]>(`fpl/entry/${id}/transfers`, 6000)),
    optional(`history-${id}`, 5 * MIN, () => d.get<{ chips?: unknown[]; current?: { event: number }[] }>(`fpl/entry/${id}/history`, 6000)),
    ...ids.map(async (pid) => {
      const recent = await optional<RecentMinutes>(`recent-${pid}`, HOUR, async () =>
        d.engine.recentMinutes((await d.get<{ history?: unknown[] }>(`fpl/element-summary/${pid}`, 6000)).history ?? [], 5));
      if (recent && index.els[pid]) index.els[pid]._recent = recent;
    }),
  ] as const);
  const prices = d.engine.purchasePrices(ids, transfers, index.els, {
    fee: d.engine.getRules().sellFee, chips: history?.chips ?? [], startGw: history?.current?.length ? Number(history.current[0].event) : 99,
  });
  return {
    gameweek: gw, picks: c.value, savedAt: c.savedAt, stale: c.stale, bank: c.value.entry_history?.bank ?? 0,
    prices, pricesKnown: !Object.values(prices).some((p) => p.estimate),
  };
}

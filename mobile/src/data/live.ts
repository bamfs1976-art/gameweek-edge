import type { Engine, Fixture, LiveFeed, Picks, Player } from '../engine/types.ts';
import { ApiError } from './api.ts';
import { loadCached } from './cache.ts';
import type { Deps, Model } from './load.ts';

const MIN = 60e3;
interface History { current?: { event: number; overall_rank: number | null; total_points: number }[] }
export interface LiveData {
  gameweek: number; fixtures: Fixture[]; feed: LiveFeed;
  /** null: no team linked, or FPL has published no squad for this gameweek. */
  picks: Picks | null; history: History | null; at: number;
}

/** Everything the Live tab needs, fetched fresh. Never served from a saved copy. */
export async function loadLive(d: Deps, model: Model, teamId: string | null): Promise<LiveData> {
  const gw = model.index.cur.id;
  /* The squad cannot change after its deadline, so that one may be reused. */
  const picks = !teamId ? null : loadCached<Picks>(`picks-${teamId}-${gw}`, 5 * MIN, () => d.get(`fpl/entry/${teamId}/event/${gw}/picks`), d)
    .then((c) => (c.value.picks?.length ? c.value : null), (e) => { if (e instanceof ApiError && e.kind === 'notfound') return null; throw e; });
  const [feed, fresh, mine, history] = await Promise.all([
    d.get<LiveFeed>(`fpl/event/${gw}/live`), d.get<Fixture[]>(`fpl/fixtures?event=${gw}`), picks,
    teamId ? d.get<History>(`fpl/entry/${teamId}/history`, 6000).catch(() => null) : null,
  ]);
  const byId = new Map(fresh.map((f) => [f.id, f]));
  return { gameweek: gw, fixtures: model.fixtures.map((f) => byId.get(f.id) ?? f), feed, picks: mine, history, at: (d.now ?? Date.now)() };
}

export type MatchPhase = 'todo' | 'on' | 'over' | 'off';
/** "off": postponed or without a date. */
export function matchState(f: Fixture, now: number): { phase: MatchPhase; minute: string } {
  if (f.finished || f.finished_provisional) return { phase: 'over', minute: 'Full time' };
  const kick = f.kickoff_time ? Date.parse(f.kickoff_time) : NaN;
  if (f.started) return { phase: 'on', minute: (f.minutes ?? 0) >= 90 ? '90+' : f.minutes ? `${f.minutes}′` : 'Kicked off' };
  if (!Number.isFinite(kick)) return { phase: 'off', minute: 'Postponed' };
  return { phase: 'todo', minute: kick <= now ? 'Kicking off' : '' };
}
/** True from kick-off until the last whistle, so refreshing starts before FPL marks a match as started.
    A match FPL never starts stops counting after three hours. */
export function anyMatchOn(fixtures: Fixture[], now: number): boolean {
  return fixtures.some((f) => {
    const { phase } = matchState(f, now), kick = Date.parse(f.kickoff_time ?? '');
    return phase === 'on' || (phase === 'todo' && kick <= now && now - kick < 180 * MIN);
  });
}

export interface LivePlayer { el: Player; points: number; bonus: number; multiplier: number; phase: MatchPhase; role: 'C' | 'V' | null; subbedIn: boolean; subbedOut: boolean }
export interface LiveView {
  matches: Fixture[]; on: boolean; finished: boolean;
  squad: null | {
    points: number; provisional: number; subGain: number; hit: number; average: number; averageKnown: boolean;
    counting: LivePlayer[]; others: LivePlayer[]; done: number; playing: number; toPlay: number;
    /** move and since are null in the first gameweek, with nothing to compare against. */
    rank: null | { value: number; move: number | null; since: number | null; official: boolean };
  };
}

export function liveView(engine: Engine, model: Model, data: LiveData, now: number): LiveView {
  const { index } = model, { cur } = index, { fixtures, picks, history } = data;
  const matches = fixtures.filter((f) => f.event === cur.id).sort((a, b) => Date.parse(a.kickoff_time ?? '9999-12-31') - Date.parse(b.kickoff_time ?? '9999-12-31') || a.id - b.id);
  const on = anyMatchOn(matches, now), finished = matches.length > 0 && matches.every((f) => engine.fixtureOver(f));
  if (!picks) return { matches, on, finished, squad: null };

  const L = engine.liveSquad(index, fixtures, picks, data.feed);
  /* A player's gameweek: on if any match is on, over only when all are, and over from the start with none. */
  const phaseOf = (team: number): MatchPhase => {
    const mine = matches.filter((f) => f.team_h === team || f.team_a === team).map((f) => matchState(f, now).phase);
    return mine.includes('on') ? 'on' : mine.some((p) => p === 'todo' || p === 'off') ? 'todo' : 'over';
  };
  const cap = L.P.capSwap && !L.P.capSwap.pending ? L.P.capSwap.to : null;
  const players: LivePlayer[] = L.P.picks.picks.filter((p) => index.els[p.element]).map((p) => {
    const el = index.els[p.element], multiplier = p.multiplier ?? (p.position <= 11 ? 1 : 0), bonus = L.prov[p.element] ?? 0;
    return {
      el, multiplier, bonus, points: ((L.st[p.element]?.total_points ?? 0) + bonus) * Math.max(1, multiplier), phase: phaseOf(el.team),
      role: cap ? (p.element === cap ? 'C' : null) : p.is_captain ? 'C' : p.is_vice_captain ? 'V' : null,
      subbedIn: L.P.subs.some((s) => s.in === p.element), subbedOut: L.P.subs.some((s) => s.out === p.element),
    };
  });
  const counting = players.filter((p) => p.multiplier > 0).sort((a, b) => a.el.element_type - b.el.element_type);
  const count = (phase: MatchPhase) => counting.filter((p) => p.phase === phase).length;

  /* Rank, by the website's method (hydrateLiveRank): official once FPL has scored
     the gameweek, else an estimate from the last official rank. */
  const past = (history?.current ?? []).filter((h) => h.event < cur.id), last = past.filter((h) => (h.overall_rank ?? 0) > 0).sort((a, b) => b.event - a.event)[0];
  const scored = cur.finished ? history?.current?.find((h) => h.event === cur.id && (h.overall_rank ?? 0) > 0) : undefined;
  const field = engine.fieldGwEstimate(index.elements, (id) => L.st[id]?.total_points ?? 0, (id) => L.prov[id] ?? 0, cur.most_captained, cur.average_entry_score);
  let rank: NonNullable<LiveView['squad']>['rank'] = null;
  if (scored) rank = { value: scored.overall_rank!, move: last ? last.overall_rank! - scored.overall_rank! : null, since: last?.event ?? null, official: true };
  else if (last) {
    const est = engine.estLiveRank({
      players: index.raw.total_players ?? 0, prevRank: last.overall_rank!, prevTotal: last.total_points, gwsDone: past.length,
      fieldMean: index.events.filter((e) => e.id < cur.id).reduce((t, e) => t + (e.average_entry_score ?? 0), 0), myGw: L.tot.total, fieldGw: field.value,
    });
    if (est) rank = { value: est.rank, move: est.move, since: last.event, official: false };
  }
  return {
    matches, on, finished,
    squad: {
      points: L.tot.total, provisional: L.tot.prov, subGain: L.subGain, hit: L.tot.hit, average: Math.round(field.value), averageKnown: field.source === 'fpl',
      counting, others: players.filter((p) => p.multiplier <= 0), done: count('over'), playing: count('on'), toPlay: count('todo'), rank,
    },
  };
}

export interface MatchEvent { side: 'h' | 'a'; id: number; text: string }
/** Goals, own goals and red cards. FPL gives no times, so none are shown. */
export function matchEvents(f: Fixture, name: (id: number) => string): MatchEvent[] {
  const kinds: Record<string, (n: number) => string> = { goals_scored: (n) => (n > 1 ? ` ×${n}` : ''), own_goals: () => ' (own goal)', red_cards: () => ' (sent off)' };
  return Object.entries(kinds).flatMap(([key, suffix]) => {
    const s = f.stats?.find((x) => x.identifier === key);
    return s ? (['h', 'a'] as const).flatMap((side) => s[side].map((x) => ({ side, id: x.element, text: name(x.element) + suffix(x.value) }))) : [];
  });
}

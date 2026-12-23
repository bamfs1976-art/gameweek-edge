/* The parts of the FPL feed and the model the app's screens read. */
export type Position = 1 | 2 | 3 | 4;
export interface Player {
  id: number; web_name: string; first_name?: string; second_name?: string; team: number; element_type: Position;
  now_cost: number; selected_by_percent: string; status: string; news?: string;
  chance_of_playing_next_round: number | null; penalties_order?: number | null;
  minutes: number; _recent?: RecentMinutes;
}
export type RecentMinutes = Record<string, number>;
export interface GameweekEvent {
  id: number; name: string; deadline_time: string; finished: boolean; is_current: boolean; is_next: boolean;
  average_entry_score?: number; most_captained?: number | null;
}
export interface Bootstrap {
  events: GameweekEvent[]; teams: { id: number; name: string; short_name: string }[];
  elements: Player[]; element_types: { id: number; singular_name_short: string }[];
  total_players?: number; game_config?: { settings?: { price_change_deadlines?: string[] } };
}
export interface Fixture { id: number; event: number | null; team_h: number; team_a: number; kickoff_time: string | null; finished: boolean;
  finished_provisional?: boolean; started?: boolean | null; minutes?: number; team_h_score?: number | null; team_a_score?: number | null;
  stats?: { identifier: string; h: { element: number; value: number }[]; a: { element: number; value: number }[] }[];
}
export interface Extras { coreInsights: unknown; euro: unknown; elo: unknown; odds: unknown }
export interface ModelIndex {
  els: Record<number, Player>; teams: Record<number, { short_name: string; name: string }>;
  raw: Bootstrap; elements: Player[]; events: GameweekEvent[]; cur: GameweekEvent; upcoming: GameweekEvent | null; preseason: boolean;
}
export interface NextFixture { opp: string; home: boolean; event: number; diff: number }
export type NextFixtures = Record<number, NextFixture | undefined>;
export interface Pick { element: number; position: number; is_captain: boolean; is_vice_captain: boolean; multiplier?: number }
export interface Picks { picks: Pick[]; active_chip?: string | null; entry_history?: { bank?: number; event_transfers_cost?: number } }
export interface SquadRating {
  mine: { el: Player; p: number }[]; myXP: number; modelXP: number; overlap: number;
  weakest: Position | null; gap: number; share: number | null;
}
export interface CaptainPick { el: Player; xp: number; eo: number; ev: number; band: { p10: number; p50: number; p90: number } }
export interface CaptainModel { picks: CaptainPick[] }
export type Horizon = Record<number, { event: number; opp: string; home: boolean; diff: number }[] | undefined>;
export interface Transfer { out: Player; cand: Player; gain: number }
export interface TransferFrame { priceDelta: number; bankAfter: number; netXP: number; affordable: boolean }
export type PriceDirection = 'rise' | 'fall' | 'flat';
export interface PriceMove { pct: number; dir: PriceDirection; proj: { offset: number; pct: number }[]; lockedUntil: number | null }
export type PurchasePrices = Record<number, { now: number; sell: number; estimate: boolean }>;
export interface LiveFeed { elements: { id: number; stats: { total_points: number; minutes: number } }[] }
export interface LiveSquad {
  st: Record<number, { total_points: number; minutes: number }>; prov: Record<number, number>; subGain: number;
  tot: { total: number; raw: number; prov: number; hit: number };
  P: { picks: Picks; subs: { out: number; in: number }[]; capSwap: { from: number; to: number; pending: boolean } | null };
}
export interface Engine {
  fixtureOver(f: Fixture): boolean;
  liveSquad(b: ModelIndex, fixtures: Fixture[], picks: Picks, live: LiveFeed): LiveSquad;
  fieldGwEstimate(els: Player[], ptsOf: (id: number) => number, provOf: (id: number) => number, capId: number | null | undefined, fplAvg?: number): { value: number; source: 'fpl' | 'estimate' };
  estLiveRank(o: { players: number; prevRank: number; prevTotal: number; fieldMean: number; gwsDone: number; myGw: number; fieldGw: number }): { rank: number; move: number } | null;
  recentMinutes(history: unknown[], window: number): RecentMinutes;
  buildHorizon(b: ModelIndex, fixtures: Fixture[], n: number): Horizon;
  horizonXP(b: ModelIndex, el: Player, hz: Horizon): number;
  bestTransfer(b: ModelIndex, squad: Player[], xi: Player[], bank: number, hz: Horizon, protect: Set<number>): Transfer | null;
  transferFrame(best: Transfer, bank: number, free: number, n: number, chargeHits: boolean): TransferFrame;
  purchasePrices(ids: number[], transfers: unknown, els: Record<number, Player>, opts: { fee?: number; chips?: unknown[]; startGw?: number }): PurchasePrices;
  saleSquad(squad: Player[], pp: PurchasePrices): Player[];
  fplPriceMove(el: Player): PriceMove | null;
  priceLocked(mv: PriceMove | null, now: number): boolean;
  priceSource(els: Player[], now: number): { official: boolean };
  priceChangeProb(el: Player, total: number): { dir: PriceDirection; net: number; prob: number };
  priceStatus(p: number, kind: 'official' | 'estimate', dir?: PriceDirection): { label: string; tone: PriceDirection; strong: boolean };
  getRules(): { sellFee?: number };
  makeIndex(boot: Bootstrap, fixtures: Fixture[], extras: Partial<Extras> | null): ModelIndex;
  /** The next gameweek a manager can still change, or null once the last deadline has gone. */
  openGw(b: ModelIndex, fixtures: Fixture[]): number | null;
  /** Each club's match in that gameweek. */
  captainFix(b: ModelIndex, fixtures: Fixture[]): NextFixtures;
  gwAnchor(events: GameweekEvent[], fixtures: Fixture[]): GameweekEvent | null;
  xP(b: ModelIndex, el: Player, nf: NextFixture | undefined): number;
  squadRating(b: ModelIndex, nf: NextFixtures, picks: Picks | null): SquadRating;
  captainModel(b: ModelIndex, nf: NextFixtures, pool: Player[], topN: number): CaptainModel;
  captainConfidence(m: CaptainModel): { value: number; tier: 'high' | 'med' | 'low'; margin: number };
  captainEligible(el: Player): boolean;
}

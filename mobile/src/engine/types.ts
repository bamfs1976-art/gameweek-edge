/* The parts of the FPL feed and the model the app's screens read. */
export type Position = 1 | 2 | 3 | 4;
export interface Player {
  id: number; web_name: string; first_name?: string; second_name?: string; team: number; element_type: Position;
  now_cost: number; selected_by_percent: string; status: string; news?: string;
  chance_of_playing_next_round: number | null; penalties_order?: number | null;
}
export interface GameweekEvent {
  id: number; name: string; deadline_time: string; finished: boolean; is_current: boolean; is_next: boolean;
}
export interface Bootstrap {
  events: GameweekEvent[]; teams: { id: number; name: string; short_name: string }[];
  elements: Player[]; element_types: { id: number; singular_name_short: string }[];
}
export interface Fixture { id: number; event: number | null; team_h: number; team_a: number; kickoff_time: string | null; finished: boolean }
export interface Extras { coreInsights: unknown; euro: unknown; elo: unknown; odds: unknown }
export interface ModelIndex {
  els: Record<number, Player>; teams: Record<number, { short_name: string; name: string }>;
  elements: Player[]; events: GameweekEvent[]; cur: GameweekEvent; upcoming: GameweekEvent | null; preseason: boolean;
}
export interface NextFixture { opp: string; home: boolean; event: number; diff: number }
export type NextFixtures = Record<number, NextFixture | undefined>;
export interface Pick { element: number; position: number; is_captain: boolean; is_vice_captain: boolean }
export interface Picks { picks: Pick[] }
export interface SquadRating {
  mine: { el: Player; p: number }[]; myXP: number; modelXP: number; overlap: number;
  weakest: Position | null; gap: number; share: number | null;
}
export interface CaptainPick { el: Player; xp: number; eo: number; ev: number; band: { p10: number; p50: number; p90: number } }
export interface CaptainModel { picks: CaptainPick[] }
export interface Engine {
  makeIndex(boot: Bootstrap, fixtures: Fixture[], extras: Partial<Extras> | null): ModelIndex;
  buildNextFix(b: ModelIndex, fixtures: Fixture[]): NextFixtures;
  gwAnchor(events: GameweekEvent[], fixtures: Fixture[]): GameweekEvent | null;
  xP(b: ModelIndex, el: Player, nf: NextFixture | undefined): number;
  squadRating(b: ModelIndex, nf: NextFixtures, picks: Picks | null): SquadRating;
  captainModel(b: ModelIndex, nf: NextFixtures, pool: Player[], topN: number): CaptainModel;
  captainConfidence(m: CaptainModel): { value: number; tier: 'high' | 'med' | 'low'; margin: number };
  captainEligible(el: Player): boolean;
}

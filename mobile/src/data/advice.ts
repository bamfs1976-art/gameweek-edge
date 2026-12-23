import type { CaptainModel, Engine, GameweekEvent, Player, Position, PriceDirection, Transfer, TransferFrame } from '../engine/types.ts';
import type { Model, TeamPicks } from './load.ts';

export interface Advice {
  captain: CaptainModel; confidence: 'high' | 'med' | 'low';
  /** True when the picks come from the manager's own eleven. */
  own: boolean;
  /** null: hold. undefined: no team, so no advice to give. */
  move: Transfer | null | undefined; frame: TransferFrame | null;
  flagged: Player[];
}

export function advise(engine: Engine, model: Model, squad: TeamPicks | null | undefined): Advice {
  const { index, next, horizon } = model;
  const picks = squad?.picks.picks ?? [];
  const players = (from: typeof picks) => from.map((p) => index.els[p.element]).filter(Boolean);
  const all = players(picks), xi = players(picks.filter((p) => p.position <= 11));
  const mine = xi.filter((e) => engine.captainEligible(e));
  /* No gameweek left to change: no captain to choose. */
  const captain = engine.captainModel(index, next, !model.gameweek ? [] : mine.length ? mine : index.elements, 3);
  let move: Advice['move'], frame: TransferFrame | null = null;
  if (squad && model.gameweek) {
    const sale = engine.saleSquad(all, squad.prices), byId = new Map(sale.map((e) => [e.id, e]));
    /* Never suggest selling the player just recommended for the armband. */
    const protect = new Set(captain.picks.slice(0, 2).map((p) => p.el.id));
    move = engine.bestTransfer(index, sale, xi.map((e) => byId.get(e.id) ?? e), squad.bank, horizon, protect);
    if (move) frame = engine.transferFrame(move, squad.bank, 1, 5, true);
  }
  return {
    captain, confidence: engine.captainConfidence(captain).tier, own: mine.length > 0, move, frame,
    flagged: all.filter((e) => e.status !== 'a'),
  };
}

export interface Target { el: Player; points: number }
/** The strongest available players in a position over the horizon, leaving out anyone already owned. */
export function targets(engine: Engine, model: Model, position: Position, n: number, owned: ReadonlySet<number> = new Set()): Target[] {
  if (!model.gameweek) return [];
  return model.index.elements
    .filter((e) => e.element_type === position && e.status === 'a' && e.minutes > 0 && !owned.has(e.id))
    .map((el) => ({ el, points: engine.horizonXP(model.index, el, model.horizon) }))
    .sort((a, b) => b.points - a.points).slice(0, n);
}

export interface PriceRow { el: Player; label: string; tone: PriceDirection; figure: string }
export interface PriceBoard { official: boolean; rises: PriceRow[]; falls: PriceRow[]; nextChange: number | null }
/** Who is closest to a price change: FPL's own figure when it publishes one, else our estimate. */
export function priceBoard(engine: Engine, model: Model, now: number, n: number): PriceBoard {
  const { elements, raw } = model.index;
  const { official } = engine.priceSource(elements, now);
  const nextChange = (raw.game_config?.settings?.price_change_deadlines ?? []).map(Date.parse).filter((t) => t > now).sort((a, b) => a - b)[0] ?? null;
  const side = (dir: 'rise' | 'fall'): PriceRow[] => {
    if (official) {
      return elements.flatMap((el) => { const mv = engine.fplPriceMove(el); return mv && mv.dir === dir && !engine.priceLocked(mv, now) ? [{ el, mv }] : []; })
        .sort((a, b) => Math.abs(b.mv.pct) - Math.abs(a.mv.pct)).slice(0, n)
        .map(({ el, mv }) => ({ el, ...pick(engine.priceStatus(mv.proj[0]?.pct ?? mv.pct, 'official')), figure: `${Math.round(Math.abs(mv.pct))}%` }));
    }
    return elements.map((el) => ({ el, pc: engine.priceChangeProb(el, raw.total_players || 10e6) })).filter((x) => x.pc.dir === dir)
      .sort((a, b) => b.pc.prob - a.pc.prob || Math.abs(b.pc.net) - Math.abs(a.pc.net)).slice(0, n)
      .map(({ el, pc }) => ({ el, ...pick(engine.priceStatus(pc.prob, 'estimate', pc.dir)), figure: `${pc.prob}%` }));
  };
  return { official, rises: side('rise'), falls: side('fall'), nextChange };
}
const pick = (s: { label: string; tone: PriceDirection }) => ({ label: s.label, tone: s.tone });

/** The next gameweek whose deadline is still ahead, or null at the end of the season. */
export function nextDeadline(events: GameweekEvent[], now: number): { gameweek: number; at: number } | null {
  return events.map((e) => ({ gameweek: e.id, at: Date.parse(e.deadline_time) })).filter((e) => e.at > now).sort((a, b) => a.at - b.at)[0] ?? null;
}
/** Time left in the two largest useful units, for the eye and for VoiceOver. */
export function countdown(ms: number): { short: string; spoken: string } {
  const min = Math.max(0, Math.floor(ms / 60e3)), d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  const s = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (d) return { short: `${d}d ${h}h`, spoken: `${s(d, 'day')} ${s(h, 'hour')}` };
  if (h) return { short: `${h}h ${m}m`, spoken: `${s(h, 'hour')} ${s(m, 'minute')}` };
  return min ? { short: `${m}m`, spoken: s(m, 'minute') } : { short: 'Under 1m', spoken: 'less than a minute' };
}

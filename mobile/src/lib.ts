import type { NextFixture, Player, Position } from './engine/types';

export const positions: Record<Position, string> = { 1: 'goalkeeper', 2: 'defence', 3: 'midfield', 4: 'attack' };
export const points = (n: number) => n.toFixed(1);
export const fixtureText = (f: NextFixture | undefined) => (f ? `${f.opp} (${f.home ? 'H' : 'A'})` : 'No fixture');
const spokenFixture = (f: NextFixture | undefined) => (f ? `${f.opp} ${f.home ? 'at home' : 'away'}` : 'no fixture');

/** A short word for a player who is not fully available, or null. */
export function availability(p: Player): string | null {
  if (p.status === 'a') return null;
  if (p.status === 's') return 'Banned';
  if (p.status === 'd') return p.chance_of_playing_next_round != null ? `${p.chance_of_playing_next_round}% fit` : 'Doubt';
  return 'Out';
}
export function spokenPlayer(p: Player, xp: number, f: NextFixture | undefined, role?: 'C' | 'V'): string {
  return [p.web_name, role === 'C' ? 'captain' : role === 'V' ? 'vice captain' : null, `${points(xp)} predicted points`, spokenFixture(f), availability(p)]
    .filter(Boolean).join(', ');
}

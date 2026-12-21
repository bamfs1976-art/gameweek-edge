import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import type { NextFixture, Player, Position } from './engine/types';

export const positions: Record<Position, string> = { 1: 'goalkeeper', 2: 'defence', 3: 'midfield', 4: 'attack' };
export const points = (n: number) => n.toFixed(1);
/* A no-break space keeps "(H)" beside its opponent. */
export const fixtureText = (f: NextFixture | undefined) => (f ? `${f.opp}\u00a0(${f.home ? 'H' : 'A'})` : 'No fixture');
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

export const money = (tenths: number) => `£${(tenths / 10).toFixed(1)}m`;
export const when = (ms: number) =>
  new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The time, refreshed twice a minute and whenever the app comes back to the front. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 30e3), sub = AppState.addEventListener('change', (s) => { if (s === 'active') tick(); });
    return () => { clearInterval(timer); sub.remove(); };
  }, []);
  return now;
}

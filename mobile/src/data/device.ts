import type { GameweekEvent } from '../engine/types.ts';
import type { Store } from './cache.ts';

/* Everything the app keeps is on this phone. These are the two ways to remove it. */
export interface WipeStore extends Store { getAllKeys(): Promise<readonly string[]> }
const wipe = async (store: WipeStore, match: (key: string) => boolean) => {
  for (const k of (await store.getAllKeys()).filter(match)) await store.removeItem(k);
};
/** Removes one team: its ID and every saved copy of its squad, transfers and history. */
export const forgetTeamData = (store: WipeStore, id: string) =>
  wipe(store, (k) => k === 'team' || k === `transfers-${id}` || k === `history-${id}` || k.startsWith(`picks-${id}-`));
/** Removes everything, settings and football data included. */
export const eraseAll = (store: WipeStore) => wipe(store, () => true);

export const REMIND_HOURS = 2;
/** When to remind, for the next few deadlines, so it still works if the app is not opened for weeks.
    Worked out and scheduled on the phone: no server learns who wants one. */
export function reminderTimes(events: GameweekEvent[], now: number, count = 5): { gameweek: number; deadline: number; at: number }[] {
  return events.map((e) => ({ gameweek: e.id, deadline: Date.parse(e.deadline_time) }))
    .map((e) => ({ ...e, at: e.deadline - REMIND_HOURS * 3600e3 }))
    .filter((e) => e.at > now).sort((a, b) => a.at - b.at).slice(0, count);
}

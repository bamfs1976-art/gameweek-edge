import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { GameweekEvent } from '../engine/types';
import { when } from '../lib';
import { REMIND_HOURS, reminderTimes } from './device';

/* On-device reminders only. This file must never ask for a push token: that
   would put a reader's phone on a server (see test/privacy.test.ts). */
export const remindersSupported = Platform.OS === 'ios';
if (remindersSupported) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

export async function askToRemind(): Promise<boolean> {
  const have = await Notifications.getPermissionsAsync();
  return have.granted || (await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } })).granted;
}
export const clearReminders = async () => { if (remindersSupported) await Notifications.cancelAllScheduledNotificationsAsync(); };

/* One change at a time, so two loads close together cannot schedule doubles. */
let queue: Promise<void> = Promise.resolve();
/** Replaces the scheduled reminders with ones for the deadlines as they stand now. */
export function scheduleReminders(events: GameweekEvent[]): Promise<void> {
  if (!remindersSupported) return Promise.resolve();
  const run = async () => {
    await Notifications.cancelAllScheduledNotificationsAsync();
    for (const r of reminderTimes(events, Date.now())) {
      await Notifications.scheduleNotificationAsync({
        content: { title: `Gameweek ${r.gameweek} deadline in ${REMIND_HOURS} hours`, body: `${when(r.deadline)}. Check your captain and transfers.` },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.at },
      });
    }
  };
  return (queue = queue.then(run, run));
}

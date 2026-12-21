import { NativeTabs } from 'expo-router/native-tabs';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DataProvider, useData } from '../data/store';
import { useTheme } from '../theme';

SplashScreen.preventAutoHideAsync().catch(() => {});

function Tabs() {
  const t = useTheme(), { ready } = useData();
  /* Hide the splash after the first load, or after two seconds on a slow signal. */
  useEffect(() => {
    if (ready) { SplashScreen.hideAsync().catch(() => {}); return; }
    const timer = setTimeout(() => SplashScreen.hideAsync().catch(() => {}), 2000);
    return () => clearTimeout(timer);
  }, [ready]);
  return (
    <NativeTabs tintColor={t.green}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Icon sf="house" />
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="squad">
        <NativeTabs.Trigger.Icon sf="person.3" />
        <NativeTabs.Trigger.Label>Squad</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="transfers">
        <NativeTabs.Trigger.Icon sf="arrow.left.arrow.right" />
        <NativeTabs.Trigger.Label>Transfers</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="captain">
        <NativeTabs.Trigger.Icon sf="star" />
        <NativeTabs.Trigger.Label>Captain</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="live">
        <NativeTabs.Trigger.Icon sf="dot.radiowaves.left.and.right" />
        <NativeTabs.Trigger.Label>Live</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

export default function Layout() {
  return (
    <SafeAreaProvider>
      <DataProvider>
        <StatusBar style="auto" />
        <Tabs />
      </DataProvider>
    </SafeAreaProvider>
  );
}

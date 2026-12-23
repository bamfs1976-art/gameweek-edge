import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DataProvider, useData } from '../data/store';
import { useTheme } from '../theme';

SplashScreen.preventAutoHideAsync().catch(() => {});
export const unstable_settings = { initialRouteName: '(tabs)' };

function Screens() {
  const t = useTheme(), { ready } = useData();
  /* Hide the splash after the first load, or after two seconds on a slow signal. */
  useEffect(() => {
    if (ready) { SplashScreen.hideAsync().catch(() => {}); return; }
    const timer = setTimeout(() => SplashScreen.hideAsync().catch(() => {}), 2000);
    return () => clearTimeout(timer);
  }, [ready]);
  return (
    <Stack screenOptions={{ contentStyle: { backgroundColor: t.bg }, headerStyle: { backgroundColor: t.bg }, headerTintColor: t.green, headerTitleStyle: { color: t.text }, headerShadowVisible: false }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Back' }} />
      <Stack.Screen name="settings" options={{ title: '' }} />
    </Stack>
  );
}

export default function Layout() {
  return (
    <SafeAreaProvider>
      <DataProvider>
        <StatusBar style="auto" />
        <Screens />
      </DataProvider>
    </SafeAreaProvider>
  );
}

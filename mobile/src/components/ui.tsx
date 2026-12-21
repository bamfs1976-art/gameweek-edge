import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text as RNText, View, type StyleProp, type TextProps, type TextStyle, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ApiErrorKind } from '../data/api';
import { useData } from '../data/store';
import { useTheme, type Theme } from '../theme';

const variants = {
  title: { fontSize: 32, fontWeight: '700', letterSpacing: -0.5 },
  heading: { fontSize: 18, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 13, lineHeight: 18 },
} satisfies Record<string, TextStyle>;

export function Text({ variant = 'body', color = 'text', style, ...p }: TextProps & { variant?: keyof typeof variants; color?: keyof Theme }) {
  const t = useTheme();
  return <RNText {...p} style={[variants[variant], { color: t[color] }, style]} />;
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.border }, style]}>{children}</View>;
}

export function Button({ label, onPress, kind = 'primary', disabled, busy }: { label: string; onPress: () => void; kind?: 'primary' | 'quiet'; disabled?: boolean; busy?: boolean }) {
  const t = useTheme(), primary = kind === 'primary';
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled || !!busy, busy: !!busy }} disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: primary ? t.green : 'transparent', borderColor: primary ? t.green : t.border, opacity: pressed || disabled ? 0.6 : 1 }]}>
      {busy ? <ActivityIndicator color={primary ? t.onGreen : t.text} /> : <RNText style={[styles.buttonText, { color: primary ? t.onGreen : t.text }]}>{label}</RNText>}
    </Pressable>
  );
}

const savedTime = (ms: number) => new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Every tab: title, pull to refresh, and an honest note when the data is old. */
export function Screen({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const t = useTheme(), d = useData();
  const saved = d.model && (d.model.stale || d.squad?.stale || d.error) ? Math.min(d.model.savedAt, d.squad?.stale ? d.squad.savedAt : Infinity) : null;
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
        refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={t.text2} />}>
        <View style={{ gap: 2 }}>
          <Text variant="title" accessibilityRole="header">{title}</Text>
          {subtitle ? <Text color="text2">{subtitle}</Text> : null}
        </View>
        {saved ? (
          <View accessibilityRole="alert" style={[styles.note, { borderColor: t.amber }]}>
            <Text variant="small">Could not update. Showing data saved {savedTime(saved)}. Pull down to try again.</Text>
          </View>
        ) : null}
        {children}
        <Text variant="small" color="text3">Gameweek Edge is independent. It is not affiliated with, endorsed by or associated with the Premier League or the official Fantasy Premier League game.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const errors: Record<ApiErrorKind, [string, string]> = {
  offline: ['No connection', 'Check your signal or Wi-Fi, then try again.'],
  server: ['Player data is unavailable', 'FPL often closes for a short time around deadlines. Try again in a few minutes.'],
  notfound: ['Player data is unavailable', 'FPL has not published this data. Try again later.'],
};
/** What a tab shows before there is anything to show. */
export function Waiting() {
  const t = useTheme(), d = useData();
  if (!d.error) return <View style={styles.loading} accessible accessibilityLabel="Loading player data"><ActivityIndicator color={t.text2} size="large" /></View>;
  const [head, body] = errors[d.error];
  return (
    <Card>
      <Text variant="heading">{head}</Text>
      <Text color="text2">{body}</Text>
      <Button label="Try again" onPress={d.refresh} busy={d.refreshing} />
    </Card>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 16, paddingBottom: 32 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 16, gap: 10 },
  note: { borderLeftWidth: 3, paddingLeft: 10, paddingVertical: 4 },
  button: { minHeight: 48, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 10 },
  buttonText: { fontSize: 16, fontWeight: '600', textAlign: 'center' },
  loading: { paddingVertical: 80 },
});

import { StyleSheet, View } from 'react-native';
import { useTheme, type Theme } from '../theme';
import { Text } from './ui';

/** One player on one line: name, detail, and a figure on the right. */
export function PlayerRow({ name, detail, figure, note, noteColor = 'text2', spoken }: { name: string; detail: string; figure?: string; note?: string; noteColor?: keyof Theme; spoken?: string }) {
  const t = useTheme();
  return (
    <View style={[styles.row, { borderColor: t.border }]} accessible accessibilityLabel={spoken ?? [name, detail, figure, note].filter(Boolean).join(', ')}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '600' }}>{name}</Text>
        <Text variant="small" color="text2">{detail}</Text>
        {note ? <Text variant="small" color={noteColor}>{note}</Text> : null}
      </View>
      {figure ? <Text style={styles.figure}>{figure}</Text> : null}
    </View>
  );
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, minHeight: 44 },
  figure: { fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] },
});

import { StyleSheet, useWindowDimensions, View } from 'react-native';
import engine, { type Pick, type Player, type Position, type SquadRating } from '../engine';
import type { Model } from '../data/load';
import { availability, fixtureText, points, positions, spokenPlayer } from '../lib';
import { useTheme } from '../theme';
import { Card, Text } from './ui';

export function Rating({ r }: { r: SquadRating }) {
  const t = useTheme();
  const bar = (label: string, value: number, color: string) => (
    <View style={{ gap: 4 }} accessible accessibilityLabel={`${label}, ${points(value)} predicted points`}>
      <View style={styles.between}><Text variant="small" color="text2">{label}</Text><Text variant="small" style={styles.num}>{points(value)}</Text></View>
      <View style={[styles.track, { backgroundColor: t.raised }]}>
        <View style={{ height: 8, borderRadius: 4, backgroundColor: color, width: `${Math.min(100, (100 * value) / Math.max(r.modelXP, r.myXP, 1))}%` }} />
      </View>
    </View>
  );
  return (
    <Card>
      <Text variant="heading" accessibilityRole="header">Squad rating</Text>
      <Text style={[styles.big, styles.num]}>{r.share == null ? '–' : `${r.share}%`}</Text>
      <Text color="text2">of the points the model’s best eleven is predicted to score.</Text>
      {bar('Your eleven', r.myXP, t.green)}
      {bar('Model’s eleven', r.modelXP, t.text3)}
      <Text>{r.overlap} of your 11 {r.overlap === 1 ? 'is' : 'are'} in the model’s eleven.</Text>
      {r.weakest ? <Text>Biggest gap: {positions[r.weakest]}, {points(r.gap)} points a player.</Text> : null}
    </Card>
  );
}

function Chip({ el, pick, model, onPitch }: { el: Player; pick: Pick; model: Model; onPitch: boolean }) {
  const t = useTheme(), f = model.next[el.team], xp = engine.xP(model.index, el, f);
  const role = pick.is_captain ? 'C' : pick.is_vice_captain ? 'V' : undefined, flag = availability(el);
  const ink = onPitch ? 'onPitch' : 'text';
  return (
    <View style={styles.chip} accessible accessibilityLabel={spokenPlayer(el, xp, f, role)}>
      <Text style={[styles.xp, styles.num]} color={ink}>{points(xp)}</Text>
      <Text variant="small" color={ink} style={styles.name} numberOfLines={1}>{el.web_name}{role ? ` (${role})` : ''}</Text>
      <Text style={styles.tiny} color={ink} numberOfLines={1}>{fixtureText(f)}</Text>
      {flag ? <View style={[styles.flag, { backgroundColor: t.surface }]}><Text style={styles.tiny} color={flag.endsWith('fit') || flag === 'Doubt' ? 'amber' : 'red'}>{flag}</Text></View> : null}
    </View>
  );
}

function Row({ el, pick, model }: { el: Player; pick: Pick; model: Model }) {
  const t = useTheme(), f = model.next[el.team], xp = engine.xP(model.index, el, f);
  const role = pick.is_captain ? 'C' : pick.is_vice_captain ? 'V' : undefined, flag = availability(el);
  return (
    <View style={[styles.row, { borderColor: t.border }]} accessible accessibilityLabel={spokenPlayer(el, xp, f, role)}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '600' }}>{el.web_name}{role ? ` (${role})` : ''}</Text>
        <Text variant="small" color="text2">{fixtureText(f)}{flag ? ` · ${flag}` : ''}</Text>
      </View>
      <Text style={[styles.xp, styles.num]}>{points(xp)}</Text>
    </View>
  );
}

export function Lineup({ picks, model }: { picks: Pick[]; model: Model }) {
  const t = useTheme(), { fontScale } = useWindowDimensions();
  const all = picks.map((pick) => ({ pick, el: model.index.els[pick.element] })).filter((x) => x.el);
  const xi = all.filter((x) => x.pick.position <= 11).sort((a, c) => a.el.element_type - c.el.element_type), bench = all.filter((x) => x.pick.position > 11);
  /* A pitch five players wide cannot hold large text, so those readers get a list. */
  const list = fontScale > 1.2;
  return (
    <>
      <View style={{ gap: 8 }}>
        <Text variant="heading" accessibilityRole="header">Starting eleven</Text>
        {list ? xi.map((x) => <Row key={x.el.id} {...x} model={model} />) : (
          <View style={[styles.pitch, { backgroundColor: t.pitch, borderColor: t.pitchLine }]}>
            <View style={[styles.halfway, { backgroundColor: t.pitchLine }]} />
            {([1, 2, 3, 4] as Position[]).map((pos) => (
              <View key={pos} style={styles.line}>
                {xi.filter((x) => x.el.element_type === pos).map((x) => <Chip key={x.el.id} {...x} model={model} onPitch />)}
              </View>
            ))}
          </View>
        )}
      </View>
      <View style={{ gap: 8 }}>
        <Text variant="heading" accessibilityRole="header">Bench</Text>
        {list ? bench.map((x) => <Row key={x.el.id} {...x} model={model} />) : (
          <Card style={{ padding: 10 }}><View style={styles.line}>{bench.map((x) => <Chip key={x.el.id} {...x} model={model} onPitch={false} />)}</View></Card>
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', justifyContent: 'space-between' },
  big: { fontSize: 48, lineHeight: 54, fontWeight: '700' },
  num: { fontVariant: ['tabular-nums'] },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  pitch: { borderRadius: 12, borderWidth: 1, paddingVertical: 14, paddingHorizontal: 6, gap: 18, overflow: 'hidden' },
  halfway: { position: 'absolute', left: 0, right: 0, top: '50%', height: 1 },
  line: { flexDirection: 'row', justifyContent: 'space-evenly' },
  chip: { flex: 1, maxWidth: 88, alignItems: 'center', paddingHorizontal: 2 },
  xp: { fontSize: 20, lineHeight: 26, fontWeight: '700' },
  name: { fontWeight: '600', textAlign: 'center' },
  tiny: { fontSize: 11, lineHeight: 15 },
  flag: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1, marginTop: 3 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, minHeight: 44 },
});

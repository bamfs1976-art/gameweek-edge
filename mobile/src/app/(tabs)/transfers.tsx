import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { PlayerRow } from '../../components/PlayerRow';
import { Card, Screen, Text, Waiting } from '../../components/ui';
import { priceBoard, targets, type PriceRow } from '../../data/advice';
import { HORIZON } from '../../data/load';
import { useData } from '../../data/store';
import engine, { type Position } from '../../engine';
import { fixtureText, money, points, useNow, when } from '../../lib';
import { useTheme } from '../../theme';

const tabs: [Position, string, string][] = [[1, 'GK', 'Goalkeepers'], [2, 'DEF', 'Defenders'], [3, 'MID', 'Midfielders'], [4, 'FWD', 'Forwards']];

function Positions({ value, onChange }: { value: Position; onChange: (p: Position) => void }) {
  const t = useTheme();
  return (
    <View accessibilityRole="radiogroup" style={[styles.segments, { backgroundColor: t.raised }]}>
      {tabs.map(([id, short, name]) => {
        const on = id === value;
        return (
          <Pressable key={id} accessibilityRole="radio" accessibilityLabel={name} accessibilityState={{ checked: on }} aria-checked={on} onPress={() => onChange(id)}
            style={[styles.segment, on && { backgroundColor: t.surface, borderColor: t.green }]}>
            <Text variant="small" color={on ? 'text' : 'text2'} style={{ fontWeight: on ? '700' : '500' }}>{short}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Move() {
  const { squad, advice } = useData();
  if (!squad || !advice || advice.move === undefined) return null;
  const { move, frame } = advice;
  return (
    <Card>
      <Text variant="heading" accessibilityRole="header">Your best move</Text>
      {move && frame ? (
        <>
          <Text style={styles.move} accessibilityLabel={`Sell ${move.out.web_name}, buy ${move.cand.web_name}`}>{move.out.web_name} → {move.cand.web_name}</Text>
          <Text>+{points(move.gain)} predicted points over the next {HORIZON} fixtures.</Text>
          <Text color="text2">Sell for {money(move.out.now_cost)}, buy for {money(move.cand.now_cost)}. Leaves {money(Math.round(frame.bankAfter * 10))} in the bank.</Text>
          <Text color="text2">{move.gain - 4 > 0 ? `Taking a 4-point hit still leaves +${points(move.gain - 4)}.` : 'Not worth a 4-point hit.'}</Text>
        </>
      ) : (
        <>
          <Text style={styles.move}>Hold</Text>
          <Text color="text2">No affordable swap gains at least 1.5 points over the next {HORIZON} fixtures. Keep your transfer. You have {money(squad.bank)} in the bank.</Text>
        </>
      )}
      {squad.pricesKnown ? null : <Text variant="small" color="amber">Some selling prices are assumed from today’s price. Check the real figure in FPL before you buy.</Text>}
    </Card>
  );
}

function Prices({ title, rows, empty, club }: { title: string; rows: PriceRow[]; empty: string; club: (id: number) => string }) {
  return (
    <Card>
      <Text variant="heading" accessibilityRole="header">{title}</Text>
      {rows.length ? rows.map(({ el, label, tone, figure }) => (
        <PlayerRow key={el.id} name={el.web_name} detail={`${club(el.team)} · ${money(el.now_cost)}`} figure={figure} note={label} noteColor={tone === 'rise' ? 'green' : tone === 'fall' ? 'red' : 'text2'} />
      )) : <Text color="text2">{empty}</Text>}
    </Card>
  );
}

export default function Transfers() {
  const { model, squad } = useData(), now = useNow();
  const [position, setPosition] = useState<Position>(3);
  const owned = useMemo(() => new Set(squad?.picks.picks.map((p) => p.element)), [squad]);
  const list = useMemo(() => (model ? targets(engine, model, position, 8, owned) : []), [model, position, owned]);
  const prices = useMemo(() => (model ? priceBoard(engine, model, now, 5) : null), [model, now]);
  if (!model || !prices) return <Screen title="Transfers"><Waiting /></Screen>;
  const club = (id: number) => model.index.teams[id]?.short_name ?? '';
  return (
    <Screen title="Transfers" subtitle={model.gameweek ? `Planning for Gameweek ${model.gameweek}` : undefined}>
      <Move />
      <Card>
        <Text variant="heading" accessibilityRole="header">Players to target</Text>
        <Text variant="small" color="text2">Predicted points over the next {HORIZON} fixtures{squad ? ', leaving out players you own' : ''}.</Text>
        <Positions value={position} onChange={setPosition} />
        {list.length ? list.map(({ el, points: p }) => (
          <PlayerRow key={el.id} name={el.web_name} detail={`${club(el.team)} · ${money(el.now_cost)} · ${el.selected_by_percent}% own · ${fixtureText(model.next[el.team])}`} figure={points(p)}
            spoken={`${el.web_name}, ${club(el.team)}, ${money(el.now_cost)}, ${points(p)} predicted points, next ${fixtureText(model.next[el.team])}`} />
        )) : <Text color="text2">No players to show. Targets appear while there are gameweeks left to plan for.</Text>}
      </Card>
      <View style={{ gap: 4 }}>
        <Text variant="heading" accessibilityRole="header">Price watch</Text>
        <Text variant="small" color="text2">
          {prices.official ? 'The figure is FPL’s own measure of progress towards a change.' : 'FPL has not published its figures, so these are our estimates of a change.'}
          {prices.nextChange ? ` Next update: ${when(prices.nextChange)}.` : ''}
        </Text>
      </View>
      <Prices title="Closest to a rise" rows={prices.rises} empty="Nobody is close to a rise at the moment." club={club} />
      <Prices title="Closest to a fall" rows={prices.falls} empty="Nobody is close to a fall at the moment." club={club} />
    </Screen>
  );
}
const styles = StyleSheet.create({
  segments: { flexDirection: 'row', borderRadius: 10, padding: 3, gap: 3 },
  segment: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: 'transparent' },
  move: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
});

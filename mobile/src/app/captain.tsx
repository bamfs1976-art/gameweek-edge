import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Card, Screen, Text, Waiting } from '../components/ui';
import { useData } from '../data/store';
import engine from '../engine';
import { availability, fixtureText, points } from '../lib';
import { useTheme } from '../theme';

const confidence = { high: 'High confidence', med: 'Medium confidence', low: 'Low confidence' };

export default function Captain() {
  const t = useTheme(), { model, squad } = useData();
  const pick = useMemo(() => {
    if (!model) return null;
    const { index, next } = model;
    /* As on the website: your own eleven when it holds an eligible captain, else the league. */
    const mine = (squad?.picks.picks ?? []).filter((p) => p.position <= 11).map((p) => index.els[p.element]).filter((e) => e && engine.captainEligible(e));
    const m = engine.captainModel(index, next, mine.length ? mine : index.elements, 3);
    return { m, own: mine.length > 0, level: engine.captainConfidence(m).tier };
  }, [model, squad]);

  if (!model || !pick) return <Screen title="Captain"><Waiting /></Screen>;
  const subtitle = `${model.gameweek ? `Gameweek ${model.gameweek} · ` : ''}${pick.own ? 'from your starting eleven' : 'best in the league'}`;
  if (!pick.m.picks.length) {
    return (
      <Screen title="Captain">
        <Card>
          <Text variant="heading">No captain picks yet</Text>
          <Text color="text2">Picks appear once FPL has set the next fixtures and an attacker is fit to play.</Text>
        </Card>
      </Screen>
    );
  }
  return (
    <Screen title="Captain" subtitle={subtitle}>
      {pick.m.picks.map((p, i) => {
        const f = model.next[p.el.team], flag = availability(p.el), club = model.index.teams[p.el.team]?.short_name;
        return (
          <Card key={p.el.id} style={i === 0 ? { borderColor: t.green, borderWidth: 1.5 } : undefined}>
            <Text variant="small" color={i === 0 ? 'green' : 'text2'} style={styles.rank}>{i === 0 ? `Top pick · ${confidence[pick.level]}` : i === 1 ? 'Second choice' : 'Third choice'}</Text>
            <View style={styles.head}>
              <View style={{ flex: 1 }}>
                <Text variant="heading" accessibilityRole="header" style={i === 0 ? styles.top : undefined}>{p.el.web_name}</Text>
                <Text color="text2">{club} · {fixtureText(f)}</Text>
              </View>
              <View accessible accessibilityLabel={`${points(p.xp)} predicted points before doubling`} style={{ alignItems: 'flex-end' }}>
                <Text style={[styles.xp, i === 0 && styles.xpTop]}>{points(p.xp)}</Text>
                <Text variant="small" color="text2">points</Text>
              </View>
            </View>
            <Text>As captain: {p.band.p10} to {p.band.p90} points in most outcomes.</Text>
            <Text variant="small" color="text2">Owned by {p.el.selected_by_percent}%{p.el.penalties_order === 1 ? ' · First-choice penalty taker' : ''}</Text>
            {flag ? <Text variant="small" color="amber">{flag}{p.el.news ? `: ${p.el.news}` : ''}</Text> : null}
          </Card>
        );
      })}
      <Text variant="small" color="text2">Points are the model’s forecast before the captain’s double. The range covers 8 in 10 simulated gameweeks, doubled.</Text>
    </Screen>
  );
}
const styles = StyleSheet.create({
  rank: { fontWeight: '600' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  top: { fontSize: 24 },
  xp: { fontSize: 24, lineHeight: 30, fontWeight: '700', fontVariant: ['tabular-nums'] },
  xpTop: { fontSize: 36, lineHeight: 42 },
});

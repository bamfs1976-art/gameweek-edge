import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { PlayerRow } from '../../components/PlayerRow';
import { TeamForm } from '../../components/TeamForm';
import { Card, Screen, Text, Waiting } from '../../components/ui';
import { countdown, nextDeadline } from '../../data/advice';
import { useData } from '../../data/store';
import { availability, fixtureText, money, points, useNow, when } from '../../lib';
import { useTheme } from '../../theme';

function Deadline() {
  const { model } = useData(), now = useNow();
  const next = model ? nextDeadline(model.index.events, now) : null;
  if (!next) return <Card><Text variant="heading">No deadlines left this season</Text></Card>;
  const left = countdown(next.at - now);
  return (
    <Card>
      <View accessible accessibilityLabel={`Gameweek ${next.gameweek} deadline in ${left.spoken}, ${when(next.at)}`}>
        <Text color="text2">Gameweek {next.gameweek} deadline</Text>
        <Text style={styles.count}>{left.short}</Text>
        <Text color="text2">{when(next.at)}, your time</Text>
      </View>
    </Card>
  );
}

function Action({ label, call, detail, to }: { label: string; call: string; detail: string; to: Href }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}. ${call}. ${detail}`} accessibilityHint="Opens the full view" onPress={() => router.navigate(to)}
      style={({ pressed }) => [styles.action, { borderColor: t.border, opacity: pressed ? 0.6 : 1 }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="small" color="text2">{label}</Text>
        <Text style={styles.call}>{call}</Text>
        <Text variant="small" color="text2">{detail}</Text>
      </View>
      <Text color="text3" style={styles.chevron}>›</Text>
    </Pressable>
  );
}

export default function Home() {
  const { model, team, squad, advice } = useData();
  /* The key keeps one form through the first load, so typing is not wiped when the deadline appears above it. */
  const form = <TeamForm key="team-form" />;
  if (!model || !advice) return <Screen title="Home">{team ? null : form}<Waiting /></Screen>;
  const [top] = advice.captain.picks, { move, frame } = advice;

  if (!team || !squad) {
    return (
      <Screen title="Home" subtitle={team?.name}>
        <Deadline />
        {team ? <Card><Text color="text2">Your squad is not published yet. FPL shares a team after its first deadline has passed.</Text></Card> : form}
        {top ? (
          <Card>
            <Text variant="heading" accessibilityRole="header">Best captains in the league</Text>
            {advice.captain.picks.map((p) => <PlayerRow key={p.el.id} name={p.el.web_name} detail={fixtureText(model.next[p.el.team])} figure={points(p.xp)}
              spoken={`${p.el.web_name}, ${points(p.xp)} predicted points, ${fixtureText(model.next[p.el.team])}`} />)}
          </Card>
        ) : null}
      </Screen>
    );
  }
  return (
    <Screen title="Home" subtitle={team.name}>
      <Deadline />
      <Card>
        <Text variant="heading" accessibilityRole="header">Your week</Text>
        <Action label="Captain" to="/captain" call={top ? top.el.web_name : 'No eligible captain'}
          detail={top ? `${points(top.xp)} predicted points · ${fixtureText(model.next[top.el.team])}` : 'Picks appear once an attacker is fit to play.'} />
        <Action label="Transfer" to="/transfers" call={move ? `${move.out.web_name} → ${move.cand.web_name}` : 'Hold'}
          detail={move && frame ? `+${points(move.gain)} points over five fixtures · ${money(Math.round(frame.bankAfter * 10))} left` : 'No move gains enough to be worth it.'} />
      </Card>
      <Card>
        <Text variant="heading" accessibilityRole="header">Availability</Text>
        {advice.flagged.length ? advice.flagged.map((e) => {
          const word = availability(e)!;
          return <PlayerRow key={e.id} name={e.web_name} detail={e.news || 'No details from FPL yet.'} note={word} noteColor={e.status === 'd' ? 'amber' : 'red'} />;
        }) : <Text color="text2">Nobody in your squad has an injury, ban or doubt.</Text>}
      </Card>
    </Screen>
  );
}
const styles = StyleSheet.create({
  count: { fontSize: 44, lineHeight: 52, fontWeight: '700', fontVariant: ['tabular-nums'] },
  action: { flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, minHeight: 44 },
  call: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
  chevron: { fontSize: 24, lineHeight: 28 },
});

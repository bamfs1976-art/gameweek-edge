import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { PlayerRow } from '../../components/PlayerRow';
import { Button, Card, Screen, Text, Waiting } from '../../components/ui';
import { anyMatchOn, liveView, matchEvents, matchState, type LiveData, type LivePlayer, type LiveView } from '../../data/live';
import { useData } from '../../data/store';
import engine, { type Fixture } from '../../engine';
import { useNow, when } from '../../lib';
import { useTheme } from '../../theme';

const EVERY = 60e3;
const num = (n: number) => Math.round(n).toLocaleString('en-GB');
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** Fresh live data while this tab is open: once on arrival, then every minute while a match is on. */
function useLive() {
  const { fetchLive, model } = useData();
  const [data, setData] = useState<LiveData | null>(null), [failed, setFailed] = useState(false), [pulling, setPulling] = useState(false);
  const run = useRef(0), latest = useRef<LiveData | null>(null);
  const load = useCallback(async () => {
    const mine = ++run.current;
    try {
      const d = await fetchLive();
      if (mine === run.current) { latest.current = d; setData(d); setFailed(false); }
    } catch { if (mine === run.current) setFailed(true); }
  }, [fetchLive]);
  useFocusEffect(useCallback(() => {
    load();
    const timer = setInterval(() => {
      const now = Date.now(), d = latest.current, gw = d?.gameweek;
      if (AppState.currentState === 'active' && d && anyMatchOn(d.fixtures.filter((f) => f.event === gw), now)) load();
    }, EVERY);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') load(); });
    return () => { run.current++; clearInterval(timer); sub.remove(); };
  }, [load]));
  const pull = useCallback(async () => { setPulling(true); await load(); setPulling(false); }, [load]);
  return { model, data, failed, pulling, pull };
}

function Score({ s }: { s: NonNullable<LiveView['squad']> }) {
  const parts = [
    s.provisional ? `+${s.provisional} provisional bonus` : null,
    s.subGain ? `${s.subGain > 0 ? '+' : ''}${s.subGain} from expected substitutions` : null,
    s.hit ? `−${s.hit} transfer hit` : null,
  ].filter(Boolean);
  const r = s.rank;
  return (
    <Card>
      <View accessible accessibilityLabel={`${plural(s.points, 'point')} this gameweek`} style={styles.pointsRow}>
        <Text style={styles.points}>{s.points}</Text><Text color="text2">points</Text>
      </View>
      {parts.length ? <Text variant="small" color="text2">Includes {parts.join(', ')}.</Text> : null}
      <Text>{s.averageKnown ? 'FPL average' : 'Estimated average'}: {s.average}</Text>
      <Text color="text2">{plural(s.done, 'player')} finished, {s.playing} playing, {s.toPlay} to play</Text>
      {r ? (
        <View style={{ gap: 2 }}>
          <Text variant="heading">{r.official ? 'Overall rank' : 'Estimated rank'}: {num(r.value)}</Text>
          {r.move == null ? null : (
            <Text variant="small" color={r.move > 0 ? 'green' : r.move < 0 ? 'red' : 'text2'}>
              {r.move ? `${r.move > 0 ? 'Up' : 'Down'} ${num(Math.abs(r.move))} since Gameweek ${r.since}` : `No change since Gameweek ${r.since}`}
            </Text>
          )}
          {r.official ? null : <Text variant="small" color="text2">FPL confirms ranks after the gameweek is scored.</Text>}
        </View>
      ) : null}
    </Card>
  );
}

function player(p: LivePlayer, club: string) {
  const state = p.phase === 'on' ? 'Playing' : p.phase === 'over' ? 'Finished' : 'To play';
  const role = p.role === 'C' ? (p.multiplier === 3 ? ' (Triple captain)' : ' (C)') : p.role === 'V' ? ' (V)' : '';
  const notes = [p.bonus ? `+${p.bonus} provisional bonus` : null, p.subbedIn ? 'Expected substitute' : null, p.subbedOut ? 'Did not play' : null].filter(Boolean).join(' · ');
  return <PlayerRow key={p.el.id} name={p.el.web_name + role} detail={`${club} · ${state}`} figure={p.phase === 'todo' && !p.points ? '–' : String(p.points)} note={notes || undefined}
    spoken={[p.el.web_name, p.role === 'C' ? 'captain' : p.role === 'V' ? 'vice captain' : null, plural(p.points, 'point'), state, notes].filter(Boolean).join(', ')} />;
}

function Match({ f, club, name, now }: { f: Fixture; club: (id: number) => string; name: (id: number) => string; now: number }) {
  const t = useTheme(), s = matchState(f, now), shown = s.phase === 'on' || s.phase === 'over', kick = f.kickoff_time ? when(Date.parse(f.kickoff_time)) : '';
  const events = matchEvents(f, name), score = `${f.team_h_score ?? 0} – ${f.team_a_score ?? 0}`;
  const says = `${club(f.team_h)} ${shown ? f.team_h_score ?? 0 : 'against'} ${club(f.team_a)} ${shown ? f.team_a_score ?? 0 : ''}, ${s.minute || kick}. ${events.map((e) => e.text).join(', ')}`;
  return (
    <View accessible accessibilityLabel={says} style={[styles.match, { borderColor: t.border }]}>
      <View style={styles.teams}>
        <Text style={[styles.team, { textAlign: 'right' }]}>{club(f.team_h)}</Text>
        <Text style={styles.score} color={shown ? 'text' : 'text3'}>{shown ? score : 'v'}</Text>
        <Text style={styles.team}>{club(f.team_a)}</Text>
      </View>
      <Text variant="small" color={s.phase === 'on' ? 'green' : 'text2'} style={{ textAlign: 'center' }}>{s.minute || kick}</Text>
      {events.length ? (
        <View style={styles.events}>
          {(['h', 'a'] as const).map((side) => (
            <View key={side} style={{ flex: 1 }}>
              {events.filter((e) => e.side === side).map((e, i) => <Text key={i} variant="small" color="text2" style={{ textAlign: side === 'h' ? 'right' : 'left' }}>{e.text}</Text>)}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export default function Live() {
  const t = useTheme(), now = useNow(), { team } = useData(), { model, data, failed, pulling, pull } = useLive();
  const view = useMemo(() => (model && data ? liveView(engine, model, data, now) : null), [model, data, now]);
  if (!model) return <Screen title="Live"><Waiting /></Screen>;
  if (!view || !data) {
    return (
      <Screen title="Live" onRefresh={pull} refreshing={pulling}>
        {failed ? <Card><Text variant="heading">Live scores are unavailable</Text><Text color="text2">Check your connection. FPL also closes for a short time around deadlines.</Text><Button label="Try again" onPress={pull} busy={pulling} /></Card> : <Waiting />}
      </Screen>
    );
  }
  const club = (id: number) => model.index.teams[id]?.short_name ?? '', name = (id: number) => model.index.els[id]?.web_name ?? 'Unknown player';
  const { squad } = view, status = view.on ? 'matches in progress' : view.finished ? 'all matches finished' : 'no match in progress';
  return (
    <Screen title="Live" subtitle={`Gameweek ${data.gameweek} · ${status}`} onRefresh={pull} refreshing={pulling}>
      {failed ? (
        <View accessibilityRole="alert" style={[styles.warn, { borderColor: t.amber }]}><Text variant="small">The last update failed. These figures are from {clock(data.at)}.{view.on ? ' Trying again every minute.' : ' Pull down to try again.'}</Text></View>
      ) : <Text variant="small" color="text2">Updated {clock(data.at)}{view.on ? '. Refreshes every minute.' : ''}</Text>}
      {squad ? <Score s={squad} /> : team ? (
        <Card><Text color="text2">FPL has not published your Gameweek {data.gameweek} squad yet.</Text></Card>
      ) : (
        <Card><Text color="text2">Add your team to see your live points and estimated rank.</Text><Button label="Add my team" onPress={() => router.navigate('/squad')} /></Card>
      )}
      <Card>
        <Text variant="heading" accessibilityRole="header">Matches</Text>
        {view.matches.length ? view.matches.map((f) => <Match key={f.id} f={f} club={club} name={name} now={now} />) : <Text color="text2">No matches are set for this gameweek.</Text>}
      </Card>
      {squad ? (
        <>
          <Card><Text variant="heading" accessibilityRole="header">Players counting</Text>{squad.counting.map((p) => player(p, club(p.el.team)))}</Card>
          {squad.others.length ? <Card><Text variant="heading" accessibilityRole="header">Not counting</Text>{squad.others.map((p) => player(p, club(p.el.team)))}</Card> : null}
        </>
      ) : null}
    </Screen>
  );
}
const styles = StyleSheet.create({
  pointsRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  points: { fontSize: 56, lineHeight: 64, fontWeight: '700', fontVariant: ['tabular-nums'] },
  warn: { borderLeftWidth: 3, paddingLeft: 10, paddingVertical: 4 },
  match: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, gap: 4 },
  teams: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  team: { flex: 1, fontWeight: '600' },
  score: { fontSize: 20, lineHeight: 26, fontWeight: '700', fontVariant: ['tabular-nums'], minWidth: 56, textAlign: 'center' },
  events: { flexDirection: 'row', gap: 24 },
});

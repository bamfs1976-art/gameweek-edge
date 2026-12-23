import { router } from 'expo-router';
import { useState } from 'react';
import { AccessibilityInfo, StyleSheet, TextInput } from 'react-native';
import { useData } from '../data/store';
import { parseTeamId } from '../data/team-id';
import { useTheme } from '../theme';
import { Button, Card, Text } from './ui';

export function TeamForm() {
  const t = useTheme(), { linkTeam } = useData();
  const [text, setText] = useState(''), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const say = (m: string) => { setProblem(m); AccessibilityInfo.announceForAccessibility(m); };
  const submit = async () => {
    const id = parseTeamId(text);
    if (!id) return say('Enter the number from your FPL team address or paste the whole link.');
    setProblem(''); setBusy(true);
    const bad = await linkTeam(id);
    setBusy(false);
    if (bad === 'notfound') say(`FPL has no team with the ID ${id}. Check the number and try again.`);
    else if (bad === 'offline') say('No connection. Check your signal or Wi-Fi, then try again.');
    else if (bad) say('FPL is not answering at the moment. Try again in a few minutes.');
    else router.navigate('/squad');
  };
  return (
    <Card>
      <Text variant="heading" accessibilityRole="header">Rate your squad</Text>
      <Text color="text2">Enter your FPL team ID to compare your eleven with the best eleven the model finds. No account needed. Your ID is saved on this phone and used only to fetch your team.</Text>
      <TextInput value={text} onChangeText={setText} onSubmitEditing={submit} accessibilityLabel="FPL team ID or link" placeholder="Team ID or link"
        placeholderTextColor={t.text3} autoCapitalize="none" autoCorrect={false} returnKeyType="go" keyboardAppearance={t.bg === '#0a0c0f' ? 'dark' : 'light'}
        style={[styles.input, { color: t.text, backgroundColor: t.raised, borderColor: problem ? t.red : t.text3 }]} />
      {problem ? <Text variant="small" color="red">{problem}</Text> : null}
      <Button label="Rate my squad" onPress={submit} busy={busy} />
      <Button label="Look around without a team" kind="quiet" onPress={() => router.navigate('/captain')} />
      <Text variant="small" color="text2">To find your ID, open the Points page on the FPL website. The ID is the number after “entry” in the address.</Text>
    </Card>
  );
}
const styles = StyleSheet.create({ input: { minHeight: 48, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 17 } });

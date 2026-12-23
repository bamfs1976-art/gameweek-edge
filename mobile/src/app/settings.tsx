import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, Platform, Switch, View } from 'react-native';
import { Button, Card, Screen, Text, TextLink } from '../components/ui';
import { REMIND_HOURS } from '../data/device';
import { remindersSupported } from '../data/reminders';
import { useData } from '../data/store';
import { useTheme } from '../theme';

const POLICY = 'https://gameweekedge.co.uk/privacy.html';
const Heading = ({ children }: { children: string }) => <Text variant="heading" accessibilityRole="header">{children}</Text>;

function Reminder() {
  const t = useTheme(), { remind, setRemind } = useData(), [refused, setRefused] = useState(false);
  if (!remindersSupported) return null;
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
        <View style={{ flex: 1 }}><Heading>Deadline reminder</Heading></View>
        <Switch value={remind} accessibilityLabel="Deadline reminder" trackColor={{ true: t.green }} onValueChange={async (on) => setRefused(!(await setRemind(on)))} />
      </View>
      <Text color="text2">A notification {REMIND_HOURS} hours before each FPL deadline. Your phone sets it by itself, so nobody else knows you asked.</Text>
      {refused ? (
        <>
          <Text color="red" accessibilityRole="alert">Notifications are off for Gameweek Edge. Turn them on in iPhone Settings, then try again.</Text>
          <Button label="Open iPhone Settings" kind="quiet" onPress={() => Linking.openSettings()} />
        </>
      ) : null}
    </Card>
  );
}

export default function Settings() {
  const { team, forgetTeam, erase } = useData(), [done, setDone] = useState(''), [busy, setBusy] = useState(false);
  const wipe = async () => {
    setBusy(true);
    try { await erase(); setDone('Done. Your team, reminder and saved data are gone. Public football data downloads again when you use the app.'); } catch { setDone('Some data could not be removed. Try again, or delete the app to remove it all.'); }
    setBusy(false);
  };
  const ask = () => {
    /* Alert has no buttons in a browser, where this runs only as a preview. */
    if (Platform.OS === 'web') return void wipe();
    Alert.alert('Erase everything on this phone?', 'This removes your team, your reminder and all saved football data. It cannot be undone.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Erase', style: 'destructive', onPress: wipe }]);
  };
  return (
    <Screen title="Settings and privacy" onSettings>
      <Card>
        <Heading>Your team</Heading>
        <Text color="text2">{team ? `${team.name}, ID ${team.id}. Saved on this phone.` : 'No team linked.'}</Text>
        {team ? <Button label="Remove my team" kind="quiet" onPress={forgetTeam} /> : <Button label="Add my team" kind="quiet" onPress={() => router.navigate('/squad')} />}
      </Card>
      <Reminder />
      <Card>
        <Heading>Your privacy</Heading>
        <Text>No accounts, no ads, no tracking and nothing to buy. The app does not count your visits.</Text>
        <Text style={{ fontWeight: '600' }}>What is saved on this phone</Text>
        <Text color="text2">Your team ID, your reminder setting and a saved copy of football data for when you have no signal.</Text>
        <Text style={{ fontWeight: '600' }}>What passes through our server</Text>
        <Text color="text2">Public FPL data. To show your team, the app sends your public team ID to our server, which fetches the page from FPL and passes it back. It may be held for a short time so the same page is not fetched twice. We do not build a list of who looked at what.</Text>
        <Text style={{ fontWeight: '600' }}>Who else is involved</Text>
        <Text color="text2">Netlify hosts the server. Like any web host, it handles your IP address and may keep it in short-term technical logs.</Text>
        <Text color="text2">We never ask for your FPL password.</Text>
        <TextLink label="Full privacy policy and contact" web onPress={() => Linking.openURL(POLICY)} />
      </Card>
      <Card>
        <Heading>Erase my data</Heading>
        <Text color="text2">Everything the app has saved is on this phone. This removes all of it. We keep no account or profile for you anywhere else.</Text>
        <Button label="Erase everything on this phone" kind="quiet" onPress={ask} busy={busy} />
        {done ? <Text accessibilityRole="alert">{done}</Text> : null}
      </Card>
    </Screen>
  );
}

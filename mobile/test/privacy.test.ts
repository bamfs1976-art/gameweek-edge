/* The app follows the website's rule of 22 December 2026: nothing about a
   reader on a server. The website guards it in dev/test-no-accounts.mjs; this
   guards it here, where one import could undo it. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { eraseAll, forgetTeamData, reminderTimes, type WipeStore } from '../src/data/device.ts';
import type { GameweekEvent } from '../src/engine/types.ts';

const root = new URL('..', import.meta.url).pathname;
const files = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));
const src = files.map((f) => readFileSync(join(root, 'src', f), 'utf8')).join('\n');
const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')).expo;
const site = (f: string) => readFileSync(join(root, '..', f), 'utf8');

test('the app talks to gameweekedge.co.uk and nobody else', () => {
  const hosts = new Set([...src.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]));
  assert.deepEqual([...hosts], ['gameweekedge.co.uk']);
});
test('it only reads: nothing is posted, and only football feeds are asked for', () => {
  assert.doesNotMatch(src, /method:\s*['"`](POST|PUT|PATCH|DELETE)|sendBeacon|XMLHttpRequest|WebSocket/i);
  const feeds = [...src.matchAll(/get(?:<[^(]*>)?\(\s*[`']([a-z-]+)/g)].map((m) => m[1]).concat([...src.matchAll(/extra\([^,]+,[^,]+, [`']([a-z-]+)/g)].map((m) => m[1]));
  assert.ok(feeds.length >= 8, 'the scan found the feeds: ' + feeds);
  const routes = site('netlify.toml');
  for (const f of new Set(feeds)) {
    assert.ok(['fpl', 'core-insights', 'team-elo', 'match-odds', 'euro-fixtures'].includes(f), 'unexpected feed ' + f);
    assert.ok(routes.includes(`from = "/api/${f}`), 'the website still serves ' + f);
  }
});
test('no push token, sign-in, analytics, payments or AI', () => {
  assert.doesNotMatch(src, /getExpoPushToken|getDevicePushToken|addPushTokenListener|supabase|anthropic|stripe|signIn|password"|analytics/i);
  const deps = Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies).join(' ');
  assert.doesNotMatch(deps, /supabase|firebase|sentry|analytics|amplitude|segment|posthog|purchases|stripe|tracking|updates|insights|device|application/i);
  assert.deepEqual(app.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-notifications')[1], { enableRemoteNotifications: false });
  assert.equal(app.ios.privacyManifests.NSPrivacyTracking, false);
  assert.deepEqual(app.ios.privacyManifests.NSPrivacyCollectedDataTypes, []);
});
test('Apple is told why each protected iPhone feature is used', () => {
  const mods = join(root, 'node_modules'), said = JSON.stringify(app.ios.privacyManifests.NSPrivacyAccessedAPITypes);
  const files = readdirSync(mods, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('PrivacyInfo.xcprivacy') && !f.includes('template'));
  assert.ok(files.length > 5, 'found the libraries');
  for (const f of files) for (const [need] of readFileSync(join(mods, f), 'utf8').matchAll(/NSPrivacyAccessedAPICategory\w+|\b[A-Z0-9]{4}\.1\b/g)) assert.ok(said.includes(need), `${need} from ${f}`);
});
test('no player photos or club badges', () => {
  assert.doesNotMatch(src, /<Image|api\/img|resources\.premierleague|expo-image/);
});
test('the notice is the website’s, word for word, and the privacy page is linked', () => {
  const notice = /NOTICE = '([^']+)'/.exec(src)![1];
  assert.ok(site('index.html').includes(notice));
  assert.ok(src.includes('https://gameweekedge.co.uk/privacy.html'));
  assert.ok(/iPhone app/.test(site('privacy.html')), 'the policy covers the app');
});

const memory = (keys: string[]) => {
  const m = new Map(keys.map((k) => [k, 'x']));
  const store: WipeStore = { getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => { m.set(k, v); }, removeItem: async (k) => { m.delete(k); }, getAllKeys: async () => [...m.keys()] };
  return { m, store };
};
test('removing a team removes every copy of it and nothing else', async () => {
  const { m, store } = memory(['team', 'picks-12-7', 'picks-12-8', 'transfers-12', 'history-12', 'picks-123-8', 'boot', 'remind']);
  await forgetTeamData(store, '12');
  assert.deepEqual([...m.keys()], ['picks-123-8', 'boot', 'remind']);
});
test('erase leaves nothing', async () => {
  const { m, store } = memory(['team', 'picks-1-1', 'boot', 'remind', 'recent-9']);
  await eraseAll(store);
  assert.equal(m.size, 0);
});
test('reminders: two hours before the next five deadlines, never in the past', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 26, 11) + h * 3600e3).toISOString();
  const now = Date.UTC(2026, 11, 26, 9, 30), ev = [200, 0, 72, 146, 300, 400, 500].map((h, i) => ({ id: i + 1, deadline_time: at(h) })) as GameweekEvent[];
  const r = reminderTimes(ev, now);
  assert.equal(r.length, 5);
  assert.equal(r[0].gameweek, 3, 'the deadline 90 minutes away is past its reminder');
  r.forEach((x) => { assert.equal(x.deadline - x.at, 2 * 3600e3); assert.ok(x.at > now); });
  assert.deepEqual(reminderTimes([], now), []);
});

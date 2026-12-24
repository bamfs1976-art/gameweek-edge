/* The app holds nothing about a reader on a server (22 December 2026).

   Accounts, the hosted AI scout, email, Telegram and push alerts, the
   feedback form and the analytics identifier were all removed on purpose.
   Each is easy to bring back by accident, one import at a time, so this
   file fails the build if one reappears, and runs the two pieces that
   remain: the visit count and the clean-up of older devices.

   Run: node dev/test-no-accounts.mjs */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFn, extractLine } from './extract.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const html = read('index.html');
let passes = 0, fails = 0;
const ok = (c, m) => { if (c) passes++; else { fails++; console.log('  ✗ ' + m); } };
const section = (t) => console.log('\n• ' + t);

section('the server has no endpoint that takes or stores a reader’s details');
const fns = readdirSync(join(ROOT, 'netlify/functions'));
for (const f of ['ai', 'feedback', 'feedback-inbox', 'analytics', 'push-key', 'push-subscribe', 'push-unsubscribe',
  'push-cron', 'push-live', 'efl-push-cron', 'alerts-channels', 'alerts-config', 'alerts-unsubscribe', 'telegram-webhook',
  'checkout', 'portal', 'stripe-webhook']) ok(!fns.includes(f + '.js'), f + '.js is gone');
const srv = fns.filter((f) => f.endsWith('.js')).map((f) => read('netlify/functions/' + f)).join('\n');
for (const t of ['gwedge_profiles', 'gwedge_watchlist', 'gwedge_rivals', 'gwedge_plans', 'gwedge_groups', 'gwedge_overrides',
  'gwedge_push_subs', 'gwedge_alert', 'gwedge_feedback', 'gwedge_ai_usage']) ok(!srv.includes(t), 'no function touches ' + t);
ok(!/api\.anthropic\.com|web-push|api\.resend\.com|api\.telegram\.org/.test(srv), 'and none calls an AI, push, email or Telegram service');
const toml = read('netlify.toml');
for (const m of toml.matchAll(/to = "\/\.netlify\/functions\/([a-z-]+)/g)) ok(fns.includes(m[1] + '.js'), 'the route to ' + m[1] + ' has a function behind it');
for (const m of toml.matchAll(/\[functions\."([a-z-]+)"\]/g)) ok(fns.includes(m[1] + '.js'), 'the schedule for ' + m[1] + ' has a function behind it');

section('the app has no sign-in, no cloud copy and no hosted AI');
for (const [re, what] of [[/supabase\.co/, 'the Supabase address'], [/GE_SUPABASE|\bsb\.from\(/, 'a database client'],
  [/type="password"/, 'a password box'], [/type="email"/, 'an email box'], [/\/api\/(ai|feedback|push-|analytics|alerts-)/, 'a retired endpoint'],
  [/PushManager\)|pushManager\.subscribe/, 'a push subscription'], [/'ge-anon',\s*id|setItem\('ge-(anon|src)'/, 'an analytics identifier'],
  [/id="consent-bar"/, 'a consent bar'], [/Sign in to|free account|AI scout|Scout AI/, 'wording about accounts or the AI scout']])
  ok(!re.test(html), 'index.html has no ' + what);

section('the Pro paywall scaffolding is gone');
for (const [re, what] of [[/function isPro\(/, 'the isPro() gate'],
  [/proLockWrap|proScrub/, 'the blur-lock wrapper'], [/openUpgrade/, 'an upgrade call'],
  [/Unlock Pro|Part of Pro/, 'Pro upsell wording'], [/[?&]upgrade=/, 'the Stripe ?upgrade return']])
  ok(!re.test(html), 'index.html has no ' + what);

ok(!existsSync(join(ROOT, 'src/auth/index.js')) && !/auth\.js/.test(read('sw.js')), 'the sign-in bundle is neither built nor cached');
ok(!/addEventListener\('push'/.test(read('sw.js')), 'the service worker does not listen for pushes');
ok(!existsSync(join(ROOT, 'efl/app/assets/push.js')), 'Fantasy EFL has no push reminder');

section('no page calls a font company');
for (const p of ['index.html', 'landing.html', 'privacy.html', 'record/index.html', 'efl/app/index.html', 'efl/app/checklist/index.html'])
  ok(!/fonts\.(googleapis|gstatic)/.test(read(p)), p);
ok(!/googleapis|gstatic|supabase\.co/.test(toml), 'and the security policy no longer allows one, or the database');
for (const css of ['fonts/fonts.css', 'fonts/record.css'])
  for (const m of read(css).matchAll(/url\((\/fonts\/[^)]+)\)/g)) ok(existsSync(join(ROOT, m[1])), css + ' points at a real file: ' + m[1]);
ok(/SIL OPEN FONT LICENSE/i.test(read('fonts/LICENSE.txt')), 'the font licence travels with the files');

section('the visit count carries nothing that identifies a reader');
{
  const sent = [], store = {};
  const mk = () => new Function('localStorage', 'window', 'fetch', 'apiBase',
    [extractLine(html, /const CONSENT_KEY='ge-consent';/), extractFn(html, 'countOff'), extractFn(html, 'setCountOff'),
      extractLine(html, /const COUNT_ONLY=\{[^\n]*/), extractFn(html, 'track'), 'return {track,setCountOff,COUNT_ONLY};'].join('\n'))(
    { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    { __GE_SRC: 'reddit' }, (u, o) => { sent.push(JSON.parse(o.body)); return Promise.resolve(); }, () => '');
  const app = mk();
  app.track('app_open', { mid: 123 });
  app.track('panel_view', { panel: 'squad' });
  app.track('team_linked', { mid: 456, via: 'id' });
  ok(sent.length === 2, 'only the counted events leave the device (' + sent.length + ')');
  ok(JSON.stringify(sent[0]) === JSON.stringify({ event: 'app_open', count_only: true, src: 'reddit' }), 'as a bare tally: ' + JSON.stringify(sent[0]));
  ok(!JSON.stringify(sent).includes('456'), 'the Manager ID a caller passes is never sent');
  ok(Object.keys(store).length === 0, 'and nothing is written to the device');
  app.setCountOff(true); app.track('app_open');
  ok(sent.length === 2, 'an objection stops it');
  app.setCountOff(false); app.track('app_open');
  ok(sent.length === 3 && !('ge-consent' in store), 'and can be withdrawn');

  const { countRow, handler } = require(join(ROOT, 'netlify/functions/track.js'));
  const row = countRow({ event: 'app_open', anon_id: 'abc', props: { mid: 9 }, src: 'evil' }, 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0)');
  ok(row.anon_id === null && row.ua === null, 'the server drops an id an old cached app still sends');
  ok(JSON.stringify(row.props) === '{"count_only":true,"dev":"mobile"}', 'and its props, and an unknown channel tag');
  for (const e of Object.keys(app.COUNT_ONLY)) ok(countRow({ event: e }, '') !== null, 'the server accepts ' + e);
  ok(countRow({ event: 'panel_view' }, '') === null && countRow(null, '') === null, 'and refuses anything else');
  ok((await handler({ httpMethod: 'GET' })).statusCode === 405, 'reads are refused');
}

section('the Social Studio is not in the published app');
{
  const { stripStudio } = await import('../scripts/strip-studio.mjs');
  const pub = stripStudio(html);
  const code = (h) => h.match(/<script>[\s\S]*?<\/script>/g).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const decls = (h) => new Set([...h.matchAll(/^(?:async )?function ([\w$]+)|^(?:const|let) ([\w$]+)/gm)].map((m) => m[1] || m[2]));
  const kept = decls(pub), gone = [...decls(html)].filter((n) => !kept.has(n));
  ok(gone.length > 60 && gone.includes('hydrateSocial') && gone.includes('renderSocialCard'), 'its code is removed (' + gone.length + ' pieces)');
  const words = new Set(code(pub).match(/[\w$]+/g));
  const dangling = gone.filter((n) => words.has(n));
  ok(dangling.length === 0, 'and nothing left behind calls it (' + dangling.join() + ')');
  ok(!/Social Studio|id:'studio'|ge-studio|\.soc-build/.test(pub.replace(/\/\*[\s\S]*?\*\//g, '')), 'no menu entry, panel, switch or styling remains');
  for (const s of pub.match(/<script>([\s\S]*?)<\/script>/g)) new Function(s.slice(8, -9));
  ok(true, 'and what ships still parses');
}

section('older devices are cleaned');
{
  const store = { 'ge-anon': 'x', 'ge-src': 'x', 'ge-consent': 'yes', 'ge-mid': '123', 'ge-watch': '[1]', 'sb-abc-auth-token': '{}', 'sb-abc-auth-token-code-verifier': 'v', 'ge-ai-scout-17': 't', 'ge-push-scope': '{}' };
  let dropped = null, unsub = false;
  const ls = { getItem: (k) => (k in store ? store[k] : null), removeItem: (k) => { delete store[k]; }, key: (i) => Object.keys(store)[i], get length() { return Object.keys(store).length; } };
  const w = { indexedDB: 1, PushManager: 1 };
  new Function('localStorage', 'window', 'indexedDB', 'navigator', 'CONSENT_KEY', extractFn(html, 'clearLegacyData') + '\nclearLegacyData();')(
    ls, w, { deleteDatabase: (n) => { dropped = n; } },
    { serviceWorker: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ unsubscribe: () => { unsub = true; } }) } }) } }, 'ge-consent');
  await new Promise((r) => setTimeout(r, 10));
  ok(Object.keys(store).sort().join() === 'ge-mid,ge-watch', 'the sign-in, identifier and AI replies go, the team and watchlist stay (' + Object.keys(store).join() + ')');
  ok(dropped === 'ge-auth' && unsub, 'so do the saved session and the push subscription');
  ok(/clearLegacyData\(\);/.test(extractFn(html, 'init')), 'and it runs at start');
}

section('the price recorder keeps the Price Centre’s history');
{
  const src = read('netlify/functions/price-recorder.js');
  const state = { snapshot: { 1: { c: 50, s: 'a', y: 0 }, 2: { c: 80, s: 'a', y: 1 } } };
  const sb = { from: (t) => ({ select: () => ({ eq: (_, k) => ({ maybeSingle: async () => ({ data: t === 'gwedge_push_state' && state[k] ? { value: state[k] } : null }) }) }), upsert: async (r) => { state[r.key] = r.value; } }) };
  const mod = { exports: {} };
  const boot = { teams: [{ id: 1, short_name: 'ARS' }], elements: [
    { id: 1, web_name: 'A', team: 1, element_type: 3, now_cost: 51, transfers_in_event: 9, transfers_out_event: 1 },
    { id: 2, web_name: 'B', team: 1, element_type: 4, now_cost: 80, transfers_in_event: 0, transfers_out_event: 5 }] };
  const run = (b) => { new Function('require', 'module', 'exports', 'process', 'fetch', src)(
    (n) => (n === '@supabase/supabase-js' ? { createClient: () => sb } : require(join(ROOT, 'netlify/functions', n))), mod, mod.exports,
    { env: { SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 'k' } }, async () => ({ json: async () => b })); return mod.exports.handler(); };
  const r = await run(boot);
  ok(r.body === 'recorded, 1 price change(s)', 'it reads the old sender’s snapshot and finds the change (' + r.body + ')');
  const days = state.price_log && state.price_log.days ? Object.values(state.price_log.days) : [];
  ok(days.length === 1 && JSON.stringify(days[0]).includes('51'), 'the change is logged');
  ok(!!state.price_flow && state.snapshot[1].c === 51, 'the flow is sampled and the snapshot moves on');
  const before = JSON.stringify(state);
  await run({ error: 'rollover' });
  ok(JSON.stringify(state) === before, 'an empty FPL reply changes nothing');
  ok(!/push_subs|webpush|manager_id/.test(src), 'and it knows nothing about readers');
}

console.log('\n' + (fails ? '✗' : '✓') + ' no accounts: ' + passes + ' passed, ' + fails + ' failed');
if (fails) process.exit(1);

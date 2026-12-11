/* Fantasy EFL push reminders: the rules, the subscribe endpoint and the
   scheduled sender. Supabase, web-push and the round feed are replaced by
   in-memory fakes, so nothing here touches the network. */
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let passes = 0, fails = 0;
const ok = (c, m) => { if (c) passes++; else { fails++; console.log('✗ ' + m); } };

const R = require(join(ROOT, 'netlify/lib/efl-remind.js'));
const D = await import(pathToFileURL(join(ROOT, 'efl/app/assets/deadline.js')).href);
const P = await import(pathToFileURL(join(ROOT, 'efl/app/assets/push.js')).href);
const HOUR = 3600e3;

/* ── Same minute as the calendar reminder ────────────────── */
{
  let same = 0, total = 0;
  const start = Date.UTC(2026, 6, 1, 11, 30);
  for (let t = start; t < start + 400 * 24 * HOUR; t += 37 * HOUR + 13 * 60e3) {
    const iso = new Date(t).toISOString();
    for (const w of ['eve', '24', '3']) { total++; if (R.reminderAt(iso, w) === D.reminderAt(iso, w)) same++; }
  }
  ok(same === total, `server reminder time matches the calendar file for every deadline and choice (${same}/${total})`);
  ok(JSON.stringify(Object.keys(R.REMIND_OPTIONS)) === JSON.stringify(Object.keys(D.REMIND_OPTIONS)), 'same three choices as the calendar');
  ok(Object.keys(R.REMIND_OPTIONS).every((k) => R.REMIND_OPTIONS[k].label === D.REMIND_OPTIONS[k].label), 'same labels');
  /* 7pm UK on the day before, across the October clock change. */
  const eve = R.reminderAt('2026-10-26T19:45:00Z', 'eve');
  ok(new Date(eve).toISOString() === '2026-10-25T19:00:00.000Z', '7pm UK the evening before, after the clocks go back');
  ok(R.reminderAt('nonsense', 'eve') === null, 'no deadline, no reminder');
}

/* ── Rounds from the official feed ───────────────────────── */
{
  const rounds = R.officialRounds([
    { roundNumber: 18, status: 'completed', lockoutDate: '2026-12-10T20:00:00Z' },
    { roundNumber: 19, status: 'upcoming', lockoutDate: '2026-12-13T12:30:00Z' },
    { roundNumber: 20, status: 'upcoming' },
    { roundNumber: 'x', status: 'upcoming', lockoutDate: '2026-12-20T12:30:00Z' },
  ]);
  ok(rounds.length === 1 && rounds[0].round === 19, 'only open rounds with an official deadline: completed, missing and malformed rounds dropped');
  ok(R.officialRounds(null).length === 0 && R.officialRounds({ error: 'x' }).length === 0, 'an error payload gives no rounds');
}

/* ── What is due, and only once ──────────────────────────── */
{
  const lock = Date.UTC(2026, 11, 13, 12, 30);
  const rounds = [{ round: 19, lockoutAt: new Date(lock).toISOString() }];
  const at3 = lock - 3 * HOUR;
  ok(R.dueReminders(rounds, at3 - 60e3, {}).every((d) => d.when !== '3'), 'not before its time');
  const due = R.dueReminders(rounds, at3 + 5 * 60e3, {});
  ok(due.length === 1 && due[0].when === '3' && due[0].round === 19, 'the 3-hour reminder is due 5 minutes after its time');
  ok(R.dueReminders(rounds, at3 + 5 * 60e3, { [R.sentKey(19, '3')]: 'x' }).length === 0, 'never twice');
  ok(R.dueReminders(rounds, lock - 24 * HOUR + R.GRACE_MS + 60e3, {}).every((d) => d.when !== '24'), 'a reminder found too late is dropped, not sent stale');
  ok(R.dueReminders(rounds, lock + 60e3, {}).length === 0, 'nothing after the round locks');
  const eveAt = R.reminderAt(rounds[0].lockoutAt, 'eve');
  ok(R.dueReminders(rounds, eveAt + 60e3, {}).some((d) => d.when === 'eve'), 'the evening-before reminder is due at 7pm UK');
  const pruned = R.pruneSent({ '18:eve': 'a', '19:3': 'b' }, rounds, at3);
  ok(!('18:eve' in pruned) && pruned['19:3'] === 'b', 'markers for locked rounds are pruned');
}

/* ── The message ─────────────────────────────────────────── */
{
  const lock = Date.UTC(2026, 11, 13, 12, 30);
  const m = R.reminderMessage({ round: 19, when: '3', lockoutAt: new Date(lock).toISOString() }, lock - 3 * HOUR - 5 * 60e3);
  ok(m.title === 'Fantasy EFL round 19 deadline', 'title names the game and round');
  ok(m.body.includes('Sun 13 Dec, 12:30 UK time') && m.body.includes('about 3 hours'), 'body gives the UK deadline and time left: ' + m.body);
  ok(m.url === '/fantasy-efl/checklist/' && m.tag === 'efl-deadline-19', 'opens the checklist, one notification per round');
  const late = R.reminderMessage({ round: 19, when: '3', lockoutAt: new Date(lock).toISOString() }, lock - 40 * 60e3);
  ok(late.body.includes('40 minutes'), 'short time left in minutes');
}

/* ── Storing the choice without touching FPL alerts ──────── */
{
  const fresh = R.mergePrefs(null, { efl_deadline: 'eve' }, 'efl');
  ok(fresh.efl_deadline === 'eve' && Object.keys(R.FPL_OFF).every((k) => fresh[k] === false), 'a new EFL-only browser gets every FPL alert off');
  ok(!R.fplActive(fresh), 'and counts as FPL-inactive');
  const fpl = { price: true, injury: false, quiet: { on: true }, watchIds: [3] };
  const both = R.mergePrefs(fpl, { efl_deadline: '24' }, 'efl');
  ok(both.price === true && both.injury === false && both.quiet.on && both.watchIds[0] === 3 && both.efl_deadline === '24', 'an EFL opt-in keeps every FPL choice');
  const back = R.mergePrefs(both, { price: false, watchIds: [] }, 'fpl');
  ok(back.efl_deadline === '24' && back.price === false && back.injury === undefined, 'an FPL update replaces FPL choices and keeps the EFL reminder');
  ok(R.mergePrefs(both, { efl_deadline: 'eve' }, 'fpl').efl_deadline === '24', 'the FPL app cannot change the EFL reminder');
  ok(R.mergePrefs(null, null, 'fpl', { price: true }).price === true, 'FPL with no prefs gets the defaults');
  ok(R.mergePrefs(both, { efl_deadline: 'weekly' }, 'efl').efl_deadline === false, 'an unknown time turns the reminder off rather than guessing');
  ok(R.fplActive(null) && R.fplActive({}), 'no prefs: FPL alerts on, as the FPL senders read it');
}

/* ── Fakes for the functions ─────────────────────────────── */
function fakeDb(rows, state = {}) {
  const db = { rows: rows.map((r) => ({ ...r })), state: { ...state }, deleted: [] };
  const table = (name) => {
    let filter = null;
    const q = {
      select() { return q; },
      eq(col, v) { filter = [col, v]; return q; },
      async maybeSingle() {
        if (name === 'gwedge_push_state') return { data: filter && filter[1] in db.state ? { value: db.state[filter[1]] } : null };
        return { data: db.rows.find((r) => r[filter[0]] === filter[1]) || null };
      },
      then(res) { return Promise.resolve({ data: db.rows }).then(res); },
      async upsert(row) {
        if (name === 'gwedge_push_state') db.state[row.key] = JSON.parse(JSON.stringify(row.value));
        else { const i = db.rows.findIndex((r) => r.endpoint === row.endpoint); if (i >= 0) db.rows[i] = row; else db.rows.push(row); }
        return {};
      },
      delete() { return { eq: async (c, v) => { db.deleted.push(v); db.rows = db.rows.filter((r) => r[c] !== v); return {}; } }; },
    };
    return q;
  };
  return { db, client: { from: table } };
}
function stub(mod, exportsObj) { require.cache[require.resolve(mod, { paths: [ROOT] })] = { id: mod, filename: mod, loaded: true, exports: exportsObj }; }
const sent = [];
let current = null;
stub('@supabase/supabase-js', { createClient: () => current.client });
stub('web-push', { setVapidDetails() {}, async sendNotification(sub, payload) { sent.push({ to: sub.endpoint, payload: JSON.parse(payload) }); } });
Object.assign(process.env, { SUPABASE_URL: 'x', SUPABASE_SERVICE_ROLE_KEY: 'x', VAPID_PUBLIC_KEY: 'x', VAPID_PRIVATE_KEY: 'x', URL: 'https://example.test' });

/* ── push-subscribe ──────────────────────────────────────── */
{
  const sub = require(join(ROOT, 'netlify/functions/push-subscribe.js'));
  const call = (body) => sub.handler({ httpMethod: 'POST', body: JSON.stringify(body) }).then((r) => ({ code: r.statusCode, ...JSON.parse(r.body) }));
  const S = (e) => ({ endpoint: e, keys: { p256dh: 'p', auth: 'a' } });
  current = fakeDb([{ endpoint: 'fpl1', p256dh: 'p', auth: 'a', user_id: 'u1', manager_id: 77, prefs: { price: true, injury: false } }]);
  let r = await call({ subscription: S('fpl1'), app: 'efl', prefs: { efl_deadline: '3' } });
  const row = current.db.rows[0];
  ok(r.code === 200 && r.fpl === true && r.efl === '3', 'EFL opt-in on an FPL browser answers fpl:true, efl:3');
  ok(row.user_id === 'u1' && row.manager_id === 77 && row.prefs.price === true && row.prefs.injury === false, 'the FPL account and choices survive the EFL opt-in');
  r = await call({ subscription: S('fpl1'), prefs: { price: false } });
  ok(current.db.rows[0].prefs.efl_deadline === '3' && current.db.rows[0].prefs.price === false, 'an FPL settings change keeps the EFL reminder');
  r = await call({ subscription: S('fpl1'), app: 'efl', prefs: { efl_deadline: false } });
  ok(!r.removed && current.db.rows.length === 1 && current.db.rows[0].prefs.efl_deadline === false, 'EFL off on an FPL browser keeps the subscription');

  current = fakeDb([]);
  r = await call({ subscription: S('efl1'), app: 'efl', prefs: { efl_deadline: 'eve' } });
  ok(r.fpl === false && current.db.rows[0].prefs.price === false && current.db.rows[0].user_id === null, 'a new EFL-only browser stores FPL alerts off');
  r = await call({ subscription: S('efl1'), app: 'efl', prefs: { efl_deadline: false } });
  ok(r.removed === true && current.db.rows.length === 0, 'EFL off on an EFL-only browser deletes it and tells the page to unsubscribe');
  r = await call({ subscription: { endpoint: 'z' }, app: 'efl' });
  ok(r.code === 400, 'a malformed subscription is refused');
}

/* ── efl-push-cron ───────────────────────────────────────── */
{
  const cron = require(join(ROOT, 'netlify/functions/efl-push-cron.js'));
  ok(cron.config.schedule === '*/15 * * * *', 'runs every 15 minutes');
  const toml = (await import('node:fs')).readFileSync(join(ROOT, 'netlify.toml'), 'utf8');
  ok(/\[functions\."efl-push-cron"\]\s*\n\s*schedule = "\*\/15 \* \* \* \*"/.test(toml), 'the schedule is declared in netlify.toml, where this site\'s deploys read it');
  /* Every function that sets a schedule in code must also have one in
     netlify.toml with the same value, or it never runs on this site. */
  const fsm = await import('node:fs');
  for (const f of fsm.readdirSync(join(ROOT, 'netlify/functions')).filter((n) => n.endsWith('.js'))) {
    const m = fsm.readFileSync(join(ROOT, 'netlify/functions', f), 'utf8').match(/exports\.config\s*=\s*\{\s*schedule:\s*'([^']+)'/);
    if (!m) continue;
    const name = f.replace(/\.js$/, '');
    const t = toml.match(new RegExp('\\[functions\\."' + name + '"\\]([^\\[]*)'));
    const ts = t && t[1].match(/schedule\s*=\s*"([^"]+)"/);
    ok(!!ts && ts[1] === m[1], name + ' has its schedule (' + m[1] + ') in netlify.toml');
  }
  const lock = Date.now() + 3 * HOUR - 5 * 60e3;       /* the 3-hour reminder is 5 minutes overdue */
  let fetched = null;
  globalThis.fetch = async (url) => { fetched = url; return { ok: true, json: async () => [{ roundNumber: 21, status: 'upcoming', lockoutDate: new Date(lock).toISOString() }] }; };
  current = fakeDb([
    { endpoint: 'a', p256dh: 'p', auth: 'a', prefs: { efl_deadline: '3' } },
    { endpoint: 'b', p256dh: 'p', auth: 'a', prefs: { efl_deadline: 'eve' } },
    { endpoint: 'c', p256dh: 'p', auth: 'a', prefs: { price: true } },
    { endpoint: 'd', p256dh: 'p', auth: 'a', prefs: { efl_deadline: '3', quiet: { on: true, from: '00:00', to: '23:59', tz: 'UTC', deadline: false } } },
  ], { efl_remind_sent: { '5:eve': 'old' } });
  sent.length = 0;
  const out = await cron.handler();
  ok(fetched === 'https://example.test/api/efl/rounds', 'reads our cached /api/efl/rounds, not the official feed');
  ok(sent.length === 1 && sent[0].to === 'a', 'only readers who chose 3 hours get the 3-hour push: ' + out.body);
  ok(sent[0] && sent[0].payload.title === 'Fantasy EFL round 21 deadline', 'with the round in the title');
  ok(!sent.some((s) => s.to === 'c'), 'FPL-only readers get nothing');
  ok(!sent.some((s) => s.to === 'd'), 'quiet hours that block deadline reminders are respected');
  ok(current.db.state.efl_remind_sent['21:3'] && !('5:eve' in current.db.state.efl_remind_sent), 'marked as sent, old markers pruned');
  sent.length = 0;
  await cron.handler();
  ok(sent.length === 0, 'the next run sends nothing again');
  globalThis.fetch = async () => ({ ok: false, status: 502, json: async () => ({}) });
  const down = await cron.handler();
  ok(down.statusCode === 200 && /unavailable/.test(down.body), 'a feed outage is a quiet no-op');
}

/* ── The page's helpers ──────────────────────────────────── */
{
  const mem = { v: {}, getItem(k) { return this.v[k] ?? null; }, setItem(k, val) { this.v[k] = val; } };
  ok(P.readScope(mem) === null, 'no scope stored yet');
  P.writeScope({ fpl: false, efl: '24' }, mem);
  const sc = P.readScope(mem);
  ok(sc.fpl === false && sc.efl === '24', 'scope round-trips');
  mem.v[P.SCOPE_KEY] = '{"fpl":true,"efl":"weekly"}';
  ok(P.readScope(mem).efl === false, 'an unknown time reads as off');
  ok(/home screen/.test(P.pushStatusText({ supported: false })), 'unsupported browser: explains the iPhone home screen step');
  ok(/blocked/.test(P.pushStatusText({ supported: true, permission: 'denied' })), 'blocked: says how to fix it');
  ok(P.pushStatusText({ supported: true, permission: 'granted', on: true, when: '24' }).includes('24 hours before'), 'on: names the chosen time');
  ok(/Free/.test(P.pushStatusText({ supported: true, permission: 'default', on: false })), 'off: says it is free');
}

console.log(`\n${passes} passed, ${fails} failed`);
if (fails) process.exit(1);

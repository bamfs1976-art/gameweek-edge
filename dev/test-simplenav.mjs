/*
 * Navigation + depth contract, post-overhaul.
 *
 * What must hold:
 *  1. The sidebar and the bottom tab bar render the SAME six destinations,
 *     with identical labels and order:
 *     Home · Squad · Players · Live · Leagues · More.
 *  2. Depth (Essentials/Everything) decides how much the Home page shows:
 *     Essentials is the decision cards alone; Everything adds the named
 *     sections (Model XI, Differentials, Live state) and their jump nav.
 *  3. A panel that is not a nav destination is still reachable by URL —
 *     the load-bearing case. If depth or the tab nav ever leaks into
 *     openPanel, every bookmark and shared link breaks.
 *  4. Path routing: a deep path renders the right panel; in-app navigation
 *     pushes history and back returns.
 *
 * Drives the real app against dev/mock_fpl.py. Skips (exit 0) when
 * Playwright's browser or python3 is unavailable.
 *
 * Run: node dev/test-simplenav.mjs   (wired into npm test)
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

let chromium;
try{ ({ chromium } = await import('playwright')); }
catch(_){ console.log('· nav contract: playwright not installed, skipped'); process.exit(0); }

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8731;
const BASE = 'http://127.0.0.1:' + PORT;

if(spawnSync('python3', ['-c', 'import sys'], { stdio: 'ignore' }).status !== 0){
  console.log('· nav contract: python3 unavailable, skipped'); process.exit(0);
}
if(!existsSync(join(REPO, 'dev', 'mock_fpl.py'))){
  console.log('· nav contract: mock server missing, skipped'); process.exit(0);
}

/* Reuse a mock server that is already up (a dev loop), else start one. */
let mock = null;
let up = false;
try{ up = (await fetch(BASE + '/api/fpl/bootstrap-static/')).ok; }catch(_){}
if(!up){
  mock = spawn('python3', [join(REPO, 'dev', 'mock_fpl.py')], {
    cwd: REPO, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore',
  });
  for(let i = 0; i < 40 && !up; i++){
    try{ up = (await fetch(BASE + '/api/fpl/bootstrap-static/')).ok; }
    catch(_){ await new Promise(r => setTimeout(r, 250)); }
  }
}
const stop = () => { if(mock){ try{ mock.kill(); }catch(_){} } };
process.on('exit', stop);
if(!up){ stop(); console.log('· nav contract: mock server did not start, skipped'); process.exit(0); }

let b;
try{
  b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
}catch(err){
  stop();
  console.log('· nav contract: no chromium available, skipped (' + String(err.message).split('\n')[0] + ')');
  process.exit(0);
}

const results = [];
const check = (name, got, want) => {
  const ok = typeof want === 'function' ? want(got) : got === want;
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}` + (ok ? '' : `\n    got ${JSON.stringify(got)}`));
};

const open = async (density, path, viewport, mode) => {
  const ctx = await b.newContext({ viewport: viewport || { width: 1280, height: 1100 } });
  await ctx.addInitScript(([d, m]) => {
    try{
      localStorage.setItem('ge-api-base', 'http://127.0.0.1:8731');
      localStorage.setItem('ge-visited', '1');      /* never bounce to /welcome */
      if(d) localStorage.setItem('ge-density', d);
      /* Terminal is the pre-existing experience every check below was
         written against; simple is the new default and gets its own block. */
      localStorage.setItem('ge-mode', m || 'terminal');
      /* Likewise the first-run flow: finished, so Home is the board these
         checks were written against. The flow has its own block. */
      localStorage.setItem('ge-onboard', 'done');
    }catch(_){}
  }, [density, mode]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).split('\n')[0]));
  await page.goto(BASE + (path || '/'), { waitUntil: 'load' });
  await page.waitForTimeout(3500);
  return { ctx, page, errors };
};
const shell = (page) => page.evaluate(() => ({
  sidebar: [...document.querySelectorAll('#sb-nav .nav-area-btn .nav-area-label')]
    .map(e => e.textContent.trim()),
  bottom: [...document.querySelectorAll('#bottom-nav .bn-item .bn-label')]
    .map(e => e.textContent.trim()),
  tabs: [...document.querySelectorAll('#area-tabs .area-tab')].map(e => e.textContent.trim()),
  hero: !!document.querySelector('.dc-hero'),
  pair: !!document.querySelector('.dc-pair'),
  jumpShown: (() => { const j = document.querySelector('.dash-jump'); return !!(j && j.offsetParent); })(),
  sectionsShown: (() => { const g = document.querySelector('.quad-grid'); return !!(g && g.offsetParent); })(),
  chipRow: !!document.querySelector('.dash-chips'),
  coachMark: !!document.querySelector('.tour'),
  densityLabel: document.getElementById('density-btn')?.textContent.trim(),
  title: document.getElementById('tb-title')?.textContent.trim(),
  area: document.getElementById('tb-area')?.textContent.trim(),
  path: location.pathname,
}));

const NAV_LABELS = ['Home', 'Squad', 'Players', 'Live', 'Leagues', 'More'];

/* ── essentials ── */
{
  const { ctx, page, errors } = await open('beginner', '/overview');
  const s = await shell(page);
  check('one nav map: sidebar is Home·Squad·Players·Live·Leagues·More', s.sidebar.join('|'), NAV_LABELS.join('|'));
  check('one nav map: bottom tabs carry identical labels and order', s.bottom.join('|'), s.sidebar.join('|'));
  check('essentials: the DecisionCard hero renders', s.hero, true);
  check('essentials: transfer + chip sibling cards render', s.pair, true);
  check('essentials: the deeper sections stay out of the flow', s.sectionsShown, false);
  check('essentials: no section jumper', s.jumpShown, false);
  check('the old chip row is gone', s.chipRow, false);
  check('no coach marks over the page', s.coachMark, false);
  check('depth control reads Essentials', s.densityLabel, 'Depth: Essentials');
  check('essentials: no page errors', errors.length, 0);
  await ctx.close();
}

/* ── simple mode: the five-panel rail ── */
{
  const { ctx, page, errors } = await open('beginner', '/', null, 'simple');
  const s = await shell(page);
  const SIMPLE = ['This Gameweek', 'My Squad', 'Transfer Planner', 'Mini-Leagues', 'Price Predictor', 'More'];
  check('simple: the rail is the five panels plus More', s.sidebar.join('|'), SIMPLE.join('|'));
  check('simple: bottom tabs carry the same six, in their short forms', s.bottom.join('|'), 'Home|Squad|Plan|Leagues|Prices|More');
  check('simple: every tab label is one word of seven letters or fewer', s.bottom.every(l => /^[A-Za-z]{1,7}$/.test(l)), true);
  check('simple: no page errors', errors.length, 0);
  /* Every panel stays reachable: a deep link to a panel outside the five. */
  await page.evaluate(() => openPanel('fixtures'));
  await page.waitForTimeout(800);
  check('simple: a panel outside the rail still opens by name', await page.evaluate(() => document.getElementById('tb-title')?.textContent.trim()), 'Fixtures');
  await ctx.close();
}
{
  /* No stored mode at all: a signed-out visitor is simple by default, and a
     device that already carried a linked team keeps the full rail. */
  const fresh = async (mid) => {
    const c = await b.newContext({ viewport: { width: 1280, height: 1100 } });
    await c.addInitScript(([m]) => { try{
      localStorage.setItem('ge-api-base', 'http://127.0.0.1:8731');
      localStorage.setItem('ge-visited', '1');
      localStorage.setItem('ge-onboard', 'done');
      if(m) localStorage.setItem('ge-mid', m);
    }catch(_){} }, [mid]);
    const p = await c.newPage();
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.waitForTimeout(3000);
    const labels = await p.evaluate(() => [...document.querySelectorAll('#sb-nav .nav-area-label')].map(e => e.textContent.trim()));
    const stored = await p.evaluate(() => localStorage.getItem('ge-mode'));
    await c.close();
    return { labels, stored };
  };
  const a = await fresh(null);
  check('no stored mode, no team: the rail is simple', a.labels[0], 'This Gameweek');
  const b2 = await fresh('101');
  check('no stored mode, team already linked: the device keeps the full rail', b2.labels.join('|'), NAV_LABELS.join('|'));
  check('and records that as terminal so it never flips later', b2.stored, 'terminal');
}

/* ── simple pages: short, plain, and the same advice as the full ones ── */
{
  const seed = async (o) => {
    const ctx = await b.newContext({ viewport: { width: o.w || 390, height: 844 } });
    await ctx.addInitScript((x) => { try{
      if(sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1');
      localStorage.setItem('ge-api-base', 'http://127.0.0.1:8731'); localStorage.setItem('ge-visited', '1'); localStorage.setItem('ge-onboard', 'done');
      if(x.mode) localStorage.setItem('ge-mode', x.mode); if(x.mid) localStorage.setItem('ge-mid', x.mid);
    }catch(_){} }, o);
    const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e).split('\n')[0]));
    await page.goto(BASE + '/', { waitUntil: 'load' });
    return { ctx, page, errors };
  };
  const text = (page, sel) => page.evaluate(q => (document.querySelector(q) || {}).textContent || '', sel);
  const show = async (page, id, sel) => { await page.evaluate(i => openPanel(i), id); await page.waitForSelector(sel, { timeout: 15000 }).catch(() => {}); };
  const { ctx, page, errors } = await seed({ mode: 'simple', mid: '101' });
  await page.waitForSelector('.hm-pl', { timeout: 15000 }).catch(() => {});
  const home = await page.evaluate(() => ({ captain: document.querySelector('[data-call=captain] .hm-bars b').textContent, swap: [...document.querySelectorAll('[data-call=transfers] .hm-swap .is-out b,[data-call=transfers] .hm-swap .is-in b')].map(e => e.textContent), gain: (document.querySelector('[data-call=transfers] .hm-swap .pos') || {}).textContent }));
  check('home: captain, transfer, lineup and chip come first', await page.evaluate(() => [...document.querySelectorAll('[data-call]')].slice(0, 4).map(e => e.dataset.call).join('|')), 'captain|transfers|lineup|chips');
  check('home: eleven players on the pitch, one captain, no photos or badges', await page.evaluate(() => [document.querySelectorAll('.hm-pl').length, document.querySelectorAll('.hm-c').length, document.querySelectorAll('.hm img,.hm .crest').length].join()), '11,1,0');
  check('home: the total is the eleven plus the captain again', await page.evaluate(() => { const H = window._hm, s = H.tips && H.better || H.side; return document.querySelector('.hm-total b').textContent === (s.xi.reduce((t, e) => t + H.xp(e), 0) + H.xp(s.cap)).toFixed(1); }), true);
  check('home: the points name their gameweek, the same one as the deadline', await page.evaluate(() => { const g = t => (t.match(/Gameweek (\d+)/) || [])[1], a = g(document.querySelector('.hm-pitch h2').textContent); return !!a && a === String(window._hm.gw) && a === g(window._hm.deadline); }), true);
  check('home: the tips change only what the page says they change', await page.evaluate(() => { const H = window._hm; if(!H.better) return true;
    const ids = x => x.xi.map(e => e.id), out = ids(H.side).filter(i => !ids(H.better).includes(i)), call = document.querySelector('[data-call=lineup] h3').textContent;
    return out.length <= 1 && out.every(i => call.includes(H.b.els[i].web_name)); }), true);
  check('home: the tips button shows the team as picked, and keeps focus', await page.evaluate(() => { const b = document.querySelector('.hm-tips'); if(!b) return true; const t = () => document.querySelector('.hm-total b').textContent, was = t(); b.click(); const now = t(), H = window._hm;
    const ok = now === hmTotal(H.side, H.xp).toFixed(1) && document.activeElement.className === 'hm-tips'; document.querySelector('.hm-tips').click(); return ok && t() === was; }), true);
  check('home: tapping a player shows his chances', await page.evaluate(() => { document.querySelector('.hm-pl').click(); const ok = document.querySelectorAll('.hm-sel .hm-bar').length === 2 && document.querySelector('.hm-pl').getAttribute('aria-pressed') === 'true'; document.querySelector('.hm-pl').click(); return ok && !document.querySelector('.hm-sel'); }), true);
  check('home: a swap or captain who is not in the eleven never breaks the side', await page.evaluate(() => { const a = { id: 1 }, c = { id: 2 }, d = { id: 3 }, r = hmWithTips({ xi: [a, c], cap: a }, { out: a, in: d }, a); return r.xi.map(e => e.id).join() + '|' + r.cap; }), '3,2|null');
  check('home: a blank shows as a gap and a double as two opponents', await page.evaluate(async () => { const b = MEM._idx, fx = await loadFixtures(), gw = openGw(b, fx), f = fx.find(x => x.event === gw), e = b.elements.find(x => x.team === f.team_h);
    const cell = l => { const d = document.createElement('div'); d.innerHTML = hmFixtures(b, l, [e], gw, true); return d.querySelector('tbody td').innerHTML; };
    return /no match/.test(cell(fx.filter(x => x !== f))) + '|' + /<br>/.test(cell(fx.concat({ ...f, id: 99999 }))); }), 'true|true');
  check('home: no jargon and nothing wider than the phone', await page.evaluate(() => /\b(xP|EV|EO|P10|haul)\b/.test(document.querySelector('.hm').textContent) + '|' + (document.documentElement.scrollWidth <= innerWidth)), 'false|true');
  await page.click('.hm-under > summary');
  await page.waitForSelector('.hm-under .mw-row', { timeout: 15000 }).catch(() => {});
  check('home: the old My Week page opens underneath', await page.evaluate(() => [...document.querySelectorAll('.hm-under .mw-lab')].slice(0, 2).map(e => e.textContent).join()), 'Captain,Transfer');
  check('home: the lineup call is the Squad page checker', await page.evaluate(async () => {
    const b = MEM._idx, nf = buildNextFix(b, await loadFixtures()), pk = await loadPicks('101', b.cur.id);
    const w = lineupCheck(b, pk, nf), first = w.find(i => i.level === 'warn') || w[0], call = document.querySelector('[data-call=lineup] h3').textContent;
    return first.swap ? call.includes(first.swap.in.web_name) && call.includes(first.swap.out.web_name) : first.level === 'ok' ? call === 'Your lineup looks good' : call === 'Check your team'; }), true);
  check('simple home: the hobby notice is on the page', await text(page, '.sp-legal'), t => /free hobby project/.test(t) && /never a guarantee/.test(t));
  check('simple home: no chip advice for a gameweek already gone', await page.evaluate(() => {
    const b = MEM._idx, done = spChip(b, [{ event: 5, team_h: 1, team_a: 2 }], { chips: [] }, [], { picks: [] }, {}, 6); return done.call; }), 'Save them');
  check('captain and lineup advice skips a gameweek under way', await page.evaluate(async () => {
    const b = MEM._idx, fx = await loadFixtures(), gw = openGw(b, fx); let first = true;
    const mid = fx.map(f => { if(f.event !== gw || !first) return f; first = false; return { ...f, started: true }; });
    const after = openGw(b, mid), m = captainFix(b, mid), plan = captainPlan(b, mid, 7);
    return after > gw && Object.values(m).length > 0 && Object.values(m).every(n => n.event === after) && plan[0].gw === after; }), true);
  check('chips: a set about to expire is played, not saved', await page.evaluate(() => {
    const b = { ...MEM._idx, events: [] }, T = b.raw.teams.map(t => t.id), fx = [];
    for (let g = 17; g <= 38; g++) for (let i = 0; i + 1 < T.length; i += 2) fx.push({ id: g * 100 + i, event: g, team_h: T[i], team_a: T[i + 1], team_h_difficulty: 3, team_a_difficulty: 3 });
    const r = spChip(b, fx, { chips: [] }, [], { picks: [] }, {}, 17); return /^Play /.test(r.call) + '|' + r.why; }), 'true|4 chips expire after Gameweek 19. You can play one a week');
  check('chips: only one place decides which chips are left', await page.evaluate(() =>
    [spChip, hydrateMyWeek, hydrateDashboard, hydrateChips].map(f => /chipsInHand\(/.test(String(f)) && !/hist\.chips\|\|\[\]\)\.map\(c=>c\.name\)/.test(String(f))).join()), 'true,true,true,true');
  check('transfers: totals skip a gameweek under way, for every club', await page.evaluate(async () => {
    const b = MEM._idx, fx = await loadFixtures(), gw = openGw(b, fx); let n = 0;
    const mid = fx.map(f => f.event === gw && n++ < 5 ? { ...f, started: true, finished: true, finished_provisional: true, team_h_score: 1, team_a_score: 0 } : f);
    const starts = h => [...new Set(Object.values(h).map(a => a[0].event))].sort((a, c) => a - c).join();
    return [starts(buildHorizon(b, mid, 5)) === String(gw + 1), Object.values(buildHorizon(b, mid, 5)).every(a => a.length === 5), starts(buildHorizon(b, mid, 5, { locked: true })).split(',').includes(String(gw))].join(); }), 'true,true,true');
  check('chips: roadmap weeks past Gameweek 19 are marked for the second set', await page.evaluate(() => {
    const base = MEM._idx, T = base.raw.teams.map(t => t.id), card = (from) => {
      const b = { ...base, events: [], upcoming: { id: from }, cur: { id: from } }, fx = [];
      for (let g = from; g <= 38; g++) for (let i = 0; i + 1 < T.length; i += 2) fx.push({ id: g * 100 + i, event: g, team_h: T[(i + g) % T.length], team_a: T[(i + 1 + g) % T.length], team_h_difficulty: 3, team_a_difficulty: 3 });
      return { road: chipRoadmapCard(b, fx), plan: chipPlanCard(b, fx) }; };
    const now = card(17), later = card(21), early = card(8), rows = now.road.split('dl-row').slice(1);
    return [rows.length > 0 && rows.every(r => /second set/.test(r) === (+r.match(/: GW(\d+)/)[1] > 19)), /first set expires after GW19/i.test(now.road), !/second set/.test(later.road), /expire after GW19/.test(now.plan) && !/costs nothing/.test(now.plan), /costs nothing until/.test(early.plan)].join(); }), 'true,true,true,true,true');
  check('chips: a first-half chip is back for the second half', await page.evaluate(() =>
    spChip(MEM._idx, [], { chips: ['wildcard', '3xc', 'bboost', 'freehit'].map(name => ({ name, event: 9 })) }, [], { picks: [] }, {}, 21).call), 'Save them');
  await show(page, 'transfers', '.sp-seg');
  const move = await text(page, '.sp-lead');
  check('simple transfers: the same move as Home', home.swap.length === 2 && home.swap.every(n => move.includes(n)) && move.includes(home.gain), true);
  await page.click('.sp-seg button:first-child');
  check('simple transfers: the position filter works', await page.evaluate(() => document.querySelector('.sp-seg button').getAttribute('aria-pressed') + document.querySelectorAll('#sp-targets .sp-item').length), 'true5');
  await show(page, 'captain', '.sp-top');
  check('simple captain: the same pick as Home', await text(page, '.sp-name'), home.captain);
  check('simple pages: no jargon', await page.evaluate(() => /\b(xP|EV|EO|P10|haul)\b/.test(document.querySelector('.sp').textContent)), false);
  check('simple pages: nothing wider than the phone', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.evaluate(() => { setDisplayMode('terminal'); });
  await page.waitForTimeout(1500);
  check('terminal: the full Captaincy Lab is untouched', await page.evaluate(() => !document.querySelector('.sp') && /Captaincy Lab/.test(document.querySelector('h1').textContent)), true);
  check('simple pages: no page errors', errors.length, 0);
  await ctx.close();

  const n = await seed({});
  await n.page.waitForTimeout(1500);
  await n.page.evaluate(() => setMid('101'));
  await n.page.reload({ waitUntil: 'load' });
  await n.page.waitForSelector('[data-call=lineup]', { timeout: 15000 }).catch(() => {});
  check('linking a team keeps a newcomer in simple mode', await n.page.evaluate(() => localStorage.getItem('ge-mode') + !!document.querySelector('[data-call=lineup]')), 'simpletrue');
  await n.ctx.close();

  const o = await seed({ mode: 'terminal', mid: '101' });
  await o.page.waitForSelector('.hm-pl', { timeout: 15000 }).catch(() => {});
  check('terminal mode gets the same Home, and a way back to Simple', await o.page.evaluate(() => document.querySelectorAll('.hm-pl').length + '|' + document.querySelector('.sp-mode').textContent), '11|You are in Terminal modeKeep it simple');
  await o.ctx.close();
}

/* ── first run: three steps, under a minute ── */
{
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1100 } });
  await ctx.addInitScript(() => { try{
    localStorage.setItem('ge-api-base', 'http://127.0.0.1:8731');
    localStorage.setItem('ge-visited', '1');
    localStorage.removeItem('ge-mid'); localStorage.removeItem('ge-onboard');
  }catch(_){} });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).split('\n')[0]));
  const t0 = Date.now();
  await page.goto(BASE + '/', { waitUntil: 'load' });
  await page.waitForSelector('#ltf-input', { timeout: 8000 }).catch(() => {});
  const s1 = await page.evaluate(() => ({
    step: document.querySelector('.ob-step.on .ob-step-t')?.textContent.trim(),
    input: !!document.getElementById('ltf-input'),
    signin: !!document.getElementById('ob-signin'),
  }));
  await page.waitForSelector('.hm-pl', { timeout: 8000 }).catch(() => {});
  check('onboarding: a newcomer sees the real Home on the model’s eleven, with somewhere to add a team', await page.evaluate(() => document.querySelectorAll('.hm-pl').length + '|' + !!document.querySelector('[data-call=link] #ltf-input') + '|' + /^Gameweek \d+: the model’s team is on for$/.test(document.querySelector('.hm-pitch h2').textContent)), '11|true|true');
  check('onboarding: no sign-in prompt before the rating', s1.signin, false);
  await page.fill('#ltf-input', '101');
  await page.click('#ltf-save');
  await page.waitForSelector('#ob-next', { timeout: 10000 }).catch(() => {});
  const s2 = await page.evaluate(() => ({
    step: document.querySelector('.ob-step.on .ob-step-t')?.textContent.trim(),
    stats: document.querySelectorAll('.ob-rating .stat').length,
    signin: !!document.getElementById('ob-signin'),
    text: document.querySelector('.ob-rating')?.textContent || '',
  }));
  check('onboarding: linking moves to step 2, the rating', s2.step, 'Your squad, rated');
  check('onboarding: the rating carries xP, the model XI and a weakest position', s2.stats, 4);
  check('onboarding: still no sign-in prompt on the rating', s2.signin, false);
  await page.click('#ob-next');
  await page.waitForSelector('#ob-go', { timeout: 10000 }).catch(() => {});
  const s3 = await page.evaluate(() => ({
    step: document.querySelector('.ob-step.on .ob-step-t')?.textContent.trim(),
    go: document.getElementById('ob-go')?.textContent.trim() || '',
    signin: !!document.getElementById('ob-signin'),
  }));
  check('onboarding: step 3 is one recommended action', s3.step, 'One thing to do');
  check('onboarding: the action opens a named panel', s3.go, g => /^Open /.test(g));
  check('onboarding: no sign-in prompt at all', s3.signin, false);
  check('onboarding: the whole flow ran well inside a minute', Date.now() - t0, ms => ms < 60000);
  await page.click('#ob-go');
  await page.waitForTimeout(1500);
  const after = await page.evaluate(() => ({ done: localStorage.getItem('ge-onboard'), title: document.getElementById('tb-title')?.textContent.trim() }));
  check('onboarding: taking the action finishes the flow', after.done, 'done');
  check('onboarding: and lands on the panel it named', after.title, t => /Transfer Planner|Captaincy Lab|Price Predictor/.test(t));
  check('onboarding: no page errors', errors.length, 0);
  await ctx.close();
}

/* ── everything ── */
{
  const { ctx, page, errors } = await open('expert', '/overview');
  const s = await shell(page);
  check('everything: same destinations', s.sidebar.join('|'), NAV_LABELS.join('|'));
  check('everything: named sections join the page flow', s.sectionsShown, true);
  check('everything: the section jumper appears', s.jumpShown, true);
  check('depth control reads Everything', s.densityLabel, 'Depth: Everything');
  check('everything: no page errors', errors.length, 0);
  await ctx.close();
}

/* ── the one that must never break ── */
{
  const { ctx, page } = await open('beginner', '/eo');
  const s = await shell(page);
  /* Ownership is a Pro panel with no nav tab of its own; the URL must
     still land on it (shown locked), never bounce to the dashboard. */
  check('a panel outside the nav tabs is still reachable by URL',
    s.area === 'Rivals' && s.title !== 'Overview', true);
  check('and it still gets a tab strip to move sideways', s.tabs.length, t => t >= 2);
  await ctx.close();
}

/* ── path routing ── */
{
  const { ctx, page } = await open('expert', '/players');
  const s = await shell(page);
  check('a deep path renders its panel', s.title, 'Players');
  await page.evaluate(() => openPanel('fixtures'));
  await page.waitForTimeout(800);
  check('in-app navigation rewrites the path', await page.evaluate(() => location.pathname), '/fixtures');
  await page.goBack();
  await page.waitForTimeout(1200);
  check('back returns to the previous screen', await page.evaluate(() => location.pathname), '/players');
  await ctx.close();
}

/* ── the More index ── */
{
  const { ctx, page, errors } = await open('beginner', '/more');
  const got = await page.evaluate(() => ({
    groups: [...document.querySelectorAll('.more-group-h')].map(e => e.textContent.trim()),
    items: document.querySelectorAll('.more-it').length,
  }));
  check('More is a grouped index screen', got.groups.join('|'), g => /Plan/.test(g) && /Research/.test(g) && /Settings/.test(g));
  check('More lists the deeper destinations', got.items, n => n >= 12);
  check('More: no page errors', errors.length, 0);
  await ctx.close();
}

/* ── the primer renders without live data ── */
{
  const { ctx, page, errors } = await open('beginner', '/fplbasics');
  const txt = await page.evaluate(() => document.getElementById('ge-data')?.textContent || '');
  check('the New to FPL primer renders', /Fantasy Premier League, in two minutes/.test(txt), true);
  check('primer covers the captain rule', /captain scores double/i.test(txt), true);
  check('primer: no page errors', errors.length, 0);
  await ctx.close();
}

/* ── first run: LinkTeamFlow, not a coach mark ── */
{
  const { ctx, page } = await open('beginner', '/week');
  const got = await page.evaluate(() => ({
    input: !!document.getElementById('ltf-input'),
    card: !!document.querySelector('[data-call=link]'),
    tour: !!document.querySelector('.tour'),
  }));
  check('unlinked: This Gameweek carries the box to add a team', got.input && got.card, true);
  check('and no coach mark renders over it', got.tour, false);
  await ctx.close();
}

/* ── one armband, even when two players tie ── */
{
  const { ctx, page } = await open('beginner', '/scout');
  const caps = await page.evaluate(async () => { const real = window.xP, sc = window.scoutScored;
    window.scoutScored = (b, nf) => sc(b, nf).map(s => ({ ...s, p: 5 })); window.xP = () => 5;
    const h = document.createElement('div'); document.body.appendChild(h);
    try{ await hydrateScout(h); }finally{ window.xP = real; window.scoutScored = sc; }
    const n = [h.querySelectorAll('.pp').length, h.querySelectorAll('.pp-badge').length].join(); h.remove(); return n; });
  check('scout: eleven players on the same points still means one captain', caps, '11,1');
  await ctx.close();
}

/* ── switching depth rebuilds the page in place ── */
{
  const { ctx, page } = await open('beginner', '/overview');
  await page.evaluate(() => setDensity('expert'));
  await page.waitForTimeout(2500);
  const s = await shell(page);
  check('switching to Everything reveals the sections', s.sectionsShown, true);
  check('and the nav still shows the same destinations', s.sidebar.join('|'), NAV_LABELS.join('|'));
  await ctx.close();
}

/* ── the status board is one tap under Home, for both audiences ──
   Home is one page (homePage). A linked manager opens the board inside it and
   an unlinked visitor reaches it on Overview. The board shipped on one of them
   first and the other rendered nothing, so both are checked here. */
/* WIDTH MATTERS, and one width was not enough. The board was only ever
   driven at 1280. The right rail appears at 1024px and takes 296px out of
   the main column, while the board's cards stay in their 4/8 split until
   900px — so between those two the deadline card gets as little as 165px
   for a four-cell countdown, and the seconds ran off the edge of the card.
   Reported from an iPad. 1024 is the tightest point of that band; 1280 is
   where it was already being checked and must not regress. */
for(const [who, mid] of [['linked', '123456'], ['unlinked', null]]){
 for(const vw of [1024, 1280]){
  const ctx = await b.newContext({ viewport: { width: vw, height: 1500 } });
  await ctx.addInitScript(([m]) => {
    try{
      localStorage.setItem('ge-api-base', 'http://127.0.0.1:8731');
      localStorage.setItem('ge-visited', '1');
      localStorage.setItem('ge-onboard', 'done');
      if(m) localStorage.setItem('ge-mid', m); else localStorage.removeItem('ge-mid');
    }catch(_){}
  }, [mid]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).split('\n')[0]));
  await page.goto(BASE + '/', { waitUntil: 'load' });
  await page.waitForSelector('.hm-pl', { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => { const u = document.querySelector('.hm-under > summary'); if(u) u.click(); else openPanel('dashboard'); });
  await page.waitForTimeout(4500);
  const got = await page.evaluate(() => ({
    board: !!document.querySelector('.sb'),
    cards: document.querySelectorAll('.sb > .card').length,
    team: document.querySelector('.sb-team .sb-t-name')?.textContent.trim() || '',
    cta: document.querySelector('.sb-team .btn')?.textContent.trim() || '',
    days: document.querySelectorAll('.sb-day').length,
    chips: [...document.querySelectorAll('.sb-day .sb-chip')].map(e => e.textContent.trim()),
    clock: document.querySelectorAll('#sb-clock div').length,
    nums: document.querySelectorAll('.sb-n').length,
    /* Nothing on the board may render an ellipsis-truncated number: the
       cells are narrow and a cut-off figure tells the reader nothing. */
    clipped: [...document.querySelectorAll('.sb-n b')]
      .filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.trim()),
    /* The countdown has to fit the card it is drawn in. Measured two ways
       because they fail differently: scrollWidth catches a row that is
       wider than its box, and the last cell's right edge catches one that
       has escaped the card altogether — which is what a reader sees as a
       clipped "SEC". */
    clockOverflow: (() => {
      const c = document.querySelector('.sb-clock');
      return c ? c.scrollWidth - c.clientWidth : 0;
    })(),
    clockEscapes: (() => {
      const card = document.querySelector('.sb-cd');
      const last = [...document.querySelectorAll('.sb-clock div')].pop();
      if(!card || !last) return 0;
      return Math.round(last.getBoundingClientRect().right
        - card.getBoundingClientRect().right);
    })(),
    /* Mono is the numeral face. A player name set in it is both wrong by
       the type rules and wider than it needs to be, which is how "De
       Cuyper" came to be ellipsised in a cell that fits it. */
    nameInMono: [...document.querySelectorAll('.sb-n.is-name b')]
      .filter(e => /Mono|monospace/i.test(getComputedStyle(e).fontFamily))
      .map(e => e.textContent.trim()),
    namedCells: document.querySelectorAll('.sb-n.is-name').length,
    hScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  }));
  check(`${who} @${vw}: the status board is one tap from Home`, got.board, true);
  check(`${who} @${vw}: it carries the full set of cards`, got.cards, n => n >= 6);
  check(`${who} @${vw}: the gameweek is broken down by day`, got.days, n => n >= 1);
  check(`${who} @${vw}: every day states where it is`, got.chips.length, got.days);
  check(`${who} @${vw}: the deadline clock has four cells`, got.clock, 4);
  check(`${who} @${vw}: the league-wide numbers render`, got.nums, n => n >= 4);
  check(`${who} @${vw}: no number is cut off`, got.clipped.join('|'), '');
  check(`${who} @${vw}: the countdown fits its card`, got.clockOverflow, 0);
  check(`${who} @${vw}: and no cell escapes the card edge`,
    got.clockEscapes, n => n <= 0);
  check(`${who} @${vw}: the named cells are set in the UI face, not mono`,
    got.nameInMono.join('|'), '');
  check(`${who} @${vw}: and there are named cells to check`,
    got.namedCells, n => n >= 2);
  check(`${who} @${vw}: the board does not scroll the page sideways`, got.hScroll, false);
  check(`${who} @${vw}: Home raises no page error`, errors.join(' | '), '');
  await ctx.close();
 }
}

/* The identity card is the one thing that differs, and it must invite
   rather than sit empty when there is no team to greet. */
{
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1200 } });
  await ctx.addInitScript(() => {
    try{
      localStorage.setItem('ge-api-base', 'http://127.0.0.1:8731');
      localStorage.setItem('ge-visited', '1');
      localStorage.setItem('ge-onboard', 'done');
      localStorage.removeItem('ge-mid');
    }catch(_){}
  });
  const page = await ctx.newPage();
  await page.goto(BASE + '/overview', { waitUntil: 'load' });
  await page.waitForTimeout(4000);
  const got = await page.evaluate(() => ({
    name: document.querySelector('.sb-team .sb-t-name')?.textContent.trim() || '',
    cta: document.querySelector('.sb-team .btn')?.textContent.trim() || '',
  }));
  check('unlinked: the identity card welcomes rather than sitting empty',
    got.name, s => /welcome/i.test(s));
  check('unlinked: and its call to action is to link a team',
    got.cta, s => /link my team/i.test(s));
  await ctx.close();
}

await b.close(); stop();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);

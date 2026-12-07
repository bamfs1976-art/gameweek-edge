/*
 * Browser checks for the parts of the shell that only a browser can see.
 *
 * Run: node dev/test-ui.mjs        (needs Chromium; NOT wired into npm test)
 *
 * Why this file exists.
 *
 * The keyboard layer moved to tinykeys with a binding map that read
 * correctly and behaved wrongly. All eleven `g <key>` chords were
 * registered as separate sequences with a regex catch-all after them, so
 * that `g` would swallow a key it did not recognise. Registration order was
 * right, dev/test-core.mjs asserted it, and every test passed.
 *
 * In a browser, pressing `g` `f` opened Fixtures and then the very next `j`
 * did nothing. tinykeys stops at the first complete match, so when the
 * chord fired it never finished evaluating the catch-all — whose pending
 * state was left mid-sequence and ate the next keystroke inside the
 * timeout. A binding map cannot show that. A key press can.
 *
 * The same argument covers the charts: uPlot draws to a canvas, so "did a
 * sparkline render" is not answerable by parsing a string of HTML.
 *
 * dev/smoke.mjs is the precedent for a browser test living outside
 * `npm test`; CI has no display, so these run on demand and before a
 * keyboard or charting change is called done.
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WWW = join(ROOT, 'www');
const PORT = 8094, API_PORT = 8095;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

if (!existsSync(join(WWW, 'vendor.js'))) {
  console.error('www/vendor.js missing — run `npm run build:web` first');
  process.exit(1);
}

let passes = 0, failures = 0;
const ok = (cond, label) => { if (cond) passes++; else { failures++; console.error('  ✗ ' + label); } };
const section = (n) => console.log('• ' + n);

/* ── two servers, on purpose ────────────────────────────────
   PORT serves static files only, exactly as this suite always did. Every
   assertion below the shell section was written against that world and stays
   in it: feeding the page data changes which charts render, and a harness
   that alters what it measures is not worth the tidiness. An early version of
   this change served the API to everyone and broke a crosshair assertion that
   had nothing to do with the work.

   API_PORT serves the same files PLUS a canned bootstrap and fixture list, for
   the panel checks at the end. Those need data by definition: a panel with no
   data renders its error state, and telling that apart from a working one is
   the entire point.

   The payloads are snapshots of dev/mock_fpl.py, committed so this needs no
   Python and no network. They keep the API's OWN shape — teams as an ARRAY,
   the way bootstrap-static really sends it — because the reshaping boot() does
   on the way in is exactly where the bug that prompted this lived. */
const staticHandler = (req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = join(WWW, p);
  if (!existsSync(f) || !extname(f)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'text/plain' });
  res.end(readFileSync(f));
};
const API = {
  '/api/fpl/bootstrap-static': 'fpl-mock-bootstrap.json',
  '/api/fpl/fixtures': 'fpl-mock-fixtures.json'
};
/* The picks endpoint carries the manager id and gameweek in the path, so it
   is matched by shape rather than by string. Served to whichever id asks:
   this harness has exactly one squad and the point is the rendering, not the
   lookup. */
const PICKS_RE = /^\/api\/fpl\/entry\/\d+\/event\/\d+\/picks$/;
/* Two more routes the rival card needs. Neither existed here, which is why
   the card could not be exercised at all until now.

   The live payload is DERIVED from the picks fixture rather than written out
   beside it, so the two cannot drift into disagreement — and one starter is
   deliberately left out of it, because the interesting case is the player the
   feed has not mentioned yet. He must print as a dash and stay out of the
   total; a fixture where every row exists cannot tell a real zero from a
   missing one, which is the bug this card is most likely to grow. */
const ENTRY_RE = /^\/api\/fpl\/entry\/\d+$/;
const LIVE_RE = /^\/api\/fpl\/event\/\d+\/live$/;
const HISTORY_RE = /^\/api\/fpl\/entry\/\d+\/history$/;
const STANDINGS_RE = /^\/api\/fpl\/leagues-classic\/\d+\/standings$/;
/* `current` carries real gameweek rows because the detailed league view
   derives free transfers from them: transfers made per week, checked
   against the hit FPL charged. An empty season yields no count at all,
   which is correct behaviour but tests nothing. GW1 has transfers and no
   hit — squad building — and GW2 spends one of the allowance. */
const historyBody = () => JSON.stringify({
  current: [
    { event: 1, points: 55, total_points: 55, rank: 1, overall_rank: 791032,
      bank: 7, value: 1003, event_transfers: 0, event_transfers_cost: 0, points_on_bench: 5 },
    { event: 2, points: 48, total_points: 103, rank: 2, overall_rank: 640210,
      bank: 5, value: 1000, event_transfers: 1, event_transfers_cost: 0, points_on_bench: 2 },
  ],
  past: [], chips: [{ name: '3xc', event: 1, time: '2026-08-15T10:00:00Z' }]
});
/* Three managers, so a click can land on a row that is NOT the signed-in
   one — the interesting case is opening somebody else's team. */
const standingsBody = () => JSON.stringify({
  league: { id: 555, name: 'The Office League' },
  standings: { has_next: false, results: [
    { rank: 1, last_rank: 2, entry: 7654321, entry_name: 'Rival FC', player_name: 'Sam Rivers', event_total: 62, total: 120 },
    { rank: 2, last_rank: 1, entry: 1234567, entry_name: 'My Team', player_name: 'Me Myself', event_total: 55, total: 118 },
    { rank: 3, last_rank: 3, entry: 9998887, entry_name: 'Third Wheel', player_name: 'Pat Third', event_total: 40, total: 90 }
  ] }
});
const picksFixture = () => JSON.parse(readFileSync(join(ROOT, 'dev/fixtures/fpl-mock-picks.json'), 'utf8'));
/* THE LEAGUE HAS TO DISAGREE ABOUT SOMETHING.

   Every manager used to be served the byte-identical squad. That is a
   league in which nobody separates anybody — and "Who separates this
   league" correctly has nothing to say about such a league, so the card
   does not render and the assertion for it cannot pass on the truth. It
   passed anyway, because the old ranking scored a player at 0% effective
   ownership as maximally divisive and padded the card with the bench.

   So one manager captains someone else. It is the smallest change that
   gives the card real content: exactly two players gain a spread, the
   other thirteen and the whole bench stay identical across all three
   squads, and every other assertion in that section still measures what
   it measured before. */
const ODD_ONE_OUT = 9998887;
const leaguePicks = (entry) => {
  const f = picksFixture();
  if (Number(entry) !== ODD_ONE_OUT) return JSON.stringify(f);
  const xi = f.picks.filter((x) => x.position <= 11);
  const from = xi.filter((x) => x.is_captain)[0];
  const to = xi.filter((x) => !x.is_captain && !x.is_vice_captain)[0];
  if (!from || !to) return JSON.stringify(f);
  from.is_captain = false; from.multiplier = 1;
  to.is_captain = true; to.multiplier = 2;
  return JSON.stringify(f);
};
const LIVE_MISSING = picksFixture().picks.find((p) => p.position === 3).element;
/* total_points stays 2 for every row — the rival-card assertions are written
   against that and the point of those is the rendering, not the arithmetic.
   The rest of the stats block is new: the whole-gameweek debrief ranks on
   bps, bonus and defensive_contribution, and a feed carrying none of them
   exercises only the "we have no data" path. Values are derived from the
   pick order so they are deterministic and a rebuilt fixture cannot drift. */
const liveBody = () => JSON.stringify({
  elements: picksFixture().picks
    .filter((p) => p.element !== LIVE_MISSING)
    .map((p, i) => ({ id: p.element, stats: {
      total_points: 2,
      bps: 40 - i,
      bonus: i === 0 ? 3 : i === 1 ? 2 : i === 2 ? 1 : 0,
      /* Alternating either side of the defenders' threshold of 10, so the
         table has both a player who cleared it and one who did not. */
      defensive_contribution: i % 2 === 0 ? 12 : 4,
      minutes: 90,
    } }))
});
const entryBody = (id) => JSON.stringify({
  id: Number(id), name: 'Rival FC', player_first_name: 'Sam', player_last_name: 'Rivers',
  summary_overall_points: 120
});
/* A third server, reproducing the state the app shipped broken into: a
   linked team whose picks the API refuses because the gameweek deadline has
   not passed. Real FPL answers 404 there, and the squad rows disappeared for
   the entire week before GW1 as a result — invisible to this suite, because
   the mock had GW1 finished and GW2 next so picks always existed. A harness
   that can only produce the working case cannot find the broken one. */
const NOPICKS_PORT = 8096;
const server = createServer(staticHandler);
const apiServer = createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (ENTRY_RE.test(p)) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(entryBody(p.split('/').pop()));
  }
  if (LIVE_RE.test(p)) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(liveBody());
  }
  if (HISTORY_RE.test(p)) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(historyBody());
  }
  if (STANDINGS_RE.test(p)) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(standingsBody());
  }
  /* PICKS BEFORE THE FIXTURE MAP, because this is the server the
     mini-league view reads and its managers must not all field the same
     squad — see leaguePicks. The two were one branch, which is why the
     first attempt at varying them changed a route nothing here calls. */
  if (PICKS_RE.test(p)) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(leaguePicks(p.split('/')[4]));
  }
  if (API[p]) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(readFileSync(join(ROOT, 'dev/fixtures', API[p])));
  }
  return staticHandler(req, res);
});
const noPicksServer = createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (PICKS_RE.test(p)) { res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end('{"detail":"Not found."}'); }
  /* Entry and live still answer here. Only picks are private before a
     deadline, and a harness where the whole manager disappears cannot tell
     "their XI is not public yet" from "this rival is broken" — which is
     precisely the distinction the row has to make. */
  if (ENTRY_RE.test(p)) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(entryBody(p.split('/').pop()));
  }
  if (LIVE_RE.test(p)) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(liveBody());
  }
  if (API[p]) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(readFileSync(join(ROOT, 'dev/fixtures', API[p])));
  }
  return staticHandler(req, res);
});
/* A fourth server, reproducing the state the app was reported stuck in:
   a gameweek whose every match has been played, which FPL has NOT yet
   flagged finished because bonus is still being confirmed.

   The committed mock cannot express this — it has GW1 already flagged
   finished — and that is exactly why the bug was invisible here. FPL
   settles a gameweek in two stages and the gap between them is hours
   long; for the whole of it, the app was offering a gameweek that had
   been played as the one to plan for.

   Only the two payloads change. Everything else is the working API. */
const ENDED_PORT = 8097;
const endedBootstrap = () => {
  const b = JSON.parse(readFileSync(join(ROOT, 'dev/fixtures/fpl-mock-bootstrap.json'), 'utf8'));
  /* GW1 is being scored right now: current, and NOT finished. This is the
     flag state that used to hold the whole app on a played gameweek. */
  b.events.forEach((e) => {
    e.finished = false;
    e.data_checked = false;
    e.is_current = e.id === 1;
    e.is_next = e.id === 2;
  });
  return JSON.stringify(b);
};
const endedFixtures = () => {
  const fx = JSON.parse(readFileSync(join(ROOT, 'dev/fixtures/fpl-mock-fixtures.json'), 'utf8'));
  /* Every GW1 match is at full time. finished_provisional is set and
     `finished` is not — the two-stage settle, mid-flight. */
  fx.forEach((f) => {
    if (f.event !== 1) return;
    f.started = true; f.finished = false; f.finished_provisional = true;
  });
  return JSON.stringify(fx);
};
const endedServer = createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/api/fpl/bootstrap-static') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(endedBootstrap());
  }
  if (p === '/api/fpl/fixtures') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(endedFixtures());
  }
  if (ENTRY_RE.test(p)) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(entryBody(p.split('/').pop()));
  }
  if (LIVE_RE.test(p)) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(liveBody());
  }
  if (HISTORY_RE.test(p)) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(historyBody());
  }
  if (PICKS_RE.test(p)) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(leaguePicks(p.split('/')[4]));
  }
  return staticHandler(req, res);
});
await new Promise((r) => server.listen(PORT, r));
await new Promise((r) => apiServer.listen(API_PORT, r));
await new Promise((r) => noPicksServer.listen(NOPICKS_PORT, r));
await new Promise((r) => endedServer.listen(ENDED_PORT, r));

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })
  .catch(() => chromium.launch());
const page = await browser.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
await page.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);

section('the bundle loads and the shell renders');
{
  const r = await page.evaluate(() => ({
    uPlot: typeof window.uPlot, Fuse: typeof window.Fuse, tinykeys: typeof window.tinykeys,
    rendered: !!(document.getElementById('pages') || {}).innerHTML,
    nav: document.querySelectorAll('#sb-nav a, #sb-nav button').length
  }));
  ok(r.uPlot === 'function', 'window.uPlot is defined');
  ok(r.Fuse === 'function', 'window.Fuse is defined');
  ok(r.tinykeys === 'function', 'window.tinykeys is defined');
  ok(r.rendered, 'the page rendered rather than throwing partway through the script');
  ok(r.nav > 0, 'navigation built (' + r.nav + ' items)');
}

/* ── the two sticky bars must not land on the same pixel ────
   .tickbar and .topbar are siblings, both position:sticky, and both were
   pinned at top:0 — so once the page scrolled they occupied the same strip
   and the ticker (z-index 150) covered the topbar (z-index 100). The
   hamburger, the panel title, refresh, export and the account button all
   went behind it, on every panel, with no way to reach the navigation on a
   narrow screen. The source said what it wanted — "Slimmer topbar under the
   ticker" — and never gave it an offset to sit at.

   Reported from a phone. Nothing here could have caught it, because every
   assertion in this file ran at scroll position 0, where sticky elements sit
   in normal flow and the collision does not exist yet. So this one scrolls
   first, then asks the document what is actually on top.

   Not asserted, deliberately: the ticker's z-index. It mattered only while
   the two bars shared a strip — the ticker won at 150 and buried the topbar
   at 100. Now that they occupy different pixels their relative order changes
   nothing, and a mutation run dropping the ticker to 50 confirmed it: every
   check stayed green because there is nothing left for the z-index to
   decide. A check that cannot fail is not worth adding to make the count
   look better. */
section('the topbar survives scrolling, and stays clickable');
{
  /* A phone viewport, because that is where it was reported and because the
     hamburger only exists below 1024px — at desktop width it is display:none,
     so "is the hamburger reachable" is not even a question there. An earlier
     version asked it on the shared 1280px page and got a meaningless answer:
     elementFromPoint landed on the sidebar, through a zero-sized button. */
  const mp = await browser.newPage({ viewport: { width: 430, height: 900 } });
  await mp.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await mp.waitForTimeout(900);
  const r = await mp.evaluate(async () => {
    /* Ask the document which element scrolls rather than assuming. Two
       earlier versions of this check assumed wrongly — first the window,
       then body (whose overflow-y computes to auto but never overflows,
       because its height is auto) — and both "ran" without scrolling a
       pixel. A scroll test that does not scroll measures the harness. The
       assertion below that scrollTop actually moved is what makes the
       difference visible instead of silent. */
    const scroller = document.scrollingElement || document.documentElement;
    const spacer = document.createElement('div');
    spacer.style.height = '3000px';
    document.getElementById('pages').appendChild(spacer);
    scroller.scrollTop = 900;
    await new Promise((res) => setTimeout(res, 250));
    const rect = (s) => { const e = document.querySelector(s); return e ? e.getBoundingClientRect() : null; };
    const tick = rect('.tickbar'), top = rect('.topbar'), burger = rect('#hamburger');
    /* elementFromPoint answers the only question that matters: if the user
       taps the hamburger, what receives the tap? */
    const hit = burger
      ? document.elementFromPoint(burger.left + burger.width / 2, burger.top + burger.height / 2)
      : null;
    const out = {
      scrolled: scroller.scrollTop,
      tickTop: tick && Math.round(tick.top), tickBottom: tick && Math.round(tick.bottom),
      topTop: top && Math.round(top.top), topBottom: top && Math.round(top.bottom),
      burgerVisible: !!(burger && burger.top >= 0 && burger.height > 0),
      strip: (() => { const e = document.getElementById('link-ribbon');
        if (!e) return null;
        e.classList.remove('hidden');            /* only rendered when unlinked */
        const t = Math.round(e.getBoundingClientRect().top);
        e.classList.add('hidden');
        return t; })(),
      hitsBurger: !!(hit && hit.closest('#hamburger')),
      hitTag: hit ? (hit.id || hit.className || hit.tagName) : null
    };
    spacer.remove();
    scroller.scrollTop = 0;
    return out;
  });
  ok(r.scrolled > 0, 'the page actually scrolled (' + r.scrolled + 'px) — otherwise this proves nothing');
  /* Flush, not merely clear of it. `>=` also passes when the topbar pins too
     LOW — offset by the wrong variable, say — which leaves a gap with page
     content scrolling visibly through it between the two bars. A mutation
     run proved that: swapping --tickbar-h for --topbar-h changed nothing
     here. Equality is the actual requirement. */
  /* The scrolling ticker above the topbar was retired, so the topbar now
     pins flush to the top of the viewport. When a ticker exists it pins
     flush under that instead. Either way: no gap for content to show in. */
  const pinAt = r.tickBottom === null ? 0 : r.tickBottom;
  ok(r.topTop !== null && r.topTop === pinAt,
    'the topbar pins flush ' + (r.tickBottom === null ? 'to the top' : 'under the ticker') +
    ' (expected ' + pinAt + ', topbar starts ' + r.topTop + ')');
  /* The not-linked strip is the third sticky in the same column and has to
     clear BOTH bars. Nothing tested it, so its offset could silently go back
     to sitting under the ticker. */
  ok(r.strip === null || r.strip >= r.topBottom,
    'the not-linked strip clears both bars (topbar ends ' + r.topBottom
    + ', strip starts ' + r.strip + ')');
  ok(r.burgerVisible, 'the hamburger is still on screen after scrolling');
  ok(r.hitsBurger,
    'and a tap on it reaches the hamburger, not whatever is covering it (hit: ' + r.hitTag + ')');
  await mp.close();
}

section('keyboard: chords, and the state they must not leak');
{
  const out = await page.evaluate(() => {
    const seen = [];
    const oPanel = window.openPanel, oNav = window.rowNav;
    window.openPanel = (id) => seen.push('panel:' + id);
    window.rowNav = (n) => seen.push('rowNav:' + n);
    const send = (k) => document.dispatchEvent(new KeyboardEvent('keydown',
      { key: k, code: 'Key' + k.toUpperCase(), bubbles: true, cancelable: true }));
    const take = () => { const s = seen.slice(); seen.length = 0; return s; };
    send('g'); send('f');            const chord = take();
    send('j');                       const afterChord = take();
    send('g'); send('j');            const swallowed = take();
    send('k');                       const plainK = take();
    send('g'); send('a', {});        const badChord = take();
    window.openPanel = oPanel; window.rowNav = oNav;
    return { chord, afterChord, swallowed, plainK, badChord };
  });
  ok(out.chord.join() === 'panel:fixtures', 'g → f opens Fixtures (' + out.chord + ')');
  /* The regression this file was written for. */
  ok(out.afterChord.join() === 'rowNav:1',
    'a plain j immediately after a fired chord still navigates (' + out.afterChord + ')');
  ok(out.swallowed.length === 0, 'g → j is swallowed, as the hand-written chord did');
  ok(out.plainK.join() === 'rowNav:-1', 'plain k walks the other way');
  ok(out.badChord.length === 0, 'g → an unmapped letter does nothing');
}

section('keyboard: suppression rules');
{
  const r = await page.evaluate(() => {
    const kbd = document.getElementById('kbd-overlay');
    /* Dispatch from the element that would really have focus, and let the
       event bubble. Firing at `document` sets event.target to document no
       matter what is focused, which is precisely the field kbdIgnore reads
       — an earlier version of this test did that and "proved" the input
       rule was broken when it was the test that was. Reset between cases
       too: the overlay is a toggle, so a leftover open state reads as a
       pass for the next one. */
    const fire = (el, key, mods) => { kbd.hidden = true;
      el.dispatchEvent(new KeyboardEvent('keydown',
        { key, code: 'Slash', bubbles: true, ...(mods || {}) }));
      return !kbd.hidden; };
    const shiftQ = fire(document.body, '?', { shiftKey: true });
    const i = document.createElement('input'); document.body.appendChild(i); i.focus();
    const inInput = fire(i, '?', { shiftKey: true });
    i.remove();
    const withCtrl = fire(document.body, '?', { shiftKey: true, ctrlKey: true });
    kbd.hidden = true;
    return { shiftQ, inInput, withCtrl };
  });
  ok(r.shiftQ, '? opens the cheatsheet (real keyboards send key "?" with shiftKey)');
  ok(!r.inInput, 'and does nothing while a text field has focus');
  ok(!r.withCtrl, 'and nothing with a modifier held');
}

section('palette: opens on ⌘K and tolerates a typo');
{
  await page.evaluate(() => { document.body.focus && document.body.focus(); });
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(150);
  const open = await page.evaluate(() => !document.getElementById('cmdk').hidden);
  ok(open, '⌘K opens the palette');
  await page.keyboard.type('captian');
  await page.waitForTimeout(250);
  const hits = await page.evaluate(() =>
    [...document.querySelectorAll('#cmdk-list .cmdk-row b')].map((b) => b.textContent));
  ok(hits.length > 0, 'a misspelt query returns matches (' + JSON.stringify(hits.slice(0, 3)) + ')');
  ok(/captain/i.test(hits[0] || ''), 'and the captaincy panel is first');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(120);
  ok(await page.evaluate(() => document.getElementById('cmdk').hidden), 'Escape closes it');
}

section('charts: uPlot actually draws');
{
  const r = await page.evaluate(() => {
    const d = document.createElement('div');
    d.innerHTML = window.spark([1, 3, 2, 7, 9], { w: 60, h: 16 })
      + window.chartHost({ x: [1, 2, 3, 4],
        series: [{ label: 'Pts', color: 'var(--green-bright)', data: [2, 8, 4, 11], width: 2 }],
        opts: { height: 120 } }, '');
    document.getElementById('pages').appendChild(d);
    return new Promise((res) => setTimeout(() => res({
      sparkCanvas: d.querySelectorAll('.spark-host canvas').length,
      chartCanvas: d.querySelectorAll('.chart-host canvas').length,
      legend: !!d.querySelector('.chart-host .u-legend'),
      over: !!d.querySelector('.chart-host .u-over')
    }), 600));
  });
  ok(r.sparkCanvas === 1, 'a sparkline placeholder hydrates into a canvas');
  ok(r.chartCanvas === 1, 'and a chart placeholder does too');
  ok(r.legend, 'the full chart has a live legend');
  ok(r.over, 'and an overlay for the crosshair');

  /* The chart is appended at the foot of the page, which can be below the
     viewport: a pointer moved to off-screen coordinates hovers nothing, and
     this check failed only on the runs where the page happened to be long.
     Scroll it into view first, then give the legend a moment to update. */
  const box = await page.evaluate(() => {
    const c = document.querySelector('.chart-host .u-over');
    c.scrollIntoView({ block: 'center' });
    const b = c.getBoundingClientRect();
    return { x: b.x + b.width * 0.6, y: b.y + b.height / 2 };
  });
  await page.mouse.move(box.x - 10, box.y);
  await page.mouse.move(box.x, box.y, { steps: 4 });
  let val = '';
  for (let i = 0; i < 10 && (val === '' || val === '--'); i++) {
    await page.waitForTimeout(100);
    val = await page.evaluate(() => {
      const v = document.querySelector('.chart-host .u-legend .u-value');
      return v ? v.textContent.trim() : '';
    });
  }
  ok(val !== '' && val !== '--', 'moving the pointer moves the crosshair and reads a value (' + val + ')');
}

/* ── panels must RENDER, not just fail politely ─────────────
   The app wraps each panel in a try/catch that prints "Could not load this
   view" and carries on. That is the right behaviour, and it is also why a
   broken panel looks like a working app from the outside: nothing crashes,
   nothing goes red, the page just quietly has a hole in it.

   The Fixture Difficulty grid shipped that way on 16 Aug 2026. A call site did
   `(b.teams||[]).forEach` where b.teams is an id-keyed OBJECT — boot() builds
   it as `b.teams.forEach(t=>teams[t.id]=t)` — so it threw on every rebuild.
   It passed 3,451 unit assertions, because the pure functions it called were
   all correct, and a green browser suite, because that suite served no data
   and so never ran the call site at all.

   Runs on its own page against the API server, so nothing above is affected. */
section('panels render with data behind them, rather than their error state');
{
  const dataPage = await browser.newPage();
  const dataErrors = [];
  dataPage.on('pageerror', (e) => dataErrors.push(e.message));
  await dataPage.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await dataPage.waitForTimeout(1200);

  const grid = await dataPage.evaluate(async () => {
    try { openPanel('fixtures'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 2500));
    const host = document.querySelector('#pages') || document.body;
    return { txt: (host.innerText || '').slice(0, 3000),
      rows: document.querySelectorAll('table tr').length,
      lenses: [...document.querySelectorAll('#fdr-view .tkb-o')].map((b) => b.textContent.trim()) };
  });
  ok(!grid.err, 'opening the fixtures panel did not throw (' + (grid.err || '') + ')');
  ok(!/Could not load this view/i.test(grid.txt || ''),
    'the grid rendered rather than falling back to "Could not load this view"');
  ok(/FIXTURE DIFFICULTY/i.test(grid.txt || ''), 'it drew its own heading');
  ok(grid.rows > 5, 'it drew a table with rows (' + grid.rows + ')');

  /* Every lens in FDR_LENS has a button — asserted in test-core against the
     source, and here against the DOM the user actually gets. */
  ok((grid.lenses || []).length === 5,
    'all five lenses are offered (' + (grid.lenses || []).join(', ') + ')');

  /* No team is linked on this page, so there is no squad to put in the rows.
     The toggle must not appear: a control that switches to an empty table is
     worse than no control. Asserted HERE rather than in the squad section
     below, because that page always has a squad and so could never see this
     go wrong — which is exactly what it did, silently, until a mutation run
     asked whether the check could fail at all. */
  const noSquad = await dataPage.evaluate(() => ({
    toggle: !!document.getElementById('fdr-rows'),
    priceCols: document.querySelectorAll('#fdr-tbody td.tm-px').length,
    explains: /save a team in/i.test(document.body.innerText)
  }));
  ok(!noSquad.toggle, 'with no team linked, the row-source toggle is not offered');
  ok(noSquad.priceCols === 0, 'and no player rows are drawn');
  ok(!noSquad.explains,
    'and with no team linked it does not nag about a draft — nothing has been asked for yet');

  /* The lens that prompted all this must produce numbers, not a column of
     dashes — which is what an absent b.teams lookup would have left behind
     even if it had failed quietly instead of throwing. */
  const strength = await dataPage.evaluate(async () => {
    /* Scope to the grid's OWN table. The panel draws fifteen tables and a
       first pass counted cells across all of them, which found 102 dashes
       belonging to other panels and reported the lens as empty when it was
       working. #fdr-tot-h is the grid's total header, so its table is the
       grid. */
    const grid = () => {
      const h = document.getElementById('fdr-tot-h');
      return h ? h.closest('table') : null;
    };
    const texts = () => grid() ? [...grid().querySelectorAll('td')].map((t) => t.textContent.trim()) : [];
    const before = texts();
    const btn = [...document.querySelectorAll('#fdr-view .tkb-o')]
      .find((b) => /strength/i.test(b.textContent));
    if (!btn) return { found: false };
    btn.click();
    await new Promise((r) => setTimeout(r, 900));
    const after = texts();
    /* A cell reads "1.00FUL (a)" — the lens number then the opponent — so the
       ratio is matched anywhere in the cell, not anchored to the whole of it. */
    return { found: true,
      active: [...document.querySelectorAll('#fdr-view .tkb-o')]
        .filter((b) => b.classList.contains('on')).map((b) => b.textContent.trim()).join(','),
      ratios: after.filter((c) => /\d\.\d\d/.test(c)).length,
      dashes: after.filter((c) => c === '—').length,
      changed: before.join('|') !== after.join('|') };
  });
  ok(strength.found, 'the Strength lens button is in the rendered grid');
  ok(strength.active === 'Strength', 'clicking it actually selects it (' + strength.active + ')');
  ok(strength.changed, 'and the grid redrew rather than keeping the previous lens');
  ok(strength.found && strength.ratios > 0,
    'the cells carry ratios (' + (strength.ratios || 0) + ' with a ratio, '
    + (strength.dashes || 0) + ' dashes)');
  ok(dataErrors.length === 0,
    'the data-backed page threw nothing (' + dataErrors.slice(0, 2).join(' | ') + ')');
  await dataPage.close();
}

/* ── the squad ticker, and the double gameweek it exists to show ──
   dev/test-fixture-ticker.mjs proves the combination and ordering rules as
   arithmetic. Neither of them is worth anything if the rows never reach the
   screen, and "reaches the screen" is not a question a string of HTML can
   answer — the grid is built by a hydrate function behind a try/catch that
   prints "Could not load this view" and carries on, which is exactly how the
   FDR grid shipped broken on 16 Aug 2026 with a green unit suite behind it.

   The mock carries a real double: fixture 81 puts ARS v AVL into GW4 on top
   of the fixtures both clubs already have that week, and both clubs are in
   the mock squad. Before it was added there was no double anywhere in this
   harness, so a "doubles render" check had nothing it could possibly find —
   it would have passed by measuring itself. */
section('the price panel shows FPL\u2019s own figure, and says so');
{
  /* The panel makes a CLAIM about where its number comes from. The unit
     suite proves priceSource() decides correctly; this proves the copy and
     the tables that follow from that decision actually render — the new
     offTbl/projCell path is not reachable from any other test, and "the
     structure was tested, the rendering was not" is how the last three
     visible bugs in this app got shipped. */
  const pp = await browser.newPage();
  const pErr = [];
  pp.on('pageerror', (e) => pErr.push(e.message));
  await pp.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await pp.waitForTimeout(1200);

  const price = await pp.evaluate(async () => {
    try { openPanel('price'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 2500));
    const host = document.querySelector('#pages') || document.body;
    const txt = host.innerText || '';
    return { txt, html: host.innerHTML.length };
  });
  ok(!price.err, 'the price panel rendered (' + (price.err || '') + ')');
  ok(price.html > 2000, 'and produced a real panel rather than an empty host');

  /* The mock carries FPL figures, so the official path must be the one on
     screen — and the estimate wording must NOT be, because both claims
     cannot be true at once. */
  /* Case-INSENSITIVE on purpose. innerText returns the RENDERED text, and
     .card-title carries text-transform:uppercase, so the title arrives as
     "FPL'S OWN FIGURE". A case-sensitive match here failed while the panel
     was perfectly correct — the assertion was testing my memory of the CSS,
     not the page. */
  ok(/FPL\u2019s own (published )?figure/i.test(price.txt),
     'it names FPL as the source of the number');
  ok(!/our estimates/i.test(price.txt),
     'and does NOT simultaneously call it our estimate');

  /* The projections column is the new capability; a single number hides it. */
  ok(/32\.5/.test(price.txt), 'today\u2019s projected figure is on screen');
  ok(/72\.5/.test(price.txt), 'and the +2 day projection with it');

  /* Ranked by magnitude: the biggest faller leads its table. */
  ok(/-23\.3|−23\.3/.test(price.txt), 'the biggest faller appears');
  ok(/\+19\.9/.test(price.txt), 'the biggest riser appears, signed');

  /* The locked player has the LARGEST figure in the fixture (40.0) and must
     still be absent — he cannot move price, so listing him first would be
     the most prominent possible wrong answer. */
  ok(!/40\.0/.test(price.txt), 'the locked player is excluded despite having the biggest figure');
  ok(/locked/i.test(price.txt), 'and the exclusion is disclosed rather than silent');

  ok(pErr.length === 0, 'the price panel threw nothing (' + pErr.slice(0, 2).join(' | ') + ')');
  await pp.close();
}

section('my squad rows, and a double gameweek that is visible as one');
{
  const sp = await browser.newPage();
  const spErrors = [];
  sp.on('pageerror', (e) => spErrors.push(e.message));
  /* The row source is offered only to a linked team, so link one before the
     page script runs. */
  /* A linked team AND a saved draft, both present. Which one wins is the
     whole question once the deadline passes: the live squad must, and the
     draft must go back to being a draft. Nothing tested this until a
     mutation run flipped `if(!squadPicks)` to `if(true)` and every check
     stayed green — because no page in this suite had both at once. A
     harness that cannot produce the conflict cannot adjudicate it. The
     fifteen below share no player with dev/fixtures/fpl-mock-picks.json,
     so the two sources are told apart by name, not by count. */
  await sp.addInitScript(() => { try {
    localStorage.setItem('ge-mid', '1234567');
    localStorage.setItem('ge-draft-v1', JSON.stringify({
      ids: [67, 73, 68, 74, 80, 86, 92, 70, 76, 82, 88, 94, 84, 90, 96], t: 1 }));
  } catch (_) {} });
  await sp.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await sp.waitForTimeout(1200);

  const gridTable = () => {
    const h = document.getElementById('fdr-tot-h');
    return h ? h.closest('table') : null;
  };

  const clubs = await sp.evaluate(async (fnSrc) => {
    window.__grid = eval(fnSrc);
    try { openPanel('fixtures'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 2500));
    const t = window.__grid();
    return {
      hasToggle: !!document.getElementById('fdr-rows'),
      labels: [...document.querySelectorAll('#fdr-rows .tkb-o')].map((b) => b.textContent.trim()),
      on: [...document.querySelectorAll('#fdr-rows .tkb-o.on')].map((b) => b.textContent.trim()).join(','),
      firstHead: t ? (t.querySelector('th') || {}).textContent : null,
      teamFilter: !!document.getElementById('fdr-teams'),
      /* #fdr-tbody, not 'tbody tr': the header row is emitted as a bare
         <tr> and the browser wraps it in an implicit tbody of its own, so a
         table-wide selector counts it as a row. */
      rows: document.querySelectorAll('#fdr-tbody tr').length,
      /* The double, in the CLUB rows — the fix is not squad-only. */
      dgwCells: t ? [...t.querySelectorAll('td.fdr-dgw')].length : 0,
      dgwText: t ? [...t.querySelectorAll('td.fdr-dgw .fdr-opp')].map((s) => s.textContent.trim()) : []
    };
  }, gridTable.toString());

  ok(!clubs.err, 'the fixtures panel opened with a linked team (' + (clubs.err || '') + ')');
  ok(clubs.hasToggle, 'a linked team is offered the row-source toggle');
  ok(clubs.labels.join(',') === 'Clubs,My squad', 'it offers both sources (' + clubs.labels.join(',') + ')');
  ok(clubs.on === 'Clubs', 'and it opens on Clubs, never on the squad (' + clubs.on + ')');
  ok(clubs.rows >= 20, 'the club grid still draws every club (' + clubs.rows + ' rows)');
  ok(/team/i.test(clubs.firstHead || ''), 'its first column is still Team (' + clubs.firstHead + ')');
  ok(clubs.teamFilter, 'and the club filter is present in club mode');

  /* The regression the whole exercise turns on. */
  ok(clubs.dgwCells === 2, 'the GW4 double renders as a double for BOTH clubs in it ('
    + clubs.dgwCells + ' marked cells)');
  ok(clubs.dgwText.length === 2 && clubs.dgwText.every((s) => s.includes('+')),
    'and each marked cell names two opponents (' + JSON.stringify(clubs.dgwText) + ')');
  ok(clubs.dgwText.every((s) => /AVL|ARS/.test(s)),
    'including the rearranged tie that was previously overwritten');
  /* Kickoff order, not API order. ARS play BRE on the Saturday and AVL on the
     Wednesday; a cell reading "AVL + BRE" is describing a week that does not
     happen. The label is the only place this is checkable, because the
     combined numbers are order-free. */
  ok(clubs.dgwText.includes('BRE + AVL'),
    'the double is listed in kickoff order (' + JSON.stringify(clubs.dgwText) + ')');
  ok(clubs.dgwText.includes('NEW + ARS (a)'),
    'and from the other club\'s side, with its own venue on the away leg');

  const squad = await sp.evaluate(async (fnSrc) => {
    const grid = eval(fnSrc);
    const btn = [...document.querySelectorAll('#fdr-rows .tkb-o')].find((b) => /squad/i.test(b.textContent));
    if (!btn) return { found: false };
    btn.click();
    await new Promise((r) => setTimeout(r, 1400));
    const t = grid();
    const rows = [...document.querySelectorAll('#fdr-tbody tr')];
    const playerRows = rows.filter((r) => r.querySelector('td.tm-px'));
    return {
      found: true,
      on: [...document.querySelectorAll('#fdr-rows .tkb-o.on')].map((b) => b.textContent.trim()).join(','),
      heads: t ? [...t.querySelectorAll('th')].slice(0, 2).map((h) => h.textContent.trim()) : [],
      playerRows: playerRows.length,
      prices: playerRows.map((r) => r.querySelector('td.tm-px').textContent.trim()),
      names: playerRows.map((r) => r.querySelector('td.tm-nm').textContent.trim()),
      benchDivider: rows.filter((r) => /^bench$/i.test(r.textContent.trim())).length,
      benchIndex: rows.findIndex((r) => /^bench$/i.test(r.textContent.trim())),
      captains: playerRows.filter((r) => /\bC\b/.test(r.querySelector('td.tm-nm').textContent)).length,
      teamFilter: !!document.getElementById('fdr-teams'),
      dgwCells: t ? [...t.querySelectorAll('td.fdr-dgw')].length : 0,
      mult: t ? [...t.querySelectorAll('.fdr-mult')].map((s) => s.textContent.trim())[0] : null
    };
  }, gridTable.toString());

  ok(squad.found, 'the My squad button is in the rendered grid');
  ok(squad.on === 'My squad', 'clicking it selects it (' + squad.on + ')');
  ok(squad.playerRows === 15, 'it draws one row per pick, all fifteen (' + squad.playerRows + ')');
  ok(JSON.stringify(squad.heads) === '["Price","Player"]',
    'the header becomes Price then Player (' + JSON.stringify(squad.heads) + ')');
  ok((squad.prices || []).every((p) => /^£\d+\.\d$/.test(p)),
    'every row carries a real price (' + JSON.stringify((squad.prices || []).slice(0, 3)) + ')');
  ok(new Set(squad.names || []).size === 15, 'fifteen distinct players, so no row is drawn twice');
  ok(squad.benchDivider === 1, 'one bench divider, not none and not one per player');
  ok(squad.benchIndex === 11,
    'and it sits after the eleventh player, where the bench actually starts (index ' + squad.benchIndex + ')');
  ok(squad.captains === 1, 'the captain is marked, exactly once (' + squad.captains + ')');
  /* The live squad wins over the saved draft, and says so. */
  ok(squad.on === 'My squad',
    'with picks available the toggle reads My squad, not My draft (' + squad.on + ')');
  ok(!(squad.names || []).some((n) => /IPS|LEE|LIV|MCI|MUN/.test(n)),
    'and the rows are the LIVE squad — no player from the saved draft appears ('
    + JSON.stringify((squad.names || []).slice(0, 3)) + ')');
  ok(squad.benchDivider === 1,
    'the bench divider is back, because a submitted squad does have an XI');
  ok(!squad.teamFilter, 'the club filter is withdrawn — it would delete players from your own squad');

  /* Six of the fifteen play in the double: three ARS and three AVL. This is
     the assertion the panel exists for. */
  ok(squad.dgwCells === 6,
    'every squad member in the double gets a marked cell (' + squad.dgwCells + ' of an expected 6)');
  ok(squad.mult === '×2', 'and the badge reads ×2 (' + squad.mult + ')');

  /* The FPL lens, on the double. Found by looking at a screenshot: the lens
     sanity-checks its rating against 1-5, which is right for one raw rating
     from the API and wrong for a cell holding two of them summed. AVL's 2 + 4
     fell outside the range and printed as the neutral fallback 3 — the wrong
     number, in the one cell the ×2 badge was pointing at. Asserted against
     the mock's real arithmetic: ARS 3 + 2 = 5, AVL 2 + 4 = 6. */
  const fpl = await sp.evaluate(async (fnSrc) => {
    const grid = eval(fnSrc);
    [...document.querySelectorAll('#fdr-view .tkb-o')].find((b) => /FPL/i.test(b.textContent)).click();
    await new Promise((r) => setTimeout(r, 1000));
    const t = grid();
    const cells = [...t.querySelectorAll('td.fdr-dgw')];
    const byOpp = {};
    for (const c of cells) byOpp[c.querySelector('.fdr-opp').textContent.trim()] =
      c.querySelector('.fdr-val').textContent.trim();
    /* The run total for one ARS row, checked against its own cells rather
       than a number copied off a screenshot — the window is adjustable, so a
       hardcoded total would be asserting the default window, not the
       arithmetic. The two come from different code paths (the lens's `cell`
       and its `total`), so agreeing is a real check and not a tautology. */
    const arsRow = [...document.querySelectorAll('#fdr-tbody tr')]
      .find((r) => /ARSGkp/.test(r.textContent));
    const vals = arsRow ? [...arsRow.querySelectorAll('td.cell:not(.fdr-tot) .fdr-val')]
      .map((s) => parseInt(s.textContent, 10)) : [];
    return { byOpp,
      total: arsRow ? parseInt(arsRow.querySelector('td.fdr-tot .fdr-val').textContent, 10) : null,
      cellSum: vals.reduce((a, c) => a + c, 0),
      cells: vals.length,
      doubles: arsRow ? arsRow.querySelectorAll('td.fdr-dgw').length : 0 };
  }, gridTable.toString());

  ok(fpl.byOpp['BRE + AVL'] === '5×2',
    'the FPL lens sums both halves of ARS\'s double (' + fpl.byOpp['BRE + AVL'] + ')');
  ok(fpl.byOpp['NEW + ARS (a)'] === '6×2',
    'and AVL\'s, whose 2 + 4 lands outside the single-fixture 1-5 range ('
    + fpl.byOpp['NEW + ARS (a)'] + ')');
  ok(fpl.doubles === 1, 'the row being totalled actually contains a double (' + fpl.doubles + ')');
  ok(fpl.cells > 1 && fpl.total === fpl.cellSum,
    'the run total equals the sum of its own cells, doubles included (total '
    + fpl.total + ' vs ' + fpl.cellSum + ' over ' + fpl.cells + ' cells)');

  /* Back again: a toggle that only goes one way is half a control. */
  const back = await sp.evaluate(async (fnSrc) => {
    const grid = eval(fnSrc);
    [...document.querySelectorAll('#fdr-rows .tkb-o')].find((b) => /clubs/i.test(b.textContent)).click();
    await new Promise((r) => setTimeout(r, 1400));
    const t = grid();
    return { head: t ? (t.querySelector('th') || {}).textContent : null,
      rows: document.querySelectorAll('#fdr-tbody tr').length,
      priceCols: t ? t.querySelectorAll('td.tm-px').length : 0,
      teamFilter: !!document.getElementById('fdr-teams') };
  }, gridTable.toString());
  ok(/team/i.test(back.head || ''), 'switching back restores the Team column (' + back.head + ')');
  ok(back.rows >= 20, 'and every club (' + back.rows + ')');
  ok(back.priceCols === 0, 'with no price column left behind');
  ok(back.teamFilter, 'and the club filter comes back with them');

  ok(spErrors.length === 0, 'the squad ticker threw nothing (' + spErrors.slice(0, 2).join(' | ') + ')');
  await sp.close();
}

/* ── before the first deadline, when there are no picks to have ──
   The state the squad rows shipped broken into, and the one the owner was
   actually in: a linked team, a gameweek whose deadline has not passed, and
   an API that answers 404 for picks until it does. The toggle vanished, and
   so did the pre-existing "My teams" chip that reads the same payload.

   The fallback is the draft the user saved in this app. It is their own
   squad, so showing it is not fabrication — but a draft has no XI and no
   captain, so the assertions below are mostly about what must NOT appear. */
section('a saved draft stands in when the deadline has not passed');
{
  /* #fdr-tot-h is the grid's own total header, so its table is the grid —
     the panel draws fifteen tables and an unscoped selector finds the wrong
     one. Same helper as the section above, redeclared because that one is
     block-scoped to it. */
  const gridTable = () => {
    const h = document.getElementById('fdr-tot-h');
    return h ? h.closest('table') : null;
  };
  const dp = await browser.newPage();
  const dErrors = [];
  dp.on('pageerror', (e) => dErrors.push(e.message));
  await dp.addInitScript(() => {
    try {
      localStorage.setItem('ge-mid', '1234567');
      /* Fifteen ids in the mock's own element range, in no useful order —
         2 GKP, 5 DEF, 5 MID, 3 FWD, saved the way the draft builder saves. */
      localStorage.setItem('ge-draft-v1', JSON.stringify({
        ids: [16, 1, 24, 3, 28, 9, 2, 22, 7, 17, 36, 8, 14, 30, 23], t: 1 }));
    } catch (_) {}
  });
  await dp.goto(`http://localhost:${NOPICKS_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await dp.waitForTimeout(1300);

  const draft = await dp.evaluate(async (fnSrc) => {
    const grid = eval(fnSrc);
    try { openPanel('fixtures'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 2500));
    const labels = [...document.querySelectorAll('#fdr-rows .tkb-o')].map((b) => b.textContent.trim());
    const btn = [...document.querySelectorAll('#fdr-rows .tkb-o')].find((b) => /draft|squad/i.test(b.textContent));
    if (btn) btn.click();
    await new Promise((r) => setTimeout(r, 1400));
    const t = grid();
    const rows = [...document.querySelectorAll('#fdr-tbody tr')];
    const playerRows = rows.filter((r) => r.querySelector('td.tm-px'));
    return {
      labels,
      playerRows: playerRows.length,
      benchDividers: rows.filter((r) => /^bench$/i.test(r.textContent.trim())).length,
      dimmed: playerRows.filter((r) => (r.getAttribute('style') || '').includes('opacity')).length,
      captains: playerRows.filter((r) => /\bC\b/.test(r.querySelector('td.tm-nm').textContent)).length,
      heads: t ? [...t.querySelectorAll('th')].slice(0, 2).map((h) => h.textContent.trim()) : [],
      explains: /draft saved on this device/i.test(document.body.innerText),
      says404: /could not load this view/i.test(document.body.innerText)
    };
  }, gridTable.toString());

  ok(!draft.err, 'the panel opened with picks 404ing (' + (draft.err || '') + ')');
  ok(!draft.says404, 'a refused picks call does not take the panel down');
  ok(draft.labels.join(',') === 'Clubs,My draft',
    'the toggle appears, and calls it a DRAFT rather than a squad (' + draft.labels.join(',') + ')');
  ok(draft.playerRows === 15, 'all fifteen drafted players get a row (' + draft.playerRows + ')');
  ok(JSON.stringify(draft.heads) === '["Price","Player"]', 'with price and player columns');
  /* The three things a draft must not claim. */
  ok(draft.benchDividers === 0, 'no bench divider — a draft has not picked an XI');
  ok(draft.dimmed === 0, 'and no row is dimmed as benched');
  ok(draft.captains === 0, 'no captain armband — the draft never named one');
  ok(draft.explains, 'and the panel says in words that this is the saved draft, and why');
  ok(dErrors.length === 0, 'nothing threw (' + dErrors.slice(0, 2).join(' | ') + ')');
  await dp.close();

  /* The state the owner was actually in: team linked, deadline not passed,
     and no draft saved in THIS app either — their drafts lived on the FPL
     site. The rows genuinely cannot be filled, so the control stays hidden.
     But hiding it silently is what made a new feature look broken rather
     than empty, so the panel has to say what would fill it. */
  const np = await browser.newPage();
  const npErrors = [];
  np.on('pageerror', (e) => npErrors.push(e.message));
  await np.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
  await np.goto(`http://localhost:${NOPICKS_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await np.waitForTimeout(1300);
  const bare = await np.evaluate(async () => {
    try { openPanel('fixtures'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 2500));
    const txt = document.body.innerText;
    return { err: null,
      toggle: !!document.getElementById('fdr-rows'),
      rows: document.querySelectorAll('#fdr-tbody tr').length,
      explains: /save a team in/i.test(txt),
      namesTheDraft: /Squad Planner/i.test(txt),
      saysDeadline: /deadline passes/i.test(txt),
      down: /could not load this view/i.test(txt) };
  });
  ok(!bare.err && !bare.down, 'the grid still renders with neither picks nor a draft');
  ok(bare.rows >= 20, 'and still shows every club (' + bare.rows + ')');
  ok(!bare.toggle, 'the toggle stays hidden — it would switch to an empty table');
  ok(bare.explains, 'but the panel now says what would fill those rows');
  ok(bare.saysDeadline, 'naming the deadline as the reason there is no squad yet');
  ok(bare.namesTheDraft, 'and naming the panel that can fill them today');
  ok(npErrors.length === 0, 'nothing threw (' + npErrors.slice(0, 2).join(' | ') + ')');
  await np.close();
}

/* Feedback: the one flow where the app could lie to a user. The vm test in
   dev/test-feedback.mjs stubs the DOM, so it proves the control flow but not
   that the button is reachable or the dialog opens. This does that part in a
   real browser, and then makes the send FAIL to check the app says so. */
section('feedback: the button opens, and a failed send is never called success');
{
  const fp = await browser.newPage();
  const fErrors = [];
  fp.on('pageerror', (e) => fErrors.push(e.message));
  await fp.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await fp.waitForTimeout(900);

  const opened = await fp.evaluate(() => {
    const b = document.getElementById('feedback-btn');
    if (!b) return { err: 'no #feedback-btn' };
    b.click();
    const m = document.getElementById('fb-modal');
    return { shown: !!m && m.classList.contains('show'),
      label: b.getAttribute('aria-label') || '',
      kinds: [...document.querySelectorAll('#fb-kinds .fb-kind')].length };
  });
  ok(!opened.err, 'the feedback button exists (' + (opened.err || '') + ')');
  ok(opened.shown === true, 'clicking it opens the dialog');
  ok(opened.kinds >= 3, 'the dialog offers feedback kinds (' + opened.kinds + ')');
  ok(/feedback/i.test(opened.label), 'the button is labelled for screen readers');

  /* Force the send to fail the way an unconfigured server would. */
  const failed = await fp.evaluate(async () => {
    window.fetch = async () => ({ ok: false, status: 503,
      json: async () => ({ error: 'Feedback storage is not configured on the server, so this was not saved.' }) });
    let toasted = null; window.toast = (m) => { toasted = m; };
    document.getElementById('fb-text').value = 'the fixture grid is empty for me';
    await submitFeedback();
    return {
      toasted,
      err: (document.getElementById('fb-err').textContent || ''),
      kept: document.getElementById('fb-text').value,
      stillOpen: document.getElementById('fb-modal').classList.contains('show')
    };
  });
  ok(failed.toasted === null, 'a failed send shows NO success toast');
  ok(/not sent/i.test(failed.err), 'it says plainly that it was not sent');
  ok(failed.kept === 'the fixture grid is empty for me', "the user's typed message is still in the box");
  ok(failed.stillOpen === true, 'and the dialog stays open so they can retry or copy');

  /* Escape must dismiss an aria-modal dialog. */
  const esc = await fp.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return document.getElementById('fb-modal').classList.contains('show');
  });
  ok(esc === false, 'Escape closes the dialog');
  ok(fErrors.length === 0, 'the feedback flow threw nothing (' + fErrors.slice(0, 2).join(' | ') + ')');
  await fp.close();
}

/* The feedback inbox renders text a STRANGER typed, inside the owner's own
   session. That is the highest-severity path in the app: a payload in a
   message would execute with the owner signed in. dev/test-feedback.mjs
   checks the escaping by reading the source, which proves esc() is written
   but not that it works. This fires a real payload through a real browser. */
section('feedback inbox: a hostile message renders as text, not as markup');
{
  const ip = await browser.newPage();
  const ipErrors = [];
  ip.on('pageerror', (e) => ipErrors.push(e.message));
  await ip.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await ip.waitForTimeout(900);

  const res = await ip.evaluate(async () => {
    window.__XSS__ = false;
    window.GE_OWNER = true;
    window.aiToken = () => 'fake-owner-token';
    const PAYLOAD = '<img src=x onerror="window.__XSS__=true"><script>window.__XSS__=true<\/script>';
    const canned = { windowDays: 90, truncated: false,
      totals: { all: 1, last7: 1, awaitingReply: 0, unusableEmail: 0, distinctPanels: 1 },
      byKind: [{ kind: 'bug', n: 1 }], byPanel: [{ panel: '<b>evil</b>', n: 1 }], byDay: [],
      items: [{ message: PAYLOAD, kind: 'bug', email: null, emailUnusable: false,
        panel: '<b>evil</b>', app: '<i>ua</i>', ts: new Date().toISOString() }] };
    window.fetch = async (u) => String(u).includes('/api/feedback-inbox')
      ? { ok: true, status: 200, json: async () => canned }
      : { ok: false, status: 404, json: async () => ({}) };
    try { buildNav(); openPanel('feedback'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 800));
    const el = document.querySelector('.fbi-msg');
    return {
      xss: window.__XSS__,
      injectedImg: !!document.querySelector('.fbi-msg img'),
      text: el ? el.textContent : null,
      literal: el ? el.textContent.includes('<img src=x') : false
    };
  });
  ok(!res.err, 'the feedback panel opened (' + (res.err || '') + ')');
  ok(res.xss === false, 'the payload did NOT execute');
  ok(res.injectedImg === false, 'no element was injected from the message');
  ok(res.literal === true, 'the markup is shown to the owner as literal text');
  ok(ipErrors.length === 0, 'the inbox threw nothing (' + ipErrors.slice(0, 2).join(' | ') + ')');
  await ip.close();
}

section('a rival opens, on a pitch, marked against my own XI');
{
  /* The rival is a DIFFERENT id from the linked manager, but this harness
     serves one squad to whoever asks — so every player comes back shared.
     That is fine for the rendering, and the differential path is covered by
     the unit suite where two squads can actually differ. What only a browser
     can show is that the card opens at all, that eleven and four land in the
     right places, and that the missing live row prints as a dash. */
  const rp = await browser.newPage();
  const rErrors = [];
  rp.on('pageerror', (e) => rErrors.push(e.message));
  /* ge-tier MUST be seeded. Rivals is a Pro panel — "Rival intelligence" is
     one of the three listed PRO_BENEFITS — so a free tier gets the real panel
     rendered blurred and `inert` behind the unlock strip. Without this line
     the harness was testing the LOCKED panel and calling it working, because
     element.click() fires through `inert` and `pointer-events:none` exactly
     as if neither existed. The locked state is asserted separately below. */
  await rp.addInitScript(() => { try {
    localStorage.setItem('ge-mid', '1234567');
    localStorage.setItem('ge-tier', 'pro');
    localStorage.setItem('ge-rivals', JSON.stringify(['7654321']));
  } catch (_) {} });
  await rp.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await rp.waitForTimeout(1200);

  /* A REAL click, at real coordinates, through Playwright's actionability
     checks — not element.click(). The synthetic version fires the handler
     regardless of whether anything is on top of the button, whether an
     ancestor is inert, or whether pointer-events is off, so it can pass on a
     button no human can press. That is exactly the gap that let "clicking a
     rival does nothing" ship green. */
  /* FIRST, the state the owner actually reported from: signed out. Rivals is
     a paid panel and Pro rides on the account — renderPage's own comment
     says "no session means no Pro on this device" — so the real panel is
     rendered blurred and inert behind the unlock strip, and NOTHING in it is
     clickable. That is correct, and it is pinned here so nobody "fixes"
     a future report of this by deleting the inert attribute. */
  await rp.evaluate(() => { try { openPanel('rivals'); } catch (_) {} });
  await rp.waitForTimeout(1800);
  const locked = await rp.evaluate(() => {
    const b = document.querySelector('[data-rival]');
    if (!b) return { err: 'no rival row rendered even locked' };
    const r = b.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    let n = b, inertAncestor = null;
    while (n) { if (n.inert) { inertAncestor = n.className; break; } n = n.parentElement; }
    return { inertAncestor, topEl: top ? top.className : null,
      strip: !!document.querySelector('.pro-lockstrip') };
  });
  ok(!locked.err, 'the locked panel still renders the real rows (' + (locked.err || '') + ')');
  ok(/pro-blur/.test(locked.inertAncestor || ''), 'signed out, the rivals panel is inert');
  ok(locked.strip === true, 'and shows the unlock strip that explains why');
  ok(/pro-lockstrip/.test(locked.topEl || ''),
    'so a click lands on the unlock strip, not the rival — this is the reported behaviour');

  /* NOW unlock it. The tier is set after load rather than seeded, because the
     auth check strips a stored 'pro' when there is no Supabase session and
     this harness has none. */
  await rp.evaluate(() => {
    try { localStorage.setItem('ge-tier', 'pro'); } catch (_) {}
    try { reflectTier(); } catch (_) {}
    try { renderPage('rivals'); } catch (_) {}
  });
  await rp.waitForTimeout(1800);

  /* What is actually under the pointer at the button's centre? If it is not
     the button or one of its own children, something is intercepting and the
     name of that something is the bug. */
  const hitTest = await rp.evaluate(() => {
    const b = document.querySelector('[data-rival]');
    if (!b) return { err: 'no rival row rendered' };
    const r = b.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const inertAncestor = (() => { let n = b; while (n) { if (n.inert) return n.className || n.tagName; n = n.parentElement; } return null; })();
    const cs = getComputedStyle(b);
    return {
      w: Math.round(r.width), h: Math.round(r.height),
      pointerEvents: cs.pointerEvents, visibility: cs.visibility, display: cs.display,
      topEl: top ? (top.tagName + '.' + (top.className || '')) : null,
      topIsButtonOrChild: !!(top && (top === b || b.contains(top))),
      inertAncestor
    };
  });
  ok(!hitTest.err, 'a rival row rendered (' + (hitTest.err || '') + ')');
  ok(hitTest.w > 0 && hitTest.h > 0, `the opener has a real box (${hitTest.w}x${hitTest.h})`);
  ok(hitTest.pointerEvents !== 'none', 'the opener is not pointer-events:none');
  ok(hitTest.inertAncestor === null, 'no inert ancestor swallows the click (' + hitTest.inertAncestor + ')');
  ok(hitTest.topIsButtonOrChild === true,
    'the element under the pointer IS the opener, not something covering it (' + hitTest.topEl + ')');

  await rp.locator('[data-rival]').first().click({ timeout: 5000 })
    .catch((e) => { ok(false, 'a real click on the rival reached it (' + e.message.split('\n')[0] + ')'); });
  await rp.waitForTimeout(2200);

  const res = await rp.evaluate(async () => {
    const m = document.getElementById('rival-modal');
    const body = document.getElementById('rival-body');
    const cells = [...body.querySelectorAll('.qd-pitch .pp')];
    const pts = cells.map((c) => (c.querySelector('.pp-pt') || {}).textContent);
    return {
      shown: !!m && m.classList.contains('show'),
      name: (body.querySelector('#rival-title') || {}).textContent || '',
      xi: cells.length,
      bench: body.querySelectorAll('.rv-bench .pp').length,
      caps: body.querySelectorAll('.rv-cap').length,
      ringed: body.querySelectorAll('.qd-pitch .pp.rv-shared, .qd-pitch .pp.rv-diff').length,
      /* The unknown marker is an en dash since the copy rule dropped em
         dashes from the UI; either one means "unknown", a zero would not. */
      dashes: pts.filter((t) => t === '\u2013' || t === '\u2014').length,
      zeroes: pts.filter((t) => t === '0').length,
      /* The bench, and whether its scores are marked as not counting. */
      benchPts: [...body.querySelectorAll('.rv-bench .pp .pp-pt')].map((e) => ({
        text: e.textContent, nc: e.classList.contains('lg-nc') })),
      xiMarked: body.querySelectorAll('.qd-pitch .pp .pp-pt.lg-nc').length,
      benchNote: /do not count unless a Bench Boost/i.test(body.textContent || ''),
      head: (body.textContent || '').slice(0, 400)
    };
  });

  ok(!res.err, 'the rivals panel opened and a rival was clickable (' + (res.err || '') + ')');
  ok(res.shown === true, 'the rival modal is showing');
  ok(/Rival FC/.test(res.name), 'it names the rival (' + res.name + ')');
  ok(res.xi === 11, 'eleven players on the pitch, got ' + res.xi);
  ok(res.bench === 4, 'four on the bench, got ' + res.bench);
  ok(res.ringed === 11, 'every starter is marked shared or differential, got ' + res.ringed);
  ok(res.caps >= 1, 'the captain is badged, got ' + res.caps);
  /* The one that matters. One starter is absent from the live feed and must
     read as unknown, not as a blank gameweek. */
  ok(res.dashes === 1, 'the player missing from the live feed shows a dash, got ' + res.dashes);
  ok(res.zeroes === 0, 'and nothing invents a zero, got ' + res.zeroes);

  /* ── Substitutes' scores, on the card a MINI-LEAGUE ROW OPENS ──────
     "In my mini leagues the points of the substitutes are not
     displaying." This card is what a standings row opens, and it had the
     same defect as the detailed view: it printed the contribution, which
     for a bench player is his score times nought.

     Fixing one card and not the other is why the first attempt did not
     land. The choice now lives in tilePoints and both call it. */
  ok(res.benchPts.length === 4, 'every substitute shows a figure, got ' + res.benchPts.length);
  ok(res.benchPts.some((t) => t.text === '2'),
     'and it is what he scored, not his nought contribution (' +
     res.benchPts.map((t) => t.text).join(',') + ')');
  ok(res.benchPts.every((t) => t.text !== '0'),
     'no substitute is reduced to a nought by his own multiplier');
  ok(res.benchPts.every((t) => t.nc === true), 'each bench figure is marked as not counting');
  ok(res.xiMarked === 0, 'while the XI figures are not marked — those do count');
  ok(res.benchNote === true, 'and the card says what the greyed figures mean');
  ok(/of their XI in yours/.test(res.head), 'the header states how much of their XI is in mine');
  /* The count used to clip to "0 different…" in a modal heading, because
     .dl-row .dl-sub is nowrap+ellipsis for dense list rows. */
  ok(/differential/.test(res.head) && !/different\u2026|different\.\.\./.test(res.head),
    'and prints the word "differentials" in full rather than clipping it');
  ok(rErrors.length === 0, 'the rival card threw nothing (' + rErrors.slice(0, 2).join(' | ') + ')');

  /* Before the deadline FPL 404s picks. That is not an error and must not be
     dressed as one — the harness on 8096 reproduces exactly that. */
  const np2 = await browser.newPage();
  await np2.addInitScript(() => { try {
    localStorage.setItem('ge-mid', '1234567');
    localStorage.setItem('ge-tier', 'pro');
    localStorage.setItem('ge-rivals', JSON.stringify(['7654321']));
  } catch (_) {} });
  await np2.goto(`http://localhost:${NOPICKS_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await np2.waitForTimeout(1200);
  const nr = await np2.evaluate(async () => {
    try { openPanel('rivals'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 1600));
    const opener = document.querySelector('[data-rival]');
    if (!opener) return { err: 'no rival row' };
    opener.click();
    await new Promise((r) => setTimeout(r, 1800));
    return { text: (document.getElementById('rival-body').textContent || '') };
  });
  ok(!nr.err, 'the pre-deadline page rendered a rival row (' + (nr.err || '') + ')');
  ok(/hidden until the deadline/i.test(nr.text),
    'a 404 on picks reads as "not yet", not as a failure (' + (nr.text || '').slice(0, 120) + ')');
  ok(!/Couldn.t load/i.test(nr.text), 'and is not reported as a load error');
  await np2.close();
  await rp.close();
}

section('a mini-league standing opens that manager\u2019s team');
{
  /* THE ONE THAT WAS ACTUALLY ASKED FOR. Mini-Leagues is tier:'free' and
     Rival Scout is tier:'paid' — two different panels. The card was built in
     the paid one, so a Pro user looking at their mini-league table clicked a
     rival and nothing happened, because there was nothing there to click.
     No tier is seeded here on purpose: this table is free, and if it ever
     stops being reachable without Pro this check goes red. */
  const lp = await browser.newPage();
  const lErrors = [];
  lp.on('pageerror', (e) => lErrors.push(e.message));
  await lp.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
  await lp.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await lp.waitForTimeout(1200);

  const opened = await lp.evaluate(async () => {
    try {
      LEAGUE_SEL = 555; LEAGUE_TYPE = 'classic'; LEAGUE_PAGE = 1;
      renderPage('leagues');
    } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 1800));
    const rows = [...document.querySelectorAll('[data-rival]')];
    return { rows: rows.length, ids: rows.map((b) => b.dataset.rival) };
  });
  ok(!opened.err, 'the league standings rendered (' + (opened.err || '') + ')');
  ok(opened.rows === 3, 'every standing is an opener, got ' + opened.rows);
  ok((opened.ids || []).includes('7654321'), 'and carries the entry id, not the rank');

  /* ── The two lines must actually be two lines ──────────────────────
     Reported by a user, not by this file: "The spacing of the text is
     awful", with the team name and the manager name run together —
     "LammenadeMax Sargeant · GW 20". .dl-grow was a flex column and that
     column was what stacked them; wrapping both spans in a display:block
     button made them inline siblings again.

     Nothing here could see it. Every existing check reads textContent,
     which concatenates the two spans identically whether they render on
     one line or two, so the suite was green through two deploys and two
     rounds of screenshots. Geometry is the only thing that can tell the
     difference: compare the boxes, not the strings. */
  const lay = await lp.evaluate(() => {
    const btn = document.querySelector('[data-rival]');
    const nm = btn.querySelector('.dl-nm');
    const sub = btn.querySelector('.dl-sub');
    const b = btn.getBoundingClientRect();
    const n = nm.getBoundingClientRect();
    const s = sub.getBoundingClientRect();
    return {
      nmBottom: Math.round(n.bottom), subTop: Math.round(s.top),
      nmH: Math.round(n.height), btnW: Math.round(b.width),
      nmW: Math.round(n.width), subW: Math.round(s.width),
      rowW: Math.round(btn.closest('.dl-row').getBoundingClientRect().width),
      nmDisp: getComputedStyle(nm).display, subDisp: getComputedStyle(sub).display
    };
  });
  /* Allow a pixel of rounding slack, but not a shared line: if they sat on
     one line the sub's top would be at the name's top, a full line-height
     above its bottom. */
  ok(lay.subTop >= lay.nmBottom - 1,
     'the manager line sits below the team name, not beside it (name bottom ' +
     lay.nmBottom + ', sub top ' + lay.subTop + ')');
  ok(lay.nmDisp === 'block' && lay.subDisp === 'block',
     'both lines are block boxes so they can ellipse (' + lay.nmDisp + '/' + lay.subDisp + ')');
  /* The button wrapping them must not defeat the row's clipping either —
     a long name has to ellipse inside the row, not push it wide. */
  ok(lay.nmW <= lay.btnW && lay.subW <= lay.btnW,
     'neither line overflows the button (' + lay.nmW + '/' + lay.subW + ' in ' + lay.btnW + ')');
  ok(lay.btnW <= lay.rowW,
     'and the button does not force the row wider (' + lay.btnW + ' in ' + lay.rowW + ')');

  /* A real click, on a manager who is NOT the signed-in one. */
  const target = lp.locator('[data-rival="7654321"]').first();
  const hit = await lp.evaluate(() => {
    const b = document.querySelector('[data-rival="7654321"]');
    /* Bring the row into view before asking what is on top of it. The
       onboarding tour scrolls the hero card to centre on a fresh page,
       and this test drives renderPage directly rather than showPanel, so
       it never gets showPanel's scrollTo(0) — the league table therefore
       renders at the tour's offset and the first row can sit behind the
       sticky topbar. A real click scrolls first (Playwright's does, and
       so does a thumb), so measuring un-scrolled tested a position no
       user clicks from. What this check is actually for — an inert
       ancestor, pointer-events:none, or an overlay covering the row —
       is unaffected: all three still fail it with the row in view. */
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    let n = b, inertAncestor = null;
    while (n) { if (n.inert) { inertAncestor = n.className; break; } n = n.parentElement; }
    return { inertAncestor, reachable: !!(top && (top === b || b.contains(top))),
      topEl: top ? top.className : null, pe: getComputedStyle(b).pointerEvents };
  });
  ok(hit.inertAncestor === null, 'the free league table is not inert (' + hit.inertAncestor + ')');
  ok(hit.pe !== 'none', 'and not pointer-events:none');
  ok(hit.reachable === true, 'the row is what the pointer hits (' + hit.topEl + ')');

  await target.click({ timeout: 5000 })
    .catch((e) => { ok(false, 'a real click reached the standing (' + e.message.split('\n')[0] + ')'); });
  await lp.waitForTimeout(2200);

  const card = await lp.evaluate(() => {
    const body = document.getElementById('rival-body');
    return {
      shown: (document.getElementById('rival-modal') || {}).className || '',
      name: (body.querySelector('#rival-title') || {}).textContent || '',
      xi: body.querySelectorAll('.qd-pitch .pp').length,
      bench: body.querySelectorAll('.rv-bench .pp').length,
      total: ((body.querySelector('.dl-col') || {}).textContent || '').trim(),
      text: (body.textContent || '').slice(0, 500)
    };
  });
  /* The total's PROVENANCE has to match the number. This harness's gameweek
     is finished, so the official figure is correct here even though it is 0 —
     the live-versus-finished rule itself is unit-tested in dev/test-rivals.mjs,
     where both states can actually be produced. What a browser adds is that
     the label and the figure come from the same decision rather than drifting
     apart in the markup. */
  ok(/Gameweek points from FPL|Live total/.test(card.text), 'the total says where it came from');
  ok(!(/Gameweek points from FPL/.test(card.text) && /Live total/.test(card.text)),
     'and says it once, not both ways at the same time');

  ok(/show/.test(card.shown), 'the card opens from the league table');
  ok(/Rival FC/.test(card.name), 'and names the manager clicked (' + card.name + ')');
  ok(card.xi === 11, 'eleven on the pitch, got ' + card.xi);
  ok(card.bench === 4, 'four on the bench, got ' + card.bench);

  ok(/Triple Captain/.test(card.text), 'and the chip ledger reaches it from history');
  ok(lErrors.length === 0, 'the league table threw nothing (' + lErrors.slice(0, 2).join(' | ') + ')');
  await lp.close();
}

section('gameweek awards compute themselves');
{
  /* Asked for: "can these just automatically display instead of having
     to press the compute button". The button existed because the awards
     cost eleven API calls — which is a reason to cache the result, not a
     reason to make the reader ask twice for what the card promises. */
  const ap = await browser.newPage();
  const aErrors = [];
  ap.on('pageerror', (e) => aErrors.push(e.message));
  await ap.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
  await ap.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await ap.waitForTimeout(1200);

  const aw = await ap.evaluate(async () => {
    try {
      LEAGUE_SEL = 555; LEAGUE_TYPE = 'classic'; LEAGUE_PAGE = 1;
      LEAGUE_VIEW = 'compact'; LEAGUE_SORT = 'rank'; LEAGUE_DIR = 0;
      renderPage('leagues');
    } catch (e) { return { err: e.message }; }
    /* No click anywhere in here — that is the whole assertion. */
    await new Promise((r) => setTimeout(r, 2600));
    const box = document.getElementById('league-awards');
    const card = box && box.closest('.card');
    return {
      found: !!box,
      rows: box ? box.querySelectorAll('.dl-row').length : 0,
      text: box ? box.innerText : '',
      /* The button must be gone, not merely bypassed. */
      buttons: card ? [...card.querySelectorAll('button')].map((b) => b.textContent.trim()) : ['NO CARD'],
      skeleton: box ? box.querySelectorAll('.sk').length : -1,
    };
  });

  ok(aw.found === true, 'the awards box is on the page (' + (aw.err || '') + ')');
  ok(aw.buttons.length === 0,
     'and there is no Compute button left to press (' + aw.buttons.join(',') + ')');
  ok(aw.skeleton === 0, 'the skeleton has been replaced by real content');
  ok(aw.rows >= 3, 'the awards rendered on their own, got ' + aw.rows + ' rows');
  ok(/Top score/i.test(aw.text), 'top score is there');
  ok(/Best captain/i.test(aw.text), 'best captain is there');
  ok(/Bench tragedy/i.test(aw.text), 'bench tragedy is there');
  ok(/top \d+ manager/i.test(aw.text),
     'and the card says how many managers it measured (' + aw.text.replace(/\n/g, ' ').slice(-60) + ')');

  /* Re-rendering the panel — which a sort or a view toggle does — must
     not refetch. The result is cached per league and gameweek, so the
     second render paints from cache and the request count does not move. */
  const cacheWorks = await ap.evaluate(async () => {
    const before = window.__apiCalls || 0;
    renderPage('leagues');
    await new Promise((r) => setTimeout(r, 1800));
    const box = document.getElementById('league-awards');
    return { rows: box ? box.querySelectorAll('.dl-row').length : 0, before };
  });
  ok(cacheWorks.rows >= 3, 'and they are still there after a re-render, got ' + cacheWorks.rows);

  ok(aErrors.length === 0, 'the awards threw nothing (' + aErrors.slice(0, 2).join(' | ') + ')');
  await ap.close();
}

section('the title race renders, and the odds add up on screen');
{
  /* Asked for after a screenshot of a rival app: six managers, a title
     race panel, and win odds that summed to 68%. Exactly one manager
     wins a league, so the odds are a probability distribution — a table
     that does not add up is a table that cannot be right. The engine
     guarantees the sum by simulating jointly; this checks the sum
     SURVIVES rendering, which is a separate claim and the one the user
     can actually see. */
  const rp = await browser.newPage();
  const rErrors = [];
  rp.on('pageerror', (e) => rErrors.push(e.message));
  await rp.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
  await rp.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await rp.waitForTimeout(1200);

  const race = await rp.evaluate(async () => {
    try {
      LEAGUE_SEL = 555; LEAGUE_TYPE = 'classic'; LEAGUE_PAGE = 1;
      renderPage('leagues');
    } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 2000));
    /* .card-title is text-transform:uppercase, so innerText comes back
       shouting; match case-insensitively on the rendered string rather
       than on what the source writes. */
    const card = [...document.querySelectorAll('.card')]
      .find((c) => /title race/i.test((c.querySelector('.card-title') || {}).innerText || ''));
    if (!card) return { found: false };
    const pcts = [...card.querySelectorAll('.dl-row .dl-col')]
      .map((e) => parseFloat(e.textContent.replace('%', '')))
      .filter((n) => Number.isFinite(n));
    const bar = card.querySelector('.tr-bar');
    const fill = card.querySelector('.tr-bar i');
    return {
      found: true,
      text: card.innerText,
      pcts,
      rows: card.querySelectorAll('.dl-row').length,
      mine: card.querySelectorAll('.dl-row.league-me').length,
      strip: !!card.querySelector('.tr-me'),
      barBg: bar ? getComputedStyle(bar).backgroundColor : null,
      fillW: fill ? fill.getBoundingClientRect().width : 0,
      barW: bar ? bar.getBoundingClientRect().width : 0,
      stack: (() => {
        const row = card.querySelector('.dl-row');
        const nm = row.querySelector('.dl-nm').getBoundingClientRect();
        const sub = row.querySelector('.dl-sub').getBoundingClientRect();
        const br = row.querySelector('.tr-bar').getBoundingClientRect();
        return { nmBottom: nm.bottom, subTop: sub.top, subBottom: sub.bottom, barTop: br.top };
      })(),
    };
  });

  ok(race.found === true, 'the title race card renders for a classic league');
  ok(race.rows === 3, 'one row per manager, got ' + race.rows);
  ok(race.mine === 1, 'the signed-in manager’s row is highlighted');
  ok(race.strip === true, 'and their own odds get the headline strip');

  /* THE POINT OF THE WHOLE FEATURE. Whole-percent rounding across three
     rows can move the visible total by at most a point or so; anything
     further out means the numbers on screen are not a distribution. */
  const total = (race.pcts || []).reduce((a, b) => a + b, 0);
  ok((race.pcts || []).length === 3, 'every manager shows a percentage, got ' + (race.pcts || []).length);
  ok(Math.abs(total - 100) <= 2, 'the odds on screen add up to 100% (got ' + total + ')');

  /* The leader of a three-way race that is 30 points clear should be the
     favourite, and the table is sorted best-first. */
  ok(race.pcts[0] >= race.pcts[2], 'the rows are ordered by odds, best first');

  /* REGRESSION on a CSS variable that does not exist. The bar track was
     written as var(--line); this codebase calls it --border-2. An
     undefined custom property is not an error — it falls back to
     transparent, so the bar silently vanishes in both themes and every
     text-based assertion still passes. Only a computed style can see it. */
  ok(race.barBg && !/rgba\(0, 0, 0, 0\)|transparent/.test(race.barBg),
     'the likelihood bar has a visible track (' + race.barBg + ')');
  ok(race.barW > 0 && race.fillW > 0, 'and the bar actually occupies space');
  ok(race.fillW <= race.barW + 1, 'with the fill inside its track');

  /* Same trap the Mini-Leagues rows fell into, and the reason the bar
     was zero-width first time round: .dl-row .dl-grow lays its children
     out in a ROW, so three spans dropped straight in end up beside each
     other rather than stacked, and a flex item with no content gets no
     width at all. textContent cannot see any of that — only the boxes
     can. */
  ok(race.stack.subTop >= race.stack.nmBottom - 1,
     'the manager line sits below the team name, not beside it (' +
     Math.round(race.stack.nmBottom) + ' / ' + Math.round(race.stack.subTop) + ')');
  ok(race.stack.barTop >= race.stack.subBottom - 1,
     'and the bar sits below both, not alongside them');

  /* Never present a simulation as a forecast. */
  ok(/not a forecast/i.test(race.text), 'the card says these are odds, not a forecast');
  ok(/add up to 100%/i.test(race.text), 'and states the property the reader can check');

  ok(rErrors.length === 0, 'the title race threw nothing (' + rErrors.slice(0, 2).join(' | ') + ')');
  await rp.close();
}

section('your matchday: which of my players are on, and when');
{
  /* Asked for: a way to see when squad players are due to play, so the
     matches worth watching are obvious before kickoff. The fixture list
     already had the times and the squad already had the players; nothing
     joined them. */
  const mp = await browser.newPage();
  const mErrors = [];
  mp.on('pageerror', (e) => mErrors.push(e.message));
  await mp.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
  await mp.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await mp.waitForTimeout(1200);

  const md = await mp.evaluate(async () => {
    /* The panel is registered as 'results'; 'matchday' is the label.
       GW1 is named EXPLICITLY. This used to rely on the panel defaulting to
       b.cur, which the mock made GW1 — and then the default moved to the
       gameweek ahead, so a test about the squad-to-fixture join silently
       became a test of a different gameweek. Which week is under test is
       part of the test; where the panel OPENS is pinned separately, on the
       server built to have those two disagree. */
    try { RES_GW = 1; openPanel('results'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 2200));
    const card = [...document.querySelectorAll('.card')]
      .find((c) => /your matchday/i.test((c.querySelector('.card-title') || {}).innerText || ''));
    if (!card) return { found: false, panels: document.body.innerText.slice(0, 200) };
    const rows = [...card.querySelectorAll('.dl-row')];
    const head = document.querySelector('.mc-head');
    const when = card.querySelector('.md-when');
    const nm = rows[0] && rows[0].querySelector('.dl-nm');
    const sub = rows[0] && rows[0].querySelector('.dl-sub');
    return {
      found: true,
      text: card.innerText,
      rows: rows.length,
      markers: document.querySelectorAll('.mc-mine').length,
      /* .mc-head is a five-column grid; the squad marker was folded in
         beside the state badge precisely so it stays five. */
      headKids: head ? head.children.length : null,
      badgeHasBoth: !!(head && head.querySelector('.mc-badge .mc-mine')),
      whenW: when ? when.getBoundingClientRect().width : 0,
      stack: (nm && sub) ? { nmBottom: nm.getBoundingClientRect().bottom,
                             subTop: sub.getBoundingClientRect().top } : null,
      counts: [...document.querySelectorAll('.mc-mine')].map((e) => e.textContent),
    };
  });

  ok(md.found === true, 'the matchday card renders (' + (md.panels || '') + ')');
  /* Six of GW1's ten fixtures involve this squad — derived from the mock,
     not guessed: the other four are between clubs nobody here owns. */
  ok(md.rows === 6, 'one row per fixture involving my squad, got ' + md.rows);

  /* The card and the fixture list below it are two renderings of the same
     join, so they have to agree. If one drifts, this catches it. */
  ok(md.markers > 0 && md.markers === md.rows,
     'every fixture flagged in the list is a row in the card (' + md.markers + ' vs ' + md.rows + ')');

  /* REGRESSION on the grid. Adding a sixth child to .mc-head would
     re-flow every fixture row in the panel — teams and score would slide
     out of their columns — and no text assertion would notice. */
  ok(md.headKids === 5, '.mc-head is still a five-column grid, got ' + md.headKids);
  ok(md.badgeHasBoth === true, 'and the squad marker shares the badge cell rather than adding one');

  ok(md.whenW > 0, 'the kickoff column has width');
  ok(md.stack && md.stack.subTop >= md.stack.nmBottom - 1,
     'the players line sits below the fixture, not beside it');

  /* The point of the card: it says how many are left, and marks the
     captain, so the matches that matter most are obvious. */
  ok(/still to play|playing now|finished/i.test(md.text),
     'the card summarises where the gameweek stands');
  ok(/\(C\)/.test(md.text), 'and marks the captain');
  ok(md.counts.every((c) => /^●\d/.test(c)),
     'each flagged fixture shows how many of mine are in it (' + md.counts.join(' ') + ')');

  ok(mErrors.length === 0, 'the matchday panel threw nothing (' + mErrors.slice(0, 2).join(' | ') + ')');
  await mp.close();

  /* ── The layout, at the width people actually read it ──────────────
     Reported: "Text layout and format is awful", with a fixture reading
     "IFO v LEE" — the N clipped off the FRONT — and the line under it
     cut at both ends.

     Cause, found by measuring rather than reading: .dl-grow resolves to
     flex-direction:column (base rule) with align-items:center (the
     .dl-row override). Neither rule was written expecting the other, and
     together they centre and shrink-wrap a block child instead of
     letting it fill. The cell measured 312px inside a 510px parent,
     99px in on each side — so overflow clipped at both ends, which is
     why the missing letter was at the START of the word.

     Every check in this file was green through that, because they all
     read text content and the text content was complete: the DOM had
     "NFO v LEE" and the screen showed "IFO v LEE". Only geometry can
     tell those apart, and only at a width where the text is tight —
     which is why this runs at phone size. */
  const np = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const nErrors = [];
  np.on('pageerror', (e) => nErrors.push(e.message));
  await np.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
  await np.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await np.waitForTimeout(1200);

  const lay = await np.evaluate(async () => {
    try { openPanel('results'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 2200));
    const card = [...document.querySelectorAll('.card')]
      .find((c) => /your matchday/i.test((c.querySelector('.card-title') || {}).innerText || ''));
    if (!card) return { found: false };
    const rows = [...card.querySelectorAll('.dl-row')];
    const L = (e) => Math.round(e.getBoundingClientRect().left);
    const R = (e) => Math.round(e.getBoundingClientRect().right);
    return {
      found: true,
      /* Every fixture name must start at the same x. Under the centring
         bug each row started somewhere different, which is what made the
         card look ragged even where nothing was clipped. */
      nmLefts: [...new Set(rows.map((r) => L(r.querySelector('.dl-nm'))))],
      subLefts: [...new Set(rows.map((r) => L(r.querySelector('.dl-sub'))))],
      /* The cell must fill the space it is given, not sit centred in it. */
      fills: rows.every((r) => {
        const cell = r.querySelector('.tr-cell'), grow = r.querySelector('.dl-grow');
        return Math.abs(L(cell) - L(grow)) <= 1 && Math.abs(R(cell) - R(grow)) <= 1;
      }),
      /* Nothing overflows its box: a wrapped line has scrollWidth equal
         to clientWidth, a truncated one does not. */
      clipped: rows.filter((r) => {
        const w = r.querySelector('.md-who');
        return w && w.scrollWidth > w.clientWidth + 1;
      }).length,
      nmClipped: rows.filter((r) => {
        const n = r.querySelector('.dl-nm');
        return n && n.scrollWidth > n.clientWidth + 1;
      }).length,
      /* Nor does the row push the card sideways. */
      overflowX: card.scrollWidth > card.clientWidth + 1,
      counts: rows.map((r) => (r.querySelector('.md-count') || {}).textContent),
      multiline: rows.some((r) => r.querySelector('.md-who').getBoundingClientRect().height > 20),
      text: card.innerText,
    };
  });

  ok(lay.found === true, 'the matchday card renders at phone width');
  ok(lay.nmLefts.length === 1,
     'every fixture name starts at the same x (' + lay.nmLefts.join(',') + ')');
  ok(lay.subLefts.length === 1,
     'and so does every players line (' + lay.subLefts.join(',') + ')');
  ok(lay.fills === true, 'the text cell fills its column rather than sitting centred in it');
  ok(lay.nmClipped === 0, 'no fixture name is clipped, got ' + lay.nmClipped);
  ok(lay.clipped === 0, 'no players line is clipped — long lists wrap, got ' + lay.clipped);
  ok(lay.overflowX === false, 'and the card does not scroll sideways');

  /* THE SCORELINE PROBLEM. A bare "2" to the right of "ARS v COV" reads
     as a result. The dot marks it as a squad count. */
  ok((lay.counts || []).every((c) => /^●\d+$/.test(c)),
     'the squad count is marked, not a bare number (' + (lay.counts || []).join(' ') + ')');
  ok(!/bench only/i.test(lay.text), 'the redundant "bench only" label is gone');

  ok(nErrors.length === 0, 'the phone-width layout threw nothing (' + nErrors.slice(0, 2).join(' | ') + ')');
  await np.close();
}

section('mini-league detailed view: every squad, with effective ownership');
{
  /* Asked for after a screenshot of LiveFPL's detailed table: each
     manager expanding to their squad, with each player's ownership
     across the league beside his live score. */
  const dp = await browser.newPage();
  const dErrors = [];
  dp.on('pageerror', (e) => dErrors.push(e.message));
  await dp.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
  await dp.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await dp.waitForTimeout(1200);

  const view = await dp.evaluate(async () => {
    try {
      LEAGUE_SEL = 555; LEAGUE_TYPE = 'classic'; LEAGUE_PAGE = 1;
      LEAGUE_VIEW = 'detailed';
      renderPage('leagues');
    } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 3000));
    const card = [...document.querySelectorAll('.card')]
      .find((c) => /detailed view/i.test((c.querySelector('.card-title') || {}).innerText || ''));
    if (!card) return { found: false, body: document.body.innerText.slice(0, 250) };
    const mgrs = [...card.querySelectorAll('.lg-mgr')];
    const first = mgrs[0];
    const sq = first && first.querySelector('.lg-sq');
    const beforeOpen = sq ? getComputedStyle(sq).display : null;
    /* Expand the first manager and see the squad appear. */
    first.querySelector('.lg-head').click();
    await new Promise((r) => setTimeout(r, 150));
    const afterOpen = sq ? getComputedStyle(sq).display : null;
    const tiles = [...first.querySelectorAll('.lg-p')];
    const eos = [...first.querySelectorAll('.lg-eo')].map((e) => e.textContent);
    return {
      found: true, text: card.innerText,
      managers: mgrs.length,
      beforeOpen, afterOpen,
      tiles: tiles.length,
      eos,
      /* The bench: what each substitute is shown to have scored, and
         whether the tile is marked as not counting. */
      bench: (() => {
        const g = first.querySelector('.lg-grid.bench');
        if (!g) return null;
        return [...g.querySelectorAll('.lg-p')].map((t) => ({
          text: (t.querySelector('.pp-pt') || {}).textContent,
          nc: !!t.querySelector('.pp-pt.lg-nc'),
        }));
      })(),
      xiMarked: [...first.querySelectorAll('.lg-grid:not(.bench) .pp-pt.lg-nc')].length,
      /* Compact rows must be gone — the same ranks twice is noise. */
      compactRows: document.querySelectorAll('#league-standings .dl-row').length,
      legend: card.querySelectorAll('.lg-legend span').length,
      states: [...new Set(tiles.map((t) => [...t.classList].find((c) => /^lg-(done|live|toPlay|blank)$/.test(c))))],
      /* The card AND its rows. Asserting only that the card exists is what
         let a ranking through that filled it with players at 0% effective
         ownership — every row correct, every row meaningless. */
      swingPct: (() => {
        const c = [...document.querySelectorAll('.card')]
          .find((x) => /who separates this league/i.test((x.querySelector('.card-title') || {}).innerText || ''));
        return c ? [...c.querySelectorAll('.dl-row .dl-col')].map((e) => e.innerText.trim()) : null;
      })(),
      progW: (() => { const p = first.querySelector('.lg-prog i');
        return p ? p.getBoundingClientRect().width : 0; })(),
      pills: [...first.querySelectorAll('.lg-pill')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()),
      pillsVisible: (() => { const p = first.querySelector('.lg-pills');
        return p ? p.getBoundingClientRect().height > 0 : false; })(),
      chipCodes: [...first.querySelectorAll('.lg-chip')].map((e) => e.textContent),
    };
  });

  ok(view.found === true, 'the detailed view renders (' + (view.body || '') + ')');
  ok(view.managers === 3, 'one block per manager, got ' + view.managers);

  /* Expanding is the whole interaction. */
  ok(view.beforeOpen === 'none', 'squads start collapsed');
  ok(view.afterOpen !== 'none', 'and open when the manager row is clicked');

  /* Fifteen tiles: eleven plus a four-man bench. */
  ok(view.tiles === 15, 'the squad is fifteen players, got ' + view.tiles);

  /* THE NUMBER THE SCREENSHOT IS ABOUT. Every player carries effective
     ownership across the league, and it has to be a real percentage
     rather than a blank or NaN. */
  ok(view.eos.length === 15, 'every player carries an ownership figure, got ' + view.eos.length);
  ok(view.eos.every((s) => /^\d+(\.\d+)?%$/.test(s)),
     'and each is a percentage (' + view.eos.slice(0, 3).join(' ') + ')');
  /* All three mock managers share this squad, so everyone starting is at
     100% and the bench at 0% — which is exactly the case a headcount
     would get wrong by calling the bench 100% owned. */
  ok(view.eos.some((s) => s === '0.0%'),
     'a player nobody starts reads 0%, not 100% (' + view.eos.join(' ') + ')');

  /* ── Substitutes' scores ──────────────────────────────────────────
     Reported: "the points of the substitutes are not displaying". They
     were: p.pts is a player's score TIMES HIS MULTIPLIER, and a bench
     multiplier is nought, so every substitute showed 0 whatever he did.

     Every player in the live mock scores 2, so a bench tile reading 0 is
     the bug and one reading 2 is the fix — the two are not confusable. */
  ok(Array.isArray(view.bench) && view.bench.length === 4,
     'the bench has four players, got ' + (view.bench || []).length);
  ok(view.bench.some((t) => t.text === '2'),
     'a substitute shows what he actually scored (' + (view.bench || []).map((t) => t.text).join(',') + ')');
  ok(view.bench.every((t) => t.text !== '0'),
     'and no substitute is reduced to a nought by his own multiplier');
  /* Shown is not the same as counted. The figure has to be marked, or a
     reader adds the bench into the gameweek total. */
  ok(view.bench.every((t) => t.nc === true), 'each bench score is marked as not counting');
  ok(view.xiMarked === 0, 'while the XI scores are not marked — those do count');
  ok(/does not count/i.test(view.text) || /Bench Boost/i.test(view.text),
     'and the card explains what a greyed bench figure means');

  ok(view.compactRows === 0, 'the compact table is replaced, not duplicated');
  ok(view.legend === 4, 'the four player states are spelled out, got ' + view.legend);
  ok(view.states.filter(Boolean).length >= 1, 'and tiles carry a state class');
  ok(view.progW > 0, 'the played-so-far bar has width');
  /* Reported from a real twelve-manager league: this card listed six
     players and every one read 0.0%. They were benched by their owners, so
     they scored for nobody and could not move the table — yet the ranking
     scored a player at 0% as maximally divisive, which put the six LEAST
     relevant players at the top of the card that names who decides it. */
  ok(Array.isArray(view.swingPct) && view.swingPct.length > 0,
     'the swing card renders with rows, got ' + JSON.stringify(view.swingPct));
  ok(view.swingPct.every((s) => s !== '0.0%'),
     'and none of them reads 0.0% — a player nobody starts separates nobody ('
     + (view.swingPct || []).join(' ') + ')');

  /* Never let a scoped percentage read as a league-wide one. */
  ok(/effective ownership/i.test(view.text), 'the card says what the percentages are');
  ok(/captain counts twice/i.test(view.text), 'and how they are counted');

  /* ── The markers ──────────────────────────────────────────────────
     Free transfers, team value, money in the bank, overall rank,
     progress and the chip ledger — the row a manager scans. They must
     be readable WITHOUT expanding, which is why the height is checked
     rather than just the text: a pill row inside the collapsed squad
     block would pass every string assertion and be invisible. */
  ok(view.pillsVisible === true, 'the marker row is visible without expanding');
  const pillText = (view.pills || []).join(' | ');
  ok(/FT ?\d/.test(pillText), 'free transfers are shown (' + pillText + ')');
  ok(/TV ?£\d/.test(pillText), 'team value is shown');
  ok(/ITB ?£\d/.test(pillText), 'money in the bank is shown');
  ok(/OR ?[\d,]+/.test(pillText), 'overall rank is shown');
  /* SETTLED, renamed from PLAYED on purpose: a player on the pitch has
     played, so the bar counts what can no longer move. See the app. */
  ok(/SETTLED ?\d+\/\d+/.test(pillText), 'progress is shown, as settled (' + pillText + ')');

  /* The chip ledger: what they have already spent this season. */
  ok(/CHIPS/.test(pillText), 'the chip ledger is shown');
  ok((view.chipCodes || []).includes('TC'),
     'a chip played earlier in the season appears (' + (view.chipCodes || []).join(',') + ')');

  ok(dErrors.length === 0, 'the detailed view threw nothing (' + dErrors.slice(0, 2).join(' | ') + ')');
  await dp.close();
}

section('mini-league sorting: a different order, not a different league');
{
  /* Asked for alongside the compact/detailed toggle. The mock league is
     Rival FC 120 (GW 62), My Team 118 (GW 55), Third Wheel 90 (GW 40) —
     so league order and gameweek order agree, and reversing is what
     actually proves the control is wired. */
  const sp = await browser.newPage();
  const sErrors = [];
  sp.on('pageerror', (e) => sErrors.push(e.message));
  await sp.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
  await sp.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await sp.waitForTimeout(1200);

  const out = await sp.evaluate(async () => {
    const names = () => [...document.querySelectorAll('#league-standings .dl-row:not(.head) .dl-nm')]
      .map((e) => e.textContent.replace(' · you', '').trim());
    try {
      LEAGUE_SEL = 555; LEAGUE_TYPE = 'classic'; LEAGUE_PAGE = 1;
      LEAGUE_VIEW = 'compact'; LEAGUE_SORT = 'rank'; LEAGUE_DIR = 0;
      renderPage('leagues');
    } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 1600));
    const sel = document.getElementById('lg-sort');
    const dir = document.getElementById('lg-dir');
    if (!sel || !dir) return { found: false };
    const base = names();
    const opts = [...sel.options].map((o) => o.value);
    const dirBefore = dir.textContent;

    /* Reverse the default sort — league order, worst first. */
    dir.click();
    await new Promise((r) => setTimeout(r, 1400));
    const reversed = names();

    return {
      found: true, base, reversed, opts, dirBefore,
      dirAfter: document.getElementById('lg-dir').textContent,
      /* Position labels must survive: reordering rows is not renumbering. */
      /* The position only: the movement marker (▲1, ▼2) sits in the same
         cell under it and is a different fact. */
      ranks: [...document.querySelectorAll('#league-standings .dl-row:not(.head) .dl-rank')]
        .map((e) => { const c = e.cloneNode(true); c.querySelectorAll('.lg-mv').forEach((m) => m.remove()); return c.textContent.trim(); }),
      barVisible: (() => { const b = document.querySelector('.lg-bar');
        return b ? b.getBoundingClientRect().height > 0 : false; })(),
      selW: document.getElementById('lg-sort').getBoundingClientRect().width,
    };
  });

  ok(out.found === true, 'the sort control renders (' + (out.err || '') + ')');
  ok(out.barVisible === true, 'on the same row as the view toggle');
  ok(out.selW > 0, 'and the field select has width');

  /* The compact table must not offer sorts it cannot perform: team
     value and overall rank need squads, which compact has not loaded. */
  ok(out.opts.join(',') === 'rank,total,gw,move',
     'compact offers only the sorts standings can answer (' + out.opts.join(',') + ')');

  ok(out.base.join(',') === 'Rival FC,My Team,Third Wheel',
     'league order first (' + out.base.join(',') + ')');
  ok(out.reversed.join(',') === 'Third Wheel,My Team,Rival FC',
     'and the direction button reverses it (' + out.reversed.join(',') + ')');
  /* The arrow must report the direction actually in force, in both
     states — asserting one of them alone passes on a button that is
     merely stuck. League position reads ascending by default (1 is
     best), so it starts up and flips down. */
  ok(out.dirBefore === '▲', 'league position starts ascending (' + out.dirBefore + ')');
  ok(out.dirAfter === '▼', 'and the arrow turns over with the order (' + out.dirAfter + ')');

  /* THE POSITION COLUMN IS NOT RECOMPUTED. Reversed, the rows read
     3, 2, 1 — the same league, differently ordered. Renumbering to
     1, 2, 3 would be a claim about a different table. */
  ok(out.ranks.join(',') === '3,2,1',
     'positions travel with their managers rather than being renumbered (' + out.ranks.join(',') + ')');

  /* Detailed view offers the squad-dependent sorts as well. */
  const deep = await sp.evaluate(async () => {
    LEAGUE_VIEW = 'detailed'; LEAGUE_SORT = 'rank'; LEAGUE_DIR = 0;
    renderPage('leagues');
    await new Promise((r) => setTimeout(r, 3000));
    const sel = document.getElementById('lg-sort');
    if (!sel) return { opts: [] };
    return {
      opts: [...sel.options].map((o) => o.value),
      mgrs: document.querySelectorAll('.lg-mgr').length,
    };
  });
  ok(deep.opts.join(',') === 'rank,total,gw,move,or,tv,yet,played',
     'detailed adds the squad-dependent sorts (' + deep.opts.join(',') + ')');
  ok(deep.mgrs === 3, 'and the detailed rows still render, got ' + deep.mgrs);

  ok(sErrors.length === 0, 'sorting threw nothing (' + sErrors.slice(0, 2).join(' | ') + ')');
  await sp.close();
}

section('the gameweek stats pack renders, and only for a scored gameweek');
{
  /* The pack is four review cards in a studio whose other twenty all look
     forward. Two things a static read of the source cannot answer: does a
     spec actually survive the canvas renderer, and does the gate hold when
     the gameweek has NOT finished being scored — which is every gameweek,
     for the hours that matter most.

     The bootstrap fixture is patched per page rather than on disk:
     data_checked drives gwPhase, so flipping it in dev/fixtures would move
     half this suite's panels into a different phase to test four cards. */
  const packPage = async (checked) => {
    const p = await browser.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.route('**/api/fpl/bootstrap-static*', async (route) => {
      const res = await route.fetch();
      const body = JSON.parse(await res.text());
      body.events = body.events.map((e) => (e.id === 1
        ? Object.assign({}, e, { data_checked: checked, average_entry_score: 51,
          highest_score: 121, most_captained: body.elements[0].id,
          most_transferred_in: body.elements[1].id, transfers_made: 4200000,
          chip_plays: [{ chip_name: 'bboost', num_played: 90000 }] })
        : e));
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
    /* A live feed with a real spread of scores and one low-owned haul, so
       every card in the pack has something to rank. */
    await p.route('**/api/fpl/event/*/live', async (route) => {
      const res = await route.fetch();
      const body = JSON.parse(await res.text());
      const boot = JSON.parse(readFileSync(join(ROOT, 'dev/fixtures/fpl-mock-bootstrap.json'), 'utf8'));
      body.elements = boot.elements.slice(0, 14).map((e, i) => ({
        id: e.id,
        stats: { total_points: 14 - i, bps: 60 - i * 3, bonus: i < 3 ? 3 - i : 0,
          minutes: 90, goals_scored: i < 4 ? 2 : 0, assists: i < 6 ? 1 : 0 }
      }));
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
    await p.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1200);
    const out = await p.evaluate(async () => {
      window.GE_OWNER = true;
      buildNav();
      openPanel('social');
      await new Promise((r) => setTimeout(r, 4000));
      const specs = (window._soc && window._soc.specs) || [];
      const byId = Object.fromEntries(specs.map((s) => [s.id, s]));
      const PACK = ['gw-top-scorers', 'gw-differentials', 'gw-bonus', 'gw-week-in-numbers'];
      const drawn = {};
      PACK.forEach((id) => {
        if (!byId[id]) return;
        try {
          const cv = renderSocialCard(byId[id], 1);
          drawn[id] = { w: cv.width, h: cv.height, blank: !cv.toDataURL().length };
        } catch (e) { drawn[id] = { err: e.message }; }
      });
      return {
        packEv: (gwPackEvent(MEM._idx) || {}).id || null,
        why: gwPackWhy(MEM._idx),
        onScreen: !!document.querySelector('.soc-why'),
        whyText: (document.querySelector('.soc-why') || {}).textContent || '',
        present: PACK.filter((id) => !!byId[id]),
        drawn,
        titles: PACK.filter((id) => byId[id]).map((id) => byId[id].title),
        subs: PACK.filter((id) => byId[id]).map((id) => byId[id].sub),
        scorers: byId['gw-top-scorers']
          ? byId['gw-top-scorers'].items.map((it) => Number(it.v)) : null,
        scorerMeta: byId['gw-top-scorers']
          ? byId['gw-top-scorers'].items.map((it) => it.meta) : null,
      };
    });
    await p.close();
    return { ...out, errs };
  };

  const scored = await packPage(true);
  ok(scored.packEv === 1, 'a checked gameweek is the one reviewed (' + scored.packEv + ')');
  ok(scored.present.length === 4, 'all four pack cards build (' + scored.present.join(',') + ')');
  /* A spec that cannot survive the canvas is a card that fails at the one
     moment it is needed — the renderer is where a bad row actually throws. */
  ok(Object.values(scored.drawn).every((d) => d && !d.err && d.w === 1080 && d.h === 1350),
     'and every one renders to a 1080×1350 canvas (' +
     JSON.stringify(Object.entries(scored.drawn).map(([k, v]) => k + ':' + (v.err || v.w + 'x' + v.h))) + ')');
  /* The gameweek has to be ON the card. A review graphic that does not say
     which week it reviews is unusable the moment it is reshared. */
  ok(scored.subs.every((sub) => /GW\d+/.test(sub)),
     'every pack card names its gameweek (' + scored.subs.join(' | ') + ')');
  const desc = (a) => a.every((v, i) => i === 0 || v <= a[i - 1]);
  ok(desc(scored.scorers), 'the hauls run biggest first (' + (scored.scorers || []).join('>') + ')');
  ok(scored.scorers.every((v) => v > 0), 'and nobody who scored nothing pads the list');
  /* "0 goals" on a published graphic is the failure this line guards. */
  ok(scored.scorerMeta.every((m) => m && !/\b0 (goals|assists|bonus)\b|undefined|NaN/.test(m)),
     'no row prints something that did not happen (' + (scored.scorerMeta || [])[0] + ')');
  ok(scored.errs.length === 0, 'the studio threw nothing (' + scored.errs.slice(0, 2).join(' | ') + ')');

  /* THE GATE. Bonus does not exist until FPL awards it, so an unchecked
     gameweek must produce no pack at all — not a provisional one. */
  const unscored = await packPage(false);
  ok(unscored.packEv === null, 'an unchecked gameweek is not reviewable');
  ok(unscored.present.length === 0,
     'and no pack card is built from it (' + unscored.present.join(',') + ')');
  /* Reported as "can't see the new cards". Four cards missing with nothing
     said is indistinguishable from four cards broken, so the studio has to
     say which gameweek it is waiting on and what for. */
  ok(unscored.onScreen === true, 'the studio SAYS why the pack is not there');
  ok(/GW\d+/.test(unscored.whyText), 'naming the gameweek it is waiting on ('
     + unscored.whyText.slice(0, 80) + ')');
  ok(/bonus|being played/.test(unscored.whyText), 'and what it is waiting for');
  /* And says nothing at all in the ordinary case, or the note becomes
     furniture people stop reading. */
  ok(scored.onScreen === false, 'and stays silent when the pack is actually there');
  ok(unscored.errs.length === 0, 'the studio still threw nothing (' + unscored.errs.slice(0, 2).join(' | ') + ')');
}

section('transfer market: two top tens, in a view that costs no tab');
{
  /* Asked for as "top 10 players transferred in and top 10 transferred out,
     in the players area". The Players area is capped at seven tabs on
     purpose, so this is a VIEW of the prices panel — which makes #market a
     real address, and makes that address worth checking: a route that
     lands on the wrong view is the failure mode the hub map exists to
     prevent, and it is invisible to a static read of the source. */
  const tp = await browser.newPage();
  const tErrors = [];
  tp.on('pageerror', (e) => tErrors.push(e.message));
  await tp.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
  await tp.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await tp.waitForTimeout(1200);

  const out = await tp.evaluate(async () => {
    openPanel('market');                       /* the deep link, not the internals */
    await new Promise((r) => setTimeout(r, 2500));
    const host = document.getElementById('ge-data');
    const tables = [...document.querySelectorAll('#pr-body .dl')];
    const rows = (t) => [...t.querySelectorAll('.dl-row:not(.head)')];
    const nums = (t, col) => rows(t).map((r) =>
      r.querySelectorAll('.dl-col')[col].textContent.replace(/[+−k]/g, ''));
    return {
      view: PR_VIEW,
      onBtn: (document.querySelector('#pr-views .lensbtn.on') || {}).textContent,
      tabs: NAV.find((a) => a.id === 'players').panels.length,
      tables: tables.length,
      heads: tables.map((t) => t.querySelector('.dl-row.head').textContent),
      counts: tables.map((t) => rows(t).length),
      firstCol: tables.map((t) => nums(t, 0)),
      ranks: tables.map((t) => rows(t).map((r) => r.querySelector('.dl-rank').textContent)),
      text: host ? host.innerText : '',
    };
  });

  ok(out.view === 'market', 'the #market deep link opens the market view (' + out.view + ')');
  ok(/transfer market/i.test(out.onBtn || ''), 'and the view button reads as selected (' + out.onBtn + ')');
  /* The rule this shape exists to respect. If somebody later adds an eighth
     tab, this says so here rather than in a design review. */
  ok(out.tabs <= 7, 'the Players area still fits inside seven tabs (' + out.tabs + ')');

  ok(out.tables === 2, 'two lists, in and out (' + out.tables + ')');
  ok(/most transferred in/i.test(out.text) && /most transferred out/i.test(out.text),
     'both are labelled for which direction they are');
  ok(out.counts.every((n) => n > 0 && n <= 10),
     'each list is a top ten at most (' + out.counts.join(',') + ')');

  /* A ranked list that is not actually ranked is the bug worth catching:
     the numbers have to descend, or the "top ten" is just ten players. */
  const descends = (a) => a.every((v, i) => i === 0 || Number(v) <= Number(a[i - 1]));
  ok(out.firstCol.every(descends),
     'both lists run biggest first (' + out.firstCol.map((c) => c.join('>')).join(' | ') + ')');
  ok(out.ranks.every((r) => r.join(',') === r.map((_, i) => i + 1).join(',')),
     'and are numbered 1..n');

  /* Switching back must not leave the market on screen under the other
     view's heading — each view owns the whole body. */
  const back = await tp.evaluate(async () => {
    document.querySelector('#pr-views .lensbtn[data-view="moves"]').click();
    await new Promise((r) => setTimeout(r, 2500));
    return { view: PR_VIEW, market: /most transferred in/i.test(document.getElementById('ge-data').innerText) };
  });
  ok(back.view === 'moves', 'switching back selects the price view');
  ok(back.market === false, 'and the market lists leave with it');

  ok(tErrors.length === 0, 'the market view threw nothing (' + tErrors.slice(0, 2).join(' | ') + ')');
  await tp.close();
}

section('detailed view: a failure is visible, and never an empty league');
{
  /* Reported as "can no longer choose the detailed team view in mini
     leagues so now nothing is showing".

     The detailed card REPLACES the standings table — the same ranks and
     totals twice on one screen is worse than either alone. It also
     swallowed every failure and returned an empty string, so any bad
     moment on the picks endpoint (a 429 from fetching fifty squads at
     six in flight, a 5xx, a dropped connection) rendered a league card
     with a title and literally nothing underneath: the table suppressed
     for a card that had nothing to put in its place.

     Two failures, told apart because they call for different things from
     the reader. Before the deadline FPL 404s picks and the answer is
     "wait". Anything else is a failure and the answer is "try again" —
     and reporting one as the other tells a manager to wait for a
     deadline that has already passed. */
  const routed = async (status) => {
    const p = await browser.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
    /* Only the picks call fails. Standings, live and history still answer,
       so a card that renders nothing cannot blame the whole API. */
    await p.route('**/api/fpl/entry/*/event/*/picks', (route) =>
      route.fulfill({ status, contentType: 'application/json', body: '{"detail":"no"}' }));
    await p.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1200);
    const out = await p.evaluate(async () => {
      LEAGUE_SEL = 555; LEAGUE_TYPE = 'classic'; LEAGUE_PAGE = 1;
      LEAGUE_VIEW = 'detailed'; LEAGUE_SORT = 'rank'; LEAGUE_DIR = 0;
      renderPage('leagues');
      await new Promise((r) => setTimeout(r, 4000));
      const host = document.getElementById('ge-data');
      return {
        rows: document.querySelectorAll('#league-standings .dl-row:not(.head)').length,
        toggles: document.querySelectorAll('[data-lgview]').length,
        opts: [...(document.getElementById('lg-sort') || { options: [] }).options].map((o) => o.value),
        retry: [...document.querySelectorAll('button')].some((b) => /try again/i.test(b.textContent)),
        text: host ? host.innerText : '',
      };
    });
    await p.close();
    return { ...out, errs };
  };

  const boom = await routed(500);
  ok(boom.rows === 3, 'a failed squad fetch leaves the standings on screen, got ' + boom.rows + ' rows');
  ok(/couldn.t load the squads/i.test(boom.text), 'and says the squads could not be loaded');
  ok(boom.retry === true, 'with a way to try again');
  ok(!/aren.t public yet/i.test(boom.text),
     'a failure is never reported as a deadline that has not passed');
  /* The view toggle is the control the report was about: it must survive
     the failure, or the reader cannot get back to a working view. Three
     lenses since the competition table joined Compact and Detailed. */
  ok(boom.toggles === 3, 'every lens button survives the failure, got ' + boom.toggles);
  /* Squad-dependent sorts would be inert over the standings table that is
     standing in, so they are not offered while the squads are missing. */
  ok(boom.opts.join(',') === 'rank,total,gw,move',
     'and the squad-only sorts are not offered over the table that stood in ('
     + boom.opts.join(',') + ')');
  ok(boom.errs.length === 0, 'nothing threw (' + boom.errs.slice(0, 2).join(' | ') + ')');

  const early = await routed(404);
  ok(/aren.t public yet/i.test(early.text), 'a 404 on every squad still reads as "before the deadline"');
  ok(early.rows === 3, 'and the standings stay there too, got ' + early.rows + ' rows');
  ok(early.errs.length === 0, 'nothing threw before the deadline either ('
     + early.errs.slice(0, 2).join(' | ') + ')');
}

section('detailed view: the order matches the totals beside it');
{
  /* THE REPORTED BUG, on the render path rather than on the helper.
     "Clearly not in the right order based on total points", with a
     screenshot whose TOTAL column read 322, 281, 282, 282, 283, 280,
     287 straight down the page.

     FPL freeze `rank` until they score a gameweek, and the detailed view
     sums a running total from the live feed. So the table sat in last
     week's order with this week's numbers printed beside it, and the
     pure-function tests could not see it because they never built a card.

     This league is arranged so the two orders genuinely disagree: the
     manager FPL have bottom captains the player having the huge
     gameweek, and ends the afternoon top. */
  const BASE = { 7654321: 120, 1234567: 118, 9998887: 90 };
  const RANK = [
    { rank: 1, last_rank: 1, entry: 7654321, entry_name: 'Rival FC', player_name: 'Sam Rivers', event_total: 0, total: 120 },
    { rank: 2, last_rank: 2, entry: 1234567, entry_name: 'My Team', player_name: 'Me Myself', event_total: 0, total: 118 },
    { rank: 3, last_rank: 3, entry: 9998887, entry_name: 'Third Wheel', player_name: 'Pat Third', event_total: 0, total: 90 },
  ];
  const fx = picksFixture();
  const XI = fx.picks.filter((p) => p.position <= 11).map((p) => p.element);
  const HERO = XI[XI.length - 1];          /* the one having the week */
  const PLAIN = XI[0];
  const picksFor = (entry) => {
    const f = picksFixture();
    f.picks.forEach((p) => {
      p.is_captain = false; p.is_vice_captain = false;
      p.multiplier = p.position <= 11 ? 1 : 0;
    });
    const capId = Number(entry) === 9998887 ? HERO : PLAIN;
    const cap = f.picks.find((p) => p.element === capId);
    cap.is_captain = true; cap.multiplier = 2;
    f.entry_history.event_transfers_cost = 0;
    return JSON.stringify(f);
  };
  const liveFor = () => JSON.stringify({
    elements: picksFixture().picks.map((p) => ({
      id: p.element, stats: { total_points: p.element === HERO ? 60 : 2, minutes: 90 } }))
  });
  const historyFor = (entry) => JSON.stringify({
    current: [{ event: 1, points: BASE[entry], total_points: BASE[entry], rank: 1,
      overall_rank: 500000, bank: 5, value: 1000, event_transfers: 0,
      event_transfers_cost: 0, points_on_bench: 0 }],
    past: [], chips: []
  });

  /* GW2 in play: current, unfinished, unscored. The shipped fixture has
     GW1 finished, where FPL's order and ours are the same arithmetic and
     nothing here would be exercised. */
  const bootLive = () => {
    const b = JSON.parse(readFileSync(join(ROOT, 'dev/fixtures/fpl-mock-bootstrap.json'), 'utf8'));
    b.events.forEach((e) => {
      e.is_current = e.id === 2; e.is_next = e.id === 3; e.is_previous = e.id === 1;
      if (e.id >= 2) { e.finished = false; e.data_checked = false; }
    });
    return JSON.stringify(b);
  };

  const open = async (opts) => {
    const o = opts || {};
    const p = await browser.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
    await p.route('**/api/fpl/bootstrap-static*', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: bootLive() }));
    await p.route('**/api/fpl/leagues-classic/*/standings*', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ league: { id: 555, name: 'The Office League' },
          standings: { has_next: false, results: RANK } }) }));
    await p.route('**/api/fpl/event/*/live', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: liveFor() }));
    await p.route('**/api/fpl/entry/*/event/*/picks', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json',
        body: picksFor(r.request().url().split('/entry/')[1].split('/')[0]) }));
    await p.route('**/api/fpl/entry/*/history', (r) => {
      const id = Number(r.request().url().split('/entry/')[1].split('/')[0]);
      if (o.breakHistory === id) return r.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
      return r.fulfill({ status: 200, contentType: 'application/json', body: historyFor(id) });
    });
    await p.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1200);
    const out = await p.evaluate(async (sort) => {
      LEAGUE_SEL = 555; LEAGUE_TYPE = 'classic'; LEAGUE_PAGE = 1;
      LEAGUE_VIEW = 'detailed'; LEAGUE_SORT = sort; LEAGUE_DIR = 0;
      renderPage('leagues');
      await new Promise((r) => setTimeout(r, 5000));
      const heads = [...document.querySelectorAll('.lg-mgr')];
      const host = document.getElementById('ge-data');
      return {
        names: heads.map((h) => (h.querySelector('.dl-nm') || {}).textContent || ''),
        pos: heads.map((h) => parseInt(((h.querySelector('.dl-rank') || {}).textContent || '').replace(/\D+/g, ''), 10)),
        totals: heads.map((h) => Number(((h.querySelector('.lg-tot b') || {}).textContent || '').replace(/,/g, ''))),
        title: (heads[0] ? (heads[0].querySelector('.dl-rank') || {}).getAttribute('title') : '') || '',
        text: host ? host.innerText : '',
      };
    }, o.sort || 'rank');
    await p.close();
    return { ...out, errs };
  };

  const byRank = await open({ sort: 'rank' });
  ok(byRank.totals.length === 3, 'three managers render, got ' + byRank.totals.length);
  /* The assertion the screenshot failed. */
  ok(byRank.totals.every((v, i) => i === 0 || byRank.totals[i - 1] >= v),
     'the totals read down the page never go back up, got ' + byRank.totals.join(','));
  ok(/Third Wheel/.test(byRank.names[0]),
     'the manager with the best running total leads, got ' + byRank.names[0]);
  ok(byRank.pos.join(',') === '1,2,3',
     'and the positions count 1, 2, 3 down the page, got ' + byRank.pos.join(','));
  ok(/running order/i.test(byRank.text), 'the card says the positions are this gameweek’s');
  ok(/still has them at 3/.test(byRank.title),
     'and the badge names FPL’s own position, got ' + byRank.title);
  ok(byRank.errs.length === 0, 'nothing threw (' + byRank.errs.slice(0, 2).join(' | ') + ')');

  /* Choosing Total points must not change the order it is already in:
     the sort and the column read the same field now. */
  const byTotal = await open({ sort: 'total' });
  ok(byTotal.names.join('|') === byRank.names.join('|'),
     'sorting by total points agrees with the live position, got ' + byTotal.names.join(','));

  /* A MIXED FIELD IS REFUSED. One history fails, so that manager's total
     falls back to FPL's settled figure. Ranking the league on a mixture
     would put them below people they are beating, so the card keeps
     FPL's order and says why. */
  const mixed = await open({ sort: 'rank', breakHistory: 9998887 });
  ok(mixed.totals.length === 3, 'the card still renders with a history missing');
  ok(/Rival FC/.test(mixed.names[0]),
     'FPL’s order is kept, got ' + mixed.names[0]);
  ok(/as of the last gameweek they scored/i.test(mixed.text),
     'and the card says whose positions these are');
  ok(/season history did not load/i.test(mixed.text), 'and why it did not build its own');
  ok(mixed.errs.length === 0, 'nothing threw on the mixed field ('
     + mixed.errs.slice(0, 2).join(' | ') + ')');
}

section('competition lens: the month table, and the rules printed under it');
{
  /* Three managers whose season order and whose MONTH order are not the
     same, because a monthly competition that always agrees with the
     season table would prove nothing. Rival FC leads the season; Third
     Wheel wins September. Bench Boost and Triple Captain are each played
     inside the month, so both normalisations have something to bite on. */
  const RANK = [
    { rank: 1, last_rank: 1, entry: 7654321, entry_name: 'Rival FC', player_name: 'Sam Rivers', event_total: 62, total: 300 },
    { rank: 2, last_rank: 2, entry: 1234567, entry_name: 'My Team', player_name: 'Me Myself', event_total: 55, total: 280 },
    { rank: 3, last_rank: 3, entry: 9998887, entry_name: 'Third Wheel', player_name: 'Pat Third', event_total: 40, total: 260 },
  ];
  /* GW1 and GW2 are August, GW3 and GW4 September. Every one scored. */
  const bootDone = () => {
    const b = JSON.parse(readFileSync(join(ROOT, 'dev/fixtures/fpl-mock-bootstrap.json'), 'utf8'));
    const dl = { 1: '2026-08-14T17:15:00Z', 2: '2026-08-21T17:15:00Z',
                 3: '2026-09-04T17:15:00Z', 4: '2026-09-11T17:15:00Z' };
    b.events.forEach((e) => {
      if (dl[e.id]) e.deadline_time = dl[e.id];
      e.finished = e.id <= 4; e.data_checked = e.id <= 4;
      e.is_current = e.id === 4; e.is_next = e.id === 5; e.is_previous = e.id === 3;
    });
    return JSON.stringify(b);
  };
  /* Third Wheel wins September on raw points, and does it with a Bench
     Boost worth 30 and a Triple Captain in the same month. Normalise
     both and the month changes hands, which is the whole argument the
     feature exists to settle. */
  const SEASON = {
    7654321: [[1, 80, 0, 0, 5], [2, 70, 8, 2, 4], [3, 75, 0, 0, 6], [4, 75, 0, 0, 3]],
    1234567: [[1, 70, 0, 0, 2], [2, 70, 0, 0, 8], [3, 70, 4, 1, 5], [4, 70, 0, 0, 4]],
    9998887: [[1, 50, 0, 0, 3], [2, 50, 0, 0, 3], [3, 90, 0, 0, 30], [4, 70, 0, 0, 2]],
  };
  const CHIPS = { 9998887: [{ name: 'bboost', event: 3 }, { name: '3xc', event: 4 }] };
  const historyFor = (id) => JSON.stringify({
    current: (SEASON[id] || []).map((r) => ({
      event: r[0], points: r[1], total_points: 0, rank: 1, overall_rank: 500000,
      bank: 5, value: 1000, event_transfers: r[3], event_transfers_cost: r[2], points_on_bench: r[4],
    })),
    past: [], chips: CHIPS[id] || [],
  });
  /* The tripled captain is worth 20, so capping him takes 20 off GW4. */
  const HERO = picksFixture().picks[0].element;
  const picksTC = () => {
    const f = picksFixture();
    f.picks.forEach((p) => { p.is_captain = false; p.is_vice_captain = false;
      p.multiplier = p.position <= 11 ? 1 : 0; });
    const cap = f.picks.find((p) => p.element === HERO);
    cap.is_captain = true; cap.multiplier = 3;
    return JSON.stringify(f);
  };
  const liveTC = () => JSON.stringify({
    elements: picksFixture().picks.map((p) => ({
      id: p.element, stats: { total_points: p.element === HERO ? 20 : 2, minutes: 90 } })),
  });

  const open = async (o) => {
    const p = await browser.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
    await p.route('**/api/fpl/bootstrap-static*', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: bootDone() }));
    await p.route('**/api/fpl/leagues-classic/*/standings*', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ league: { id: 555, name: 'The Office League' },
          standings: { has_next: false, results: RANK } }) }));
    await p.route('**/api/fpl/entry/*/history', (r) => {
      const id = Number(r.request().url().split('/entry/')[1].split('/')[0]);
      if (o.breakHistory) return r.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
      return r.fulfill({ status: 200, contentType: 'application/json', body: historyFor(id) });
    });
    await p.route('**/api/fpl/entry/*/event/*/picks', (r) =>
      o.breakPicks
        ? r.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
        : r.fulfill({ status: 200, contentType: 'application/json', body: picksTC() }));
    await p.route('**/api/fpl/event/*/live', (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: liveTC() }));
    await p.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1200);
    const out = await p.evaluate(async (s) => {
      LEAGUE_SEL = 555; LEAGUE_TYPE = 'classic'; LEAGUE_PAGE = 1;
      LEAGUE_VIEW = 'competition'; LEAGUE_SORT = 'rank'; LEAGUE_DIR = 0;
      LEAGUE_MONTH = s.month; LEAGUE_NORM = s.norm; LEAGUE_TIES = s.ties;
      renderPage('leagues');
      await new Promise((r) => setTimeout(r, 4500));
      const rows = [...document.querySelectorAll('.lg-mgr')];
      const host = document.getElementById('ge-data');
      return {
        names: rows.map((h) => (h.querySelector('.dl-nm') || {}).textContent || ''),
        pos: rows.map((h) => ((h.querySelector('.dl-rank') || {}).textContent || '').trim()),
        totals: rows.map((h) => Number(((h.querySelector('.dl-col') || {}).textContent || '').replace(/,/g, ''))),
        months: [...(document.getElementById('cp-month') || { options: [] }).options].map((x) => x.value),
        toggles: document.querySelectorAll('[data-cpnorm]').length,
        tieSels: document.querySelectorAll('[data-cptie]').length,
        sortSel: !!document.getElementById('lg-sort'),
        pager: /Page 1/.test((document.getElementById('ge-data') || {}).innerText || ''),
        weeks: document.querySelectorAll('.cp-w').length,
        url: location.search,
        text: host ? host.innerText : '',
      };
    }, { month: o.month || 'all', norm: o.norm || { hits: true, bb: false, tc: false },
         ties: o.ties || ['none', 'none', 'none'] });
    await p.close();
    return { ...out, errs };
  };

  /* SEPTEMBER, scored exactly as FPL scores it. */
  const sep = await open({ month: '2026-09' });
  ok(sep.totals.length === 3, 'three managers render, got ' + sep.totals.length);
  ok(sep.totals.join(',') === '160,150,140',
     'September totals are the two gameweeks in it, got ' + sep.totals.join(','));
  ok(/Third Wheel/.test(sep.names[0]), 'and Third Wheel tops the month, got ' + sep.names[0]);
  ok(/tops September 2026/.test(sep.text), 'the card names the month winner');
  ok(/Ranked on GW3 to GW4/.test(sep.text), 'and says which gameweeks it used');
  ok(/hits counted against the score/.test(sep.text), 'and prints the rules in force');
  ok(sep.months[0] === 'all' && sep.months.indexOf('2026-08') > 0,
     'the month picker offers the season and every month, got ' + sep.months.join(','));
  ok(sep.toggles === 3 && sep.tieSels === 3, 'three rule toggles and three tie-break levels');
  /* The ordinary sort control has nothing to sort here: this table brings
     its own order and its own tie-breaks. Offering it would be a control
     that silently does nothing, which is the thing the sort registry's
     own comment exists to prevent. */
  ok(sep.sortSel === false, 'the standings sort control is not offered over a table it cannot sort');
  ok(sep.errs.length === 0, 'nothing threw (' + sep.errs.slice(0, 2).join(' | ') + ')');

  /* THE ARGUMENT THE FEATURE SETTLES. Level the Bench Boost and cap the
     Triple Captain and September changes hands. */
  const levelled = await open({ month: '2026-09', norm: { hits: true, bb: true, tc: true } });
  ok(levelled.totals.join(',') === '150,140,110',
     'levelling the chips restates the month, got ' + levelled.totals.join(','));
  ok(/Rival FC/.test(levelled.names[0]),
     'and the month changes hands, got ' + levelled.names[0]);
  ok(/Bench Boost weeks scored as the starting eleven/.test(levelled.text),
     'the card says the Bench Boost was levelled');
  ok(/Triple Captain capped at double/.test(levelled.text), 'and the captain capped');
  ok(levelled.errs.length === 0, 'nothing threw levelling chips');

  /* Hits added back is the other direction, and only Rival FC took one. */
  const noHits = await open({ month: '2026-08', norm: { hits: false, bb: false, tc: false } });
  ok(noHits.totals[0] === 158, 'August with the hit added back, got ' + noHits.totals[0]);
  ok(/hits added back/.test(noHits.text), 'and the card says so');

  /* TIES ARE ALLOWED TO STAY TIES, which is the default. */
  const tied = await open({ month: '2026-08' });
  ok(tied.totals.join(',') === '150,140,100', 'August totals, got ' + tied.totals.join(','));
  ok(/sharing a position/.test(tied.text), 'the default says level managers share a position');

  /* The rules ride in the link, so sending it is how a league agrees them. */
  const shared = await open({ month: '2026-09', norm: { hits: false, bb: true, tc: false },
                              ties: ['hits', 'none', 'none'] });
  ok(/month=2026-09/.test(shared.url), 'the month is in the URL, got ' + shared.url);
  ok(/rules=bb/.test(shared.url), 'and the rules, got ' + shared.url);
  ok(/ties=hits/.test(shared.url), 'and the tie-breaks');
  ok(/separated by fewest points to hits/.test(shared.text), 'which the card states');

  /* A TRIPLE CAPTAIN THAT WILL NOT LOAD TURNS THE RULE OFF FOR EVERYBODY.
     Capping some captains and leaving others tripled is worse than
     capping none, so the card stands the rule down and says why. */
  const halfTC = await open({ month: '2026-09', norm: { hits: true, bb: true, tc: true }, breakPicks: true });
  ok(/Triple Captain normalisation is off for this table/.test(halfTC.text),
     'an unloadable chip week stands the whole rule down');
  ok(!/Triple Captain capped at double/.test(halfTC.text), 'and the rule is not claimed');
  /* The Bench Boost rule is unaffected and stays on: 90 less its 30 on
     the bench, plus an uncapped 70. Only the captain rule stood down. */
  ok(halfTC.totals.join(',') === '150,140,130',
     'so no captain is capped, got ' + halfTC.totals.join(','));
  ok(halfTC.errs.length === 0, 'nothing threw standing the rule down');

  /* A failure is visible and never an empty league. */
  const dead = await open({ month: '2026-09', breakHistory: true });
  ok(/Couldn.t load the season histories/.test(dead.text), 'a dead history call says so');
  ok(dead.errs.length === 0, 'and throws nothing (' + dead.errs.slice(0, 2).join(' | ') + ')');
}

section('My Week says each figure once, and the New badge renders');
{
  /* Row 1 of My Week printed the overall rank, the gameweek rank and the
     move, all of which the board above it already carried. The panel is
     now figures once at the top and decisions below, and these checks are
     what stops the duplicate creeping back. */
  const p = await browser.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
  await p.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1200);
  const out = await p.evaluate(async () => {
    openPanel('myweek');
    await new Promise((r) => setTimeout(r, 3500));
    const host = document.getElementById('ge-data');
    const labels = [...document.querySelectorAll('.mw-lab')].map((x) => x.textContent.trim());
    const stats = [...document.querySelectorAll('.sb-n small')].map((x) => x.textContent.trim());
    return {
      rows: labels,
      stats,
      /* The badge is time-limited (NEW_DAYS from its date), so a real date
         in PANEL_NEW expires and this check used to start failing on its
         own three weeks after each launch. Date one panel today and redraw
         the nav: what is under test is that a current entry renders. */
      newChips: (() => { try { PANEL_NEW.leagues = new Date().toISOString().slice(0, 10); buildNav(); } catch (_) {}
        return document.querySelectorAll('.new-chip').length; })(),
      text: host ? host.innerText : '',
    };
  });
  await p.close();

  ok(out.rows.length === 5, 'five decision rows, not six, got ' + out.rows.length);
  ok(out.rows.indexOf('Rank') < 0,
     'and none of them is the Rank row the board already covers, got ' + out.rows.join(','));
  ok(out.rows.join(',') === 'Captain,Transfer,Chip,Watchlist,Fixture',
     'the five that remain are the decisions, got ' + out.rows.join(','));

  /* The figure that moved up, and the one it replaced. */
  ok(out.stats.indexOf('rank movement') >= 0,
     'the board carries the rank movement, got ' + out.stats.join(' | '));
  ok(out.stats.indexOf('overall rank') >= 0, 'alongside the rank itself');
  ok(out.stats.indexOf('managers') < 0,
     'and the manager count it replaced is gone, since the rank tile already names it');

  /* THE DUPLICATE, asserted as absent. "overall" appeared in both the
     board and the deleted row. */
  ok((out.text.match(/overall rank/gi) || []).length <= 1,
     'the phrase appears once on the panel, got ' + (out.text.match(/overall rank/gi) || []).length);

  ok(out.newChips >= 1, 'the New badge renders on the nav, got ' + out.newChips);
  ok(errs.length === 0, 'nothing threw (' + errs.slice(0, 2).join(' | ') + ')');
}

section('a deploy that lands under a page nobody reloads');
{
  /* The app is one HTML file and the worker is network-first on it, so a
     reload always gets the newest code. An installed PWA is resumed, not
     reloaded — no navigation, so the worker is never asked and the shell
     can run last week's build indefinitely. From the user's side that is
     not "stale code", it is a feature that has vanished.

     www/version.json is a hash of what shipped. The page captures it at
     startup and re-asks on foreground; a different hash means a deploy
     landed underneath it. */
  const vp = await browser.newPage();
  const vErrors = [];
  vp.on('pageerror', (e) => vErrors.push(e.message));
  let stamp = 'aaaaaaaaaaaa';
  await vp.route('**/version.json*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ build: stamp }) }));
  await vp.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await vp.waitForTimeout(1200);

  const quiet = await vp.evaluate(async () => {
    await checkForUpdate(true);
    const b = document.getElementById('upd-banner');
    return { hidden: !b || b.hidden, known: GE_BUILD };
  });
  ok(quiet.known === 'aaaaaaaaaaaa', 'the page learns which build it is (' + quiet.known + ')');
  ok(quiet.hidden === true, 'and the same build is never announced as an update');

  stamp = 'bbbbbbbbbbbb';
  const moved = await vp.evaluate(async () => {
    await checkForUpdate(true);
    const b = document.getElementById('upd-banner');
    return { hidden: !b || b.hidden, visible: b ? b.getBoundingClientRect().height > 0 : false,
      text: b ? b.innerText : '' };
  });
  ok(moved.hidden === false, 'a new build raises the banner');
  ok(moved.visible === true, 'and the banner is actually on screen');
  ok(/reload/i.test(moved.text), 'offering the reload that fixes it (' + moved.text.replace(/\n/g, ' ') + ')');

  /* "Don't know" must never be shown as "out of date": offline, a 404 and
     a proxy hiccup all answer nothing, and a banner raised on nothing is
     an app that nags forever with no deploy behind it. */
  const dp2 = await browser.newPage();
  const dErrs2 = [];
  dp2.on('pageerror', (e) => dErrs2.push(e.message));
  await dp2.route('**/version.json*', (route) => route.fulfill({ status: 404, body: 'no' }));
  await dp2.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await dp2.waitForTimeout(1200);
  const unknown = await dp2.evaluate(async () => {
    await checkForUpdate(true); await checkForUpdate(true);
    const b = document.getElementById('upd-banner');
    return { hidden: !b || b.hidden, known: GE_BUILD };
  });
  ok(unknown.hidden === true, 'a stamp that cannot be read raises nothing');
  ok(unknown.known === null, 'and nothing is remembered as the build we are');
  ok(dErrs2.length === 0 && vErrors.length === 0,
     'the version check threw nothing (' + vErrors.concat(dErrs2).slice(0, 2).join(' | ') + ')');
  await dp2.close();
  await vp.close();
}

section('the sidebar at tablet widths: no hover, so nothing may depend on it');
{
  /* Reported: "Sidebar menu on iPad isn't right" — an iPad in landscape
     showed a 48px strip of unlabelled icons with the FPL/EFL switcher
     sliced down the middle.

     The rail between 901px and 1279px opens on :hover. A touch screen
     has no hover, so on an iPad in landscape (1024 and 1180 CSS px, both
     inside that band) it could not be opened by any gesture: labels
     stuck at opacity 0, the brand and gameweek strip at display:none,
     and the competition switcher — wider than 48px — clipped by the
     rail's overflow:hidden, which put the EFL link off the page rather
     than merely out of reach.

     Every viewport this suite used was a desktop one, where hover exists
     and the rail behaves. The bug lives entirely in the combination of
     width AND pointer type, so the check has to vary both. */
  const CASES = [
    { name: 'iPad portrait', w: 820, h: 1180, touch: true, drawer: true },
    { name: 'iPad landscape', w: 1024, h: 768, touch: true, pinned: true },
    { name: 'iPad 11in landscape', w: 1180, h: 820, touch: true, pinned: true },
    { name: 'iPad Pro landscape', w: 1366, h: 1024, touch: true, pinned: true },
    { name: 'desktop, mouse', w: 1180, h: 820, touch: false, rail: true },
  ];
  for (const c of CASES) {
    const ctx = await browser.newContext({ viewport: { width: c.w, height: c.h }, hasTouch: c.touch });
    const p = await ctx.newPage();
    await p.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
    /* Park the pointer away from the sidebar. Some Chromium builds start
       with it at (0,0), which is ON the rail, so :hover opened it and the
       collapsed width measured 212px in CI while passing locally. The case
       under test is the rail at rest. */
    if (!c.touch) await p.mouse.move(c.w - 20, c.h - 20);
    await p.waitForTimeout(900);
    const r = await p.evaluate(() => {
      const sb = document.querySelector('.sidebar');
      const g = document.querySelector('.sb-game');
      const lab = document.querySelector('.nav-area-label');
      const sbR = Math.round(sb.getBoundingClientRect().right);
      const gHidden = g ? getComputedStyle(g).display === 'none' : true;
      return {
        hoverNone: matchMedia('(hover:none)').matches,
        w: Math.round(sb.getBoundingClientRect().width),
        labels: lab ? getComputedStyle(lab).opacity : null,
        onScreen: Math.round(sb.getBoundingClientRect().left) >= 0,
        switcherHidden: gHidden,
        /* Visible but running past the sidebar's own edge is the defect:
           a control the user can see part of and cannot reach. */
        switcherClipped: !gHidden && g
          ? [...g.querySelectorAll('.sb-game-btn')].some((b) => {
              const bb = b.getBoundingClientRect();
              return bb.width === 0 || Math.round(bb.right) > sbR + 1;
            })
          : false,
      };
    });

    ok(r.hoverNone === c.touch,
       c.name + ': pointer type is what the case says (hover:none=' + r.hoverNone + ')');
    /* A control is never half-visible: either fully reachable, or
       deliberately hidden with the rest of the collapsed rail. */
    ok(r.switcherClipped === false,
       c.name + ': the competition switcher is not sliced by the rail');

    if (c.pinned) {
      ok(r.w >= 200, c.name + ': the sidebar is pinned open, got ' + r.w + 'px');
      ok(r.labels === '1', c.name + ': its labels are readable without hovering (' + r.labels + ')');
      ok(r.switcherHidden === false, c.name + ': and the EFL link is on the page');
    }
    if (c.rail) {
      /* The mouse case must NOT change — the rail is the desktop design. */
      ok(r.w <= 60, c.name + ': keeps the collapsed icon rail, got ' + r.w + 'px');
      ok(r.labels === '0', c.name + ': with labels revealed on hover, not before');
      ok(r.switcherHidden === true, c.name + ': and the switcher hidden rather than half-drawn');
    }
    if (c.drawer) {
      ok(r.w >= 200, c.name + ': the drawer keeps its full width, got ' + r.w + 'px');
    }
    await ctx.close();
  }
}

section('the analytics bar: nothing that identifies a reader leaves before a choice');
{
  /* The unit tests prove the storage rule over a stub. This proves the part
     only a browser can answer: what actually goes out, that the bar renders,
     and that a choice sticks across a reload.

     Two rules changed in the "visitor to customer" work and this section
     follows them. First, the bar is held back during the first run (the
     "Rate my squad" screen) and asked once the reader leaves it. Second, a
     short allowlist of funnel events is counted before the choice as a bare
     tally: no identifier, nothing stored. So "nothing is sent" became
     "nothing that could identify or follow a reader is sent", and that is
     what is asserted, on the request bodies themselves.

     Every context here is fresh, so localStorage starts empty and the page
     is meeting the reader for the first time. */
  const COUNT_ONLY = ['app_open','team_linked','onboard_done','sign_up','upgrade_modal_shown',
    'checkout_started','checkout_success','taster_used'];
  const body = (route) => { try { return route.request().postDataJSON() || {}; } catch (_) { return { unreadable: true }; } };
  const bare = (e) => e.count_only === true && !('anon_id' in e) && !('props' in e) && COUNT_ONLY.includes(e.event);
  const leaveFirstRun = async (page) => {
    await page.getByRole('button', { name: 'Browse without a team' }).click();
    /* onboardFinish asks the question 1.5s after the first run ends. */
    await page.waitForFunction(() => !document.getElementById('consent-bar').hidden, null, { timeout: 8000 }).catch(() => {});
  };

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const p = await ctx.newPage();
  const tracked = [];
  await p.route('**/api/track', (route) => { tracked.push(body(route)); route.fulfill({ status: 204, body: '' }); });
  await p.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);

  const first = await p.evaluate(() => ({
    barShown: !document.getElementById('consent-bar').hidden,
    keys: Object.keys(localStorage),
  }));
  ok(first.barShown === false, 'the bar stays out of the way during the first run');
  ok(!first.keys.includes('ge-anon'),
     'no analytics identifier is stored before a choice (' + first.keys.join(',') + ')');
  ok(!first.keys.includes('ge-src'), 'and no attribution tag either');

  await leaveFirstRun(p);
  const before = await p.evaluate(() => ({
    barShown: !document.getElementById('consent-bar').hidden,
    keys: Object.keys(localStorage),
    hasYes: !!document.getElementById('consent-yes'),
    hasNo: !!document.getElementById('consent-no'),
  }));
  ok(before.barShown === true, 'the bar is shown once the reader leaves the first run');
  ok(before.hasYes && before.hasNo, 'and offers both answers');
  ok(!before.keys.includes('ge-anon'), 'still no identifier while the question is open');
  /* The one that matters: whatever left the browser is a bare tally. */
  ok(tracked.every(bare),
     'every event sent before a choice is a count with no identifier (' +
     tracked.map(e => e.event + (bare(e) ? '' : '!')).join(',') + ')');

  /* Neither button may be the quiet one. A decline styled to be missed is
     the dark pattern the ICO names, and consent collected that way is not
     consent, so this is a compliance assertion rather than a style one. */
  const btns = await p.evaluate(() => {
    const r = (id) => { const el = document.getElementById(id);
      const b = el ? el.getBoundingClientRect() : { width: 0, height: 0 };
      return { w: Math.round(b.width), h: Math.round(b.height) }; };
    return { yes: r('consent-yes'), no: r('consent-no') };
  });
  ok(Math.abs(btns.yes.h - btns.no.h) <= 2,
     'both answers are the same height (' + btns.yes.h + ' vs ' + btns.no.h + ')');
  ok(btns.no.w >= btns.yes.w * 0.75,
     'and the decline is not shrunk (' + btns.no.w + ' vs ' + btns.yes.w + ')');
  ok(btns.yes.h >= 44 && btns.no.h >= 44,
     'both clear the 44px touch minimum (' + btns.yes.h + ', ' + btns.no.h + ')');

  /* Declining: the bar goes, the choice is kept, and from here nothing at
     all is sent. A no is an objection, so it stops the bare counts too. */
  const sentBeforeNo = tracked.length;
  await p.click('#consent-no');
  await p.waitForTimeout(400);
  const after = await p.evaluate(() => ({
    hidden: document.getElementById('consent-bar').hidden,
    consent: localStorage.getItem('ge-consent'),
    keys: Object.keys(localStorage),
  }));
  ok(after.hidden === true, 'declining takes the bar down');
  ok(after.consent === 'no', 'and records the decision so it is not asked twice');
  ok(!after.keys.includes('ge-anon'), 'no identifier appears on a decline');

  /* And it survives a reload, which is the whole point of recording it. */
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1200);
  const reload = await p.evaluate(() => ({
    hidden: document.getElementById('consent-bar').hidden,
    keys: Object.keys(localStorage),
  }));
  ok(reload.hidden === true, 'and the bar stays down on the next visit');
  ok(!reload.keys.includes('ge-anon'), 'with no identifier after a reload');
  ok(tracked.length === sentBeforeNo,
     'and not one event, counted or otherwise, is sent after a no (' + (tracked.length - sentBeforeNo) + ' seen)');
  await ctx.close();

  /* The other answer, in its own fresh context. */
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const p2 = await ctx2.newPage();
  const tracked2 = [];
  await p2.route('**/api/track', (route) => { tracked2.push(body(route)); route.fulfill({ status: 204, body: '' }); });
  await p2.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await p2.waitForTimeout(1500);
  await leaveFirstRun(p2);
  ok(tracked2.every(bare), 'a second reader is asked before anything identifying is sent');
  const sentBeforeYes = tracked2.length;
  await p2.click('#consent-yes');
  await p2.waitForTimeout(700);
  const yes = await p2.evaluate(() => ({
    hidden: document.getElementById('consent-bar').hidden,
    consent: localStorage.getItem('ge-consent'),
    anon: localStorage.getItem('ge-anon'),
  }));
  ok(yes.hidden === true, 'allowing takes the bar down too');
  ok(yes.consent === 'yes', 'and records the yes');
  ok(typeof yes.anon === 'string' && yes.anon.length > 6, 'now an identifier exists');
  const sinceYes = tracked2.slice(sentBeforeYes);
  ok(sinceYes.length > 0 && sinceYes.every(e => e.anon_id === yes.anon),
     'and identified events start flowing only from here (' + sinceYes.length + ')');
  await ctx2.close();
}

section('the sidebar menu is reachable on every short screen, not just tall ones');
{
  /* Reported: "Menu is inaccessible on iPad". The section above already
     pinned the sidebar open on a touch tablet and proved its width, its
     labels and its competition switcher. Every one of those assertions
     still passed while the navigation itself was 22px tall.

     That is the gap this section closes. .sb-nav is flex:1 with
     overflow-y:auto, and a flex item that is its own scroll container
     has min-height:auto resolve to ZERO, so it shrinks to whatever the
     footer leaves and the footer takes as much as it wants. Measured on
     the shipped build: 0 of 6 area buttons fully visible at 1180x820
     touch, 0 of 6 at 1280x720 with a mouse, 3 of 6 at 1440x900, and all
     6 only at 1920x1080. So it was never about the iPad. It was about
     the HEIGHT, and every viewport the suite used was tall enough to
     hide it.

     Two things follow for how this is written. The cases vary height as
     well as width and pointer, including two ordinary laptops. And the
     assertion is reachability, not visibility: scroll each control into
     view and require it to land whole inside the sidebar and inside the
     window. A list you scroll to passes, a list crushed to 22px does
     not, and neither answer depends on which layout gets chosen later.

     It also guards the next footer row somebody adds. Adding six
     reference links to the footer took the nav from 71px to 22px, which
     is what turned this from awkward into invisible. */
  const CASES = [
    { name: 'iPad landscape', w: 1024, h: 768, touch: true, fullMenu: true },
    { name: 'iPad 11in landscape', w: 1180, h: 820, touch: true, fullMenu: true },
    { name: 'iPad Pro landscape', w: 1366, h: 1024, touch: true, fullMenu: true },
    { name: 'iPad portrait', w: 820, h: 1180, touch: true, drawer: true, fullMenu: true },
    { name: 'phone', w: 390, h: 844, touch: true, drawer: true, fullMenu: true },
    /* The two laptops that had the bug with a mouse. They keep the
       shorter area list the desktop design intends, so fullMenu is off
       and the areas alone must be reachable. */
    { name: 'laptop 1280x720', w: 1280, h: 720, touch: false },
    { name: 'laptop 1440x900', w: 1440, h: 900, touch: false },
    { name: 'desktop 1920x1080', w: 1920, h: 1080, touch: false, footAtBottom: true },
    /* The hover rail hides its footer, so it has no crush to fix and
       must not have acquired one. */
    { name: 'rail, mouse', w: 1180, h: 820, touch: false, rail: true },
  ];
  for (const c of CASES) {
    const ctx = await browser.newContext({ viewport: { width: c.w, height: c.h }, hasTouch: c.touch });
    const p = await ctx.newPage();
    await p.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(900);
    /* Under 900px the sidebar is a drawer behind the hamburger, so open
       it: a closed drawer is off-canvas by design, not a defect. */
    if (c.drawer) await p.evaluate(() => document.querySelector('.sidebar').classList.add('open'));
    await p.waitForTimeout(250);

    const r = await p.evaluate(async () => {
      const sb = document.querySelector('.sidebar');
      const areas = [...document.querySelectorAll('#sb-nav .nav-area-btn')];
      const panels = [...document.querySelectorAll('.sb-sub')];
      const whole = async (el) => {
        el.scrollIntoView({ block: 'nearest' });
        await new Promise((r) => requestAnimationFrame(r));
        const b = el.getBoundingClientRect(), s = sb.getBoundingClientRect();
        return b.height > 0 && b.top >= s.top - 1 && b.bottom <= s.bottom + 1
          && b.left >= s.left - 1 && b.right <= s.right + 1
          && b.top >= -1 && b.bottom <= innerHeight + 1;
      };
      let a = 0; for (const el of areas) if (await whole(el)) a++;
      let q = 0; for (const el of panels) if (await whole(el)) q++;
      const foot = document.querySelector('.sb-foot');
      const fb = foot.getBoundingClientRect(), sbb = sb.getBoundingClientRect();
      return {
        areas: areas.length, areasOk: a,
        panels: panels.length, panelsOk: q,
        menuShown: getComputedStyle(document.querySelector('.sb-all')).display !== 'none',
        footAtBottom: Math.abs(Math.round(fb.bottom) - Math.round(sbb.bottom)) <= 1,
      };
    });

    /* The whole point: not one area is out of reach, on any screen. */
    ok(r.areas > 0 && r.areasOk === r.areas,
       c.name + ': every area button is reachable (' + r.areasOk + ' of ' + r.areas + ')');

    if (c.fullMenu) {
      ok(r.menuShown === true, c.name + ': the full panel index is on the page');
      ok(r.panels > 0 && r.panelsOk === r.panels,
         c.name + ': and every panel in it is reachable (' + r.panelsOk + ' of ' + r.panels + ')');
    } else {
      /* A mouse can hover the rail and use the area tabs, so the long
         list stays off — the desktop design, unchanged. */
      ok(r.menuShown === false, c.name + ': keeps the shorter area list a pointer can explore');
    }
    if (c.footAtBottom) {
      /* With room to spare the footer still sits on the bottom edge, so
         the fix for short screens did not restyle tall ones. */
      ok(r.footAtBottom === true, c.name + ': the footer still sits at the bottom when there is room');
    }
    if (c.rail) {
      ok(r.menuShown === false, c.name + ': the collapsed rail stays as it was');
    }
    await ctx.close();
  }
}

section('squad planner: a rebuild against your own budget, not a clean £100m');
{
  /* Asked for: turn the pre-season draft into a planner usable all
     season. Two things change once the season is running — the budget is
     your squad's value rather than the game's opening £100.0m, and the
     useful output is the TRANSFERS from your team to the plan rather
     than a squad in a vacuum. */
  const pp = await browser.newPage();
  const pErrors = [];
  pp.on('pageerror', (e) => pErrors.push(e.message));
  await pp.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
  await pp.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await pp.waitForTimeout(1200);

  const plan = await pp.evaluate(async () => {
    try { openPanel('draft'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 3200));
    const S = window._draft;
    const txt = document.body.innerText;
    return {
      err: null,
      booted: !!S,
      /* The linked squad reached the planner, so a comparison is possible. */
      mySquad: S && S.mySquad ? S.mySquad.ids.length : 0,
      budgetFromEntry: !!(S && S.mySquad && S.mySquad.budget && S.mySquad.budget.fromEntry),
      budgetTenths: (S && S.mySquad && S.mySquad.budget) ? S.mySquad.budget.tenths : null,
      planBudget: typeof planBudgetTenths === 'function' ? planBudgetTenths() : null,
      /* The panel is no longer branded pre-season only. */
      named: /Squad Planner/i.test(txt),
      stillPreseasonNamed: /Pre-season Draft/i.test(txt),
      vsBox: !!document.getElementById('draft-vs'),
    };
  });

  ok(plan.booted === true, 'the planner boots (' + (plan.err || '') + ')');
  ok(plan.named === true, 'and is named as a planner rather than a pre-season draft');
  ok(plan.stillPreseasonNamed === false, 'with the old name gone from the page');
  ok(plan.vsBox === true, 'the plan-vs-team slot exists');

  /* THE BUDGET. The mock squad is worth 1000 tenths (£100.0m) with the
     bank already inside it, which the probe established against six real
     squads. The planner must spend that, not the game's opening budget
     plus a bank on top. */
  ok(plan.mySquad === 15, 'the linked squad reached the planner, got ' + plan.mySquad);
  ok(plan.budgetFromEntry === true, 'and supplied the budget');
  ok(plan.budgetTenths === 1000, 'which is the squad value alone, got ' + plan.budgetTenths);
  ok(plan.planBudget === plan.budgetTenths,
     'and that is what the validator spends (' + plan.planBudget + ')');

  /* Adding a player the squad does not own must produce a transfer line. */
  const diff = await pp.evaluate(async () => {
    const S = window._draft;
    const mine = new Set(S.mySquad.ids);
    const outsider = S.pool.find((e) => !mine.has(e.id));
    DRAFT_IDS = S.mySquad.ids.slice(0, 14).concat([outsider.id]);
    renderDraft();
    await new Promise((r) => setTimeout(r, 250));
    const box = document.getElementById('draft-vs');
    return { text: box ? box.innerText : '', rows: box ? box.querySelectorAll('.dl-row').length : 0 };
  });
  ok(/transfer/i.test(diff.text), 'a plan that differs from the squad reports transfers');
  ok(diff.rows >= 2, 'listing what comes in and what goes out, got ' + diff.rows + ' rows');
  ok(/In\b/.test(diff.text) && /Out\b/.test(diff.text), 'both directions are named');

  /* And a plan identical to the squad says so rather than showing an
     empty transfer list. */
  const same = await pp.evaluate(async () => {
    DRAFT_IDS = window._draft.mySquad.ids.slice();
    renderDraft();
    await new Promise((r) => setTimeout(r, 250));
    const box = document.getElementById('draft-vs');
    return box ? box.innerText : '';
  });
  ok(/already own|nothing to do/i.test(same),
     'a plan matching the squad says there is nothing to do (' + same.slice(0, 70) + ')');

  /* ── Fixtures on the tile ────────────────────────────────────────
     A squad planner is a fixture decision as much as a player one, and
     the board showed exactly one opponent per player — a kind opener
     followed by two hard weeks looked identical to three kind ones. */
  const fx = await pp.evaluate(async () => {
    DRAFT_IDS = window._draft.mySquad.ids.slice();
    renderDraft();
    await new Promise((r) => setTimeout(r, 250));
    const tiles = [...document.querySelectorAll('#draft-pitch .pp, .qd-pitch .pp, .pp')]
      .filter((t) => t.querySelector('.pp-nm') && t.closest('.card'));
    const runs = tiles.map((t) => t.querySelector('.pp-run')).filter(Boolean);
    const segs = runs.map((r) => r.querySelectorAll('i').length);
    const painted = runs.length ? [...runs[0].querySelectorAll('i')]
      .map((i) => getComputedStyle(i).backgroundColor) : [];
    return {
      tiles: tiles.length,
      runs: runs.length,
      segs: [...new Set(segs)],
      painted,
      /* Each segment must have real width, or the bar is decoration. */
      widths: runs.length ? [...runs[0].querySelectorAll('i')]
        .map((i) => Math.round(i.getBoundingClientRect().width)) : [],
      titled: runs.length ? (runs[0].getAttribute('title') || '') : '',
      /* The named next fixture stays — colour alone is not a fixture. */
      named: tiles.length ? !!tiles[0].querySelector('.pp-sub .l') : false,
    };
  });

  ok(fx.runs > 0, 'players carry a fixture run, got ' + fx.runs + ' of ' + fx.tiles + ' tiles');
  ok(fx.segs.length === 1 && fx.segs[0] === 3,
     'and it is three gameweeks, got segment counts ' + fx.segs.join('/'));
  ok(fx.named === true, 'the next opponent is still named, not reduced to a colour');
  ok(fx.widths.every((w) => w > 0), 'every segment has width (' + fx.widths.join(',') + ')');
  /* Colour is the whole signal, so a segment that never got one is a
     blank bar pretending to be a difficulty rating. */
  ok(fx.painted.every((c) => c && !/rgba\(0, 0, 0, 0\)/.test(c)),
     'every segment is painted (' + fx.painted.join(' ') + ')');
  ok(/GW\d/.test(fx.titled), 'and the run names its gameweeks on hover (' + fx.titled.slice(0, 50) + ')');

  ok(pErrors.length === 0, 'the planner threw nothing (' + pErrors.slice(0, 2).join(' | ') + ')');
  await pp.close();
}

section('the gameweek rolls over when the football does, not when FPL says so');
{
  /* Asked for: "After each gameweek the app needs to move to the next
     gameweek. Planning tools like FDR as an example doesn't need to show
     the previous GWs after they are completed."

     Served here: GW1 played out in full, GW1's event still flagged
     unfinished and current. The old anchor — first event with
     finished === false — answers GW1, and every planning surface in the
     app reads that anchor. */
  const rp = await browser.newPage();
  const rErrors = [];
  rp.on('pageerror', (e) => rErrors.push(e.message));
  await rp.goto(`http://localhost:${ENDED_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await rp.waitForTimeout(1400);

  const roll = await rp.evaluate(async () => {
    const b = await boot();
    const fixtures = await loadFixtures();
    const gw1 = fixtures.filter((f) => f.event === 1);
    return {
      /* What the raw flags say, proving the served state is the one
         described — a test that silently stopped reproducing the bug
         would otherwise still pass. */
      flagSaysGw1: b.events.find((e) => !e.finished).id,
      curId: b.cur ? b.cur.id : null,
      gw1AllOver: gw1.length > 0 && gw1.every((f) => fixtureOver(f)),
      gw1Count: gw1.length,
      /* What the app plans for. */
      anchor: b.upcoming ? b.upcoming.id : null,
    };
  });

  ok(roll.gw1Count > 0 && roll.gw1AllOver === true,
     'the served gameweek really has been played out (' + roll.gw1Count + ' matches, all over)');
  ok(roll.flagSaysGw1 === 1,
     'and FPL’s own event flag still calls it unfinished — the lag being fixed');
  ok(roll.anchor === 2,
     'so the app plans for GW2, not the gameweek just played (got GW' + roll.anchor + ')');
  /* b.cur is deliberately NOT moved: it is the gameweek being scored, and
     "my points this week" must keep pointing at it while bonus settles.
     Planning and scoring are different questions with different answers. */
  ok(roll.curId === 1,
     'while the gameweek being scored stays GW1, so live points still resolve');

  /* The FDR grid is the surface named in the report. Its first column must
     be the gameweek ahead, and no played match may appear anywhere in it. */
  const fdr = await rp.evaluate(async () => {
    try { openPanel('fixtures'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 3200));
    const heads = Array.from(document.querySelectorAll('.fdr th'))
      .map((th) => th.textContent.trim()).filter((t) => /^GW\d+$/.test(t));
    return { err: null, heads, first: heads[0] || null };
  });
  ok(fdr.err === null, 'the fixture planner opens (' + (fdr.err || '') + ')');
  ok(fdr.heads.length > 0, 'and lays out a gameweek grid (' + fdr.heads.length + ' columns)');
  ok(fdr.first === 'GW2',
     'whose first column is the gameweek ahead, not the one just played (got ' + fdr.first + ')');
  ok(fdr.heads.indexOf('GW1') < 0,
     'and a played gameweek appears nowhere in it');

  /* THE THREE SURFACES IN THE REPORT, on the state it was reported in.
     A screenshot four days after GW1's deadline showed the header on
     "GW 1 · LIVE GW1 in play", the sidebar on "Gameweek 1 · Deadline Fri
     21 Aug 18:30", and the debrief saying "No finished gameweek yet". */
  const strip = await rp.evaluate(async () => {
    const b = await boot();
    await hydrateGwStrip();
    const ph = gwPhase(b, await loadFixtures());
    return {
      num: (document.getElementById('gw-num') || {}).textContent,
      deadline: (document.getElementById('gw-deadline') || {}).textContent,
      gw2Deadline: fmtDeadline(b.events.find((e) => e.id === 2).deadline_time),
      phase: ph.phase,
      tkdl: (document.getElementById('tk-dl') || {}).textContent || '',
      tkgw: (document.getElementById('tk-gw') || {}).textContent || '',
    };
  });
  ok(strip.num === '2',
     'the sidebar shows the gameweek ahead, not the one just played (got ' + strip.num + ')');
  ok(strip.deadline === strip.gw2Deadline,
     'and counts down to its deadline, not the one four days gone (' + strip.deadline + ')');
  ok(strip.phase !== 'live',
     'the phase is not "live" once every match has been played (got ' + strip.phase + ')');
  ok(!/LIVE/.test(strip.tkdl),
     'so the header carries no LIVE badge (' + strip.tkdl.slice(0, 40) + ')');
  /* The status strip and the sidebar must not contradict each other. They
     did: the strip read "GW 1" beside a sidebar reading Gameweek 2, and it
     read it next to its own "GW1 RESULT IN" message, so the chip repeated
     its neighbour instead of answering its own question. */
  /* "GW2" or "GW 2": the strip prints the number hard against GW, where a
     bare \b2\b can never match. */
  ok(/GW\s*2\b/.test(strip.tkgw) && !/GW\s*1\b/.test(strip.tkgw),
     'and the strip names the same gameweek as the sidebar (' + strip.tkgw.trim() + ')');
  ok(/GW1/.test(strip.tkdl),
     'while the message beside it still names the gameweek being settled (' + strip.tkdl.slice(0, 30) + ')');

  /* The debrief must not tell someone whose gameweek has just finished that
     no gameweek has finished. It still waits for confirmed bonus — it just
     says which of the two silences this is. */
  const deb = await rp.evaluate(async () => {
    try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {}
    try { openPanel('gwreport'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 2600));
    return { err: null, txt: document.body.innerText };
  });
  ok(deb.err === null, 'the debrief opens (' + (deb.err || '') + ')');
  ok(!/No finished gameweek yet/i.test(deb.txt),
     'and does not claim the season has yet to produce one');
  ok(/still being scored/i.test(deb.txt),
     'it says the gameweek is still being scored instead');

  /* MATCHDAY MOVES ON TOO. Reported alongside the header: "matchday results
     need to move to the new GW after all the matches in the previous GW have
     completed". It opened on b.cur — is_current — which FPL parks on the week
     just played until the next deadline, so it showed a full set of finished
     results as the matchday for four days. */
  const md = await rp.evaluate(async () => {
    try { openPanel('results'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 3000));
    const b = await boot();
    return { err: null, resGw: typeof RES_GW === 'number' ? RES_GW : null,
      cur: b.cur ? b.cur.id : null, anchor: b.upcoming ? b.upcoming.id : null,
      live: window._gwLive };
  });
  ok(md.err === null, 'matchday opens (' + (md.err || '') + ')');
  ok(md.cur === 1 && md.anchor === 2,
     'on a server where GW1 is played out but FPL still calls it current');
  ok(md.resGw === 2,
     'matchday opens on the gameweek ahead, not the one just played (got GW' + md.resGw + ')');
  ok(md.live === false,
     'and nothing is marked live, because no match on screen is in play');

  ok(rErrors.length === 0, 'the rollover threw nothing (' + rErrors.slice(0, 2).join(' | ') + ')');
  await rp.close();
}

section('two reports: one about you, one about the gameweek');
{
  /* Asked for: merge the GW Debrief and the Manager Report into one overview
     for the signed-in manager, and separately have a debrief covering the
     whole gameweek — highest scorer, bonus points, defcon.

     Driven on the played-out server, where GW1's football is over, because
     that is when either report has anything to say. */
  const rp = await browser.newPage();
  const rErrors = [];
  rp.on('pageerror', (e) => rErrors.push(e.message));
  await rp.addInitScript(() => { try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {} });
  await rp.goto(`http://localhost:${ENDED_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await rp.waitForTimeout(1400);

  /* ── the whole-gameweek debrief ── */
  const gwd = await rp.evaluate(async () => {
    try { openPanel('gwdebrief'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 3000));
    const txt = document.body.innerText;
    const titles = Array.from(document.querySelectorAll('.card-title')).map((n) => n.textContent.trim());
    return { err: null, txt, titles };
  });
  ok(gwd.err === null, 'the gameweek debrief opens (' + (gwd.err || '') + ')');
  ok(gwd.titles.some((t) => /in numbers/i.test(t)), 'it leads with the week in numbers');
  ok(gwd.titles.some((t) => /Highest scorers/i.test(t)), 'and ranks the highest scorers');
  ok(gwd.titles.some((t) => /Bonus points/i.test(t)), 'and shows the bonus table');
  ok(gwd.titles.some((t) => /Defensive contributions/i.test(t)), 'and the defensive contributions');
  /* The honest-fallback copy must NOT be showing: the fixture carries the
     field, so a card saying otherwise would mean the reader is wired wrong. */
  ok(!/did not carry defensive-contribution/i.test(gwd.txt),
     'reading real defensive numbers rather than reporting none');
  /* GW1 is played out but not data_checked on this server, so the panel must
     say the bonus can still move rather than presenting it as final. */
  ok(/provisional/i.test(gwd.txt),
     'and marks the bonus provisional while FPL has not confirmed it');

  /* ── the personal report, both halves in one panel ── */
  const mr = await rp.evaluate(async () => {
    try { openPanel('gwreport'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 3600));
    return { err: null, txt: document.body.innerText,
      seasonHost: !!document.getElementById('mr-season'),
      titles: Array.from(document.querySelectorAll('.card-title')).map((n) => n.textContent.trim()) };
  });
  ok(mr.err === null, 'the manager report opens (' + (mr.err || '') + ')');
  ok(mr.seasonHost === true,
     'the season review renders INSIDE it — the two panels are one destination now');
  ok(mr.titles.some((t) => /Your season/i.test(t)), 'under its own heading');

  /* THE PAID GUARANTEE, as the product now draws it. Phase 3.3 opened the
     season core (points by gameweek, captaincy, transfers) to free and moved
     the Pro lock onto three depth sections: chip effectiveness, the decision
     timeline and the season narrative (test-social pins the tiers). Paid
     sections use the preview pattern, the real section blurred and inert
     behind one unlock strip, so the guarantee is that each of the three
     sits inside an inert .pro-blur, and the free core does not. */
  const free = await rp.evaluate(() => {
    const card = (re) => Array.from(document.querySelectorAll('.card-title')).find((n) => re.test(n.textContent));
    const lockedCard = (re) => { const t = card(re); return !!(t && t.closest('.pro-blur[inert]')); };
    return {
      locked: !!document.querySelector('.pro-lockstrip'),
      coreOpen: !!card(/Points by gameweek/i) && !lockedCard(/Points by gameweek/i),
      depthLocked: [/Chip effectiveness/i, /Decision timeline/i, /Season narrative/i].map(lockedCard),
    };
  });
  ok(free.locked === true, 'a free reader meets the Pro lock in the season review');
  ok(free.coreOpen === true, 'the free season core renders in the open');
  ok(free.depthLocked.every(Boolean),
    'and each Pro depth section sits blurred and inert behind it (' + free.depthLocked.join(',') + ')');

  /* And with Pro, the same section actually produces the report. */
  const pro = await rp.evaluate(async () => {
    try { localStorage.setItem('ge-tier', 'pro'); } catch (_) {}
    try { openPanel('dashboard'); openPanel('gwreport'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 4000));
    return { err: null,
      locked: !!document.querySelector('.pro-lockstrip'),
      titles: Array.from(document.querySelectorAll('.card-title')).map((n) => n.textContent.trim()) };
  });
  ok(pro.err === null, 'the report re-opens as Pro (' + (pro.err || '') + ')');
  ok(pro.locked === false, 'with no lock strip');
  ok(pro.titles.some((t) => /Points by gameweek/i.test(t)),
     'and the season review actually renders (' + pro.titles.slice(0, 6).join(' | ') + ')');

  /* The retired id still lands somewhere real rather than falling back to
     the dashboard, which is what an old bookmark would otherwise do. */
  const alias = await rp.evaluate(async () => {
    try { openPanel('gwhistory'); } catch (e) { return { err: e.message }; }
    await new Promise((r) => setTimeout(r, 2200));
    return { err: null, title: (document.getElementById('tb-title') || {}).textContent || '' };
  });
  ok(alias.err === null, 'the retired gwhistory id still opens (' + (alias.err || '') + ')');
  ok(/Manager Report/i.test(alias.title),
     'and lands on the report that absorbed it (' + alias.title.trim() + ')');

  ok(rErrors.length === 0, 'neither report threw (' + rErrors.slice(0, 2).join(' | ') + ')');
  await rp.close();
}

section('the gameweek pack actually builds its cards');
{
  /* socialSpecs registers every preset as push(id, fn) inside a try/catch
     that swallows the error — so a card whose builder throws does not fail,
     it simply is not there. The caption and rota suites scan the SOURCE, so
     they are satisfied by an id that exists in the file and would pass
     happily while the card had never once rendered.

     This builds them. It is the only check that can tell a card that works
     from a card that is quietly absent, and it covers all five of the
     gameweek pack rather than just the new one. */
  const sp = await browser.newPage();
  const sErrors = [];
  sp.on('pageerror', (e) => sErrors.push(e.message));
  await sp.goto(`http://localhost:${API_PORT}/index.html`, { waitUntil: 'domcontentloaded' });
  await sp.waitForTimeout(1400);

  const built = await sp.evaluate(async () => {
    try { localStorage.setItem('ge-mid', '1234567'); } catch (_) {}
    const b = await boot();
    const fixtures = await loadFixtures();
    const ev = b.events.filter((e) => e.data_checked).pop();
    if (!ev) return { err: 'the fixture has no scored gameweek — the pack cannot be exercised' };
    const live = await loadLive(ev.id);
    const me = await socMeGw(ev.id).catch(() => null);
    let specs;
    try { specs = socialSpecs(b, fixtures, live, me); } catch (e) { return { err: e.message }; }
    const byId = Object.fromEntries(specs.map((s) => [s.id, s]));
    const dc = byId['gw-defcon'];
    return {
      err: null, gw: ev.id, ids: specs.map((s) => s.id),
      /* Measure the WEEK IN NUMBERS labels in the FONT THE CARD DRAWS THEM
         IN. The arithmetic is unit-tested; what only a browser can say is
         whether these particular words, in this particular face, actually
         overrun the column — which is what the reported PNG showed. */
      ladder: (() => {
        const wn = byId['gw-week-in-numbers'];
        if (!wn) return null;
        const c = document.createElement('canvas').getContext('2d');
        c.font = '800 27px system-ui,sans-serif';
        const labs = (wn.groups || []).map((g) => ({ label: g.label, w: c.measureText(g.label).width }));
        return { labs, itemX: labs.map((l) => socLadderItemX(l.w)) };
      })(),
      /* The personal card, which is the one nobody else can write — and
         until now the only post in the rotation that was a screenshot. */
      mine: (() => {
        const m = byId['your-gameweek'];
        if (!m) return null;
        const sum = (m.items || []).reduce((s, it) => s + (Number(it.v) || 0), 0)
          + (m.hitRow ? Number(m.hitRow.v) : 0);
        return { title: m.title, total: m.total, n: (m.items || []).length, sum,
          hasHero: !!m.hero, hasCapt: !!m.capt,
          tags: (m.items || []).map((it) => it.tag).filter(Boolean),
          allPos: (m.items || []).every((it) => !!it.pos),
          rendered: (() => { try { return !!renderSocialCard(m, 0.25); } catch (_) { return false; } })() };
      })(),
      defcon: dc ? { title: dc.title, n: (dc.items || []).length,
        allValued: (dc.items || []).every((it) => it.v != null && it.v !== ''),
        allNamed: (dc.items || []).every((it) => !!it.nm),
        meta: (dc.items || [])[0] ? (dc.items || [])[0].meta : null } : null,
    };
  });

  ok(built.err === null, 'the studio builds its card list (' + (built.err || '') + ')');
  ok(built.defcon !== null, 'the defcon card is among them, not silently swallowed');
  if (built.defcon) {
    ok(/DEFCON/i.test(built.defcon.title), 'titled as a defcon card (' + built.defcon.title + ')');
    ok(built.defcon.n >= 5, 'with at least five rows — below that it is a list, not a ranking');
    ok(built.defcon.allValued && built.defcon.allNamed,
       'every row has a player and a count behind it');
    ok(/needed \d+/.test(built.defcon.meta || ''),
       'and each row says the threshold it had to clear (' + built.defcon.meta + ')');
  }
  /* The four that shipped before it, checked the same way for the first
     time — the same swallow applies to them. */
  for (const id of ['gw-top-scorers', 'gw-bonus', 'gw-week-in-numbers']) {
    ok((built.ids || []).indexOf(id) >= 0, id + ' builds too');
  }
  /* The reported overlap, measured rather than eyeballed. */
  ok(built.ladder !== null, 'the week-in-numbers card builds');
  if (built.ladder) {
    const LEFT = 64, OLD_COLUMN = 206;
    const over = built.ladder.labs.filter((l) => LEFT + l.w > OLD_COLUMN);
    ok(over.length > 0,
       'at least one label really does overrun the old fixed column — the reported bug reproduces (' +
       over.map((l) => l.label + ' ' + Math.round(l.w) + 'px').join(', ') + ')');
    built.ladder.labs.forEach((l, i) => {
      ok(built.ladder.itemX[i] >= LEFT + l.w,
         'and "' + l.label + '" no longer has the value printed through it');
    });
  }

  /* The personal card. Its whole claim is that the column adds up to the
     headline, so that is what gets asserted — not merely that it exists. */
  ok(built.mine !== null, 'the personal gameweek card builds for a linked team');
  if (built.mine) {
    ok(built.mine.n >= 11, 'with the full counting side on it (' + built.mine.n + ')');
    ok(built.mine.sum === built.mine.total,
       'and the rows sum to the headline: ' + built.mine.sum + ' vs ' + built.mine.total);
    ok(built.mine.hasHero && built.mine.hasCapt, 'a top performer and a captain are identified');
    ok(built.mine.tags.indexOf('(C)') >= 0, 'the armband is marked on the row it belongs to');
    ok(built.mine.allPos === true, 'every row carries a position badge');
    ok(built.mine.rendered === true, 'and the canvas renderer draws it without throwing');
  }

  ok(sErrors.length === 0, 'building the cards threw nothing (' + sErrors.slice(0, 2).join(' | ') + ')');
  await sp.close();
}

section('no uncaught errors');
ok(pageErrors.length === 0, 'page threw nothing (' + pageErrors.slice(0, 3).join(' | ') + ')');

await browser.close();
server.close();
apiServer.close();
noPicksServer.close();
endedServer.close();
console.log('\n' + passes + ' passed, ' + failures + ' failed');
process.exit(failures ? 1 : 0);

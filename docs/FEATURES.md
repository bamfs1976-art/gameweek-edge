# Gameweek Edge — Feature & Function Reference

**Live app:** https://gameweekedge.netlify.app
**Tagline:** *FPL, with an edge* — a model‑first Fantasy Premier League companion.
**Repo:** `bamfs1976-art/gameweek-edge` · **Companion model repo:** `bamfs1976-art/Plsimulator`

This document is the single source of truth for what the app does, how it is
built, and where it can grow. It is generated from the current `index.html`
source, not from memory.

> **Developing on it?** See [`CONTRIBUTING.md`](../CONTRIBUTING.md) for local
> setup (offline mock API + smoke test), recipes for adding panels/endpoints,
> conventions and the deploy flow.

---

> **Changed on 22 December 2026.** Accounts, cloud sync, the hosted AI scout, email,
> Telegram and push alerts, the feedback form and identified analytics were all removed,
> so the site stores nothing about its readers. Where the text below still describes one of
> them, it is history. `dev/test-no-accounts.mjs` fails the build if one comes back.

## 1. What Gameweek Edge is

A single‑page web app (also packaged as an iOS app via Capacitor) that layers a
**fitted team‑strength model** and **validated player projections** on top of the
official Fantasy Premier League data. Where most FPL tools are broad stat
dashboards, Gameweek Edge is *opinionated*: it produces a model captain, a
best‑value pick, an expected‑points (xP) pool, a model Team of the Week, a
transfer solver, and a hybrid AI scout — all grounded in its own numbers.

Everything runs from the live official FPL API through a serverless proxy. When
the 2026/27 season opens, the app populates automatically — no manual update.

**Core pillars**

| Pillar | Delivered by |
|---|---|
| Model‑driven xP picks | Captaincy Lab, Scout, Transfer Planner, Fixtures |
| Gameweek snapshot | Overview, My Week |
| Live matchday | Live (Percentile, Bonus, DEFCON, Rank threats, Auto-subs views), Simulators |
| Team linking | My Squad, Transfer Planner, Captaincy Lab, Live, Manager Report, Mini‑Leagues |
| Intelligence | Scout, Ask the Scout, EO/Template/Rival tools |
| Content | The Wire (auto blog), Team of the Week |

---

## 2. Site map

Navigation is **7 areas** (plus an owner‑only Studio) holding **36 panels** —
in **Terminal** mode. The app has two **display modes**, persisted per user
(`ge-mode` on the device, `gwedge_profiles.display_mode` once signed in):

- **Simple** — the default for signed-out visitors and new sign-ups. The left
  rail and the bottom tab bar show five panels plus More: **This Gameweek**
  (Home, the same page with or without a linked team), **My Squad**,
  **Transfer Planner**, **Captaincy Lab**, **Price Predictor**. Area tab
  strips shrink to the same shortlist (`SIMPLE_PANELS`).
- **Terminal** — every panel, exactly as before the setting existed. A device
  that already carried a linked team when the setting shipped keeps Terminal.

Simple mode filters navigation only: the More index, the command palette, deep
links reach every panel in both modes, and nothing is
deleted. The toggle lives in Account & settings and at the top of the More
index; `resolveDisplayMode()` is unit-tested in `dev/test-core.mjs` and the
rail contract in `dev/test-simplenav.mjs`. The older **Depth** control
(Essentials / Everything) is unchanged and decides how much a page shows, not
how many pages there are. See `docs/FIRST_RUN_UX.md`.
The sidebar lists the areas only — an area is a destination, not a folder, and
lands on its first panel. The lateral move happens on the page: every panel
carries an **area tab strip** naming the handful of views that belong with it
(`areaTabsHtml`). Panels the active game has no capability for are absent
rather than dead; **Pro** panels show as a locked tab, because you cannot want
what you cannot see.

### The sidebar scrolls as one thing, and why that had to change

The sidebar is a flex column: brand, competition switcher, gameweek strip,
navigation, footer. The navigation was `flex:1` with `overflow-y:auto`, which
reads like "take the space that is left and scroll if you need to" and behaves
like something else. A flex item that is its own scroll container has
`min-height:auto` resolve to **zero**, so it does not hold its ground. It
shrinks to whatever the footer leaves, and the footer, having no shrink of its
own, takes as much as its content asks for.

That was invisible for as long as every screen was tall enough. Measured on the
shipped build, area buttons fully visible out of six:

| Viewport | Pointer | Nav height | Needed | Visible |
|---|---|---|---|---|
| 1024x768 | touch | 22px | 286px | 0 of 6 |
| 1180x820 | touch | 22px | 286px | 0 of 6 |
| 1366x1024 | touch | 232px | 286px | 5 of 6 |
| 1280x720 | mouse | 22px | 250px | 0 of 6 |
| 1440x900 | mouse | 129px | 250px | 3 of 6 |
| 1920x1080 | mouse | 309px | 309px | 6 of 6 |

Reported as "Menu is inaccessible on iPad", which is where it bites hardest,
but the table says it is a **short viewport** fault rather than a tablet one. An
iPad in landscape is simply the shortest screen wide enough to be given the
pinned sidebar. A 1280x720 laptop had it just as badly. Adding six reference
links to the footer took the navigation from 71px to 22px, which is what turned
it from awkward into invisible.

The fix is to stop the navigation being a scroll container of its own and let
the whole sidebar scroll. One scroller, natural flow, nothing can be crushed by
anything. `margin-top:auto` on the footer keeps it pinned to the bottom edge
when there is spare room, because auto margins absorb free space and resolve to
zero when there is none, so one line covers the tall screen and the short one.
Scoped to the two pinned states: the 48px hover rail hides its footer, so it has
no crush to fix, and giving it a content-height nav would overflow a rail whose
overflow is hidden.

The grouped index of every panel (`.sb-all`) now follows the **pointer** rather
than the width. It exists because you cannot hover to explore, so it belongs on
any touch device wide enough to be pinned open, not only on phones under 900px.
A desktop with a mouse keeps the shorter area list, hover-expansion and the area
tabs.

`dev/test-ui.mjs` asserts reachability rather than visibility: each control is
scrolled into view and must land whole inside the sidebar and inside the window.
A list you scroll to passes, a list crushed to 22px does not, and the assertion
survives a later change of layout. Nine viewports, varying height and pointer as
well as width, including the two laptops.

There is no "The Edge" area any more. It used to hold twelve unrelated paid
tools — the app's single biggest pile, and the one place a Pro tool could hide
from the topic it belonged to. Pro is a property of a *panel* now, not a place,
so each of those tools moved to where someone would look for it and kept its
lock. "League" (the Premier League) and "Mini‑Leagues" (yours) also sat two
aisles apart under near‑identical names; that is now **Match Centre** for the
football and **Rivals** for the people you are playing against.

```
Home
├── My Week              (free)  Home for everyone: pitch, calls, prices and fixtures, with the full brief underneath
├── Overview             (free)  Season snapshot, this week's calls, live state
├── Gameweek recap       (free)  What just happened, and what it cost you
├── Gameweek Debrief     (free)  The whole gameweek, scored against the model
├── The Wire             (free)  Auto-written data briefings + Team of the Week
├── Scout                (free)  Model XI and the ask box
└── The Model            (free)  Track record first, then how it works
    ├── Track record             Every published call, graded
    └── How it works             The engine, the xP model, the price estimate

My Team
├── My Squad             (free)  Live pitch from your picks + live points
├── Transfer Planner     (free)  Solver view: beam solver + replacement finder;
│                                Six-week plan view: transfers, captain and chip per GW
├── Captaincy Lab        (free)  Captain ranking by xP (safe + differential)
├── Chip Strategy        (free)  Chip allocation + best GWs
├── Squad Planner        (free)  Squad builder — real FPL rules, xP6, squad diagnosis
└── Manager Report       (free)  Your gameweek reviewed, plus the season: points, rank, chips, captain/transfer ROI

Live
└── Live                 (free)  One matchday, five views — Percentile and Bonus
                                 free, Your DEFCON / Rank threats / Auto-subs Pro

Players
├── Players              (free)  One sortable table, eleven lenses, Cards + Value chart, CSV
│                                (absorbed Differentials and the Injury Monitor)
├── Scout Board          (free)  Per-90 shortlist + price ladder, DefCon + bonus by club
├── Player Compare       (free)  Up to 4 players side by side
├── Stats                (free)  Leaderboards for every stat over any gameweeks, and the per-gameweek heatmap
├── Price Predictor      (free)  Progress bars to a move, countdown, hourly momentum, searchable day-by-day history, value tables
│                                (Ten Seasons, under Football, adds a Pro season table and career card over the same archive)
├── Set Piece Register   (Pro)   Official taker notes + penalty/FK/corner order
└── Latest News          (free)  Official player news, newest first

Planner
├── Fixtures             (free)  One horizon, three views: grid / points / clean sheets
│                                (absorbed the Points Planner and Clean Sheet Matrix)
├── Rotation Risk        (Pro)   Midweek congestion, dead rubbers, start-rate risk
├── Simulators           (Pro)   What happens next, at two scales
│   ├── Season                   Full-season Monte Carlo (absorbed Scenario Lab)
│   └── What-if                  Rank impact of a goal / assist / clean sheet
├── Watchlist            (free)  Saved players
└── Alerts               (free)  On-screen fitness, price-fall and card flags

Rivals
├── Mini-Leagues         (free)  Classic + H2H + your own league; squads, captains, transfers; Pro rival tools
├── Rival Scout          (Pro)   Track up to 5 rivals, overlap + gaps
└── Ownership            (Pro)   What the field owns, and how much you own
    ├── Your EO                  Effective ownership; your cover, edge and exposure
    └── The template             The most-owned XI, and how close yours is

Football
├── Match Centre         (free)  One fixture list, three views: results / forecasts / line-ups
│                                (absorbed Match Forecasts and Projected XI)
├── Title Race           (free)  Season odds from the backtested model
├── Clubs                (free)  One club: what it is, and its recent form
│   ├── Dossier                  Attack-or-defence, home/away, board, depth
│   └── Recent form              Club form over the last 5/10/20 games
├── Team xG              (free)  Every club's xG for and against, any range, home or away
└── Ten Seasons          (free)  2016-17 to 2025-26: all-time records, career
                                 comparison, and a daily guess-the-player puzzle

Studio  (not in the published site — `npm run studio` runs it privately)
└── Social Studio        (owner) Share-ready PNG cards from the live model
```

Two panels sit outside the areas and are reachable by hash only: **Glossary**
(`#glossary`, also in the mobile More sheet) and **Design System** (`#design`).
Both are free; neither shows a tab strip, since neither belongs to an area's
list.

**Global chrome:** top bar (menu, brand, refresh, My Team), left sidebar
(flat area list), area tab strip on every page, mobile bottom nav (Terminal:
Home · Squad · Players · Live · Leagues · More; Simple: This Gameweek · My
Squad · Transfer Planner · Captaincy Lab · Price Predictor · More) with the
remaining areas in the More index, theme toggle (light/dark), deadline strip, account menu, upgrade modal,
player‑detail modal.

---

## 3. Panel-by-panel reference

### Home

**This Gameweek** (panel id `myweek`, `homePage()`, added 31 Dec 2026): Home for
everyone, in both display modes. In order: points for the current gameweek, the
team on a pitch in plain shirts with each player's projected points, then the
captain, transfer, lineup and chip calls, team news, price changes and the next
four gameweeks of fixtures. Tapping a player shows his chances. "See without
tips" switches between the team as picked and the team with the lineup and
captain tips in. With no team linked it shows the model's eleven, players to buy
and a box to add a team. The calls come from the same functions as the full
pages, so they cannot disagree. My Week (`hydrateMyWeek`) opens inside it under
"More detail for your week". Tested in `dev/test-simplenav.mjs`.

**Overview** (panel id `dashboard`, renamed from "Dashboard") — season snapshot
tiles, this gameweek's headline actions, and a live alerts strip. The
league-wide view, one tap from Home. It was the landing page for anyone without
a linked team until 31 December 2026.
Topped by a **terminal ticker strip** (model confidence, captain, your rank +
last‑GW movement or Model XI ΣxP, top differential, flag/price counts, data
time) — the first slice of the "GWE terminal" dashboard direction; all values
reuse figures already computed on the page. Below the four panels sits a
full‑width **Signals feed** — a monospace, tagged log of the model read of the
gameweek (fitness flags, tonight's price movers, the biggest transfer swings,
and top defensive‑return form from Core Insights), ordered by how soon each
needs a decision. Every line is drawn from figures already on the dashboard, so
empty categories simply drop out (pre‑season shows fewer lines). The Model XI
panel is a dense terminal table (position groups, fixture, price, forward xP
sparkline, per‑position percentile) with a one‑tap pitch view.

**Power‑user layer** — a **⌘K command palette** (fuzzy search across panels,
actions and every player, jump straight to a profile) plus a **keyboard layer**:
`g` chords to jump between panels, `j`/`k` to walk the rows of the current panel,
`Enter` to open, and `?` for the shortcut cheatsheet. The palette is reachable
from the ⌘K chip in the dashboard ticker on desktop.

**This Gameweek** — the "four weekly decisions" journey card (captain,
transfers, team, chips) with progress, plus **Crowd moves** (most captained /
transferred in / selected / top scorer, each with photo, crest and tap‑through
to the profile). Shows your GW points vs the average when linked.

**Social Studio** *(Studio area — owner only)* — share‑ready graphics built from
the live model, so the numbers on a posted card are the numbers in the product.

Gated to the site owner: `tier:'owner'` is stricter than `'paid'` — a Pro panel
is shown locked as an upsell, an owner panel is not shown at all. The area is
filtered out of the sidebar, the ⌘K palette and the mobile More sheet, and
`openPanel` sends the deep link to the dashboard, so `#social` does nothing for
anyone else. The gate reads `window.GE_OWNER`, which is set only after a
signed‑in email matches `OWNER_HASHES` — never from the client‑settable tier. Each card is drawn to
a 1080×1350 canvas (the portrait ratio Instagram and X both crop kindly) and
downloads as a PNG; cards rebuild from fresh data every time the panel opens,
which matters in the run‑up to GW1 when prices move daily.

Presets: **Chip plan** (when to play each chip this half) · **Best fixture runs**
(clubs by official FDR over the next six) · **Underpriced** and **Priced above
the model** (both halves of the value board) · **The Data XI** (highest projected XI, full £100.0m squad) · **Building
around Haaland** · **The Big Three** (Haaland + Bruno + Gabriel locked) · **Money
in the bank** (best XI holding ≥£3.0m back) · **Best by price** for each of the
four positions · **Best captains** for the next 7 gameweeks · **The
differentials** (<10% owned) · **Priced above the model** · **DefCon by budget**.

**From the newer analytics**, six more: **Who takes what** (first‑choice
penalties / free‑kicks / corners, club by club) · **Set and forget** or **One
slot, N clubs** (the exactly‑solved budget rotation — the title depends on
whether rotating actually beats holding, and when it doesn't the card says so
rather than manufacturing a chain) · **Attack or defence?** (which end of each
club is the one to buy) · **Most goals coming** (projected goals over the next
six, the number behind the colour) · **Paid on the wrong tariff** (out‑of‑
position players) · **Playing midweek** (European and cup congestion).

Three of those are *seasonal by nature* and correctly absent in July: the
out‑of‑position card needs 450 minutes before it will claim anything, and the
congestion card needs the cup competitions to have started. They appear on
their own once the data exists.

**Build your own.** Above the ready-made cards sits a builder, so the presets
answer the questions we thought of and the builder answers the rest. Two modes,
both feeding the same renderers the presets use — a hand-built card is
indistinguishable from a shipped one:

- **Ranked list** — search and add any players, then choose the number shown
  beside each: xP next gameweek, xP over 6 fixtures, total points, form, price,
  ownership, points per £m, DefCon hit rate, npxG/90 or baseline BPS/90. Sort by
  that number or keep your own order; the top ten make the card.
  Four further metrics read **per‑match history** — points per appearance,
  **return spread (SD)**, haul rate and blank rate. Those need
  `element-summary`, one request per player, which rules them out of a
  league‑wide leaderboard but is entirely affordable for a handful of
  hand‑picked players. Summaries are fetched only when such a metric is
  selected, cached per element for the session, and a player with too thin a
  sample prints a dash and sorts last rather than showing a fabricated zero.
- **Squad** — lock in the players you want and the optimiser builds the best
  legal 15 around them, inside a budget you set with a slider, optionally
  holding money back. If the locked picks cannot fit, the card says so rather
  than quietly dropping one.

Title and subtitle are editable, the preview redraws live, and the whole
configuration persists to `localStorage` so a half-built card survives a
refresh. `dev/test-builder.mjs` drives it in a real browser (search, add,
rename, switch metric, flip modes, reload) and `dev/test-social.mjs` asserts
every metric formatter offline, since a wrong formatter would put a price where
a percentage belongs on a public post.

**Squad cards show all fifteen.** An FPL squad is eleven starters *plus four
substitutes* inside £100.0m, so a card showing only the XI tells half the story
— the bench is where the budget is won or lost. The pitch cards therefore draw
the four subs as real player cards (portrait, crest, club, price) in a
**SUBSTITUTES** band under the pitch, labelled with what the bench costs, and
the totals strip prints **FORMATION · SQUAD OF 15 · IN THE BANK** so squad cost
plus bank always reads back to the £100.0m budget. Bench order is the one FPL
would actually use: reserve keeper first, then the outfield subs by projection.
`dev/test-social.mjs` asserts the arithmetic closes (XI cost + bench cost =
squad cost; squad cost + bank = budget) rather than leaving it to the eye.

**Imagery.** Cards carry official club crests and player portraits — a portrait
disc with the crest badged on its shoulder for pitch and ranked cards, crest
chips on the price/captain ladders — over the club‑colour gradient that shows
through when an image is missing. Every image is best‑effort: a new signing with
no photo, a promoted club with no badge, or a slow CDN costs a little polish and
nothing else, because the colour tile is always drawn underneath first.

Canvas export forces one piece of plumbing: drawing a cross‑origin image taints
the canvas and makes `toBlob()` throw, so card imagery is fetched through a
same‑origin proxy (`/api/img` → `netlify/functions/img.js`) rather than straight
from the Premier League CDN. That proxy is host‑allowlisted, size‑capped and
edge‑cached for a week; it is deliberately not a general‑purpose relay. In‑app
`<img>` tags are unaffected and still hit the CDN directly, since tainting only
matters for canvas readback.

> Crests and player photos are club trademarks and player image rights. The app
> already gates them behind the `USE_OFFICIAL_IMAGERY` master switch (§ helpers);
> flipping it to `false` drops every card back to club‑colour tiles with no other
> change. Worth a deliberate decision before cards are used commercially, since
> a downloaded PNG carrying the site's domain is distribution and promotion, not
> just in‑app display.

The XI cards run a **constrained squad optimiser** (`squadOptimise`): a legal
15‑man squad — 2/5/5/3, max 3 per club, inside budget — chosen to maximise the
expected points of the best XI it can field. Because the bench scores nothing in
the objective, cheap bench fodder falls out on its own. Forced picks (Haaland,
Bruno, Gabriel) are pinned and never swapped out, and a minimum bank is honoured
as a hard constraint. Exact optimisation is a multi‑dimensional knapsack, so the
solver uses a repaired feasible seed plus steepest‑ascent single **and paired**
swaps (budget couples the picks — funding an upgrade usually means downgrading
elsewhere), restarted from several seeds. Verified in `dev/test-social.mjs`
against exhaustive enumeration: exact at every budget on a structured pool,
exact on 29 of 30 random pools at realistic slack (worst shortfall 0.6%), and
within 5% even when squeezed to 1% above the cheapest legal squad. The honest
claim is *very close to optimal, almost always exactly it* — not provably
optimal.

**The Wire** — a self‑writing blog. Every article is generated from live data +
the model, refreshed each gameweek, no human writer:
- **Team of the Week** — the official Dream Team rendered as a mini pitch.
- **Talking Points** — top hauls / form kings + where the crowd is moving.
- **Differentials the Model Likes** — <10% owned, high xP.
- **Price Watch** — risers, fallers, "heating up".
- **Fixture Swings** — kindest / toughest 5‑game runs (model clean‑sheet + xG ease).
- **The Captaincy Index** — every armband option ranked by xP.

### My Team

**xP on pitch tiles.** My Squad, Squad Planner and Projected lineups show
each player's expected points for his next match under his name (`ppXp`,
the same `xP()` the model XI, Template and Scout pitches use), with one
source line under the pitch (`ppXpNote`). Live, rival, Dream Team and share
pitches do not: their gameweek is under way or over, and a forecast for a
later match beside a result reads as a forecast of that result.

**xG trends** (Team form). Each club's expected goals (attack) and expected goals conceded (defence) per match, season against its last six matches, ranked, with the rank move. Built from Opta xG in the official FPL live feed, summed per club per finished gameweek. xGC is the opponent's xG in the same match. Players count for their current club only. Double gameweek opponent splits are flagged as estimates. Maths tested in dev/test-xg-trends.mjs.

**Squad Planner** — a squad builder under the standard FPL rules (15 players:
2 GK / 5 DEF / 5 MID / 3 FWD, max 3 per club), usable all season.

Before the first deadline it plans a launch squad against the game's own
starting budget. Once the season is running it plans a REBUILD — a wildcard,
a free hit, or a squad to work towards — against your own squad's value, and
shows the transfers that would get you there, which of your free transfers
they use and what the rest would cost in points.

The budget in-season is `entry_history.value` alone: the bank is already
inside it. That was measured against six real squads rather than assumed
(dev/fpl-budget-basis.mjs) — adding the bank on top would have handed a
manager a fifth more money than they have.
- **Player pool** from the bootstrap with **predicted prices** (last season's
  final price / launch estimate, labelled). Relegated‑club players are excluded
  by checking club names against the model bundle's 2026/27 team list; a note
  explains that promoted‑club players appear when FPL launches. Filter the pool
  by **search, position, max price and min ownership** (price / ownership range
  sliders) before it ranks by xP6.
- **xP6** — projected points over GW1–6: last season's per‑90 points rate
  (minimum‑minutes floor) × minutes share × availability × a fixture‑ease
  factor from the club's first six 2026/27 fixtures (win‑probability edge via
  the Dixon‑Coles `plsimMatch` on the bundle's fitted ratings). Clearly
  labelled a pre‑season estimate. Minutes‑security badges throughout.
- **Pitch layout** consistent with My Squad (rows auto‑arrange by position,
  ghost slots for unfilled places); tapping any player opens a popover with
  predicted price, xP6, minutes security and the first‑6 fixtures
  difficulty‑coloured.
- **Rules engine** — over‑budget drafting is allowed (bank shows negative in
  red) but an over‑budget or incomplete squad cannot be **saved**; a valid
  draft persists to `ge-draft-v1`.
- **Squad diagnosis** — a free local heuristic verdict (budget balance, club
  concentration, spend spread, minutes risks, total xP6 vs a greedy "template"
  draft built from the same pool) plus a Pro‑gated **AI diagnosis** through the
  authenticated `/api/ai` endpoint (task `draft`).
- **Synced with your FPL squad** — once the season is live and a manager ID is
  linked, the planner reads your squad from public FPL data on every visit:
  the 15 locked at the last deadline plus any later transfers FPL has
  published (after a Free Hit, the squad it reverts to). No login. An empty
  or untouched plan follows it. An edited plan is kept, and a banner offers
  **Load my FPL squad** when FPL has moved. It re-checks when you return to the
  tab, and **Check now** skips the 3-minute transfer cache. The line shows the
  source and when it was checked. Published transfers use up free transfers
  in the Plan vs your team card. The last synced squad is remembered per
  manager under `ge-draft-fplsig`. A shared `?ids=` plan is never replaced.

**My Squad** — your 15 players on a professional pitch (striped turf, vector
markings) with real player photos + club crests, name/points label bars,
captain highlight; plus a gameweek summary (points, rank, value, bank, chip).
- **Share** — a square results card (GW points, rank, captain, star player).
- **Reveal** — a portrait **Team Reveal** pitch image of your starting XI (names,
  clubs, prices, captain/vice badges, bench strip, squad value) for socials.
  Both are drawn on a `<canvas>` with no external images (nothing taints the
  canvas under the CSP) and use the Web Share API, falling back to a download.
- **Verdict line** (added 28 Dec 2026) — one line above the pitch: the transfer
  call or "Roll your transfer", the model's captain and vice, and the XI's xP
  with the captain counted twice. Same calls as My Week (`fillSquadVerdict`,
  `weekVerdict`). Tapping it opens My Week.

**Transfer Planner**
- **Transfer Solver** — recommends the best **0–3 transfer** plan over the fixture
  horizon. Greedy on cumulative horizon xP with a per‑position candidate cap;
  respects budget (sale value ≈ current price), the 3‑per‑club cap, and
  position‑for‑position swaps. Weighs each −4 hit against the points it buys and
  highlights the net‑best number of moves; free‑transfers control (1–5). Exact
  for a single transfer, heuristic beyond.
  Each option row (`solverOptions`) shows its moves, money sold and bought,
  ITB after, the hit, the net for the coming gameweek alone and the horizon net.
  The horizon net decides the recommendation.
- **3-GW plan** — a multi-week solver: beam search (width 8) over transfer
  *sequences* for the next three gameweeks, scoring each state by per-GW
  squad value (doubles/blanks included) minus −4 hits, with free-transfer
  accrual and roll decisions. Respects budget, 3-per-club and position
  quotas. Visible caveat: selling prices are approximated as current price
  (exact selling price needs an FPL login the public API doesn't allow).

**What a squad is worth beyond its eleven.** The objective used to be best‑XI
xP minus hits, which makes two real things invisible.

A **substitute is not worthless**. He comes on when someone is benched late,
injured early or does not play, and the first outfield sub is on far more often
than the third. Scoring the bench at zero tells the solver every bench is
equally good — which is how a recommendation quietly guts the cover. Bench
points now count, heavily discounted and ordered (reserve keeper 0.03, then
0.21 / 0.06 / 0.002 for the three outfield subs — the weights the open FPL
solver community has settled on). All four together are worth less than one
starter, which is asserted.

A **banked transfer is worth points**. Two transfers in one week is what fixes a
squad without a hit, so a search that scores only points‑this‑horizon will
always spend rather than save. Each extra banked transfer adds a declining
amount (2.0 for the second, then 1.6 / 1.3 / 1.1) — the first roll is the
valuable one and the fifth is nearly spare. A full bank is worth less than the
hits it would take to fill it, so banking can never beat a clearly worthwhile
transfer.

In the multi‑week search that bonus is a **terminal** value: it is applied once,
to the free transfers a plan *ends* with, because the option is realised after
the horizon rather than inside it. Charging it every gameweek would count the
same roll three times. The single‑week solver charges each option for the roll
it spends, measured against rolling everything, so both views agree — and the
plan table now shows that cost explicitly ("−2.0 roll spent") instead of
presenting doing nothing as free.

The 15‑man squad optimiser behind the social cards is deliberately left on
best‑XI xP: it is verified against an exhaustive brute‑force search on that
objective, and a £100m squad card is judged on the eleven it fields.
- **Find a replacement** — pick a player to move on; rank alternatives within
  budget by projected points **or** by playing‑style similarity (cosine on
  z‑scored per‑90 vectors).
- **Position tables** — top projected players per position over the horizon.
- **AI Transfer Planner** — Claude weighs squad, budget, fixtures and xP.

**Captaincy Lab** — ranks candidates by xP with safe / differential framing;
photo cards for the top picks and a ranked list with next‑fixture difficulty.
Plus a **captain planner** covering the next 7 gameweeks: the three
highest‑projected armbands for each upcoming gameweek, from the same
fixture‑by‑fixture projection the Fixtures panel’s Points view uses. Double gameweeks sum
both legs and are tagged `DGW`; a club that blanks drops out of that row.

### Live

**Live** — one matchday, five views. These were five destinations all answering
"what is happening to my team right now", and the one moment you want them is
the one moment you cannot afford to navigate: matches in play, points moving.
Leaving the number you were watching to go and find another one was the whole
cost of the old shape. They are views of one panel now (`LV_VIEWS`); the five
renderers are unchanged, and `#bonus`, `#dcwatch`, `#defcon` and `#autosubs`
still land on the view they always showed. The panel id stays `liverank` for
the deep links and the `g l` chord.

**The gate moved inside the panel.** Three of the five views are Pro and two
are free, so panel‑level gating could not express it — the same journey the
players table's column gate made. `renderPage` still locks a whole panel when
the *panel* is paid; here the panel is free and each view carries its own
tier, shown locked (blurred, inert, one lock strip) rather than hidden. A
locked view never runs its hydrator, so it does not fetch your picks and the
live feed to build a board you will not be shown. `needs` is per view too: a
game pack without a bonus system or without defensive contributions drops
those views entirely rather than showing a board that can never fill.

**Auto‑refresh** polls every 45s while a gameweek is in play and the tab is
visible. A hub refreshes its **active view in place** (`LIVE_REFRESH`) rather
than re‑running its own hydrator — rebuilding the chip row and repainting a
skeleton every 45 seconds would make a live screen blink, which is worse than
one that lags.

**View 1 — Percentile** *(free)* — your live gameweek score with an estimated
percentile versus all managers (a normal approximation around the gameweek
average, sd ≈ 18), plus live match win‑probabilities re‑forecast on the current
score. Deliberately framed as a statistical estimate: a true live rank requires
the full FPL population, which no public API exposes.

**View 2 — Bonus** *(free)* — projects the provisional **3‑2‑1 bonus** from live
BPS for every match in play *before* the API confirms it, using the official tie
rule (joint winners take consecutive slots → 3,3,1 / 3,2,2). Your players
highlighted; "Provisional" until confirmed.

**View 3 — Your DEFCON** *(Pro)* — your outfield starters against the
defensive‑contribution threshold (10 for defenders, 12 for midfielders and
forwards): who has banked the +2, and who is close.

**View 4 — Rank threats** *(Pro)* — high‑scoring players you don't own, ranked by
damage to your rank. Nothing to do with defensive contributions despite sitting
next to Your DEFCON — and it is still rendered by a function called
`hydrateDefcon`, which is exactly why the label matters.

**View 5 — Auto‑subs** *(Pro)* — live projection of which bench players sub in
and the points swing.

### Rivals

**Mini-Leagues** — classic, head-to-head and leagues you build from Team IDs.
Compact is FPL's own table. Detailed loads every squad on the page and sums a
running total from the live feed.

Two clocks run in that panel and the code says which is which. FPL freeze
`rank`, `total` and `event_total` until they score a gameweek, so all through a
matchday they describe the last week they scored. The detailed view's GW and
TOTAL columns are ours, summed live and net of hits, so during a live gameweek
FPL's order and our numbers disagree.

While a gameweek runs the detailed view therefore ranks on what it displays:
`leagueLivePos` rebuilds positions from the running totals, equal totals share a
position, and the ▲▼ arrow becomes movement so far this gameweek rather than
FPL's last scored move. It refuses to do any of that unless the whole league is
on screen and every manager's running total is live, because an order built on a
mixture of live and settled totals places people below rivals they are beating.
When it refuses, the card keeps FPL's positions and prints which order they are
and why. The compact table is untouched: it shows FPL's figures throughout.

**My Week decision rows** (added 28 Dec 2026): Option 2 (the best move
selling someone else), Last XI spot (`lastXiSpot`, an instruction only at a
gap of one point or more, the Lineup checker's bar) and Squad xP (`squadXpByGw`:
the best XI for each of the next six gameweeks, captain doubled, with dips
below 85% of the average in amber). Tested in `dev/test-decisions.mjs`.

**My Week says each figure once.** The panel used to open with a board
carrying the overall rank, the gameweek rank and the points, and then a Rank
row underneath repeating all three. The row also read the last two history
ROWS rather than the last two published ranks, and since FPL adds the running
gameweek's row at the deadline with a null rank, mid-gameweek it fell into its
own else branch and told a reader in September that the season had not started.

The row is gone. The move it carried now sits in the board as `orMove`, read
off the last two ranks FPL has actually published, and it took the slot the
manager count held because the overall-rank tile already names the total in
its tooltip. My Week is figures once at the top, then five decisions: captain,
transfer, chip, watchlist, fixture.

**New badges that take themselves down.** `PANEL_NEW` maps a panel id to the
date its work shipped and `panelIsNew` renders the chip for `NEW_DAYS` after
that, on the drawer rows and the desktop area tabs. Dates parse as UTC so the
badge changes state at the same instant for every reader rather than at local
midnight. A flag a human has to remember to remove is a flag still there in
March; this one expires itself, so adding a line is the whole job.

**Competition lens** — the month table a mini-league actually argues about.

FPL publishes a season table and nothing else, so two questions it cannot
answer get settled in group chats instead: who won the month, and whether the
week somebody played a chip should count the same as everybody else's. Both are
answerable from data the panel already fetches.

Scoring, per gameweek, from each manager's own season history:

| Rule | How | What it costs |
|---|---|---|
| Hits counted | FPL's `points` is already net of the cost, so this leaves it alone | nothing |
| Hits added back | `points + event_transfers_cost` | nothing |
| Bench Boost levelled | `points − points_on_bench` in that week, which is exactly the starting XI | nothing |
| Triple Captain capped | deduct `(multiplier − 2) ×` the armed player's score | one picks call per manager who played it, one live call per gameweek |

`gwMonths` places a gameweek in the month its **deadline** falls in. That is a
choice rather than a fact, and the card says so: a gameweek with a deadline on
the first of the month is played almost entirely in the new one.

Three things it refuses to do. It scores only gameweeks FPL has **finished**, and
names any that are finished but still gaining bonus. It stands Triple Captain
normalisation down **entirely** if any chip week fails to load, because capping
some captains while leaving others tripled is worse than capping none. It leaves
the Assistant Manager chip alone and flags it, because its contribution is not
separable from the gameweek score without inventing a rule.

Tie-breaks are three configurable levels (fewest hits, fewest transfers, fewest
bench points, best single gameweek, alphabetical), applied in order. Setting a
level to **Leave them tied** ends the chain and lets managers share a position,
first place included. That is the default: the table does not invent a winner.

**No league admin, deliberately.** Rules are the reader's and ride in the query
string (`month`, `rules`, `ties`), so agreeing them with your league is sending
the link. Per-league ownership would need accounts, invitations and a migration
to answer a question a URL already answers, and it would lock out everyone who
had not signed up. Free, for the same reason: this is the card that travels.

**EO Tracker** — effective ownership, the real measure of rank gain at the top.

**Template Meter** — squad overlap with the top‑10k template and where your edge sits.

**Rival Scout** — track up to five rivals; squad overlap, differentials each way,
points gaps; AI rival brief.

**Scout** — the model's **Team of the Week** on a pitch + top predicted by
position + an on‑demand AI scout report.

**Ask the Scout** — the hybrid AI coach (see §6). Answers captaincy, transfer,
differential, value, defence and fixture questions, grounded in the model.

### Players

**Players** — every player, every number, one table.
- **Table view:** 28 sortable columns — Player, Team, Pos, Price, Sel%, Total
  Pts, GW Pts, Form, PPG, **xP**, Mins, Goals, Assists, **xGI/90**,
  **npxG/90**, **xGC/90**, **DefC/90**, Bonus, BPS, Baseline BPS/90, ICT,
  Season Value, **Tonight** (price‑move probability, signed), **Fit%**,
  **YC** (yellows against the ban cutoff in force), **DC hit%**, **Mins%**,
  plus three Pro columns — **EO%**, **Tmpl** and **SetP**. **npxG/90**
  (non‑penalty xG per 90 — open‑play threat) comes from the Core Insights mirror
  (§5) and shows a dash where unavailable, sorting below real values. Click any
  header to sort asc/desc; sticky player column; caps at 300 rows per sort.
- **Lenses** — ten saved readings of the table, each setting its own columns,
  sort and shortlist: *All data*, *Scout*, *Differentials*, *Price*, *Fitness*,
  *DefCon*, *Rotation* (free) and *EO*, *Template*, *Set pieces* (Pro). The
  Differentials and Injury Monitor boards were a filter and a sort over this
  same data, so they are now lenses rather than destinations; `#diffs` and
  `#injuries` still resolve, landing on the lens they always showed
  (`PANEL_ALIAS` + `PANEL_LENS`). Lens names stay searchable in ⌘K.
- **The column gate** — Pro is enforced per **column**, not per panel, because
  once the paid boards fold into one table the column is the unit of value. A
  locked column is shown, not hidden: the heading stays legible and each cell
  carries a lock, both of which open the upgrade sheet. Three doors are shut,
  not one — the cell, the **sort** (ordering by a hidden column would hand over
  the ranking row by row) and the **CSV export**. A locked *lens* also stops
  filtering, so its shortlist is not free either.
  Only three columns are Pro, by a deliberate rule: a column is paid only when
  the paid board is the **only** place that number appears today. DC hit% (already
  on the Scout Board's defender brackets) and minutes security (already on Player
  Compare) therefore stayed free — a merge must not take back what was free.
- **Cards view:** responsive grid of photo cards (headshot + crest + name,
  team/pos/price, pts·xP·ownership).
- **Filters:** search, position, team.
- **Export CSV:** downloads exactly the filtered/sorted view, quoted/escaped,
  UTF‑8 BOM for Excel, named per gameweek. Free exports carry every free
  column including `PriceMoveTonight` and `ChanceOfPlaying`; the three Pro
  columns are appended only for a Pro reader.
- Any row/card opens the full **player‑detail modal**.

**Player‑detail modal** (reached from any player anywhere)
- Header: photo, crest, position, price, ownership; Form‑percentile / Dream‑Team chips.
- KPIs: xP next, xP next‑5, value (xP/£m), form.
- Colour‑coded fixture ticker (model difficulty).
- Form graph (per‑GW points with minutes shading), home/away splits, previous
  seasons (from `element-summary`).
- Underlying numbers: xGI/90, xG/90, xA/90, xGC/90 (def), DefCon/90, season value, G/A.
- Closest playing‑style twin (tap to hop to it).
- **Return consistency** — points per appearance alongside the **spread (SD)**
  of those returns, plus haul (10+) and blank (≤2) rates, and a profile tag:
  *Steady* / *Balanced* / *Explosive*. Two players on identical PPG can be
  completely different assets — one returns a steady five every week, the other
  blanks four times then hauls twenty — and only the spread separates them.
  Measured over **appearances only**, so it reads as return shape rather than
  rotation risk (minutes security has its own stats beside it); classification
  uses the coefficient of variation, which is scale‑free and so compares a
  budget defender with a premium striker fairly. Hidden under four appearances.
- On‑demand AI verdict.

**Bonus magnets — baseline BPS** *(Scout Board)* — bonus goes to the top BPS
scorers in a match, and most managers only read BPS after the fact. This asks it
the other way round: how much BPS does a player bank from open play **before**
returning? **Baseline BPS** strips out the BPS awarded for goals, assists, clean
sheets, saves, penalties and cards, leaving what accrues from tackles,
recoveries, interceptions, passing and the appearance itself. A midfielder on 12
baseline BPS needs one assist to be in the bonus conversation; one on 3 needs a
goal *and* an assist. Shown per 90 beside **bonus per start** — the outcome the
baseline is trying to predict.

Every count it subtracts is an exact bootstrap figure, so there is no estimation
in the arithmetic and no extra API calls. The **tariff is the assumption**: FPL
does not publish the BPS table through the API, so the values in `BPS_TARIFF`
are hard‑coded and are the thing to correct if the numbers ever look off. They
cover return‑linked actions only — the 2026/27 changes to CBI, tackles and saves
affect *baseline* actions, which are already inside the reported total and are
never subtracted. Baseline is clamped at zero, since a negative would only mean
the tariff has drifted from the game. Available as a Scout Board leaderboard, a
sortable `Base/90` column with CSV export, a player‑profile stat, a Social Studio
preset and a card‑builder metric.

**Who takes the bonus at each club** *(Scout Board)* — baseline BPS answers
"who banks BPS without returning"; this answers the question that decides a
transfer: when you take a Brighton defender, *which one* takes the bonus? Bonus
concentrates inside a squad, often on a player you would not guess, and picking
the wrong one costs a couple of points a week all season. Each club's top three
bonus earners with their baseline per 90 underneath, clubs ordered by the bonus
their squad banked in total — so the top of the list also reads as which sides
generate bonus at all. Minimum 270 minutes; players who have left are excluded.

**Scout Board** — a per‑90 shortlist by position with the next **six** fixtures,
heat‑mapped per column and filterable by price cap (the budget‑enabler finder).
Attackers show xG, xA, G+A and DefCon per 90; defenders show starts, attacking
returns, CBIT and clean sheets.

Below it, **Best at every price** is the squad‑building ladder: for the selected
position, the strongest options in each half‑million band, ranked on projected
points over the next 6 fixtures. Bands are derived from the prices actually in
the game, so the ladder stretches to fit each position, and a label covers its
half‑million (£4.5 spans £4.5–£4.9). It answers "who do I buy with the £4.6m I
have left", not "who is the best player".

Then **DefCon by budget** answers the question that actually comes up —
not "who is the best defensive returner" but "who is the best at the money I
have left". Defenders are split into half‑million bands (£4.0m up to £6.0m+)
and ranked inside each band by **hit rate** (how often they clear the threshold
for the +2, real per‑match data from Core Insights where the sample allows,
otherwise a tilde‑marked estimate), alongside actions per start and attacking
returns.

**Player Compare** — up to four players side by side. A metric picker of
twenty counting stats and per‑90 rates (your choice is remembered on the
device and travels in a copied link as `metrics=`), a table view that marks
the best figure in each row, a chart view (small‑multiple bars for counts, a
radar for per‑90 rates once three are chosen), the next five fixtures on the
model difficulty scale, **minutes security** (three‑tier badge) and a share
card. Views live at `?view=table|chart`.

**Team xG** (`/teamxg`, under Football) — each club's expected goals for and
against over any gameweek range, home, away or both, per game or totals, with
finishing (G − xG) and goals saved (xGA − GA) beside them and an attack
against defence scatter. The API has player xG only, so a club's xG in a
match is the sum of its players'; a double gameweek is split by minutes per
fixture from the live `explain`. Players since moved club cannot be placed
and are left out, and the page says how much xG that is.

**Stats** — one tab, two views.

*Leaderboards* (`/leaders`): who leads each stat over any run of gameweeks,
one card per stat (points, goals, assists, xGI, xG, DefCon, clean sheets,
saves, bonus, BPS). Ranges: season, last 5, last 3 or a custom GW range;
totals or per 90; any position; top 5 or top 10. Per 90 only counts players
with a third of the range's minutes and never under 180, so a cameo cannot
top a board. The season reads bootstrap totals; a narrower range sums each
gameweek's live figures through the Heatmap's session store. Saves list
keepers only; DefCon, xG and xGI outfield players; clean sheets GK, DEF, MID.
All state lives in the URL (`/leaders?range=last5&per90=1&pos=3`).

*Heatmap* (`/heatmap`): every player by gameweek on one live stat (points,
minutes, goals, assists, clean sheets, bonus, BPS, xG, xA, xGI, defensive
contributions, ICT, saves, goals conceded). Cells are colour‑scaled from zero
to the largest value in view on a single‑hue ramp with the number always
printed, and a did‑not‑play is dimmed. Filters for position, club, price band
and ownership band plus a name search; rows sort by total, mean or variance
either way, so consistency is a sort away. The gameweek range, metric,
filters and sort all live in the URL (`/heatmap?metric=xg&from=3&to=8`).
Above about 2,000 cells the body draws only the rows in view. Live payloads
are held in memory for the session, a finished gameweek fetched once.

**Manager Season Report** — the season half of the Manager Report, for any
public Team ID (`/gwreport?entry=3500123`, no password; the linked team opens
by default). Free: the rank journey with chip markers, points on the bench
cumulative, team value, captaincy accuracy against the best pick with
hindsight and against the most‑captained player, transfer ROI after hits, and
an ownership profile week by week on today's figures. Pro: chip effectiveness
(what each chip added against the gameweek average), a decision timeline of
the three costliest calls, and an AI‑written narrative reasoned only over the
figures on the page. The share card carries the season figures.

**Team Planner** — the six‑week plan view of the Transfer Planner
(`/planner?view=plan`). One card per upcoming gameweek: the transfers you
intend (out and in, like for like), the captain, and the chip, with the
running projected points, the hit, free transfers before and after, the bank
and the team value. Chips are validated against the history and the rest of
the plan, once per half of the season; a Free Hit reverts the squad the week
after; a Wildcard or Free Hit week charges no hit. Free: one plan, saved on
the device, no account (a reader with no linked team starts from their Squad
Planner draft or a model squad). Pro: named drafts, synced to Supabase when
signed in (`supabase/gwedge_plans.sql`, local until it is applied), and a
side‑by‑side comparison of two drafts.

**Differentials** and the **Injury Monitor** are no longer panels — both were a
filter and a sort over the same player data, so they are lenses on the Players
table (*Differentials* and *Fitness*). Old links still work.

**Price Predictor** — a threshold model estimates each player's **% likelihood
of a price rise/fall tonight** (net transfers vs an ownership‑scaled threshold,
logistic mapping, capped 5–95%, labelled an estimate), with sorted riser/faller
lists; net‑transfer momentum is kept as a secondary signal, plus
**points‑per‑million** best/worst value tables.

The Price Centre upgrade (September 2026) is presentation over the same two
numbers, FPL's own progress figure where it publishes one and the threshold
estimate where it does not. Each row carries a **progress bar** that fills from
the centre toward a rise or a fall, a **countdown** to the next price change
ticks from the schedule the game publishes (`price_change_deadlines`), and a
**Hourly momentum** card shows net transfers per hour over the last 24 hours
with a sparkline per player. A third view, **Price history** (`/prices?view=history`,
`?q=` for a search), lists who rose and who fell day by day, searchable by
player or club. Both the momentum and the history come from our own hourly
record: the push sender (`netlify/functions/push-cron.js`) already reads the
bootstrap every hour, so it writes the last 25 samples of every player's
transfer counts and the changes it sees into `gwedge_push_state`
(`netlify/lib/price-feed.js`), and `netlify/functions/price-feed.js` serves
them at `/api/price-feed`, cached ten minutes. Where the feed is not
configured the panel keeps the game's own figures and says the history is not
recorded yet.

Topped by the **Value board** — the forward‑looking counterpart. Every outfield
player is projected over their next 6 fixtures, then priced against the *median
rate for their own position*: `FAIR` is the price that rate implies and `DIFF`
is the gap, so the panel names both the **underpriced** and — rarer, and more
useful — the **overpriced**. Benchmarking within position is deliberate:
defenders score fewer points per pound than forwards by design, so one
league‑wide rate would brand every defender a bargain.

**Discoverability** (September 2026). Every public route writes its own
title, description, canonical URL and social tags through `seoSync()` in
`index.html`, from the same registries the app routes by (`NAV`,
`PANEL_CONTENT`, `PANEL_PATH`, `PANEL_VIEW`); the canonical is the panel's
public path with no query, and a retired id that names a view (`/methodology`)
keeps its own. `scripts/seo/` reads the same registries at build time
(`npm run build:web`): `www/sitemap.xml` lists every public route and static
page once, `www/robots.txt` allows the site and names the sitemap, and five
content routes (`/methodology`, `/design`, `/glossary`, `/fplbasics`, `/wire`)
get a pre-rendered shell, the whole app with that route's head and copy
already in the HTML, which `netlify.toml` serves at the clean path and the
app hydrates on load. The landing page carries `SoftwareApplication`
structured data and the methodology shell `FAQPage`, built from the landing
FAQ it also shows. `dev/test-seo.mjs` holds all of it together and
`dev/site-check.mjs` checks the deployed sitemap, robots and shells.

**Content and community scaffold** (September 2026, Phase 5 of the brief;
scaffold only, no content written). `content/posts/*.md` becomes
`/blog/<slug>/` at build with an index and an RSS 2.0 feed at
`/blog/feed.xml` (`scripts/blog/`); front matter carries title,
description, date, author, tags and draft, and drafts, underscored files and
future dates stay out. The index and the feed are always written: with no
post the index says the articles are on their way and points at The Wire and
the tools. The Wire, the app's auto-written briefings, moved from `/blog` to
`/wire` to make room (the bare `/blog` redirects to `/blog/`). `SITE_LINKS` in
`index.html` is the one place the Discord invite, the official mini-league's
auto-join code, the contact address and a terms page live: the app renders
them into the sidebar footer and a Community group on the More sheet, and the
build reads the same constant (`scripts/site/links.mjs`) into the landing
footer, the tool pages and the articles. Empty values render nothing.
`dev/test-blog.mjs` covers the renderer, the posts, the feed and the links.

**Tool pages** (`/tools/`, September 2026). Thin, static, indexable pages
generated from the official FPL data and never written by hand: fixture
difficulty by team (`/tools/fixture-difficulty/`, one page per club), price
changes (`/tools/price-changes/`, the latest day from the price feed plus the
gameweek's changes and net transfers), injuries and suspensions
(`/tools/injuries/`, every flagged player with the official news, and who is
one caution from a ban under the vendored ladder) and a page for each of the
top 200 players by points (`/tools/players/<slug>/`). The Tool pages workflow
(`.github/workflows/tool-pages.yml`, 06:20 and 15:20 UTC) runs
`scripts/tools/fetch.mjs`, which reduces the feed to `data/tool-pages.json`
(`scripts/tools/snapshot.mjs`, about 85 KB) and commits it when it changed;
the build renders the pages from that file (`scripts/tools/pages.mjs`,
`scripts/tools/build.mjs`) and adds them to the sitemap. Each page carries
its own title, description, canonical, social tags and structured data, the
app's tokens in dark and light, and links into the live tool in the app.
Until the first snapshot lands the build writes no tool pages and says so.

**Internal linking, and why it is structural rather than decoration.** Four
days after the sitemap went to Search Console, 257 of the 273 URLs read
"Discovered, currently not indexed", and an audit of the built output found
why: exactly one page on the site linked into `/tools/`, and that page was
the empty articles index, which nothing linked to either. The 225 generated
pages were reachable only from the sitemap. A sitemap says a page exists; a
link says it is worth reading, and only the second earns crawl budget.

Three paths now exist and each is asserted by a test, so they cannot rot:

| Path | Where | Guard |
|---|---|---|
| Every built page → `/tools/` | `footerLinks` in `scripts/site/links.mjs`, unconditional (`skipTools` suppresses it on pages carrying their own) | `dev/test-blog.mjs` |
| `/` and every pre-rendered shell → the reference pages | a **static** `<p class="sb-foot-ref">` in `index.html`, plain anchors in the shipped markup | built output |
| Club ↔ club, player ↔ club-mate | `clubStrip` and the club-mates card in `scripts/tools/pages.mjs` | `dev/test-tool-pages.mjs` |

The static row in `index.html` is static on purpose. The links beside it are
written by `renderSiteLinks` at boot, which is fine for a reader and makes a
crawler's only route to 225 pages depend on a script running. Being in the
markup also carries it into all five pre-rendered shells, which are built
from that file.

The honest limit: none of this substitutes for inbound links. A domain
nobody links to is crawled sparingly whatever its sitemap and its internal
structure say.

**Ten Seasons** — the archive is a hub now. *Archive* (free) keeps the
all-time records, the two-career comparison and the daily puzzle. *Season
table* (Pro, `/archive?view=seasons&season=2023-24`) is the season history
layer: a season switcher over the same vendored artefact, every player who
appeared that season as a sortable table (points, minutes, returns, xG where
the era has it, price at first and last appearance), a position filter and a
search (`?pos=`, `?q=`), and a **career card** for any row (`?player=<code>`)
with points by season, totals and the season-by-season line. The player
dossier's *Previous seasons* card shows Pro readers every season the official
API records, with price and points per 90, and links into the career. Source:
the open vaastav dataset (MIT), the same artefact behind the pre-season
priors, rebuilt weekly by the FPL History workflow.

**Set Piece Register** — official written **taker notes** (from `set-piece-notes`)
plus confirmed penalty / direct‑FK / corner order.

**Club Dossier** — every other panel is organised by player or by fixture.
This one is organised by **club**, which is how a large part of the community
thinks in pre‑season: pick a team, work out which end of it is worth buying,
find the cheapest way in.

- **Attack or defence?** Percentile of the club's fitted attack and defence
  ratings within the league. A side that rates far higher going forward is a
  "buy the attack" club — clean sheets are the less reliable route in. Being
  *balanced* is reported differently for a side strong at both ends and one
  weak at both, because those are opposite messages.
- **Home vs away**, from real results rather than the model — the question "are
  they different at home" should be answered by what happened, not by the
  home‑advantage term we fitted. Attack and defence are judged separately,
  since a club can score differently by venue while conceding the same
  everywhere. Below four games at each venue there is no verdict at all.
- **The board** — every asset ranked by projected points with the role that
  earns them: set‑piece duty, defensive‑contribution reliability, **minutes
  security**, and an **out‑of‑position** badge where a player is paid on a
  better tariff than the job he does.
- **Competing for a shirt** — the club's depth at each position, ranked by
  minutes security, marking the places where two players sit close enough
  that the pecking order is unsettled. This is the question the creator
  dossiers spend three cards on per club: *if the first‑choice man is rotated
  or shifts position, who inherits the minutes?* Rotation Risk and the
  planner's rotation chains answer the opposite question — one slot, several
  clubs — so nothing else here covers it.

  It is deliberately **not** modelled as starting slots. The formation a club
  settles on is not in the FPL data, and guessing 3‑4‑2‑1 over 4‑2‑3‑1 changes
  who counts as a starter; the pecking order and where it is contested is the
  useful part either way. Players with no minutes at the club — summer
  signings, academy call‑ups, exactly who a depth question is about — cannot
  be ranked on minutes, so they are **named as unranked rather than dropped**.
- **The run ahead** — the club's own fixture row over the next eight.

The tactical half of the creator dossiers — formation, playing style, "new
manager alert", preseason friendly signals — is editorial and is deliberately
absent. We can't compute it and won't fake it. The same goes for **role
watch** ("great as an advanced ten, avoid in deep midfield"): the API does not
publish where on the pitch a player operates, and a proxy built from xG/xA
variance would be confidently wrong exactly when it mattered — a deep
midfielder on set pieces would read as advanced. The out‑of‑position badge is
the bounded, computable version of that idea.

**Rotation Risk** — start‑rate risk for premium players from actual minutes,
plus **midweek congestion**: the European and cup football the official FPL API
cannot see.

The FPL API describes exactly one competition. A club playing Thursday in the
Europa League before a Sunday fixture is invisible to it, yet that is the
single biggest driver of rotation there is — and by the time `starts` and
`minutes` reflect it, the points are already gone. `/api/euro-fixtures` reads
the Champions / Europa / Conference League and the domestic cups from the open
[FPL‑Core‑Insights](https://github.com/olbauday/FPL-Core-Insights) dataset,
which files each competition by the FPL gameweek its matches fall in and
carries the club's official element team id — so the join needs no name
matching.

Congestion is measured in **days before kickoff**, not fixtures per week,
because what tires a squad is the gap rather than the count: Thursday to Sunday
is punishing, Tuesday to the following Saturday is a normal week's rest. A
match at or inside 3.2 days counts in full, tapering to nothing at six days,
and only matches *before* the fixture count — a cup tie the following Wednesday
tires nobody on the Saturday.

The load is not shared evenly. A manager rests the players already sharing
minutes long before dropping a certain starter, so the same congested week
barely moves a nailed man and lands hard on the squad player. And it suppresses
the **start**, not the appearance: a rested player is on the bench, not out of
the squad, and a good share of him comes on for the last half‑hour, so the start
probability congestion removes is partly returned as a cameo. Expected minutes
fall; expected appearances fall much less.

Unlike start rate, this is a *forward‑looking* signal, so it works from GW1
rather than needing games in the bank. It degrades to nothing: a competition
that has not kicked off yet simply 404s per gameweek and no club is congested —
which is the correct answer in July, not a failure.

### Planner

**Pinned clubs** (Fixtures grid) — star a club in the grid to pin it above the rest (kept on the
device, with a **Pinned** quick filter in the clubs menu); with a squad linked,
each club row shows how many of your players it holds.

**Fixtures** — one horizon, three views. The Fixture Planner, the Points
Planner and the Clean Sheet Matrix were three destinations asking the same
question — what do the coming weeks look like — and answering it at three
levels: the club, the player and the clean sheet. Choosing between them from
the nav meant deciding which level you wanted before seeing any of them. They
are views of one panel now (`FX_VIEWS`, and `PANEL_VIEW` keeps `#points5` and
`#csmatrix` landing on the view they always showed). The three renderers are
unchanged — the hub only decides which one owns the body.

The Clean Sheet view is **not** the grid's Defence lens, despite both printing
a clean‑sheet percentage per club per gameweek, and it is kept rather than
folded in for two reasons: it reads the published model bundle instead of
ratings fitted in the browser, so it still works before a ball is kicked (the
grid answers "Between seasons" then); and it stacks **both** fixtures of a
double gameweek, where the grid's per‑team map keeps one fixture per gameweek
and drops the other.

**View 1 — Fixture grid** — model‑FDR grid (from win odds), expected goals for,
and clean‑sheet odds; plus the upcoming match outlook.

**Every cell shows its lens's projection, not just a colour.** The grid used to
shade a cell by a 1–5 difficulty bucket and print only the opponent — but that
bucket is derived from a projection the model already computed and then threw
away for display. Two fixtures shaded the same "2" can be 1.6 and 2.5 expected
goals, which is the difference between a fixture worth planning around and one
that is not. Each lens now prints its own number with the fixture underneath:
win chance (Overall), expected goals (Attack), clean‑sheet odds (Defence), or
the official 1–5 rating (FPL FDR). The run **Total** is in the same unit —
summed for goals, expected clean sheets and official FDR; *averaged* for win
chance, since summing probabilities would be meaningless. A blank gameweek
reads as a dash, never a zero. Horizon toggles **6 / 10 / 15
gameweeks or the whole Season** (the full remaining‑season grid competitors
paywall — here free, and across four lenses: Overall / Attack / Defence / the
official FPL rating). Teams re‑rank easiest‑run‑first; a purple underline marks
each club’s best run in the window. **Team filter** chips hide/show any club in
the grid (with **All** and, when a team is linked, **My teams** shortcuts).

**View 2 — Points** — the top assets by projected points over the next 5 or 8
gameweeks, filtered by position, with a per‑gameweek breakdown: each cell is the
opponent and the expected points, greener for a bigger projected haul. Ranked
by the horizon total, availability baked in.

**View 3 — Clean sheets** — for every 2026/27 club (from the shared model bundle),
the probability of a clean sheet in each of the next 6 or 10 gameweeks'
fixtures. P(CS) = P(opponent scores 0), read off the same Dixon‑Coles score
grid the season simulator samples (`lgScoreGrid` → `lgCleanSheets`). Rows sort
by average CS% over the window; cells show opponent + H/(a) on a green→red
scale; doubles stack in the cell, blanks show –. Cached per bundle fetch.
Pre‑season the window is GW1–6 of the new season.

**Mini‑Leagues** — every **classic** and **head‑to‑head** league on the
linked entry, plus **your own league**: paste any set of Team IDs and track
them as a group (kept on the device, and on the account when signed in;
`supabase/gwedge_groups.sql`). Classic shows total + rank movement and a
**Gameweek awards** tool (best captain, bench tragedy, differential hero
across the top 10). H2H shows W‑D‑L, points‑for and league points. The
**Detailed** view loads every squad on the page and adds effective ownership
across the league, the captains across the league, this gameweek's transfers,
and for Pro the rival tools: differentials the league has left alone, who is
about to overtake you (and who you catch) on next‑gameweek projections, and
the template overlap of each rival's eleven with yours. A group opens at
`/leagues?league=<id>&type=custom`.

**Chip plan (GW1–19, official FDR)** — chips reset at the halfway point, so
each one is used inside its half or lost. That makes the planning window the
whole half, not the next few gameweeks, and it makes the question a fixture
question. This plan reads the **official FPL difficulty ratings** on each
fixture (`team_h_difficulty` / `team_a_difficulty`) rather than our own match
model — it is the shared language of FPL content, so a plan built on it can be
argued about with anyone.

The two difficulty scales behave differently, and that matters here: ours is
derived from win probability and is close to zero‑sum, so the league mean barely
moves week to week; official FDR rates each opponent on absolute strength, so a
week where the strong sides all play each other genuinely reads as harder.
Ranking gameweeks by mean FDR is therefore meaningful on the official numbers
and misleading on the model ones.

- **Bench Boost** → the easiest week of the half. A bench only pays when the
  fringe players have games worth starting.
- **Free Hit** → the hardest week, or a blank. The week the normal squad is
  worst placed is the week a bespoke XI gains most.
- **Triple Captain** → the softest fixture available to an elite attacker
  (quality‑gated, so it is never a fringe player with a kind draw).
- **Wildcard** → the biggest swing: where the most clubs turn from a hard run
  to an easy one, measured as improvement only, since clubs getting *worse* is a
  reason to have wildcarded already.

**International breaks are read off the calendar**, not hard‑coded. The domestic
season pauses for roughly a fortnight while national teams play, so the gap
between consecutive gameweek deadlines about doubles — a gap of 11+ days marks
the following gameweek as post‑break. Deriving it from `deadline_time` means it
tracks whatever is actually scheduled, every season, with no FIFA‑window list to
maintain, and it copes with a season shifted by a tournament. A midweek round
*shortens* the gap, so the test is one‑sided; GW1 is never flagged, since it
follows the summer.

A break then moves the chips:

- **Wildcard** is favoured — two clear weeks to plan a reshape, with injuries
  picked up on international duty already known. This is the classic wildcard
  window, so a post‑break week wins a close call.
- **Bench Boost** and **Triple Captain** are penalised. Both need players to
  actually start, and the fringe of a squad is exactly who gets rested or
  returns late; the armband is a gamble when news lands after a long flight.
- **Free Hit** is left neutral — the uncertainty cuts both ways.

None of it overrides a blank or a double, which are far stronger signals: a
double gameweek still takes the Bench Boost even straight after a break.

The plan also exposes `rank` — each chip's preference order *before* collisions
are resolved, i.e. what it wanted as distinct from what it got.

**The first few gameweeks discount the Bench Boost.** The reason is structural
rather than evidential: early on the budget goes into the XI and the bench is
deliberately cheap, so boosting four players bought to be cheap — before anyone
knows which of them start — wastes the chip whatever the fixtures look like.
Bench value accumulates over a season, so the penalty decays (GW1 +0.60 FDR
points, GW2 +0.45, GW3 +0.30, GW4 +0.15, nothing from GW5). Unlike the Free Hit
and Wildcard, GW1 is *included* rather than excluded — a GW1 Bench Boost is
usable, just poor — and a week good enough still takes it. A double gameweek
overrides the discount entirely.

**GW2–3 discount the Wildcard.** A wildcard that early is rarely right even
when the fixtures swing there: one or two weeks of football is mostly noise, the
template has not formed, prices have barely moved, and the players you would
chase are the ones who happened to return once. Unlike GW1 this is a heavy
*discount* rather than a ban (GW2 ×0.45, GW3 ×0.70 — another week of evidence is
another week of evidence), so a genuinely broken squad can still out‑score it,
and the card says so when an early week wins anyway.

**GW1 is excluded for the Free Hit and Wildcard.** Transfers are unlimited right
up to the GW1 deadline, so either chip there buys a squad you can already pick
for nothing — playing one burns it for the whole half. Bench Boost and Triple
Captain are unaffected, since they change scoring rather than squad access, and
GW1 remains a legitimate week for both. There is no equivalent restriction at
GW20: the second‑half chips unlock there, but transfers are not unlimited.

**Chips are spread, and held as late as the case allows.** Fixture difficulty is
a static season‑long rating: it is fully known today and learns nothing between
now and GW14. Form, minutes, price moves and who actually starts only exist
later. So where several weeks make effectively the same case, the chip goes to
the **latest** one clear of the others — holding a chip costs nothing, and a call
made in GW14 has thirteen gameweeks of evidence behind it that the same call in
GW4 does not.

Two rules make that work. Chips are kept at least **3 gameweeks apart**
(separation is a *constraint*, not something maximised — maximising distance
would push a chip earlier than it needs to be, spending it to buy no
information), and the Free Hit is additionally kept clear of the Wildcard, since
a Free Hit reverts the squad and throws away the shaping the Wildcard just paid
for. Bench Boost beside a Wildcard is deliberately **not** blocked: wildcarding
into a strong bench and boosting it is a real plan.

The consequence is that on flat fixtures nothing is committed early — the plan
holds all four chips into the back half rather than spending them on noise. Each
pick also carries its `horizon` and an `edge` (how much better the chosen week is
than an average one); picks more than 5 gameweeks out are flagged **pencilled
in**, and when the best week is barely better than average the card says the
fixture case is thin rather than dressing it up. Blanks and doubles are calendar
facts and stay firm regardless.

**The second half runs to a deadline.** GW20–38 is planned by the same engine,
but the back of that window behaves unlike anywhere else because the chips
expire with the season.

- A **Wildcard** buys the gameweeks that *follow* it, and the squad carries on
  past the chip reset at GW20 — only the chips renew, not the team. Its value is
  therefore set by how many gameweeks remain to GW38, not by which half it sits
  in, and it tapers to nothing over the final six (GW32 full value, GW35 half,
  GW38 none). A GW37 wildcard reshapes a team for two matches. The first half is
  untouched, since nineteen‑plus weeks always remain there.
- **Bench Boost** and **Triple Captain** are marked down in the last two
  gameweeks. Sides with nothing left to play for rest players, and a chip that
  needs eleven or fifteen specific players to start is a poor bet.
- **Free Hit** is deliberately unaffected — you pick a fresh XI that week and
  can simply avoid the clubs on the beach.

A blank or double still outranks all of it: a GW38 double gameweek takes the
Bench Boost, and that is asserted.

**A gameweek needs enough clubs to be a gameweek.** An FPL XI is eleven players
with at most three per club, so at least **four clubs** must have a fixture
before a week is playable at all. Below that it is not a blank gameweek, it is
missing fixture data — and a "gameweek" where every club blanks is not a
gameweek. Such weeks are dropped from the plan entirely, rather than being
offered as the ultimate Free Hit, which is exactly what an unguarded blank count
produced.

Blanks and doubles override the difficulty read when the calendar has them.
Chips are assigned in order of how **constrained** they are, not how valuable —
a blank pins Free Hit to a week, the swing pins the Wildcard, while the armband
is happy with any soft fixture — and each walks its own ranked list to take the
best week still free, so one chip can never silently drop out. The window rolls
to GW20–38 automatically once the second‑half chip set is live.

Official FDR is a season‑long rating of the opponent: it knows nothing about
form, injuries or a new manager, and the card says so.

**The squad rules come from the game, not from us.** Squad shape, budget and
the per‑club cap are FPL's to change, and FPL publishes them — so the app reads
them rather than assuming. `bootstrap-static.game_settings` carries
`squad_squadsize`, `squad_squadplay`, `squad_team_limit`, `squad_total_spend`,
`transfers_sell_on_fee` and `ui_currency_multiplier`; each `element_types` entry
carries `squad_select` (how many of that position make a 15) and
`squad_min_play` / `squad_max_play` (the legal formations). No extra request is
needed — it all ships inside the bootstrap the app already loads.

The optimiser, the social cards and the money formatter all read from that
rulebook, and the minimum clubs needed for a playable gameweek is *derived*
(⌈XI ÷ club cap⌉ = 4) rather than asserted. A hard‑coded constant does not fail
loudly when a rule moves; it quietly makes every number downstream wrong for a
whole season, which is exactly what happened across the game when the
free‑transfer cap went from two to five.

It degrades field by field: a missing or nonsensical value falls back to
today's rulebook rather than taking the whole block down, and a squad shape
that does not add up to the stated squad size is rejected outright — half‑stale
data is worse than none. Two rules are deliberately **not** read: the
free‑transfer cap and the 4‑point hit are not published anywhere in the API, and
mapping them onto a field whose meaning cannot be confirmed would be worse than
an honest constant.

**Transfers and chips are one plan, not two.** A transfer strategy computed
independently of the chips gives the wrong instruction: it says "fix your
flagged defender" in the week a wildcard is about to rebuild him for nothing.
A chip plan that ignores transfers gives an unplayable one: a Bench Boost in a
week you had no route to making the bench ready for. So there is a single
engine, surfaced in two layers on top of the plan above.

**Transfer runway** — what to do about the *next* chip. `deadWeight()` ranks
what in the squad is not earning its place: flagged out, suspended or gone, or
at most 50% to play (serious); a doubt, or a player with real minutes and no
starts (moderate); a starter who never finishes, under 55 minutes a start
(minor). `transferRunway()` reads that against the plan. A **rebuild** chip
(Wildcard, Free Hit) within three gameweeks means *carry* — bank the transfers
and stop paying to fix what the chip fixes free. Further out than that, the
damage costs more than a hit would, so fix the serious problems now. A **bench**
chip (Bench Boost, Triple Captain) is the opposite instruction entirely: it
multiplies the squad you have rather than replacing it, so the run‑up is for
clearing problems, never for saving transfers you will not spend.

**Transfer ledger** — the same plan walked forwards, one row per gameweek from
now to the last chip, showing what is in the bank at that deadline and whether
the week banks, spends or plays a chip. The free‑transfer balance is
**reconstructed from your own transfer history** rather than requiring an
authenticated `my-team` call: every gameweek grants one, the bank caps at five,
GW1 is unlimited so nothing comes out of it, and a Wildcard or Free Hit leaves
the balance untouched — which is precisely why arriving at one with a stack is
worth planning for. A bench chip week spends from the bank like any other.

The ledger exists to make the stack legible. Five banked transfers is a
mini‑wildcard you did not have to play a chip for, so banking is part of the
chip plan rather than doing nothing — but only up to the cap, past which the
weekly grant is silently lost, and the card names the weeks where that happens.
It assumes no hits, and says so.

**Chip Strategy** — chips used/available and the best gameweeks to play each,
AI‑assisted. Includes a **Fixture‑swing gameweek ranking** (`gwSwing`): every
gameweek in the next ~19 ranked by fixture difficulty for the teams people own
(ownership‑weighted, from the fitted match model, not a static grid), calling
out the easiest weeks for Bench Boost / Triple Captain and the toughest (owned
sides clashing) for a Free Hit. The weighting matters — a plain league average
barely moves because every match has a favourite and an underdog. Team‑agnostic,
so it shows before a team is linked and pre‑season.

**Manager Report** (season review)
- KPI tiles: best GW, average, bench points wasted, green arrows / hits.
- Season shape: best rank, consistency (std dev), best green‑arrow run, above‑average rate.
- **Points‑by‑gameweek** chart (green vs each week's average).
- **Overall‑rank trajectory** chart (log scale, chip markers).
- **Chip returns** breakdown.
- On‑demand **Captain Analysis** (accuracy vs optimal, points missed, most‑captained).
- On‑demand **Transfer ROI** (net points swing per move since made, hit efficiency).

**Watchlist** — saved players (synced to account when signed in).

**Alerts** — price‑change / injury / deadline reminders and **model‑watch** alerts
(when the model's view of a player shifts). Optional push notifications.

Push splits in two. `push-cron.js` runs hourly around the deadline: price
moves, fitness flags, suspension risk, the deadline itself. `push-live.js`
runs every two minutes while a gameweek is in play and alerts on your own XI:
goals and assists, the defensive +2, bonus movement, a player substituted
(opt-in) and a captain missing from the confirmed XI (opt-in).

Three things about the in-play feed are harder than they look, and all three
are handled in `netlify/lib/live-events.js`:

- **A goal is not a fact when it appears.** VAR can take it back and the feed
  carries no "under review" flag, so a new goal or assist is held briefly
  before it counts. One chalked off inside that window is never sent. One
  taken away after it was sent produces a **correction** alert, which follows
  the scorer preference rather than carrying a switch of its own.
- **`finished` is not the final whistle.** FPL leaves it false until bonus is
  confirmed, which can lag by hours. Scope follows `finished_provisional`
  instead, keeping a finished fixture a few minutes longer so the last bonus
  movement still goes out.
- **There is no substitution event at all.** A player off the pitch is visible
  only as minutes that stopped advancing while the match clock ran on. Read
  from `explain[]` so a double gameweek is counted per fixture, not as one
  total, and deliberately slow to fire: a wrong "he is off" costs more than a
  late one.

### Match Centre

**Match Centre** (panel id `results`, path `/matchday`) — one fixture list, three points in time. Results, Match Forecasts
and Projected XI were three destinations reading the same fixtures before,
during and after: what the model expected, who was likely to start it, and what
actually happened. You want those within one move of each other — the pre‑match
view is only interesting next to the result, and the projected XI is the thing
you check between the two. They are views of one panel now (`MC_VIEWS`), the
three renderers unchanged, and `#matchforecast` and `#lineups` still land on the
view they always showed. The panel id stays `results` for the deep links, the
bottom bar and the `g m` chord.

- **Results** — every match of the gameweek: scorers, cards, saves, defensive
  contributions and the bonus race, with your players flagged and the model's
  pre‑match view graded against what happened. Pages between gameweeks in
  place; this is the view the 45s live poll refreshes (`LIVE_REFRESH`), and
  only this one — re‑running the forecasts or the projected XI every 45 seconds
  would be work for nothing.
- **Forecasts** — model win/draw/loss and expected goals per fixture, any
  matchday. Pro adds BTTS, over/under 2.5 and the most likely scorelines.
- **Line‑ups** — a data‑driven estimate of each club's likely starting XI from
  starts, minutes and availability. An estimate from the numbers, not team news.

**Title Race**, **Club Dossier** (documented under Planner above) and **Team
Form** stay their own panels rather than becoming views here. They are
season‑level reference you browse, not matchday views you flick between, and
folding six things into one panel because they share an area would be tidying
rather than merging.

---

### Exact plan (Pro)

Under the 3-GW plan in the Transfer Planner. The beam search's problem,
stated as a mixed-integer programme (`milpPlanLP`) and solved by HiGHS
(`vendor/highs.js` + `highs.wasm`, MIT) in a Web Worker
(`lib/highs-worker.js`), so a long solve never freezes the page. The 3.5 MB
engine is fetched on the first tap only, never with the app. The Content
Security Policy carries `'wasm-unsafe-eval'` for it.

- **3 gameweeks**: the beam's own problem, discounted 0.9 a week, solved to
  proof. It also counts the captain, which the beam leaves out.
- **8 gameweeks, undiscounted**: the horizon the beam cannot search; over
  eight weeks every discount tested lost points (`dev/fit-decay.mjs`).
  Stops at 10 seconds or 0.5% of the bound and says which.

Both solvers are replayed on one yardstick (`planValuer().scorePlan`).
`dev/test-milp.mjs` checks every exact plan is legal week by week, its hits
match the free transfers, and it never scores below the beam. On seeded
leagues the beam is already optimal at three weeks most of the time; the
exact plan wins clearly over eight (196.6 vs 193.7 in the test league).

### Club loyalty and squad screenshots (free)

- **Club loyalty** (Manager Report, on demand): reads the favourite club
  FPL stores on the team, then every finished gameweek's picks and points.
  Points per start for that club's players against the rest of your
  starters (captain counted once), their share of your starts against the
  club's share of all ownership, and what those starts would have scored at
  your other picks' rate. Silent below eight starts. `clubBias`,
  `dev/test-clubbias.mjs`.
- **From a screenshot** (Squad Planner, signed in): a team screenshot is
  shrunk on the device, Claude Opus 5.5 reads the names into strict JSON
  (`ai.js`, task `scan`, inside the daily AI quota), `matchScan` finds each
  in the live player list (display name, then surname or full name, by club
  and position, accents ignored, no player twice), and nothing loads until
  the manager confirms. `dev/test-scan.mjs`.

### Start chance and your team news (Pro)

The learned minutes model (§4) drives every projection for everyone. Pro is
the view of it, and the note that overrides it:

- **Start chance** on the player card: P(start), P(60+ minutes) and P(plays
  at all) for the next game, with the reasons in words (his last game, his
  recent run, his season, an FPL flag, a congested week). The same numbers
  sit on **My Squad** as a list of all fifteen, riskiest first, and as the
  **Start%** column in the Players table's Rotation lens (season totals, as
  the table does not fetch every player's recent games).
- **Your team news**: mark a player **out** (until a date, or until cleared)
  or **benched** (lost his place). Out zeroes him. Benched takes the
  manager at their word (10% doubt that the news is wrong) and uses what
  history can measure: a dropped regular who does not start still comes on
  54.9% of the time. Notes save on the device and,
  for a signed-in Pro reader, to `gwedge_overrides` (Supabase, RLS, one row
  per player per season), newest note winning across devices, a clear
  included. They change only their owner's projections: the public model
  record, the prediction logger and the MCP tools never read them.

Free readers see both blurred behind the Pro strip. Tests:
`dev/test-overrides.mjs`, `dev/backtest-minutes.mjs`.

## 4. The model

### Team‑strength engine (`plsim*` in `index.html`, mirrors the Plsimulator repo)
- **Poisson** goal model with a **Dixon‑Coles** low‑score correction.
- Constants: home base **1.62**, away base **1.32** goals; DC **rho ≈ −0.0855**;
  Bayesian prior weight 8; 24 fitting iterations; per‑club home advantage.
- On every load it re‑fits attack/defence multipliers on the season's finished
  fixtures from the live API (falls back to offline‑fitted priors early season).
- Offline calibration (Plsimulator repo) fits on ~1,864 PL + Championship
  results 2024‑27 with exponential date‑decay (250‑day half‑life) and an
  xG‑blended target (α·xG + (1−α)·goals). A promoted‑team prior is estimated from
  history. Outputs: per‑fixture expected goals, clean‑sheet odds, 3+‑goal odds,
  win probability, and a 1–5 model FDR.
- **Validation:** walk‑forward RPS ≈ **0.2123** (vs de‑vigged Pinnacle market
  ≈ 0.1994) — competitive with the bookmaker and ahead of a uniform baseline.
- **Market odds (P12, October 2026).** Where bookmakers have priced a fixture,
  usually the next gameweek, its goal rates come from the market instead:
  `/api/match-odds` (football-data.co.uk, refreshed before each round) gives
  the average home, draw, away and over 2.5 chances, and `mktImplied` finds the
  goal rates whose Dixon-Coles grid reproduces them. `plsimMatch` prefers those
  rates; fixtures with no price keep the fit. The prediction logger and the MCP
  tools load the same odds, so the public record grades what the app shows.
  Backtest: result RPS −0.0063 and clean-sheet Brier −0.0033 over 1,140 matches,
  both clear of the noise (`docs/MODELLING.md`).
- **Scoreline grid.** Every Match outlook row opens to a 6 × 6 table of likely
  scores, each cell labelled with its chance and the most likely score outlined.

### Player expected points (`xP`, `nativeXP`)
- `xP` blends the FPL `ep_next` estimate with a **native** model:
  minutes × expected goal involvement per 90 × fixture strength, plus
  clean‑sheet points from the match model, scaled by chance‑of‑playing.
- **Native model validation:** on real historical returns, appearance‑conditional
  MAE **2.08** vs 2.37 for a 3‑GW form baseline and 2.18 for season PPG
  (`dev/backtest-vaastav.mjs`); walk‑forward against a mis‑specified generator,
  MAE **2.38** vs 2.79 form and 2.58 PPG (`dev/backtest-season.mjs`). See
  `docs/MODELLING.md` for the full breakdown by outcome band.
- `horizonXP` sums `fixtureXP` over the next N fixtures — the currency for the
  Transfer Solver, replacement finder and Fixture Planner. Availability is
  applied once, inside `fixtureXP`, on whichever branch it takes.
- **Playing‑style vectors:** per‑90 xG, xA, threat, creativity, influence, shots,
  defensive actions — z‑scored within position; cosine similarity powers the
  style‑twin and "closest style" transfer mode.
- **Learned minutes model** (`minutesModel`, P9) — P(start), P(appear) and
  P(60+) from three logistic regressions fitted on three real seasons and
  graded on a fourth (`dev/fit-minutes.mjs`, `dev/backtest-minutes.mjs`).
  Flags, congestion and a Pro manager's own override apply on top. See
  `docs/MODELLING.md`, "Minutes: a learned model".
- **Minutes security** (`minutesSecurity`) — a pure 0–100 score: 65% starts
  share + 35% minutes share, scaled by availability (status flag +
  chance‑of‑playing). Tiers: **secure ≥75 / watch 50–74 / risky <50**. The same
  score drives the Projected XI panel and is surfaced as a badge in the
  Pre‑season Draft pool and squad cards, a Player Compare row, and the
  player‑detail modal. Pre‑season it reads from last season's starts/minutes
  (labelled as such).

- **Goalkeeper shot‑stopping** (`goals_prevented`, from Core Insights §5): a
  bounded term adds ~1 point per goal prevented per 90 (post‑shot xG faced minus
  goals conceded) that the fixed saves / concede / clean‑sheet terms cannot see.
  Guarded by `el._ci`, so it is inert without the mirror. Coefficient set from a
  seeded Monte‑Carlo (`dev/model-validate.mjs`): it cuts synthetic GK MAE ~43%
  and pulls the projection for elite and leaky keepers back toward truth.

> Discipline note: the validated `nativeXP` formula is deliberately **not**
> silently re‑wired when new fields (xGI/xGC) are surfaced — those are shown as
> stats and only folded into the projection after a backtest that beats the
> current model. The goalkeeper `goals_prevented` term above followed exactly
> that rule: surfaced first, then wired in only once `dev/model-validate.mjs`
> showed it helps (and the change is a no‑op when the mirror is absent).

---

### Graded against other models (record page)

`/record/` has a "The players most managers own" section: top ten points,
order, average miss and bias for players owned by 5% or more before the
deadline, against recent form and a flat 2 points. It reads `season.owned` in
`record.json` and stays hidden if that is missing.

`/record/` has an "Against other models" section, hidden until
`data/rival-grades.json` holds a graded gameweek. A scheduled Claude
session (the only place the Scoutics and fplcopilot connectors work) saves
each rival's expected points inside the 36 hours before the deadline, in
the private repo `gameweek-edge-rivals`. After the gameweek is settled,
`scripts/rivals/run.mjs grade` scores ours (the ledger's frozen universe)
and theirs on the same players against FPL points, and writes totals only
to the public file, under the letters A and B. Logic and adapters live in
`scripts/rivals/lib.mjs`, tests in `dev/test-rival-models.mjs`.

The same session runs two private checks that change nothing: penalty
takers and strong price calls against fplcopilot (`run.mjs check`), and
our next Fantasy EFL picks against Football Charts match probabilities
(`run.mjs efl`). Both reports stay in the private repo.

## 5. Data sources — official FPL API

All calls go through the Netlify proxy (`/api/fpl/*` → `functions/fpl.js`), which
whitelists endpoints, adds a browser‑like User‑Agent, returns CORS headers and
edge‑caches slow data (never live data).

| Endpoint | Client loader | Used for |
|---|---|---|
| `bootstrap-static` | `loadBootstrap` (12h) | teams, players, events, types |
| `fixtures` | `loadFixtures` (10m) | all fixtures + live stats |
| `entry/{id}` | `loadEntry` | manager summary |
| `entry/{id}/history` | `loadHistory` | season history + chips |
| `entry/{id}/event/{gw}/picks` | `loadPicks` | squad picks |
| `entry/{id}/transfers` | `loadTransfers` (3m) | transfer log (ROI) |
| `element-summary/{id}` | `loadSummary` (10m) | per‑GW history, splits, seasons |
| `event/{gw}/live` | `loadLive` | live points, BPS, bonus, explain |
| `event-status` | `loadEventStatus` | bonus‑added / confirmation |
| `dream-team/{gw}` | `loadDreamTeam` (10m) | Team of the Week |
| `set-piece-notes` | `loadSetPieceNotes` (6h) | official taker notes |
| `leagues-classic/{id}/standings` | `loadStandings` | classic leagues + awards |
| `leagues-h2h/{id}/standings` | `loadH2HStandings` | head‑to‑head leagues |

**Official CDN assets** (no proxy): club crests
`resources.premierleague.com/premierleague/badges/50/t{code}.png` and player
photos `.../photos/players/110x140/p{photo}.png`, with graceful colour‑tile /
kit‑shirt fallbacks.

**Not yet used (authenticated‑only):** `my-team/{id}` (exact selling price, free‑
transfer count) — needs FPL login, out of scope for the public proxy.

### Advanced stats — FPL Core Insights (secondary source)

The official API carries xGI/xGC but not the deeper Opta‑like numbers. We layer
those in from the open **[FPL Core Insights](https://github.com/olbauday/FPL-Core-Insights)**
dataset (used freely with attribution), aligned by the official FPL element id:

- A scheduled function (`netlify/functions/core-insights.js`, twice daily) pulls
  the per‑match `playermatchstats` files, aggregates them per player over the
  season, and upserts a compact row into `gwedge_core_insights` (service‑role,
  RLS‑locked, like `gwedge_predictions`). Pre‑season it targets last season —
  the right prior for GW1.
- `core-insights-data.js` serves that table as compact JSON at
  `/api/core-insights`; the client merges it onto player objects in `boot()`
  (`el._ci`). **Everything is guarded by the presence of `_ci`**, so with the
  mirror unconfigured or unreachable the app behaves exactly as before.
- Headline field: goalkeeper **`goals_prevented`** (post‑shot xG faced minus
  goals conceded — shot‑stopping above expectation), which feeds `nativeXP`
  (see §4). Also surfaced in the player‑detail modal: non‑penalty xG, xGOT,
  big chances missed, chances created and touches in the box.
- **DefCon hit rate** (`defcon_hit_rate`, `defcon_per_start`): the per‑match
  fraction of starts (≥60 mins) a player clears the defensive‑contribution
  threshold (DEF 10 CBIT, MID/FWD 12 CBIRT) for the +2 — a *consistency* metric
  the official API cannot give (no per‑match breakdown). Surfaced on the
  Differentials **DefCon picks** table (ranked by hit rate, with a per‑start
  actions column) and the player modal; the aggregator joins `players.csv` for
  the position‑specific threshold. Where the mirror is absent the Differentials
  table falls back to a model estimate of the hit rate (prefixed `~`).
- No new env vars — reuses `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`.

---

## 6. AI assistant (hybrid)

- **Local grounding engine** (free, no key): answers captaincy, transfer,
  differential, value, defence and fixture questions **from the app's own model
  outputs** (xP, fixtures, value, ownership, style). Deterministic, private,
  ships out of the box. It is the floor for **Ask the Scout** and runs whenever
  no LLM key is set or the network drops.
- **LLM layer** (optional): a serverless function `functions/ai.js` calls an LLM
  when `ANTHROPIC_API_KEY` is set in the Netlify environment, for conversational
  replies and richer reports. Without a key, features degrade to the local engine
  / a "needs setup" state rather than breaking.
- **AI tasks** routed through the shared `runAI` runner and `/api/ai`:
  `digest`, `review`, `scout`, `player`, `chips`, `rival`, `transfers`, `draft`
  (pre‑season squad diagnosis), and the conversational `ask`. Results are cached
  per gameweek where sensible; Pro‑gated buttons control cost on free panels.

---

## 7. Architecture

- **Front end:** one self‑contained `index.html` (vanilla JS, no framework). A
  `NAV` model defines areas/panels; a `WIRED` registry maps each panel id to an
  async `hydrate*` function that fetches live data and renders. `PANEL_CONTENT`
  holds descriptions/layouts.
- **Serverless (Netlify Functions):** `fpl` (FPL proxy), `ai` (LLM),
  `checkout` / `portal` / `stripe-webhook` (billing), `push-key` /
  `push-subscribe` / `push-unsubscribe` / `push-cron` / `push-live` (web push),
  `mcp` (the MCP server).
- **URL state (`index.html`, `URL STATE` block):** the path names the panel
  and the query string names its state: `?view=` for the tab inside a hub,
  then each view's own keys (sort, filters, gameweek, players, league …).
  Hydrators read their keys through `urlPick` on entry and write them back
  through `setUrlState` at every change, so a copied address reopens the
  same view. Tab changes are history entries; scroll restores on back and
  forward. The pure helpers are unit-tested in `dev/test-core.mjs`; the
  browser behaviour is covered by the `dev/smoke.mjs` run and the routing
  cases in `dev/test-simplenav.mjs`. See `DESIGN.md` → Routing.
- **Routing (`netlify.toml`):** `/api/fpl/*`, `/api/ai`, `/api/checkout`,
  `/api/portal`, `/api/stripe-webhook`, `/api/push-*`; `/welcome` → landing page.
  Build command `npm run build:web`, publish dir `www`.
- **Caching:** in‑memory + `localStorage` (`cached()` with per‑key TTLs) on the
  client; edge cache on the proxy (5 min for slow data, never for live).
- **PWA / native:** `manifest.webmanifest`, service worker `sw.js`, Capacitor
  iOS wrapper (`capacitor.config.json`, `ios/`) reusing the same functions via
  an absolute base URL. Native bridge `native.js` (haptics etc.), no‑op on web.
- **Auth/sync:** optional Supabase accounts (`auth.js`) — Manager ID, tier,
  watchlist and rivals sync across devices via `gwedge_*` tables.

---

## 8. Design system / UI components

- **Brand:** deep pitch‑green gradient system, light/dark theme (theme‑aware,
  persisted), rounded surfaces, KPI accent tiles.
- **Pitch graphic:** striped turf + crisp non‑scaling‑stroke SVG markings;
  player tokens are real photo cutouts + club crest + stacked name/points bars,
  captain ring/armband; graceful kit‑shirt fallback. Reused by My Squad, Scout
  Team of the Week and The Wire Dream Team.
- **Tables:** `dlTable` ranked lists (clickable to the profile), the Player List
  `ptable` (sticky header + first column), fixture FDR grid.
- **Cards:** player photo cards (`plc`), KPI tiles (`kpi`), stat grids.
- **Charts:** inline SVG — points‑by‑GW bars, rank‑trajectory line/area,
  form sparkline, mini bar/line charts.
- **Feedback:** skeleton loaders, empty/error state boxes, toasts, haptics.

---

## 9. Accounts, tiers & owner access

- **Free vs Pro:** tier stored in `ge-tier` (`free`/`pro`); Pro unlocks the
  gated panels and AI buttons. Billing via Stripe checkout/portal; tier syncs
  to the Supabase profile.
- **Owner access:** an allowlist (SHA‑256 of the owner's email, no plaintext) is
  checked after Supabase sign‑in; a match upgrades the account to Pro locally +
  in the cloud and shows "Owner — full access". Gated behind real auth, so it is
  not a shared secret.
- **Instant per‑device unlock:** `localStorage.setItem('ge-tier','pro')` then
  reload.

---

## 10. Known gaps & roadmap

From the competitive review (FPL Core, fplreview, fpl.team, FPL Pulse, LiveFPL,
Premier Fantasy Tools, Fantasy Football Hub/Fix):

- **Shipped differentiators:** fitted model xP, hybrid AI scout, deep player
  stats + full sortable list, transfer solver, live bonus projector, DefCon,
  auto blog, Team of the Week, H2H.
- **Possible next steps:**
  - ~~Full MILP transfer optimiser~~ shipped (Pro): **Exact plan** in the Transfer Planner, HiGHS in a Web Worker, 3 or 8 gameweeks, captain included. See §3 and `dev/test-milp.mjs`.
  - Authenticated `my-team` integration for exact selling price (the free‑transfer
    balance is already reconstructed from transfer history — see Transfer ledger).
  - Native push depth (fpl.team / LiveFPL parity).
  - Editorial expansion of The Wire; column presets on the Player List.
  - Extend the photo‑token treatment to EO/Template/Rival lists and DefCon feed.
  - Reddit/sentiment or ownership‑trend signals.

- **Shipped from this review (open‑source data ingestion):**
  - **FPL Core Insights** advanced‑stats mirror — goalkeeper `goals_prevented`
    now sharpens `nativeXP`; non‑penalty xG / xGOT / big chances surfaced in the
    player modal (see §5).
  - **vaastav real‑actuals backtest** — `dev/backtest-vaastav.mjs` grades the
    shipping model against a real historical season (MIT‑licensed dataset)
    instead of only the synthetic generator, so validation is no longer purely
    a simulation study (see docs/MODELLING.md).

---

## Appendix A — localStorage keys

| Key | Purpose |
|---|---|
| `ge-mid` | linked FPL Manager ID |
| `ge-tier` | `free` / `pro` |
| `ge-theme` | light / dark preference |
| `ge-visited` | this device has seen the app; the front door in the head of `index.html` sends anyone without it to `/welcome`, once |
| `ge-watch` | watchlist player ids |
| `ge-draft-v1` | saved pre‑season draft (player ids) |
| `ge-rivals` | rival manager ids |
| `ge-overrides` | Pro: your own team-news notes per player for the season (`out` / `benched` / `clear`, optional date); synced to `gwedge_overrides` when signed in |
| `ge-alert-prefs` | alert toggles |
| `ge-journey-{gw}` | "plan my week" progress |
| `ge-modelwatch` | last model snapshot for change alerts |
| `ge-api-base` | override API base (native/testing) |
| `ge-c-*` | cached API responses (per‑key TTL) |
| `ge-consent` | the analytics choice: `yes`, `no`, or absent for unasked |
| `ge-anon` | analytics identifier. **Written only after consent**, deleted on withdrawal |
| `ge-src` | marketing attribution tag. Same rule: held in memory until consent, deleted on withdrawal |

### Which of these need consent, and why

PECR regulation 6 is about storing information on someone's device. It is not
about cookies, and it is not about who receives the data, so "first party" and
"localStorage rather than a cookie" are both beside the point. The ICO is
explicit that first-party analytics are not exempt.

The line drawn in `index.html`, above `anonId()`:

| Needs consent | Strictly necessary, written freely |
|---|---|
| `ge-anon`, `ge-src` | settings the reader chose (`ge-theme`, `ge-mode`, `ge-density`) |
| | the service itself (`ge-mid`, `ge-watch`, `ge-rivals`, `ge-tier`, `ge-alert-prefs`) |
| | a cache of the same data (`ge-c-*`) |
| | which first run to show (`ge-visited`, `ge-onboard`) |
| | `ge-consent`, because storing a preference not to be tracked cannot itself require consent |

Nothing is written and no event is sent until the reader answers the bar, and
no answer means no. Withdrawal sits beside the display mode in Account &
settings, and it deletes the identifiers rather than merely muting the sends,
because withdrawal has to be as easy as consent and has to undo something.

`dev/test-core.mjs` asserts the storage rule over a stub, reading the key list
rather than trusting a return value. `dev/test-ui.mjs` asserts in a real
browser that no `/api/track` request goes out before a choice, that the two
answers are the same height so neither is the quiet one, and that a decline
survives a reload.

## Appendix B — File layout (web)

```
index.html                     the entire app (UI, model, panels)
landing.html                   marketing page (/welcome)
native.js / auth.js            native bridge / Supabase client
sw.js  manifest.webmanifest    PWA
netlify.toml                   routing + build config
netlify/functions/
  fpl.js        FPL API proxy (endpoint allowlist)
  ai.js         LLM endpoint (ANTHROPIC_API_KEY)
  checkout.js portal.js stripe-webhook.js   billing
  push-key.js push-subscribe.js push-unsubscribe.js  web push
  push-cron.js  hourly alerts      push-live.js  in-play alerts
  mcp.js        MCP server (POST /api/mcp)
netlify/lib/
  live-events.js  in-play reading: fixture scope, VAR hold, substitutions
  price-feed.js   hourly transfer samples   suspension.js  the card ladder
  mcp.js          the MCP wire protocol, without the SDK
ios/  capacitor.config.json    iOS wrapper
dev/
  mock_fpl.py                  offline mock FPL API + static server
  smoke.mjs                    headless all-panels smoke test
CONTRIBUTING.md                local setup, recipes, conventions
docs/FEATURES.md               this document
```

## Appendix C — Panel → hydrate function

Every panel id maps to an async `hydrate*` renderer in `index.html` via the
`WIRED` registry (e.g. `allplayers → hydrateAllPlayers`, `bonus →
hydrateBonus`, `gwhistory → hydrateGwhistory`). The player‑detail modal
(`openPlayer`) and Transfer Solver (`solvePlan`/`renderSolver`) are shared across
panels.

---

*Generated from the live source. Update this file whenever panels, endpoints or
the model change so it stays the build‑and‑improve reference.*

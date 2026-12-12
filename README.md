# Gameweek Edge

The calm, clear companion that gives fantasy managers a measurable edge. A single-file web app (`index.html`, vanilla JS) that runs three ways from one codebase:

- **Web app / PWA** — installable on phones from the browser (this is the no-Mac way onto an iPhone).
- **iOS app** — the same app wrapped natively with Capacitor (see [`README_MOBILE.md`](README_MOBILE.md)).
- **Live data** — pulled from the official game APIs through Netlify serverless proxies.

## Data-integration (enrichment) layer

`GET /api/enrich` combines the official FPL feed with external providers into
one canonical response — availability and injury flags, predicted-line-up
signals, fixture context, news and optional third-party recommendations, each
with its own provenance, timestamp and staleness. It is **read-only**.

It works with **no credentials**: the official FPL feed and football-data.org
are already proxied by this site, and those two are the only sources this
README vouches for. Further provider adapters exist in the code but are
switched off and unverified; they are listed, with that status, under
*Adapters not verified against a live endpoint* in
[docs/ENRICHMENT.md](docs/ENRICHMENT.md).

```bash
npm run enrich -- --health                       # what is configured
npm run enrich -- --gameweek 1 --include-news    # a read-only enrichment
```

Official FPL values are authoritative and never overwritten; external
disagreements are recorded, not applied. Predicted line-ups and third-party
recommendations are informational and uncertain.

Full documentation, configuration and licensing notes: **[docs/ENRICHMENT.md](docs/ENRICHMENT.md)**.

## Two games, one site

| App | Route | Game | Source |
|---|---|---|---|
| Gameweek Edge | `/` | Fantasy Premier League | `index.html` |
| Fantasy EFL | `/fantasy-efl/` | Official Fantasy EFL — Championship, League One, League Two | [`efl/`](efl/README.md) |

Each has its own name and its own identity — Gameweek Edge is pitch green and
daytime, Fantasy EFL is indigo with a three-stripe division motif — and both
ship from one deployment.

They are one Netlify site on purpose, not for tidiness. Supabase persists the
session in `localStorage`, which is **scoped per origin** — so on two domains
a user would sign in twice, and a Pro subscription bought on one would look
absent on the other. Same origin makes *one account, one subscription, every
game* true in the browser rather than only in the database.

> **Euro Matchday Edge (`/euro/`) has been removed.** It played UEFA
> Champions League Fantasy on the same model. UEFA's Fantasy feeds return
> **403 to any server-side client** — measured from two independent networks,
> under a plain client, the game's own `Referer` and a browser User-Agent
> alike — so the one thing that app existed to do, project player points,
> could not be fed without inventing the players. `/euro/*` and `/api/ucl/*`
> now redirect to `/`.

**Fantasy EFL does not share the FPL model.** That game has no budget, no
player prices, no transfers and no price changes, so the FPL optimiser and its
cost-aware projections have nothing to say about it; extracting them would
mean shipping 45kB of code to answer questions the game does not ask. It
carries its own three small weighted models in `efl/app/assets/model.js`
instead. It is also **six real HTML pages** rather than one shell, so each
route has a genuine title, description, canonical URL and set of internal
links before any JavaScript runs.

Fantasy EFL reads the **official game's own public feed** — clubs, players,
fixtures, real club ownership and the game's own difficulty ratings, with no
API key and no account, proxied at `/api/efl/*` by `netlify/functions/efl.js`.
Its scoring tariff is implemented and **verified against 83,698 real
player-round records** (99.99% exact), and the model's weights come from
measured correlations on that dataset rather than from intuition — minutes
outweigh form, and the forward is the worst-scoring position in the game.

> ✅ **Verified answering on 11 August 2026** — `/api/efl/health` returned
> HTTP 200 with every expected field present on all three documents: 72 clubs,
> 3,432 players, 42 rounds. It shipped before that was known, because
> `fantasy.efl.com` is blocked by this environment's egress proxy; a CI run
> from a machine that can reach it settled the question. **The shape guard
> stays regardless** — a feed that answers correctly today can change
> tomorrow, so a mismatch still produces a **named error saying which document
> and what actually arrived**, never a page of plausible wrong numbers, and
> there is still no silent fallback to invented data.
> **[`/api/efl/health`](https://gameweekedge.co.uk/api/efl/health) answers "is
> the feed the shape we expect" in one request.** If it is not,
> `?provider=sample` on any Fantasy EFL URL switches to the clearly-labelled
> generated dataset with no deploy. All data enters through one file,
> `efl/app/assets/provider.js` — see [`efl/README.md`](efl/README.md) for the
> models, the weights, the tariff and the shape guard.

**The model is graded in public.** Every Fantasy EFL round, before the
deadline, a scheduled job records the seven players, the captain and the two
clubs the model picked, and after the round it grades them against a random
legal seven, a naive "pick whoever has been scoring" seven, and the best seven
possible in hindsight. The picks are committed to this repository before the
football happens, the job cannot write after a lockout or overwrite an entry,
and the whole record — good weeks and bad — is at
**[`/fantasy-efl/record/`](https://gameweekedge.co.uk/fantasy-efl/record/)**.

**The FPL model is graded the same way.** Inside the 36 hours before every
deadline, `scripts/record/record-picks.mjs` writes the model Team of the Week,
the captain pick and the five most likely price moves to `data/record/`, built
by the same functions the app runs. After FPL scores the gameweek,
`grade-gw.mjs` grades the eleven's official points against the average manager
score and against a form XI fixed at the same moment, ranks the captain among
every player who played, and counts the price calls that happened. The whole
record, including "not graded" where the feed published no input, is at
**[`/record/`](https://gameweekedge.co.uk/record/)** and, in plain English,
under **The Model** in the app. Same refusals as the EFL ledger: never after a
deadline, never overwritten.

### Game packs

A *game pack* (`GAMES` in `index.html`) says where the data comes from, what
the scoring looks like, and which of the game's **mechanics exist at all**.
Panels declare the capabilities they need (`needs:` in the `NAV` registry) and
a panel whose capability is missing is **removed, not locked**:

> A Pro panel still exists for a free user — it is shown locked, as an upsell.
> A Price Predictor in a game where prices never move is not locked, it is
> *meaningless*. Those are different states and the UI says so.

Today there is one pack and every capability is present, so nothing is hidden —
`dev/test-social.mjs` asserts exactly that, and separately proves the gate
still works by running a hypothetical pack through it. The value is that a
panel asks `hasCap('transferCost')` rather than assuming, so adding a second
game means adding a pack and a proxy function; no panel needs to know it
happened.

## Run / deploy (web + PWA)

The app is built into `www/` and deployed on **Netlify**:

```bash
npm install
npm run build:web      # assembles www/ (index.html, native.js, PWA manifest, sw, icons)
npx netlify dev        # run locally with the FPL proxy working
```

Deploy by connecting this repo to Netlify. The included `netlify.toml` already sets:
- **build command** `npm run build:web`, **publish** `www`
- the FPL proxy function (`netlify/functions/fpl.js`) routed at `/api/fpl/*`

Once deployed, the site is a full PWA: offline-capable app shell (service worker), installable, with brand icons and a standalone display.

## Install on iPhone (no App Store, no Mac)

1. Open the deployed site in **Safari** on the iPhone.
2. Tap **Share** → **Add to Home Screen**.
3. Launch it from the home-screen icon — it runs full-screen, like an app.

On Android, Chrome shows an **Install app** prompt for the same site.

> PWA notes: works offline after first load; push notifications require iOS 16.4+ and are added in a later phase; it is not listed in the App Store. For a store-listed native build, see the cloud-build options in `README_MOBILE.md`.

## Accounts (Supabase)

Sign-in is **optional** — signed out, everything works locally on the device. Sign in (sidebar → *Sign in to sync*) and your **Manager ID, tier, watchlist and rivals sync to the cloud** and follow you across devices.

- Email/password sign-up, sign-in and password reset via Supabase Auth.
- Data lives in `gwedge_*` tables with **row-level security** (`auth.uid() = user_id` on every policy) — each user can only read/write their own rows.
- On first sign-in, local and cloud data are **merged** (nothing is lost), then the cloud becomes the working copy.
- The Supabase URL + publishable key are in `index.html` (`SUPA`). The publishable key is public-safe; RLS does the protecting. The client SDK is bundled locally into `www/auth.js` (no third-party CDN).

> **One Supabase setting for email links:** in the Supabase dashboard → Authentication → URL Configuration, set the **Site URL** (and add to **Redirect URLs**) to your deployed Netlify URL, so sign-up confirmation and password-reset links return to the app.

## Advanced stats (FPL Core Insights — optional)

Beyond the official API, the app can layer in Opta‑like metrics from the open
[FPL Core Insights](https://github.com/olbauday/FPL-Core-Insights) dataset —
most usefully goalkeeper **goals prevented** (post‑shot xG faced minus goals
conceded), which sharpens the keeper projection. It is fully optional and needs
**no new env vars** (it reuses the Supabase service role):

- Create the table once: run `supabase/gwedge_core_insights.sql` in the Supabase
  SQL editor.
- A scheduled function (`core-insights.js`, twice daily) aggregates the open
  dataset into it; `/api/core-insights` serves it and the client merges it onto
  players. Until the table exists it simply no‑ops and the app uses official
  data only.

See `docs/FEATURES.md` §5 and `docs/MODELLING.md` (P7) for details.

## Billing (Stripe)

Pro is a real paid tier. Free users see a value preview + the upgrade modal; subscribing via **Stripe Checkout** sets their tier server-side.

- `netlify/functions/checkout.js` — creates a Checkout session (monthly subscription or season-pass one-off).
- `netlify/functions/stripe-webhook.js` — verifies Stripe's signature and sets `gwedge_profiles.tier` using the Supabase **service-role** key (the only place tier is set authoritatively), logging to `gwedge_billing_events`.
- The client opens Checkout, and on return pulls the new tier from the cloud (with a short retry for webhook lag).

**To switch it on**, set these env vars on the Netlify site (Site configuration → Environment variables):

| Variable | Where to get it |
|---|---|
| `STRIPE_SECRET_KEY` | Stripe dashboard → Developers → API keys |
| `STRIPE_PRICE_MONTHLY` | Stripe → Products → your monthly price ID (`price_…`) |
| `STRIPE_PRICE_SEASON` | Stripe → Products → your season-pass price ID |
| `STRIPE_WEBHOOK_SECRET` | Stripe → Developers → Webhooks → add endpoint `https://<site>/api/stripe-webhook` → signing secret |
| `SUPABASE_URL` | `https://knodunjnsxelmpziupwk.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project settings → API → service_role key (**secret**, server-only) |

Until configured, the upgrade modal falls back to the on-device "Preview Pro" unlock. Set the Stripe webhook to send at least `checkout.session.completed`, `customer.subscription.updated`, and `customer.subscription.deleted`.

> **iOS App Store note:** Stripe web checkout is fine for the **web/PWA**. If you ship the Capacitor app to the App Store, Apple requires **in-app purchase** for digital subscriptions there — that's a separate integration (e.g. RevenueCat) from this Stripe web flow.

## Push alerts (Web Push)

Price-change, injury and deadline alerts delivered even when the app is closed — on the **PWA**, with **no Apple Developer account** (Web Push, not APNs).

- Subscriptions live in `gwedge_push_subs` (RLS-locked to the service role).
- `push-key` / `push-subscribe` / `push-unsubscribe` functions manage subscriptions; the service worker shows notifications and deep-links to the relevant panel.
- `push-cron` (scheduled hourly) diffs the FPL bootstrap for overnight price changes and new injury flags, and sends a deadline reminder in the final hours.
- Enable from the **Alerts** panel; the price/injury/deadline toggles control what you receive.

Env vars: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (a `mailto:` you own), plus `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (shared with billing). Generate keys with `npx web-push generate-vapid-keys`.

## Ask the model from your assistant (MCP)

`POST /api/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io)
server, so Claude (or anything else that speaks MCP) can ask **this model** the
questions the app answers, instead of re-deriving them from the raw FPL feed.

Add it in Claude under Settings, Connectors, Add custom connector, and paste
`https://gameweekedge.co.uk/api/mcp`. Open the same URL in a browser and it
describes itself.

Eight tools, all read-only and all unauthenticated, because everything they
return is already public. Two games, and the prefix says which:

| Tool | Answers |
|---|---|
| `fpl_player_projection` | projected points, haul and blank chance for named players |
| `fpl_captain_options` | captain candidates ranked, optionally within your squad or under an ownership cap |
| `fpl_price_predictions` | who rises or falls tonight, with a probability |
| `fpl_start_chance` | chance a named player starts, plays 60 minutes and plays at all, with the reasons, from the learned minutes model |
| `fpl_suspension_watch` | who is one booking from a ban, and how long |
| `fpl_model_record` | the model's own graded accuracy, so the answer to "why trust this" is evidence |
| `fpl_backtest` | the model against form over ten past seasons, losses included |
| `fpl_differentials` | fit players under 15% owned and under £10.0m (both adjustable), ranked by next gameweek's projection, the same rule as the site's Differentials view |
| `fpl_best_players` | the top projected players for next gameweek, by position and maximum price |
| `fpl_set_piece_takers` | penalty, free-kick and corner order per club from the official FPL fields, and the first fit taker |
| `efl_round_picks` | a legal Fantasy EFL seven for this round, the captain, the two club picks and a Max Captain read |
| `efl_rate_squad` | rates the EFL side you already hold and names the single change worth making |

The EFL pair are the ones nothing else offers: there is no other free tool
for the official Fantasy EFL game, and the games do not share instincts (in
EFL the forward is the worst-scoring position), so the server's instructions
tell the model not to answer one with the other's tools.

**It runs the shipping model, not a copy.** The projections come from the same
functions the browser runs, extracted from `index.html` at runtime exactly as
`log-predictions` does (`included_files` in `netlify.toml`). There is no second
model to drift. The EFL tools import the app's own ES modules
across the CommonJS boundary for the same reason, and `dev/test-mcp.mjs`
bundles the function with esbuild the way Netlify does and runs the result,
because working under node and working once bundled are different claims.

The protocol layer is `netlify/lib/mcp.js`, written directly rather than with
the official SDK — its header says why, and when to swap it out.

## Environment variables (all server-side, on Netlify)

| Feature | Variables |
|---|---|
| AI (all Claude features) | `ANTHROPIC_API_KEY` |
| Billing | `STRIPE_SECRET_KEY`, `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_SEASON`, `STRIPE_WEBHOOK_SECRET` |
| Accounts/billing/push backend | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |
| Push | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` |

Every feature degrades gracefully (a tidy setup note) until its keys are set.

## Live FPL data

All data comes live from the official FPL API via the proxy (the FPL API has no CORS and blocks direct browser calls). Bootstrap/fixtures are cached with a TTL; manager and live-matchday data are never cached. Enter your **FPL Manager ID** (topbar → *Link Team*) to load your squad, points and rank.

**All 38 panels (7 areas) are wired to live data** — see `docs/FEATURES.md` for the full panel reference.

- **Free:** My Week, Overview, Gameweek recap, Gameweek Debrief, The Wire, The Model, My Squad, Transfer Planner, Captaincy Lab, Chip Strategy, Squad Planner, Manager Report, Live (Percentile and Bonus views), Players (with the Differentials and Fitness lenses), Scout Board, Player Compare, Price Predictor, Latest News, Fixtures (grid, points and clean-sheet views), Watchlist, Alerts, Mini-Leagues, Matchday, Title Race, Clubs, Ten Seasons.
- **Pro** (gated behind the paywall): **Scout AI**, the DEFCON, Rank threats and Auto-subs views of Live, Set Piece Register, Rotation Risk, Simulators (season and what-if), Rival Scout, Ownership (your EO and the template). Live is an estimated percentile, not a true live rank, and says so.

Panel names are canonical across the app, the landing page and the docs: see `docs/NAMING.md`.

**Scout AI** is our own answer to third-party prediction sites, built on the data we already have plus Claude:
- A transparent **predicted-points (xP)** model — FPL's expected points scaled by availability and fixture difficulty — feeds an optimiser that picks the **Team of the Week** (best valid XI, max 3 per club) and the **captain**. Captaincy Lab now ranks by xP too.

### Claude AI features

All Claude calls go through **one** server function, `netlify/functions/ai.js` (per-task prompts). The **numbers come from our own models**; Claude reasons over the JSON we pass and is told not to invent data. Models are chosen per task (Haiku 4.5 for high-volume, Sonnet 4.6 for chat/reasoning).

- **Ask the Scout** — a chat coach grounded in your squad, xP, fixtures and candidates.
- **Scout AI report** — captain, gameweek picks and a read on your team.
- **AI Transfer Planner** — concrete moves (out → in, cost, hit y/n) from your squad and fixtures.
- **Weekly Digest** & **Last Gameweek Review** — Overview cards.
- **Player verdicts** (Watchlist), **Chip Adviser** (Chip Strategy), **Rival Brief** (Rival Scout).

The Anthropic key stays server-side — set `ANTHROPIC_API_KEY` on the Netlify site to switch them all on (without it, each shows a tidy setup note). On-demand generations are **cached per gameweek** and the buttons on free panels are **Pro-gated** to control cost.

**Pro paywall:** free users see a value preview and an upgrade prompt on each Pro panel; Pro users get the live tools (lock badges disappear). The tier is real and gated end to end. Card/in-app payment is wired in Phase M4 — for now an honest in-app "Preview Pro" unlock lets the Pro experience be used and tested on the device.

## Ten seasons of history

Alongside the live API, the app reads a **reduced ten-season archive**
(2016-17 to 2025-26) built offline from the open
[vaastav dataset](https://github.com/vaastav/Fantasy-Premier-League) — ~250k
gameweek rows shrunk to ~1,600 careers (540kB, 173kB gzipped) and served as a
static file at `/api/history`. The browser never sees a gameweek row.

It answers the one question live data cannot, because before gameweek one there
is no live data: **who is worth picking?** Measured on the pre-season board, it
takes the Draft from *0 of 120 players ranked* to *120 of 120*.

- **Squad Planner** — minutes- and recency-weighted career priors, with a
  visible confidence badge and an explicit *"No PL record"* fallback for
  promoted-club and overseas players.
- **The Model** — every season graded separately. The model beat the
  form baseline in all ten; the four seasons with expected-goals data are
  labelled *as shipped* and the six before them *proxy*, and the two are never
  pooled.
- **Captaincy / Transfers / Rank Threats** — career haul and blank rates next to
  the simulated ones, and a regression flag when a player is scoring above or
  below his underlying chances.
- **Ten Seasons** — all-time records, career comparison, and a daily
  guess-the-player puzzle.

Rebuild with `npm run history`; `.github/workflows/history.yml` does it weekly
and commits only when the reduced output changes. Full notes, including the era
caveats and known limitations, in **`docs/HISTORY.md`**.

## Project layout

```
index.html              the app AND the model (single source of truth)
efl/app/                Fantasy EFL — six pages, served at /fantasy-efl/
efl/data/               the Fantasy EFL season ledger — picks, recorded weekly
scripts/efl/            records those picks before each round and grades them after
scripts/extract-engine.mjs  lifts the shared model out of index.html at build time
src/native/index.js      native bridge (Capacitor) → bundled to www/native.js
manifest.webmanifest     PWA manifest        sw.js  PWA service worker
icons/                   PWA icons
scripts/build-web.mjs    assembles www/
netlify/functions/fpl.js FPL API proxy        netlify.toml  build + routing
ios/                     native Xcode project (see README_MOBILE.md)
www/                     build output (gitignored)
```

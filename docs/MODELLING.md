# Gameweek Edge — statistical modelling

How the app forecasts, where the edge comes from, and the roadmap for
improving it. All model code lives in `index.html`; the tools referenced
here are in `dev/`.

## Two layers

### 1. Match model (`plsim*`)
A Poisson attack/defence model with the **Dixon–Coles** low-score
correction (`RHO −0.0855`), which fixes plain-Poisson bias on 0-0/1-0/0-1/
1-1 — exactly the scorelines clean sheets hinge on.

- Each team carries an **attack** and **defence** multiplier plus a
  home-advantage term. Expected goals for a fixture are
  `BASE · att_home · def_away · home` and `BASE · att_away · def_home`
  (`BASE_H 1.62`, `BASE_A 1.32` = league-average goals home/away).
- Multipliers are fit iteratively (`plsimRatings`, 24 passes) on this
  season's finished fixtures, with **offline priors as pseudo-matches**
  (weight 8) — Bayesian shrinkage that keeps August sane and sharpens as
  results accrue. Home advantage stays at its prior (too little live
  signal to refit mid-season).
- Backtested: **held-out RPS 0.2126** vs 0.2133 for the unweighted fit.

The match model feeds every fixture's team expected goals (λ) and
clean-sheet odds into the player layer, and powers Fixture Difficulty 2.0
(`fdrAttack`/`fdrDefence`).

### 2. Player model (`nativeXP` → `xP`)
`nativeXP` is expected points from first principles:

```
appearance (1 + 1 at 60')  +  goals (effGoalRate · mins · fixture · goalPts)
  +  assists (xA90 · mins · fixture · 3)  +  clean sheet (csPts · CS · p60)
  +  bonus  +  defensive contribution  +  goalkeeper saves
  −  goals conceded (GK/DEF)  −  expected cards / OG / pen-miss
```

`effGoalRate` is finishing-aware: it shrinks a player's realised goal rate
toward their xG (weight up to 0.45 by ~20 games), so proven finishers are
not permanently under-rated. The goals-conceded term mirrors the clean
sheet with the −1-per-2-conceded downside (from the match model's concede
rate), and the negatives term subtracts expected cards / own goals /
penalty misses from the realised rates.

### Minutes: a learned model (P9)

`minutesModel` used to turn a player's start and minutes share into
P(start), P(appear) and P(60+) with a hand-weighted blend. It now uses
three logistic regressions fitted on real data (`dev/fit-minutes.mjs`):
every player-fixture of 2022-23, 2023-24 and 2024-25 from the vaastav
dataset, built strictly point-in-time (`dev/minutes-data.mjs`), and graded
on 2025-26, a season the fit never saw.

Two weight sets, because the app has two kinds of player. Most of the pool
has only bootstrap season totals; the linked squad and transfer candidates
also carry their last five fixtures from `element-summary`. The second set
reads those too, and "did he start last time" turns out to be the single
strongest sign of whether he starts next.

Graded on the full 2025-26 season against the frozen old blend
(`dev/backtest-minutes.mjs`, Brier score, lower is better):

| | Season totals only | With recent fixtures |
|---|---|---|
| P(start) | 0.1073 → **0.1034** | 0.0929 → **0.0798** |
| P(appear) | 0.1338 → **0.1138** | 0.1219 → **0.0872** |
| P(60+) | 0.1098 → **0.1020** | 0.0965 → **0.0802** |

P(60+) is capped at the start probability plus 1.2% of the cameo, the
share of substitute appearances that reach an hour (`MINUTES_SUB60`), so
the three numbers can never contradict each other; that costs 0.0005 of
Brier against the uncapped fit. Log loss falls by about a third in every row, because the old blend gave a
regular starter a start probability of exactly 1 and paid in full every
time he missed a game. The learned model is calibrated on average to within
a percentage point of what happened.

Availability flags, congestion and a manager's own override are applied on
top exactly as before; vaastav carries no flags, so the fit never sees
them. The real-actuals backtest (`dev/backtest-vaastav.mjs`) on the two
seasons after the training years, before → after:

| | 2024-25 | 2025-26 |
|---|---|---|
| MAE, all player-gameweeks | 2.099 → **2.028** | 2.135 → **2.076** |
| Did not play (RMSE) | 2.415 → **2.271** | 2.403 → **2.248** |
| Blanks (RMSE) | 1.753 → **1.585** | 1.654 → **1.499** |
| Haulers (RMSE) | **5.310** → 5.458 | **5.581** → 5.713 |
| Rank correlation per GW | 0.286 → **0.294** | 0.261 → **0.275** |
| Bias (pts per player-GW) | +0.53 → **+0.39** | +0.29 → **+0.16** |

The one band that gets worse is hauls. It is the honest cost of no longer
calling a regular starter certain to play: the projection for the players
who haul comes down a little, while the bias row says the model was
over-forecasting on average and now does so less. Ranking, which is what
captaincy and transfers act on, improves. On the full 2025-26 season the
haul band now loses narrowly to recent form (5.713 vs 5.619; it was level,
5.581, before), which the harness's guard reports when that season is run
locally; CI runs the committed 2023-24 sample, where the guard holds. In the synthetic walk-forward
(`backtest-season.mjs`) captain points rise 9.10 → 9.40 per GW and MAE
2.39 → 2.38; its invented minutes process is not real data, and its GK and
DEF bias moves from −0.06/−0.12 to −0.31/−0.32.

A manager's **"benched"** note is taken at their word. History cannot say
"he has lost his place": fit regulars who did not start their last two (or
three) games started the next one about 40% of the time however the rule
was drawn (n = 707), because a rotation and a dropping look the same in the
data. So the override means what the manager means, he will not start, with
10% doubt that the news is wrong, and measures only what history can say:
of those dropped regulars who did not start, 54.9% still came on, and of
those who did start, 93.6% reached an hour. Hence `MINUTES_BENCHED` =
start 0.10, appear 0.594, 60+ 0.10. (An earlier cut of the same proxy said
22.9%; it counted injured players as "dropped".)

### Unplayed matches read as benchings (P14, pass mark set before the run)

Written 2 January 2027, before any result was seen.

**The fault.** After a deadline, FPL adds the new gameweek to a player's match
history straight away, with 0 minutes and 0 starts, before his match is played.
`recentMinutes` read that row as "did not start his last game", the strongest
sign the minutes model has. On 2 January 2027 Haaland had started 18 of 18 and
was given a 56.5% chance of starting. His Gameweek 19 match was a day away.

**The change.** Leave a history row out until its match is over. The weights,
features and `recentMinutes` itself do not change.

**The test.** `dev/backtest-unplayed.mjs`, on 2025-26, which the weights were
not fitted on, using the committed one-in-five sample and deadline flags. Every
player-fixture with recent history is forecast twice: with an unplayed row on
the end of the history (live) and with that row left out (fixed). Recent form,
the plain share of his last five played matches, is the third forecast.

**Pass mark.** All three must hold:

1. Fixed beats live on Brier score for P(start), P(appear) and P(60+), with the
   whole 95% paired gameweek interval below zero each time.
2. Fixed is not worse than recent form on any of the three.
3. With no unplayed row in the history, every forecast is exactly the same as now.

**Result (2 January 2027): passed.** 5,774 player-fixtures over 37 gameweeks.
Brier score, lower is better:

| | Live | Recent form | Fixed | Fixed against live, 95% interval |
|---|---|---|---|---|
| P(start) | 0.1547 | 0.1023 | **0.0749** | -0.0799 (-0.0854 to -0.0746), better |
| P(appear) | 0.1543 | 0.1019 | **0.0786** | -0.0758 (-0.0800 to -0.0715), better |
| P(60+) | 0.1501 | 0.1028 | **0.0784** | -0.0717 (-0.0764 to -0.0669), better |

Fixed also beats recent form on all three, and forecasts without an unplayed row
are unchanged. Mid-gameweek, the fault left the model worse than recent form.

The live column puts an unplayed row on every player, so it is the cost for a
player still waiting to play, not an average over the week. The test forecasts
the very next match. Live, the locked match sits in between.

P(start) for Gameweek 20, from the 2 January figures. "Before" matches what the
live tool returned for all five:

| | Before | After |
|---|---|---|
| Haaland | 56.5% | 96.3% |
| B.Fernandes | 50.8% | 95.4% |
| Ødegaard | 52.6% | 95.4% |
| Wirtz | 42.2% | 87.7% |
| Rogers | 56.9% | 96.4% |

Wirtz stays lower because he was benched in Gameweek 17. The prediction log and
the graded record never read match history, so neither changes.

### Hauls: no correction earns its place (P11, studied and not shipped)

The haul band is the model's largest error, so the obvious fix was tried:
lift the projection of players who have hauled before, by a shrunk haul
rate (hauls over appearances plus K), fitted per position on 2022-23 and
2023-24 and graded on 2024-25 and 2025-26 with deadline flags.

| Test seasons, flags applied | MAE | Haul RMSE | Rank corr. | Top-10 pts |
|---|---|---|---|---|
| **Shipped** | **1.746** | 5.616 | 0.490 | **4.93** |
| Haul-history lift (K=6) | 1.762 | **5.569** | **0.493** | 4.77 |

It trims the haul error a little and costs the picks that matter: the top
ten by projection score 0.17 points fewer each. The premise was wrong too.
Among players who played an hour, the shortfall is smallest for the most
frequent haulers (mean residual +0.69 in the top quintile of haul rate
against +0.73 to +1.23 below it), so past haulers are not under-forecast;
the haul band is mostly the variance any single-number forecast carries.
The defensible levers are the ones that change the distribution rather
than the mean, `pointsDist` and `squadSim`, which already price hauls for
captaincy and rank.

### Recent minutes for the whole pool (P13, pass mark set before the run)

The learned minutes model has two weight sets. The sharper one ('recent')
needs a player's last five gameweeks. The live app loads those only for the
linked squad and for players a manager opens, so most of the pool is
projected from season totals ('base'). The question: does giving every
player his recent minutes improve the points forecast?

**Setup.** Walk-forward, deadline flags on, fixtures neutral, and club games
as the denominator, as the app does. Same rows, same scoring, same weights;
the only difference is whether `_recent` is set. History is one entry per
gameweek, because that is the shape the FPL live endpoint gives for every
player at once. Two held-out seasons: 2025-26 on the shipped weights, and
2024-25 on weights refitted on 2022-23 and 2023-24 only.

**Pass mark, written before the run.** On BOTH held-out seasons:
1. MAE on all player-gameweeks: better, whole 95% interval below zero.
2. MAE when he played: not "worse".
3. Rank correlation per gameweek: not "worse".
4. Mean points of the top ten by projection: not "worse".

**Result: failed, not shipped** (`dev/backtest-recent-pool.mjs`).

| Season total to recent | 2025-26 | 2024-25 |
|---|---|---|
| 1. MAE, all | 1.790 to 1.784, unclear | 1.707 to 1.721, **worse** |
| 2. MAE when he played | 2.102 to 2.142, **worse** | 2.010 to 2.070, **worse** |
| 3. Rank correlation per GW | 0.505 to 0.549, better | 0.524 to 0.554, better |
| 4. Top-ten points per player | 4.594 to 4.473, unclear | 5.094 to 4.921, unclear |

It is better at saying who will appear (Brier 0.117 to 0.099 and 0.115 to
0.097) and at ordering the whole pool. It is worse on the points of those
who play, and the top ten did not improve. This matches P10: better minutes
do not become better points until the scoring layer is corrected.

**A side effect to know about.** The live app already mixes the two: recent
minutes for the linked squad, season totals for the players it is compared
with. On the same player the two differ by more than 0.5 points for 38% to
46% of those projected under 3 points, and for 8% to 9% of those projected
4 or more. So a transfer comparison between fringe players can partly be a
comparison between two versions of the model. Not fixed here, because it
changes projections.

**The public backtest was graded without injury flags.** Until December 2026
`dev/backtest-history.mjs` treated every player as fit, so it reported the
model losing to form on all rows in 2023-24, 2024-25 and 2025-26. It now
reads the deadline flags, like `dev/backtest-vaastav.mjs`. No projection
changed. Both runners still divide by appearances, not club games.

### FPL flags, measured (P10, studied and not shipped)

`dev/fetch-flags.mjs` rebuilds what a manager saw at every deadline since
2022-23 from [fplcache](https://github.com/Randdalf/fplcache) (public
domain, the bootstrap cached four times a day): the last snapshot before
each deadline, every flagged player's status and chance of playing
(`dev/fixtures/flags/`). The minutes and points backtests now read it, so
they grade the model on the information the app actually has. With it, the
points model **beats recent form on every player-gameweek**, not only on
those who played, on all three seasons (2025-26: MAE 1.779 vs form 1.997).

What the flags taught, against the rule the app applies (multiply by the
chance of playing): it is about right on starts and too harsh on
appearances, because a doubtful player often comes off the bench (75%
flags appeared 52% of the time; the rule said 38%). Two attempts to use
that, both graded end to end on the points forecast:

| 2025-26, flags applied | MAE | Rank corr. | Top-10 pts |
|---|---|---|---|
| **Shipped: weights on everyone, chance rule** | **1.779** | **0.483** | **4.74** |
| Weights on fit players, measured flag effects | 1.871 | 0.477 | 4.61 |
| Weights on everyone, measured flag effects | 1.789 | 0.474 | 4.72 |

The fit-players version has the better minutes probabilities (lower Brier
on every target) but a worse points forecast: the scoring layer above it
over-forecasts the players who do not reach an hour (+0.73 points per
player-GW for 1-59 minutes), and the old, slightly low minutes had been
hiding that. So the shipped model is unchanged, `MINUTES_FLAG` is empty and
every flag keeps the chance rule. The cost, recorded in
`dev/backtest-minutes.mjs`: with flags applied the app's appearance
probabilities average 0.33-0.35 against 0.39 observed, because the weights
already absorb injuries and the rule counts them again. Fixing the scoring
layer's sub-hour bias first, then refitting on fit players, is the next step.


`xP` blends `nativeXP` with FPL's own `ep_next`, **sample-adaptively**
(native weight 0.475 at 5 games → capped 0.70 by mid-season) and scales
by chance-of-playing. It returns `null` until a player has ≥5 games and
≥20 mins/game.

## What changed (P1 — shipped)

The first cut of `nativeXP` modelled only goals, assists, clean sheets and
appearance. It **systematically under-forecast** three real scoring
categories:

| Category | Why it mattered | How it's modelled now |
|---|---|---|
| **Bonus** | ~10–15% of returns; favours involvement profiles | realised per-90 bonus rate, minutes-scaled, ±30% by fixture |
| **Defensive contribution** (2025/26) | +2 for clearing a CBIRT threshold (DEF 10, MID/FWD 12) — real points for CDMs/defenders | logistic `P(hit)` around the threshold, at 60' |
| **Goalkeeper saves** | 1 pt per 3 saves — the main GK differentiator | realised save rate, `saves/3` |

Plus the sample-adaptive blend (lean on `ep_next` early, on our own model
as evidence accumulates).

### Validation
`node dev/model-validate.mjs` — a reproducible, seeded backtest. It
Monte-Carlos each synthetic player's *actual* points from independent
stochastic processes (Poisson goals/assists, Bernoulli clean sheets,
Poisson-threshold defensive contributions, save counts, bonus) and scores
the model against that ground truth, comparing the enhanced model to the
original.

Headline (synthetic): the original model's **signed bias** was
**−5.1 pts/game for goalkeepers** (it ignored saves entirely) and
**≈ −1.8 for defenders/mids** (bonus + defensive contribution); the
enhanced model removes almost all of it. For real actuals, pass a
snapshot: `node dev/model-validate.mjs snap.json` (build instructions in
the script footer).

> The synthetic figure is an upper bound that isolates the omission bias.
> The real-data mode is the honest test — run it against a finished
> gameweek to confirm the MAE improvement on live returns.

## Using the model each gameweek

`node dev/simulate-gameweek.mjs [--html out.html]` turns the model into the
outputs a manager acts on: a **captaincy ranking with the floor→ceiling
band** (P10/P50/P90 from a per-player Monte-Carlo), **haul/blank
probabilities**, **differential ceilings**, **value (xP per £m)** and a
**greedy Model XI**. It's the demonstration surface for the distribution
work below.

## Roadmap

| P | Change | Status |
|---|---|---|
| **1** | Bonus + defensive-contribution + GK saves in `nativeXP`; adaptive blend | **done** |
| **2** | `minutesModel` — `P(start)` / expected minutes from start-share + minutes-share **blended with live availability** (status + chance-of-playing from the news feed), so a doubt reshapes the minutes rather than a flat scale. `nativeXP` and `xP` now consume it (and `xP` no longer double-scales availability). | **done** |
| **3** | `pointsDist` — a real seeded per-player **Monte-Carlo** of the gameweek from the same components (mean, P10/P50/P90, haul/blank). Wired into the captain cards: the outcome band and **haul/blank %** are now simulated, not heuristic. | **done** |
| **4** | `squadSim` — **correlated** whole-XI projection: teammates share one clean-sheet outcome and one attacking shock per team, so a stacked defence / doubled-up attack gets the fatter tails it deserves; captain doubles. Surfaced as "Projected next GW" on My Squad. Plus `rankOptimiser` — a **rank-EV** transfer optimiser (`effEdge`/`rankEV`/`normCdf`) that scores each candidate move by its **ownership-adjusted edge over the field** rather than raw points, and calls out where max-points and max-rank diverge. Surfaced as the "Rank optimiser" card on the Transfers page. | **done** |
| **5** | `calibration` — Brier + reliability curve grading engine; `gwedge_predictions` prediction log (service-role, live); `netlify/functions/log-predictions.js` — an **hourly scheduled function** that extracts the shipping model from `index.html` and logs each upcoming gameweek's forecast, then backfills actuals once a GW finishes; `model-calibration.js` serves the aggregate accuracy, shown as **"Live prediction accuracy"** on the Accountability page. | **done** |
| **6** | Match model: `recencyWeight` (0.97/GW decay so recent form counts more) in the live refit, and `availAttackMult` — a team whose **top expected-involvement attacker is flagged** is downgraded (−10% out, −4% doubt), tying the fixture model to the news feed. | **done** |
| **7** | **Advanced data ingestion (open source).** Goalkeeper `goals_prevented` from the [FPL Core Insights](https://github.com/olbauday/FPL-Core-Insights) mirror sharpens `nativeXP`'s keeper term (~1 pt per goal prevented / 90, coefficient set by `dev/model-validate.mjs`; inert without the mirror). Plus a **real‑actuals backtest** (`dev/backtest-vaastav.mjs`) against a historical season from the MIT‑licensed [vaastav dataset](https://github.com/vaastav/Fantasy-Premier-League), so accuracy is no longer graded only on synthetic data. | **done** |

| **8** | **Consistency pass over the scoring rules and the accountability loop.** Four defects found by reviewing the model against itself rather than against a harness that grades the same code: (a) `pointsDist` / `squadSim` gated scoring on an appearance draw and then still scaled by the *unconditional* `minFrac`, charging the absence twice — every distribution ran 12-20% light, and 29% for a rotation risk, biting hardest on exactly the players the rank tools weigh; (b) goalkeeper saves were credited as `E[S]/3` rather than `E[floor(S/3)]`, a flat +0.33 pts/GW on every keeper (`savePts`, mirroring `concedePts`); (c) the defensive-contribution term used a hand-picked logistic in `nativeXP` and a Poisson threshold in the simulators — now one `dcHitProb` in both, so the point estimate is the expectation of the event simulated; (d) `horizonXP` applied availability a second time on top of `nativeXP`, charging a 50% doubt as 25% across the whole solver and transfer surface, while every other `fixtureXP` caller left the fallback branch unscaled — availability now lives in `fixtureXP`, once. Plus deductions drawn as whole points instead of shaved off an integer score, which had been silently deleting the entire probability mass at exactly 10 from every haul figure. **The accountability loop was also grading a different model than ships**: `log-predictions.js` built its bootstrap with no Elo map and no European calendar, so promoted clubs were logged on the generic prior and every club in Europe without its congestion discount; and it compared a single-fixture projection against a whole-gameweek actual, booking a phantom miss on every double. | **done** |
| **9** | **Learned minutes model.** `minutesModel` reads P(start), P(appear) and P(60+) from three logistic regressions fitted on 2022-23 to 2024-25 and graded on 2025-26 (`dev/fit-minutes.mjs`, `dev/backtest-minutes.mjs`), replacing the hand-weighted blend. Brier improves on all three targets with and without recent fixtures, and the real-actuals MAE falls on both seasons after the training years. See "Minutes: a learned model" above. | **done** |
| **10** | **FPL flags, measured (studied, not shipped).** Deadline flags for 2022-23 onward from fplcache (`dev/fetch-flags.mjs`); both backtests now grade with them, and the points model beats recent form on every player-gameweek. Measured flag effects and a refit on fit players were tried and lost end to end; see "FPL flags, measured". | **studied** |
| **11** | **Haul correction (studied, not shipped).** A haul-history lift trimmed haul RMSE 5.616 to 5.569 but cut the top-10 picks by 0.17 pts each and raised MAE; past haulers are not under-forecast. See "Hauls: no correction earns its place". | **studied** |

The strategic payoff is P3–P4: forecasting **distributions** rather than
point estimates, then optimising for **expected rank** vs the field (given
ownership) rather than raw points — which is what actually moves a manager
up their mini-league. Both halves are now shipped: the rank-EV **team
optimiser** (`rankOptimiser`) turns `squadSim`'s distribution work into a
concrete transfer call on the Transfers page, and the **scheduled
prediction logger** feeds `calibration` on the Accountability page.

## Accuracy — where the model is strong and where it is not

`node dev/backtest-season.mjs` walks a full simulated 2025/26 season
(2025/26 rules) forward: at each deadline the model sees only
season-to-date aggregates, predicts the gameweek, and is scored against
the realized points. Crucially the ground-truth generator is
**deliberately mis-specified** relative to the model — it injects
finishing skill vs xG, penalties, overdispersion/form streaks, minutes
regimes and negatives (reds/OGs/pen-misses) — so it stress-tests the
model's *specification*, not its self-consistency. (The live FPL API is
firewalled from CI, so this is a simulation study; a real snapshot ports
straight into `model-validate.mjs`.)

**Real‑actuals cross‑check (P7).** `node dev/backtest-vaastav.mjs` grades the
*shipping* `nativeXP` (extracted verbatim from `index.html`) against a real
historical season from the open vaastav dataset — real underlying stats and
real realised points, no synthetic generator. Fixture conditioning is
neutralised (it isolates the per‑90 scoring core; the Dixon‑Coles layer is
covered end‑to‑end by `backtest-season.mjs`), and vaastav's own `xP` column is
dropped for its documented lookahead bias. On 2023/24, **conditional on the
player appearing** the scoring core beats the 3‑GW form baseline on real
actuals (MAE 2.080 vs 2.37, and season PPG 2.176; 2.145 before the learned minutes model, P9). On *all* player‑gameweeks raw MAE is
minutes‑dominated — recent form implicitly encodes rotation that a pure
scoring model omits — which is precisely the gap the separately‑validated
`minutesModel` closes in the live app. A trimmed sample season is committed so
the check runs offline in `npm test`; `npm run fetch:vaastav` pulls a full one.

**Club Elo as a prior where we have none.** `PLSIM.priors` are attack/defence
multipliers fitted offline, per club. Anything outside that table — a promoted
side with no entry, a club that changed its name — fell back to
`PLSIM_PROMOTED`: one generic number applied identically to every such team,
so a strong promoted side and a weak one got the same starting guess.

`/api/team-elo` reads the `elo` column from the open FPL‑Core‑Insights
`teams.csv`, keyed by the official FPL team id so there is no name matching.
The mapping is a log‑linear fit of *our own* priors against Elo across the
2026/27 clubs — correlation **+0.86** on attack and **−0.93** on defence — so it
reproduces the priors we already trust before being asked to extend them.

It is used **only** where no fitted prior exists. Held out leave‑one‑out, an
Elo‑derived prior is **67% closer on attack and 82% closer on defence** than the
generic promoted prior it replaces; against a real fitted prior its residual is
around 8%, so overriding one would be trading down, and it does not. That
comparison is pinned in `dev/test-core.mjs` against a committed Elo snapshot,
along with a check that the shipped coefficients still both *track* the fitted
priors and *spread* clubs as much as they do — closeness alone would be
satisfied by returning 1.0 for everyone, which is precisely the useless answer.
A rating outside a plausible band (800-2600 Elo) is dropped rather than clamped,
so a broken value falls back to the generic prior instead of becoming a
confident wrong one. Note the two guards are different things: that one drops
the *rating*, while `ELO_CLAMP` pins the *derived multiplier* to [0.55, 1.60] —
a backstop that does not bind at real Premier League Elo spreads, but that would
produce a clamped extreme rather than a fallback if it ever did.

**Stratified by outcome band.** One average over every player‑gameweek hides
where a model is actually weak, so the backtest also reports **RMSE split by
outcome**, after [OpenFPL](https://arxiv.org/abs/2508.09992): *Zeros* (did not
play), *Blanks* (played, ≤2), *Tickers* (3–4) and *Haulers* (≥5). The bands
partition the scored population — every row matches exactly one, asserted
rather than assumed.

The split earns its place immediately. Blended together, recent form beats the
scoring core on “all player‑gameweeks” and the reason is invisible. Split by
band on 2023/24 it is unambiguous: the core wins **every band in which the
player actually took the pitch** (blanks 1.686 vs 2.303, tickers 1.184 vs 2.100,
haulers 5.390 vs 5.528) and loses only the did‑not‑play band (2.532 vs 1.550) —
which is exactly the availability signal this run strips out by design. One row
now carries the whole confound instead of it contaminating the average.

> Every figure on this page is printed by the harness that produced it, on each
> `npm test` run. They move whenever the model does, so if this page and a run
> ever disagree, the run is right.

Error is **not** monotonic in the size of the outcome, which is worth stating
because it is the intuitive and wrong expectation: it is smallest in the band
nearest the model’s central prediction (tickers) and grows in both directions,
worst on the hauls that actually move rank.

For orientation, OpenFPL reports 0.818 / 1.291 / 1.517 / 5.142 across those
bands and the FPL Review Massive Data Model 0.689 / 1.189 / 1.594 / 5.172.
**Not like‑for‑like** with the figures above: both forecast a real gameweek
with real fixtures and minutes — their low *Zeros* number is a
minutes‑prediction result, not a scoring one — while this run neutralises
fixture conditioning to grade the per‑90 core alone. Their numbers are the
shape to expect across bands, not a scoreboard.

**What holds up:**
- `nativeXP` MAE **beats a 3-GW form baseline** (2.38 vs 2.79 synthetic; 2.080
  vs 2.37 on real appearance‑conditional actuals) and season‑PPG, so the added
  categories earn their place.
- `pointsDist` haul-probability is **well calibrated** (Brier 0.0711, reliability
  tracks the diagonal), and the **p90 ceiling is honest**: 9.93% of actuals beat
  it against a 10% target. The p10 floor is limited by discreteness — most
  players floor at 0 and an actual cannot fall below that — so only 2.91% land
  under it and the nominal 80% band therefore covers 87%. The tail a captain
  pick actually reads is the upper one.
- Captaining the model returns **+2.8 pts/GW over the highest-form pick**
  (9.10 vs 6.30), with regret against perfect hindsight down to 12.83.

**Fixes shipped off the first backtest** (bias by position, before → after):
1. **Goals-conceded term** for GK/DEF — was the biggest miscalibration:
   GK **+0.55 → −0.13**, DEF **+0.71 → −0.04**. The model scored the
   clean-sheet upside but never the −1-per-2-conceded downside.
2. **Overdispersed `pointsDist`** — a gamma-Poisson form multiplier gives
   returns the right-skew (streaks/hauls) a plain Poisson misses.
3. **Two-state minutes model** — a start-plus-cameo mixture (with a
   minutes-implied start floor) instead of a flat minutes-share scale.
4. **Expected-deduction term** for cards / own goals / penalty misses.
5. **Finishing-aware goals** (`effGoalRate`) — shrunk goals-vs-xG blend.

Net: overall MAE **2.61 → 2.39**, and the per-position bias spread collapsed
from `[−0.13, +0.71]` to a tight, near-uniform band — see P8 for where it
stands now.

**What the P8 consistency pass moved** (`dev/backtest-season.mjs`, same harness
before and after — only the model changed):

| | before | after |
|---|---|---|
| MAE (`nativeXP`) | 2.41 | **2.39** |
| GK MAE / bias | 1.54 / **+0.17** | **1.48** / **−0.06** |
| DEF MAE | 2.33 | **2.31** |
| MID MAE | 2.60 | **2.58** |
| captain pts/GW | 8.20 | **9.10** |
| haul Brier | 0.0730 | **0.0711** |
| actuals above p90 (target 10%) | **17.70%** | **9.93%** |

and on real returns (`dev/backtest-vaastav.mjs`): appearance-conditional MAE
2.155 → **2.145**, with three of the four outcome bands improving (zeros 2.771 →
2.737, blanks 1.871 → 1.848, tickers 1.230 → 1.201; haulers 5.229 → 5.242).

The captain line is the one that matters most for a manager: correcting the
conditional-minutes error raised every distribution, but it raised the rotation
risks furthest, which is what changed the ranking rather than just the level.

**One thing got honestly worse.** Overall bias moved −0.16 → **−0.22**. The old
goalkeeper saves over-credit and the over-generous defensive-contribution
logistic were *positive* errors sitting on top of a model that under-forecasts;
removing them stopped two wrongs cancelling and exposed the real residual. It is
now small, uniform and one-directional across GK/DEF/MID, which is the shape a
single global recentre fixes — and that recentre belongs on live returns via the
P5 loop, not fitted to this simulation.

**What the backtest now flags next:**
- **Forwards** are still under-forecast (~−0.4 pts/GW): bonus
  concentration, rebounds and secondary chances that pure-xG misses. A
  forward-specific calibration term is the next win — best fit on live
  data, not this simulation.
- The residual upper-tail thinness tracks that forward under-forecast (the
  hauling position breaching its own ceiling), so the same fix closes it.
- **Minutes-regime state — now shipped.** `minutesModel` blends a
  recency-weighted start/minute share from `element-summary` history
  (`recentMinutes`, via `el._recent`) for the linked squad, so a newly
  nailed or benched player is caught long before the season average moves.
- **Player-level concede — now shipped.** `concedePts` blends each
  defender's own `expected_goals_conceded_per_90` with the team clean-sheet
  odds, so a leaky defender on a decent team is rated below a stingy one.
- These last-mile parameters (overdispersion `k`, finishing weight, a
  global recentre) should be tuned on real returns via the **P5 calibration
  loop**, not to the synthetic DGP.

### Defensive contribution — the formula is verified against FPL itself

`netlify/functions/core-insights.js` computes each player's defensive
contribution from component columns rather than reading a published total.
From 2025-26 FPL publishes its **own official** `defensive_contribution` per
player-gameweek, which makes that arithmetic checkable against the source of
truth rather than against another third party.

Checked over the whole of 2025-26 (vaastav `merged_gw.csv`), **26,330
outfield player-gameweeks**:

- **26,330 exact matches. Zero mismatches.**
- Zero rows where the published figure is 0 while the components are not.

So the rule is confirmed, not inferred:

| position | counts | threshold |
|---|---|---|
| DEF | clearances + blocks + interceptions + tackles (CBIT) | 10 |
| MID / FWD | CBIT **+ recoveries** (CBIRT) | 12 |

Two real GW1 rows now sit in `dev/test-core-insights.mjs` as fixtures, each
isolating one half of the rule: Senesi (12 CBI + 3 tackles + 2 recoveries →
official **15**, so a defender's recoveries do not count) and André (3 CBI +
4 tackles + 8 recoveries → official **15**, where CBIT alone is 7 and the
recoveries are what clear the 12 bar). An independent third implementation,
`nickharris88/fpl-history`, derives the same thresholds and components.

**This does not contradict the earlier Core Insights finding — it sharpens
it.** There are two similarly-named columns with completely different
reliability:

| column | source | verdict |
|---|---|---|
| `defensive_contribution` | FPL official (bootstrap, vaastav) | flawless — 26,330/26,330 |
| `defensive_contributions` | Core Insights' own match scrape | 35% false zeros — unusable |

FPL's column is a **total**, and the hit **rate** — how often a player clears
the threshold in a start — cannot be recovered from a total. That is why the
components remain the input, and why it matters that they are now proven to
implement the right rule.

## Data sources considered and rejected

Reviewed rather than adopted, recorded so the same ground is not covered
twice. The pattern that decides it: prefer the provider whose data actually
determines FPL scoring, over a second opinion that cannot be adjudicated.

**Understat** (understat.com, and the `amosbastian/understat` wrapper).
Two metrics genuinely absent from our stack: `xGChain` and `xGBuildup`.
Neither is adopted.

- `xGBuildup` excludes shots and key passes **by construction** — which is to
  say it excludes precisely the two things FPL awards points for. It measures
  involvement in possessions, and a midfielder in a dominant side accumulates
  it without any of it converting to a return.
- `xGChain` does include shots and key passes, and is therefore largely
  redundant with the xG and xA we already carry.
- Understat's xG is **its own model**. FPL's `expected_goals` is Opta's — the
  same provider behind the data FPL scores on. Running a second, disagreeing
  xG model gives two numbers and no way to adjudicate between them.
- Practically it is also not available: understat.com returns **HTTP 403** to
  automated requests, publishes no API, and grants no terms for programmatic
  reuse. Contrast FPL-Core-Insights, which publishes CSVs to a public repo for
  exactly this purpose and refreshes twice daily.

Shot-level situation splits (set-piece vs open-play xG) are the one part with
a plausible FPL use. We already have set-piece **order** from the bootstrap,
which answers the forward-looking question — who has the duty now — rather
than the backward-looking one.

**`amosbastian/fpl`** — a Python wrapper for the official API, used here as a
coverage checklist. Diffing its 24 endpoints against ours found no material
gap. Three are not called, each correctly:

| endpoint | why not |
|---|---|
| `entry/{id}/cup` | FPL Cup standings; a mid-season knockout, no modelling value |
| `entry/{id}/transfers-latest` | convenience subset of `entry/{id}/transfers`, which we do call |
| `game-settings` | unnecessary — `fplRules()` reads `game_settings` out of bootstrap-static |

`my-team`, `me` and `watchlist` all require an authenticated FPL login, which
this app deliberately does not take. That is the same constraint behind the
transfer solver's selling-price caveat.

**`fplbot/fplbot`** — Slack and Discord chatbot (deadline notifications,
league captain picks, match events). Plumbing, no modelling.

**`antoniaelek/fantasy-premier-league`** — descriptive visualisations over the
vaastav dataset. No model, no validation, no reported accuracy.

**`Torvaney/fpl-optimiser`** — LP squad picker maximising the total points of
all fifteen, which pays full price for bench points that rarely score. Our
`squadOptimise` maximises the best XI with the bench discounted via `BENCH_W`
and is verified against exhaustive enumeration.

**`wiscostret/fplscrapR`** — R convenience wrappers over the same public JSON
API we already call directly.

## Confidence intervals: is a gain real, or luck?

Every comparison above is one season of one model against another, and a
smaller average error on one season can still be noise. Since October 2026
each claim carries a 95% interval from a **paired gameweek-block
bootstrap** (`scripts/confidence.mjs`, adopted from Prem Predict,
github.com/GiwinEdwin09/FPL-Predictor, MIT):

- **Paired.** Both forecasts are scored on the same player-gameweeks, so the
  luck of the week cancels and only the difference is left.
- **Whole gameweeks.** One gameweek's surprises move hundreds of rows
  together. Resampling rows one at a time would count those as separate
  evidence and give an interval several times too narrow (the unit test
  `dev/test-confidence.mjs` shows this). The unit is the gameweek.
- **Strict.** A change is "better" only when the whole interval is on the
  right side of zero. Anything else is reported as "unclear". 2,000
  resamples, seeded, so a rerun prints the same interval.

Results on the full seasons, current harness (deadline flags on). Negative
is better for error, positive for rank correlation:

| Claim | 2023-24 | 2024-25 | 2025-26 |
|---|---|---|---|
| Model vs 3-GW form, MAE when he played | −0.263 [−0.295, −0.233] | −0.289 [−0.324, −0.256] | −0.343 [−0.374, −0.314] |
| Model vs 3-GW form, MAE all | −0.150 [−0.196, −0.107] | −0.150 [−0.192, −0.109] | −0.219 [−0.258, −0.183] |
| Learned vs old minutes (P9), MAE all | −0.044 [−0.047, −0.040] | −0.042 [−0.046, −0.038] | −0.032 [−0.035, −0.029] |
| Learned vs old minutes (P9), rank corr per GW | +0.004 [+0.002, +0.007] | +0.006 [+0.003, +0.008] | +0.009 [+0.006, +0.012] |

Every one clears the noise. 2023-24 is a training season for the minutes
model, so the clean claim rests on the two seasons after it. The MAE levels
here (2025-26: 1.811 → 1.779) are lower than the P9 table above (2.135 →
2.076) because the harness has since been given the deadline flags, which
take most injured players out of both forecasts. The gain is smaller in
absolute terms for the same reason, and still well outside the noise.

The minutes backtest (`dev/backtest-minutes.mjs`, 2025-26, deadline flags)
clears the noise on every Brier and log-loss row except one: **P(60+) on
season totals only**, Brier 0.0896 → 0.0894, interval −0.0011 to +0.0006.
That is the honest finding the interval exists for. The log loss on the same
row improves clearly (−0.121 [−0.157, −0.089]), so the learned model is no
longer overconfident there, but its squared error is no better than the old
blend's. With recent fixtures known (squad and transfer candidates, the case
that matters most) all three targets clear on both measures.

The guards in both backtests are "never worse beyond the noise", so the
committed samples, with a fifth of the players and wider intervals, never
fail CI on an interval that straddles zero.

**Widely owned players, scored on their own (January 2027).** Another site
publishes its average miss for players owned by 5% or more. We now grade the
same group on `/record/`, from the frozen ledger (`scripts/record/owned.mjs`).
Gameweeks 4 to 18, 939 player scores, 95% intervals resampling gameweeks:

| Measure | Model | Recent form | Model minus form |
|---|---|---|---|
| Points from the top ten | 4.89 | 4.07 | +0.82 (+0.38 to +1.27), better |
| Rank correlation | 0.23 | 0.17 | +0.06 (+0.01 to +0.10), better |
| Average miss | 2.95 | 3.12 | −0.17 (−0.24 to −0.10), better |

**What failed:** giving everyone 2 points misses by 2.63, and beats the model
by 0.15 to 0.49. From gameweek 9, after the recalibration, the gap is 0.18
(−0.01 to +0.38), unclear. Average miss favours forecasts near the median,
which is 2, over forecasts near the mean, which is about 3.8. So it is never
shown without the flat guess beside it, and it is not a reason to lower the
projections. Over those gameweeks the forecasts ran 0.29 points too high
(0.06 from gameweek 9).

These figures leave out players with no saved projection, so they are not
directly comparable with the other site's.

**Captain picks against simple rivals (January 2027).** The rules below were
written before the test was run (`dev/backtest-captain.mjs`).

- **Question:** does captaining the model's pick score more than captaining
  the best form player, or the most owned player, before the same deadline?
- **Measure:** the captain's own points, one value per gameweek. All three
  choose from the same midfielders and forwards who were not ruled out. Players
  tied for a choice share it.
- **Main test:** 2022-23 to 2025-26, from gameweek 6, with deadline injury
  flags and deadline ownership. Fixtures are neutral here, so this tests the
  player ratings, not the match forecasts.
- **Check:** this season's picks as recorded, gameweeks 4 to 18. Too few to
  settle anything alone.
- **Pass mark:** the model beats a rival only if the whole 95% interval is
  above zero. Below zero is worse. Anything else is unclear.
- **2025-26 is also shown alone,** because the minutes model was fitted on the
  three seasons before it.

| Captain's points a gameweek | Model | Best form | Most owned |
|---|---|---|---|
| Four past seasons, 131 gameweeks | **7.71** | 6.04 | 6.38 |
| 2025-26 alone, 33 gameweeks | 6.82 | 5.18 | 5.45 |
| This season as recorded, 15 gameweeks | 4.40 | 4.63 | **7.13** |

- **Past seasons: passed.** Model minus form +1.67 (+0.50 to +2.78). Model
  minus most owned +1.33 (+0.61 to +2.10).
- **2025-26 alone:** +1.36 over the most owned (+0.33 to +2.67), better. +1.64
  over form (−0.14 to +3.39), unclear.
- **This season: failed against the most owned,** −2.73 (−5.07 to −0.27).
  Against form it is unclear. None of the 75 overlapping 15-gameweek runs in
  the past seasons finished below zero against the most owned player.

**The two tests are not the same model.** The past-season test grades our own
rating (`nativeXP`) with neutral fixtures. The app blends that with FPL's
`ep_next` and scales it for the fixture (`xP`). The past result does not prove
the live blend works.

**A correction made after the first run.** The first version only let regular
starters be chosen, which the app does not. Taking that out moved the result
from 7.79 to 7.71 and no verdict changed.

**What looks different this season (found by looking, so not proven):**

- Two captains had hardly played: Doku (125 minutes before gameweek 8) and
  Emegha (111 before gameweek 13). `nativeXP` gives no rating below 20 minutes
  a game, and `xP` then falls back to FPL's number times the fixture, with
  nothing of ours to hold it down. Limiting the choice to players with half the
  minutes gives 5.33 points, still 1.80 behind the most owned (unclear).
- Our own rating without fixtures also trailed, at 4.92 over 13 gameweeks. So
  the fallback is not the whole story.
- Haaland was the most owned in 14 of the 15 gameweeks. This is close to a
  comparison with one player's good season.

`dev/backtest-captain.mjs` reads form leaders' points from the ledger's
backfill, which has them for 12 of 15 gameweeks. The 4.63 here adds the other
three from FPL Core Insights. Nothing in the model changed.

**The live captain method on past seasons (January 2027).** Written before the
test was run (`dev/backtest-captain-live.mjs`). The test above graded our own
rating alone. This one runs the app's `captainModel` on the FPL feed as it
stood before each deadline.

- **Data:** the last fplcache snapshot before each deadline (FPL's `ep_next`,
  flags, ownership and season totals), past fixtures with results hidden until
  played, and club ratings fitted only on earlier seasons. Gameweek 4 onwards,
  as in the ledger. 2022-23 starts when FPL first published expected goals.
  Seasons 2022-23 to 2025-26 are the main test. This season is shown apart.
- **Main question:** does the live pick beat best form (FPL's `form`) and the
  most owned? Same pool, tie rule and pass mark as above.
- **The new rule:** once a club has played five games, never captain a player
  `nativeXP` can't rate. It passes only if it beats the live pick with the whole
  interval above zero on the past seasons. If it is unclear, this test gives no
  reason to change.
- **Shown to explain the result, not to choose a winner:** FPL's `ep_next`
  alone, and our rating with fixtures alone.

| Captain's points a gameweek, 127 gameweeks | Points | 2 or fewer | 10 or more |
|---|---|---|---|
| Live method | 6.69 | 35% | 25% |
| New rule | **7.08** | 32% | 28% |
| Best form | 5.83 | 44% | 21% |
| Most owned | 6.59 | 39% | 27% |
| FPL's `ep_next` alone | 6.43 | 39% | 26% |
| Our rating with fixtures alone (121) | 6.94 | 32% | 30% |

- **The live method failed its pass mark.** Against form +0.80 (−0.15 to
  +1.68), and against the most owned +0.09 (−0.93 to +1.10). Both unclear. The
  clear wins in the test above belong to our rating with neutral fixtures and
  must not be quoted for the app.
- **The new rule passed.** +0.39 over the live pick (+0.04 to +0.80). It changed
  18 of 127 picks: 13 scored more, 4 less and 1 the same.
- **The pass is narrow.** Without its best week it is +0.29 (+0.01 to +0.62).
  Without its best two it is +0.21 (−0.06 to +0.49), unclear. In 2025-26 it
  made no difference overall.
- **This season, replayed with today's code:** live 5.27, new rule 5.87, most
  owned 7.13, over 15 gameweeks. The rule changes two picks, Doku to Neto and
  Emegha to Wirtz. The replay names the recorded captain in 11 of 15 gameweeks.
  The rest differ because the snapshot is later and the code has changed since.

**Double gameweeks look like a second weakness, not yet tested.** Our side of
the forecast counts only a club's first match of the week. Over 23 gameweeks
with a double the live pick trailed `ep_next` by 2.65 (−5.22 to −0.30). In 7
of them the captain's club played once. This was found by looking, so it needs
its own test with its own pass mark.

**Adopted on 1 January 2027.** `captainRated` in `index.html` applies the rule to
the captain card, the captain planner, the recorded pick and the assistant
connector's captain list. If none of a manager's players can be rated, they all
stay in, so the card still answers. Expected points themselves did not change.
In `dev/backtest-captain-live.mjs`, "as shipped" now includes the rule.

**Counting both matches in a double gameweek (January 2027).** Written before
any score was looked at (`dev/backtest-doubles.mjs`).

FPL's `ep_next` already covers both matches: it is about twice `form` for clubs
with two, and equal to `form` for clubs with one. The app handles that in two
opposite ways.

- **Screens** (`xP`): FPL's doubled number, blended with our rating for the
  first match only. Expected to run low.
- **Logged forecasts and the connector** (`log-predictions.js`): the line above,
  plus our full rating for the second match. Expected to run high, because
  the second match is then in both halves.
- **The fix:** the same blend and the same weight, with FPL's number scaled by
  the average of the two fixtures, and our rating added up over both. It has no
  number to tune, and a club with one match gets exactly what it gets now.

**Test:** every available player whose club plays twice, gameweek 4 onwards,
2022-23 to 2025-26, on the feed before each deadline. Blocks are gameweeks.

**Pass marks.** The fix is adopted for the screens only if both hold:

1. Mean squared error is lower than the screens' method, with the whole 95%
   interval below zero. Squared error, because average miss rewards low
   forecasts (see "Widely owned players") and this fix raises them.
2. The captain in those gameweeks is not worse: the interval is not wholly
   below zero. It is called better only if the interval is wholly above.

It replaces the logged method only if it also passes mark 1 against that.
These gameweeks are the ones that raised the question, so mark 2 is not fresh
evidence. Mark 1 asks something not looked at before.

| 1,566 two-match forecasts, 23 gameweeks | Squared error | Average miss | Forecast | Scored |
|---|---|---|---|---|
| Screens now | 18.32 | 2.93 | 3.15 | 4.29 |
| Logged forecasts and connector now | 22.41 | 3.43 | 5.42 | 4.29 |
| **The fix** | **15.90** | **2.84** | **4.23** | 4.29 |

- **Mark 1: passed against both.** Minus the screens −2.41 (−3.28 to −1.49).
  Minus the logged method −6.51 (−10.37 to −3.90). It had the lowest squared
  error and average miss in each of the four seasons.
- **Mark 2: passed, and not shown to be better.** Captain 8.57 to 11.04 points,
  +2.48 (0.00 to +5.43), unclear. It changed 8 of 23 captains: 6 scored more
  and 2 less. Two of the gains are 23 and 17 points, so most of it is two weeks.
- **The captain plays twice** in 22 of the 23 gameweeks, against 15 now.
- 6,672 forecasts for players with one match in those gameweeks came out
  identical.

**Adopted on 1 January 2027.** `xP` counts every match in the gameweek, so the
screens, the captain pick, the saved forecasts and the connector now agree. It
matches the tested formula exactly on all 8,238 forecasts. Single gameweeks are
unchanged: 2,032 forecasts and 406 ranges from this season are identical to the
version before. The saved accuracy series has a break at the next double.

Three things went in with it that were not part of the test above:

- **The squad page's six-week chart** joined `xP` match by match, which
  counted a double more than twice over. It now uses the same sum.
- **`fixtureXP`'s fallback** for players we can't rate gave FPL's doubled figure
  to each match, and to single matches in later weeks. It is now per match.
- **Range and chances** (`pointsDist`, `squadSim`) play both matches. On 1,070
  past two-match forecasts the 80% range held 79% of results, against 61%
  before. "2 or fewer" says 36% and happened 30%, against 68% before. "10 or
  more" says 12% and happened 19%, against 4% before. That last one is still
  too low. It skips the haul correction, which was fitted on single matches.

**Still not tested:** blanks, and chip and transfer plans over several weeks.

**The public record** (`/record/`) now publishes the Team of the Week's
average margin per gameweek over the average manager and over the form XI,
with the same interval. No range is published before eight graded
gameweeks, because fewer are too few to tell skill from luck; the page
shows the margin alone and says so. After two graded gameweeks of 2026/27
the margins are −4.0 points against the average manager and +2.0 against
the form XI: too early to call either way.

## Recorded validations

### Market odds for priced fixtures (P12, shipped October 2026)

Plsimulator measured it first: Pinnacle's closing odds beat the fitted match
model by about 0.007 RPS. That is the largest single accuracy gap left in the
match layer, and clean sheets, the part of a fixture the player model leans
on hardest, sit downstream of it.

**The test.** 1,140 Premier League matches, 2023-24 to 2025-26, run through
the shipped `plsimRatings` and `plsimMatch` with shrink-5 season-start priors.
Market prices are the bookmaker average from football-data.co.uk (archived in
the premier-league-data mirror), taken at its pre-round collection, close to
the FPL deadline, not at kickoff. Goal rates are the pair whose Dixon-Coles
grid reproduces the market's home, away and over 2.5 chances (fit error RMS
0.0024). Blends are geometric on the goal rates.

| Market weight | RPS | Log loss | Clean-sheet Brier |
|---|---|---|---|
| 0 (model) | 0.2017 | 0.9843 | 0.1711 |
| 0.25 | 0.1994 | 0.9770 | 0.1698 |
| 0.5 | 0.1976 | 0.9712 | 0.1689 |
| 0.75 | 0.1962 | 0.9670 | 0.1682 |
| **1 (market)** | **0.1954** | **0.9643** | **0.1678** |

Against the model alone, 95% intervals resampling whole matchdays: RPS
−0.0063 [−0.0088, −0.0038], clean-sheet Brier −0.0033 [−0.0048, −0.0019].
Every blend weight clears the noise and more market is always better, so the
market takes the whole weight. By season the clean-sheet gain is clear in all
three (2023-24 −0.0032, 2024-25 −0.0028, 2025-26 −0.0040); the result gain is
clear in two, with 2024-25 −0.0035 [−0.0079, +0.0009]. Closing odds would be
sharper again (clean-sheet Brier −0.0008 more), but the app only ever has the
earlier price.

**What ships.** `netlify/functions/match-odds.js` reads football-data.co.uk's
`fixtures.csv` (free, refreshed before each round). `marketRates` matches
each row to an unfinished FPL fixture between the same clubs within a day of
the bookmakers' date and turns the prices into goal rates with `mktImplied`;
`plsimRatings` attaches them and `plsimMatch` prefers them, marking the result
`src: 'market'`. Fixtures the market has not priced, which is everything
beyond the next round, keep the fit, so a planner horizon mixes the two. The
key-attacker availability cut is not applied on top of market rates: the
price already carries the team news. The prediction logger and the MCP tools
load the same feed, so logged projections are the ones the app shows. The
public record's Team of the Week script (`scripts/record`) still runs
without odds, as it already ran without Elo and the European calendar.

No live odds are reachable from the development sandbox, so the feed parser
is tested against the published column layout; check `/api/match-odds` once
deployed.

### Plsimulator rating shrinkage 15 → 5, end to end (October 2026)

Plsimulator shrank every club's fitted rating towards average with 15
pseudo-matches. Its own walk-forward (`tools/backtest_shrink.py` in that
repo) found 5 better: RPS −0.0023, 95% interval −0.0036 to −0.0011 over
1,140 matches of 2023/24 to 2025/26. That improves the ratings the
simulator publishes in `model.json` every week.

Here the ratings only enter as `PLSIM.priors`, eight pseudo-matches that
the live refit (`plsimRatings`) then updates with this season's results.
Season-start priors fitted both ways, run through the shipped
`plsimRatings` and `plsimMatch` over the same 1,140 matches:

| Shrink 15 → 5 | 2023-24 | 2024-25 | 2025-26 | All |
|---|---|---|---|---|
| RPS | −0.0010 | −0.0009 | +0.0008 | −0.0004 [−0.0010, +0.0002] |
| Clean-sheet Brier | +0.0005 | +0.0000 | −0.0001 | +0.0001 [−0.0003, +0.0005] |

Neutral: the live refit washes the prior out within about ten gameweeks
(matchdays 1-10 alone: −0.0017 [−0.0036, +0.0002]; 11-38: +0.0001).
Clean sheets, which the player model leans on most, do not move. So
`PLSIM.priors` stay as they are for 2026/27; refresh them from the
simulator at the next pre-season refit as usual, when they will carry the
new setting.

### DECAY_BASE — fitted (and a first attempt that had to be thrown away)

`solvePlanMulti` discounts future gameweeks by `DECAY_BASE^n`. The value (0.9)
came from the public open-fpl-solver's `decay_base`, so it was borrowed rather
than measured. `dev/fit-decay.mjs` measures it.

**Method.** Rolling-horizon simulation over **ten real seasons** (2016-17 to
2025-26, vaastav): start from a random legal squad, and at each gameweek build
projections from data strictly before that deadline, run the app's own
`solvePlanMulti`, apply only that week's action (transfers, bank, free
transfers, hits), then pick the XI by projection and score it on **actual**
points with auto-subs. Every decay value sees the same seasons, the same
starting squads and the same projections, so the comparison is **paired**.
vaastav's own `xP` column is never read — its README warns it is filled in
post-match.

#### The first run was invalid

`merged_gw`'s `team` column is a club NAME in recent seasons and absent
entirely before 2020-21, while `opponent_team` is always a numeric id. The
harness keyed team strength by one and looked it up by the other, so **no
opponent lookup ever resolved**: every future gameweek for a player projected
identically, apart from blanks and doubles. A discount applied to a flat
forecast cannot change a decision, so the sweep reported "no effect" — a null
manufactured by a bug rather than measured from the data. Both of its
headline conclusions were artefacts, and both reversed once fixed.

Team ids are now recovered from the data itself (within a fixture, the home
rows' `opponent_team` is the away side's id and vice versa), which also
back-fills the four pre-2020-21 seasons. `dev/fit-decay.mjs` now counts how
many opponent lookups resolve and **exits non-zero if the fixture signal is
flat**, because that failure is otherwise completely silent.

#### Corrected results

Points per season vs no discounting, 2 standard errors, 120 paired runs:

| horizon | 0.5 | 0.7 | 0.8 | 0.85 | 0.9 | 0.95 |
|---|---|---|---|---|---|---|
| **3 (shipped)** | −2.6 ± 16.3 | +2.8 ± 15.4 | +10.5 ± 12.6 | +3.1 ± 13.8 | +11.8 ± 13.9 | +12.6 ± 10.8 |
| 8 | −20.2 ± 14.5 | −15.8 ± 13.3 | −15.1 ± 15.8 | −5.6 ± 14.4 | −4.4 ± 13.5 | −10.2 ± 14.0 |

**At the shipped three-gameweek horizon the discount is mildly positive and
not significant.** A focused re-run of 0.9 against 1.0 over **300** paired
runs gives **+5.2 ± 8.8** — the estimate shrank as the sample grew, which is
what an effect near zero does. The honest reading is that this parameter is
low-stakes at our horizon: 0.9 is defensible, and so would be turning it off.

**Over a long horizon, discounting actively hurts** — the opposite of what the
broken harness said. That is coherent: you extend the horizon to see further,
then a heavy discount throws away the very information you extended it for.
It also means open-fpl-solver's 0.9-at-horizon-8 does not transfer to us.

**The real finding is the horizon, not the discount.** Across the same 120
paired runs, horizon 8 undiscounted beat our shipped horizon 3 at 0.9 by
**+16.9 ± 16.8**, and horizon 3 undiscounted by **+28.7 ± 15.0**. That was
marginal, so it was re-run on its own: over **300** paired runs, horizon 8
undiscounted versus the shipped configuration is **+15.9 ± 10.5 — it holds
and tightens**, where the decay effect shrank under the same treatment.

So the ordering is: *how far ahead the solver looks* matters roughly three
times as much as *how steeply it discounts what it sees*, and the two
interact — a long horizon only pays if you do not discount it away.

This is a confirmed result, not yet a change. Three things stand between it
and shipping: the harness projects with a proxy rather than the app's real
expected-points model, and an 8-week projection is exactly where that
difference would bite hardest; the beam search runs in the browser on every
panel open, so 8 gameweeks has a cost this experiment does not pay; and the
panel is built and labelled around a 3-gameweek plan.

**Why 0.9 stays.** It sits inside the band that measured positive at our
horizon, it costs nothing detectable, and no tested value beats it by a
margin this experiment can resolve.

**Limitations.** The harness projects with a proxy (rolling shrunk points per
90 plus an opponent-strength term) rather than the app's full expected-points
model, which cannot be reconstructed point-in-time from this dataset; it
enforces the three-per-club rule outside the solver rather than inside it; and
it models neither chips nor price changes. It grades the *sequencing*
decision, not the projection. Note the direction of the resulting bias: a
weaker forecast warrants *more* discounting, so if anything this overstates
the case for a discount.

### 2026/27 pre-season — match model vs the betting market (GW1)

Before GW1 the match model has no finished fixtures to fit, so its team
ratings equal the offline priors. We reproduced the model's GW1 output
(team expected goals and clean-sheet odds for all 20 teams) and compared it
to a Pinnacle-derived market board (projected goals + clean-sheet % from
totals/handicap markets). This is an independent check that the priors are
calibrated, not a self-consistency test.

- **Attack** — our team xG vs market projected goals: **Pearson r = 0.94**.
- **Defence** — our clean-sheet % vs market clean-sheet %: **r = 0.92**.
- **Rankings agree at both ends**: easiest GW1 fixtures ARS / MUN / MCI
  (FDR 1), hardest COV / HUL / BOU (FDR 5) — matching the market and the
  community FDR boards (Meerkat, Marcello).

**Divergence — the model is compressed at the extremes.** The market prices
the elite-vs-weak mismatches more aggressively than the shrunk priors do:
Arsenal (home to Coventry) reads **46% CS for us vs 62%** for the market,
and **2.36 xG vs 2.67**. This is the same pre-season compression seen in the
logged predictions (top GW1 xP only 5.4). It is expected from prior
shrinkage and self-corrects as live results feed the fit; the honest fix, if
any, is to widen the prior spread via the **P5 calibration loop** on real
returns rather than fit to one bookmaker's board.

> Reproduced with `dev/` model math against the GW1 fixture list; the live
> FPL API is firewalled from CI, so the market board was the external
> reference.

### 2026/27 pre-season — chip model vs the community FH4 / WC6 consensus

Checked `chipAdvice` against the pre-season community chip plan (Free Hit
GW4, Wildcard GW6). **Partial agreement — one bounded gap.**

- **Where it agrees**: the model correctly encodes the proven, event-driven
  chip theory — Triple Captain and Bench Boost on the next **double**, Free
  Hit on the next **blank** (with the highest confidence on a blank straight
  after a double), Wildcard on an injury pile-up (three-plus flagged XI
  players). That is where these chips return the most points.
- **The gap**: the community FH4 / WC6 calls are **fixture-swing** driven —
  Free Hit the gameweek the popular template teams collectively hit hard
  fixtures (the Man Utd v Man City clash in GW4), Wildcard at the post-
  international-break inflection (GW6) to reshape for the GW6–15 run. Before
  any double or blank is scheduled, `chipAdvice` returns **hold** for Free
  Hit and Wildcard (its copy already says *"hold for a blank or a big
  fixture swing"*), so it does not reproduce FH4 / WC6.

**Conclusion**: the model was right for the DGW/BGW meta but silent on early-
season fixture-swing chip timing.

**Closed (shipped).** `chipSwings` now computes the swing windows from the FDR
grid + live team ownership and surfaces them on the Fixture Planner as
"Fixture-swing chip windows":
- **Free Hit** = the gameweek where the ownership-weighted mean difficulty of
  the field's teams peaks (flagged only when it clears the window average by
  ≥12%) — the field scores least, so a one-week bespoke XI gains most.
- **Wildcard** = the boundary where the current best-fixture teams (lowest
  difficulty over the prior 3 GWs) turn hardest over the following N, i.e. the
  reshape that sheds the most difficulty.

These complement — do not replace — the double/blank calls in `chipAdvice`.

## Test & tooling

- `npm test` — unit tests over the model core (every helper above), the
  prediction-logger and Core-Insights aggregator, plus the real-actuals backtest.
- `node dev/backtest-season.mjs` — walk-forward season backtest + the
  "where to improve" report (the section above is generated from it).
- `node dev/model-validate.mjs [snap.json]` — A/B accuracy backtest (now
  including the goalkeeper `goals_prevented` refinement); `snap.json` runs it
  against real finished-gameweek actuals. Its ground-truth generator used to
  omit the goals-conceded deduction entirely and draw the clean sheet
  independently of it — so a model carrying a correct `−1 per 2 conceded` term
  was marked down for it. It now draws one goals-against count and reads the
  clean sheet off it, as `backtest-season.mjs` and the file's own
  goals-prevented generator already did. Under that corrected harness, the P8
  terms move overall MAE 0.40 → **0.30** and bias +0.33 → **+0.14** (GK 0.38 →
  **0.25**; forwards unchanged, as they carry neither term).
- `npm run fetch:vaastav [season]` then `node dev/backtest-vaastav.mjs [season]`
  — real-actuals backtest against the open vaastav dataset (P7). Runs on a
  committed trimmed sample offline; pull a full season for a fuller run.
- `node dev/simulate-gameweek.mjs [--html out.html]` — the model's
  gameweek outputs.
- `scripts/confidence.mjs` — the paired gameweek-block bootstrap behind every
  interval above (`pairedDelta`, `meanOfBlocks`, `verdict`). Use it for any
  new model comparison: a change ships only when its interval is clear of
  zero.

> Harness note: the unit-test extractor matches functions by brace, and
> does not skip comments — so **model function comments must avoid
> apostrophes** (they read as string delimiters and break extraction).

## Fantasy EFL

### E1: fixture difficulty from real results (written 31 December 2026, before any result was seen)

**The fault.** The official feed gives no points, goals or matches played per
club, so all three opponent inputs to fixture difficulty are zero for every
club. The scale then moves on home advantage alone: every home match is a 3 and
every away match a 4, whoever the opponent is. The same feed does publish the
score of every completed match, so the missing figures can be counted exactly.

**The change under test.** Build each club's played, points, goals for and goals
against from completed matches in the feed. No weight changes. `FIXTURE_WEIGHTS`
and `HOME_ADVANTAGE` stay as they are, so nothing is fitted to these results.

**Data.** 2026-27, all three divisions. Each match is rated using only rounds
completed before its own round. Rounds where the clubs have played fewer than
four matches on average are left out.

**Compared with.** (a) the live scale, home advantage only. (b) recent form: the
opponent's points from its last three matches, with the same home advantage.

**Measure.** Each match counts twice, once from each club's side. How often does
an easier rating go to the club that won over one that did not (AUC, 0.5 is
chance)? The same for clean sheets. Intervals come from resampling whole rounds.

**Pass mark.** Both of these, against the live scale:
1. Wins: AUC higher, and the 95% interval of the gain stays above zero.
2. Clean sheets: AUC no lower, and the interval's bottom end is above -0.01.

And against recent form: wins AUC no lower.

If the interval crosses zero the result is "unclear" and nothing ships as an
improvement. Passing does not ship it either. It changes a rating, so the owner
decides.

**Result (31 December 2026): failed. Not shipped.** Run on GitHub Actions against
the live feed with `dev/backtest-efl-fixtures.mjs`: rounds 5 to 20, 618 matches.

| Measure | Live scale | Counted results | Recent form | Gain over live, 95% interval |
|---|---|---|---|---|
| Wins, AUC | 0.587 | 0.590 | 0.582 | +0.003 (-0.048 to +0.049), unclear |
| Clean sheets, AUC | 0.556 | 0.569 | 0.554 | +0.013 (-0.033 to +0.048), unclear |

- Pass mark 1 fails: the interval for wins crosses zero.
- Pass mark 2 fails: the bottom of the clean sheet interval is below -0.01.
- Counting was right. League One and League Two matched the feed's positions 24
  out of 24. The Championship matched 19: Southampton come out 6th on results
  and the feed has them 10th, which moves the four clubs between.
- The counted scale does separate matches: rated 1, clubs won 44% and kept a
  clean sheet 29% of the time. Rated 5, 24% and 18%. But it gives up some of
  what home advantage already says, so overall it is no clearer than the live one.
- Exploratory, not in the pass mark: swapping only the fixture part of the
  recorded player scores made the picks no better and possibly worse. Top ten per
  position: -0.31 points a player (-0.67 to +0.02), unclear. Rank agreement among
  players scored 50 or more: -0.028 (-0.052 to -0.002), worse.

So the ratings stay as they are. One lead for a new test, with its own pass mark
on later rounds: a bigger home advantage beside the counted results. It must not
be tuned on rounds 5 to 20.

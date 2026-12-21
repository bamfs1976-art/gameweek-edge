# Expo iPhone app, stage 3: Home and Transfers

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Home answers "what do I do this week?" and Transfers shows one recommended move, targets by position and likely price changes.

**Spec:** `docs/superpowers/specs/2026-12-21-expo-ios-app-design.md`. Constraints as in the stage 1 and 2 plan.

## Correction carried in from stage 2

The website sharpens a linked squad's forecasts with each player's last five matches (`attachRecent`). The app did not, and the parity check missed it because it never let the website's own Home page run. Fix the app, then make the check read what the website shows.

## Calls made here

- One horizon everywhere in the app: the next five fixtures. (The website's Transfers page sums six but labels them five.)
- A player is sold for his selling price, as on the website's Transfers page. If FPL's transfer history is missing, today's price is used and the screen says so.
- After a Free Hit the app plans from the squad that comes back, not the Free Hit squad.
- Prices use FPL's own progress figure when published, otherwise our estimate. The screen names the source.

## Review focus

1. Deadline passes while the app is open: moves to the next one, never counts below zero.
2. Transfer history or recent matches fail to load: advice still appears.
3. No worthwhile move: says hold, invents nothing.
4. Injured, banned and doubtful players in the squad are all listed.
5. The phone stays responsive while the best move is worked out.

### Task 1: recent matches, selling prices, five-fixture outlook

- [x] Tests in `mobile/test/data.test.ts` for review focus 2 and Free Hit; `dev/parity-mobile.mjs` runs the app's own loading code against the website's Home page
- [x] `loadModel` adds `horizon`; `loadPicks` adds recent minutes, `bank`, `sale`, `pricesKnown`

### Task 2: advice

- [x] `mobile/src/data/advice.ts`: `advise(engine, model, squad)`, `targets(engine, model, position, n)`, `priceBoard(engine, model, now, n)`, `nextDeadline(events, now)`, `countdown(ms)`; tests for review focus 1, 3 and 4
- [x] `horizonXP` remembers its answers inside the app bundle (review focus 5)

### Task 3: Home and Transfers screens

- [x] `src/app/index.tsx` becomes Home, Squad moves to `src/app/squad.tsx`, `src/app/transfers.tsx` is new
- [x] Type check, tests, iPhone bundle, walkthrough with and without a team; commit

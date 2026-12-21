# Expo iPhone app, stage 4: Live

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** One tab that says how your gameweek is going: points, estimated rank, your players and the matches.

**Spec:** `docs/superpowers/specs/2026-12-21-expo-ios-app-design.md`. Constraints as in the stage 1 and 2 plan.

## Calls made here

- Scoring comes from the website's `liveSquad`: projected auto-subs, provisional bonus and the hit. Rank comes from its `estLiveRank`. The parity check reads both off the website's Live page.
- Refresh every 60 seconds, only with the tab open and a match in progress. Kick-off time starts it, so it does not depend on FPL flagging the match first.
- Live uses the squad that is playing, including a Free Hit squad. The planning tabs do not.
- The time of the last update is always on screen. If a refresh fails, the old figures stay with a warning.

## Review focus

1. Between gameweeks and before the first kick-off: no fake "live" label, no refreshing.
2. Two matches in one gameweek, a blank, stoppage time and a postponed match each read correctly.
3. A captain who does not play passes the armband to the vice-captain.
4. A refresh fails mid-match: figures stay, the warning shows, the next refresh clears it.
5. No previous rank (new team): no rank is invented.

### Task 1: live data and view

- [x] `mobile/src/data/live.ts`: `loadLive(deps, model, teamId)`, `matchState(fixture, now)`, `anyMatchOn(fixtures, now)`, `liveView(engine, model, data, now)`; tests for review focus 1, 2, 3 and 5
- [x] `dev/parity-mobile.mjs` compares points and rank with the website's Live page during a live gameweek

### Task 2: Live tab

- [x] `mobile/src/app/live.tsx`; walkthrough mid-match, with a failed refresh, and between gameweeks

# Expo iPhone app, stages 1 and 2: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** A running Expo app with working Squad and Captain tabs that show the same numbers as the website.

**Architecture:** `scripts/extract-mobile.mjs` lifts the model out of `index.html` into a generated module for the app. The app fetches the same feeds as the website, builds the same index, and renders native screens. Later stages get their own plan.

**Tech stack:** Expo SDK 58, React Native 0.88, TypeScript, Expo Router native tabs, AsyncStorage, Node's test runner.

**Spec:** `docs/superpowers/specs/2026-12-21-expo-ios-app-design.md`

## Global constraints

- `index.html` stays the only source of model code. Website behaviour unchanged. `npm test` at the root stays green.
- App name "Gameweek Edge", bundle ID `com.gameweekedge.app`. No crests, photos, sign-in, analytics or secrets.
- Data only from `https://gameweekedge.co.uk/api/`.
- 44-point targets, system text scaling, VoiceOver labels, colour never the only signal. British English, no em dashes.

## Review focus

1. Team ID typed with spaces, pasted as an FPL link, or not a number: ID found or a plain message.
2. Unknown team ID (404) against no connection: different messages.
3. Squad not published yet (before a manager's first deadline): says so, no crash.
4. No connection with saved data: old data shown with its saved time.
5. Optional feeds (Elo, odds, cup fixtures, advanced stats) failing: the app still shows predictions.

### Task 1: squad rating as a function

**Files:** modify `index.html` (`hydrateOnboard`); test `dev/test-mobile-engine.mjs`; modify root `package.json` test chain.
**Produces:** `squadRating(b,nf,picks)` returning `{mine,myXP,modelXP,overlap,weakest,gap,share}`; `weakest` is a position number or null.

- [ ] Test: rating of the model's own best eleven is `share===100`, `overlap===11`, `weakest===null`; empty picks gives `myXP===0`
- [ ] Run, expect "engine function not found"
- [ ] Move the maths out of `hydrateOnboard` unchanged and call it there
- [ ] Root suite passes; commit

### Task 2: model bundle for the app

**Files:** create `scripts/extract-mobile.mjs`; modify `scripts/extract-engine.mjs` (`buildEngine(html, extra)`); test `dev/test-mobile-engine.mjs`.
**Produces:** `buildMobileEngine(html): string`, a CommonJS module exporting the engine plus `makeIndex(boot, fixtures, extras)`, where `extras` is `{coreInsights, euro, elo, odds}`, each nullable. CLI writes `mobile/src/engine/generated.js`.

- [ ] Test: no unresolved references; `buildEngine(html)` output is byte-identical to before; index builds with all extras null
- [ ] Test: captain picks from mock data are midfielders or forwards, sorted by predicted points
- [ ] Implement; commit

### Task 3: parity with the real page

**Files:** create `dev/parity-mobile.mjs` (needs Chrome, so run by hand and before release, not in `npm test`).

- [ ] Load the real `index.html` against `dev/mock_fpl.py`, read every player's predicted points, captain model and squad rating from the page
- [ ] Build the same from the app bundle with the same feeds; fail on any difference
- [ ] Prove it fails when one coefficient is changed; commit

### Task 4: app skeleton and data

**Files:** create `mobile/` config, `src/data/{api,cache,team-id,load}.ts`, `src/theme.ts`, tests in `mobile/test/`.
**Produces:** `parseTeamId(text): string|null`; `ApiError` with `kind: 'notfound'|'offline'|'server'`; `loadCached(key, ttl, fetcher, store, now): {value, savedAt, stale}`; `loadModel()`; `loadPicks(teamId, model)`.

- [ ] Tests for review focus 1, 2, 4 and 5
- [ ] Implement; type check; commit

### Task 5: Squad and Captain tabs

**Files:** create `mobile/src/app/{_layout,index,captain}.tsx`, `mobile/src/components/*`.

- [ ] Squad: team ID entry with skip, rating, pitch, bench, change team, refresh
- [ ] Captain: three picks with fixture, predicted points, confidence in words, range; league-wide without a team
- [ ] Type check, iOS bundle export, screens looked at in light and dark at phone width and large text; commit

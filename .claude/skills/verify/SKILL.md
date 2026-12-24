---
name: verify
description: Check a Gameweek Edge change by running the tests, building the site and using it in a browser. Use before calling any code, model or data change done, and again after a deploy. Not needed for documents alone.
---

# Verify a Gameweek Edge change

Run everything from the repo root. This skill checks. It never merges, pushes or deploys.

## 1. Tests and build

```bash
npm ci --ignore-scripts      # only if node_modules is missing
npm test                     # about 1 minute
node scripts/check-shell.mjs
npm run build:web
```

Never weaken or skip a test to get a pass.

## 2. Use it in a browser

```bash
python3 dev/mock_fpl.py > /tmp/mock.log 2>&1 & MOCK=$!
sleep 2
CHROMIUM="$(command -v google-chrome || command -v chromium)" node dev/smoke.mjs
kill $MOCK
```

This opens every panel at phone width and reports errors and sideways overflow. If neither browser is installed, run `npx playwright install chromium` and leave `CHROMIUM` out.

For keyboard, chart, navigation or layout changes, also run `node dev/test-ui.mjs`. It needs a built `www/`.

Then open the screen you changed and try to break it:

- no team linked, and a team linked
- a player with a blank, a double gameweek or an injury flag
- just before a deadline, and while a gameweek is under way
- a feed that fails or returns nothing
- 390px wide, in light and dark

The mock data is made up. It proves a screen works, not that a projection is right.

## 3. If a number changed

- Run `npm run backtest:real` and `npm run backtest:minutes`.
- Compare with the live model and recent form, with the interval.
- List five players before and after. Explain any big move.

## 4. After a deploy the owner approved

- Confirm Netlify's live commit matches the merged commit.
- Run `node dev/site-check.mjs` and `node dev/freshness-check.mjs`.
- Confirm the gameweek on the live site is the next one with an open deadline.

Some cloud sessions can't reach the live site. If a check is refused, don't retry another way. Use the "Site check" and "Freshness" runs in GitHub Actions, or report "live site not checked".

## 5. Report

Keep it short:

- **Result:** pass, fail or part checked.
- **Ran:** each command and what it showed.
- **Tried to break:** what you tried and what happened.
- **Not checked:** anything skipped and why.

If something failed, give the actual error. Never report a check you didn't run.
